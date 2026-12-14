/**
 * GET / POST /api/documents/[id]/press-sign  (§344)
 *
 * Sends a Press document for signature through DocuSeal. The document carries its own signature
 * fields, written by Insert → Signature as DocuSeal text tags, so the route reads which roles the
 * SAVED file asks for, needs a name and email for each, and hands DocuSeal the .docx itself.
 *
 *   GET   → the roles in the saved file, a suggested signer for each, and the request in flight.
 *   POST  { signers: [{ role, name, email }] } → a SignatureRequest with a /sign link per signer.
 *
 * Gated like the Blocks DocuSeal route: `docs.share`, on a document the caller can see. Sending
 * again revokes the request in flight; a document that has been fully signed is never resent.
 */

import { NextRequest } from "next/server";
import { strFromU8, unzipSync } from "fflate";
import { z } from "zod";

import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { docxText, rolesInText, PRESS_SIGN_ROLES } from "@/lib/press-signature";
import { originFrom } from "@/lib/request-origin";
import { canShareDocs, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { documentForViewerWhere } from "@/server/documents-scope";
import { createDocuSealDocxSubmission } from "@/server/docuseal";
import { createSignatureRequest } from "@/server/signatures";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const bodySchema = z
  .object({
    signers: z
      .array(z.object({ role: z.string().trim().min(1).max(80), name: z.string().trim().min(1).max(200), email: z.string().trim().email().max(320) }).strict())
      .min(1)
      .max(10),
  })
  .strict();

type Scope = (id: string, user: NonNullable<Awaited<ReturnType<typeof getEffectiveUserOrNull>>>) => ReturnType<typeof documentForViewerWhere>;

/** Each handler passes its own workspace scope, so the guard is visible where the route is read. */
async function load(request: NextRequest, context: RouteContext, scope: Scope) {
  const user = await getEffectiveUserOrNull(request);
  if (!user || !canShareDocs(user)) return { ok: false as const, response: apiError("You can't send documents for signature.", 403) };
  const { id } = await context.params;
  const doc = await prisma.document.findFirst({
    where: await scope(id, user),
    select: {
      id: true,
      title: true,
      workspaceId: true,
      documentType: true,
      archivedAt: true,
      pressDoc: true,
      client: { select: { name: true, primaryContactName: true, primaryContactEmail: true } },
    },
  });
  if (!doc) return { ok: false as const, response: apiError("Document not found", 404) };
  if (doc.documentType !== "PRESS") return { ok: false as const, response: apiError("Only a Press document is sent from here.", 400) };
  let roles: string[] = [];
  if (doc.pressDoc) {
    try {
      const xml = unzipSync(new Uint8Array(doc.pressDoc))["word/document.xml"];
      roles = xml ? rolesInText(docxText(strFromU8(xml))) : [];
    } catch {
      return { ok: false as const, response: apiError("The saved file couldn't be read as a .docx.", 422) };
    }
  }
  return { ok: true as const, user, doc, roles };
}

async function inFlight(documentId: string, origin: string) {
  const req = await prisma.signatureRequest.findFirst({
    where: { documentId, status: { in: ["SENT", "COMPLETED", "DECLINED"] } },
    orderBy: { createdAt: "desc" },
    include: { signers: { orderBy: { signingOrder: "asc" } } },
  });
  if (!req) return null;
  return {
    id: req.id,
    status: req.status,
    sentAt: req.sentAt,
    signers: req.signers.map((s) => ({
      role: s.role,
      name: s.name,
      email: s.email,
      status: s.status,
      signUrl: `${origin}/sign/${s.accessToken}`,
    })),
  };
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const loaded = await load(request, context, (id, user) => documentForViewerWhere(id, user));
    if (!loaded.ok) return loaded.response;
    const { user, doc, roles } = loaded;
    const suggest = (role: string) =>
      role.toLowerCase() === PRESS_SIGN_ROLES.client.toLowerCase()
        ? { name: doc.client?.primaryContactName ?? "", email: doc.client?.primaryContactEmail ?? "" }
        : role.toLowerCase() === PRESS_SIGN_ROLES.company.toLowerCase()
          ? { name: user.name ?? "", email: user.email }
          : { name: "", email: "" };
    return apiOk({
      roles: roles.map((role) => ({ role, ...suggest(role) })),
      request: await inFlight(doc.id, originFrom(request)),
    });
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const loaded = await load(request, context, (id, user) => documentForViewerWhere(id, user));
    if (!loaded.ok) return loaded.response;
    const { user, doc, roles } = loaded;
    if (doc.archivedAt) return apiError("An archived document can't be sent.", 409);
    if (!doc.pressDoc || !roles.length)
      return apiError("Add a signature first: Insert → Signature, then save, then send.", 400);

    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return apiError("Each signer needs a role, a name and a valid email.", 400);
    const byRole = new Map(parsed.data.signers.map((s) => [s.role.toLowerCase(), s]));
    const missing = roles.filter((r) => !byRole.has(r.toLowerCase()));
    if (missing.length) return apiError(`Who signs as ${missing.join(", ")}?`, 400);
    // Only the roles the document asks for: a signer with no field to sign would never finish.
    const signers = roles.map((role) => ({ ...byRole.get(role.toLowerCase())!, role }));

    const completed = await prisma.signatureRequest.findFirst({ where: { documentId: doc.id, status: "COMPLETED" }, select: { id: true } });
    if (completed) return apiError("This document has been signed. Duplicate it to send an amended version.", 409);

    const submission = await createDocuSealDocxSubmission({
      title: doc.title,
      docxBase64: Buffer.from(doc.pressDoc).toString("base64"),
      submitters: signers,
    });

    // One request at a time: what was out for signature before is withdrawn.
    await prisma.signatureRequest.updateMany({
      where: { documentId: doc.id, status: { in: ["DRAFT", "SENT"] } },
      data: { status: "REVOKED" },
    });
    const created = await createSignatureRequest({
      documentId: doc.id,
      workspaceId: doc.workspaceId,
      createdById: user.id,
      signers: signers.map((s) => ({ name: s.name, email: s.email, role: s.role, organization: s.role === PRESS_SIGN_ROLES.client ? (doc.client?.name ?? undefined) : undefined })),
    });
    await prisma.signatureRequest.update({
      where: { id: created.id },
      data: { status: "SENT", sentAt: new Date(), docusealSubmissionId: String(submission.id) },
    });
    await Promise.all(
      created.signers.map((signer, index) => {
        const sub =
          submission.submitters.find((s) => s.role.toLowerCase() === signer.role.toLowerCase()) ?? submission.submitters[index];
        return prisma.signatureSigner.update({
          where: { id: signer.id },
          data: {
            invitedAt: new Date(),
            docusealSubmitterId: sub ? String(sub.id) : null,
            docusealSlug: sub?.slug ?? null,
            docusealEmbedSrc: sub?.embed_src ?? null,
            signerType: signer.role,
          },
        });
      }),
    );

    return apiOk({ request: await inFlight(doc.id, originFrom(request)) });
  } catch (error) {
    return fromError(error);
  }
}
