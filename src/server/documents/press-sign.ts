/**
 * Sending a Press document for signature through DocuSeal (§344), shared by the route and the MCP
 * tools (§345). The caller finds the document under its own scope and checks `docs.share`; this
 * reads which roles the saved file asks for and does the sending.
 */

import { publicLinkUrl } from "@/lib/public-links";
import { loadPublicHost } from "@/server/public-links";
import { strFromU8, unzipSync } from "fflate";
import { prisma } from "@/lib/prisma";
import { docxText, rolesInText, PRESS_SIGN_ROLES } from "@/lib/press-signature";
import { archiveDocuSealSubmission, createDocuSealDocxSubmission } from "@/server/docuseal";
import { createSignatureRequest } from "@/server/signatures";

/** A refusal with the status the route answers with. */
export class PressSignRefused extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export const PRESS_SIGN_SELECT = {
  id: true,
  title: true,
  workspaceId: true,
  documentType: true,
  archivedAt: true,
  pressDoc: true,
  client: { select: { name: true, primaryContactName: true, primaryContactEmail: true } },
} as const;

export interface PressSignDoc {
  id: string;
  title: string;
  workspaceId: string;
  documentType: string;
  archivedAt: Date | null;
  pressDoc: Uint8Array | null;
  client: { name: string; primaryContactName: string | null; primaryContactEmail: string | null } | null;
}

export interface PressSigner {
  role: string;
  name: string;
  email: string;
}

/** The signing roles the saved file asks for, in order. Throws on a file that isn't a .docx. */
export function pressSignRoles(doc: PressSignDoc): string[] {
  if (doc.documentType !== "PRESS") throw new PressSignRefused("Only a Press document is sent from here.", 400);
  if (!doc.pressDoc) return [];
  try {
    const xml = unzipSync(new Uint8Array(doc.pressDoc))["word/document.xml"];
    return xml ? rolesInText(docxText(strFromU8(xml))) : [];
  } catch {
    throw new PressSignRefused("The saved file couldn't be read as a .docx.", 422);
  }
}

/** Who to suggest for a role: the client's main contact for Client, the sender for Company. */
export function suggestedSigner(doc: PressSignDoc, sender: { name: string | null; email: string }, role: string) {
  if (role.toLowerCase() === PRESS_SIGN_ROLES.client.toLowerCase())
    return { name: doc.client?.primaryContactName ?? "", email: doc.client?.primaryContactEmail ?? "" };
  if (role.toLowerCase() === PRESS_SIGN_ROLES.company.toLowerCase()) return { name: sender.name ?? "", email: sender.email };
  return { name: "", email: "" };
}

/** The latest request out for signature, signed or declined, with a /sign link per signer. */
export async function pressSignatureInFlight(documentId: string, origin: string) {
  const req = await prisma.signatureRequest.findFirst({
    where: { documentId, status: { in: ["SENT", "COMPLETED", "DECLINED"] } },
    orderBy: { createdAt: "desc" },
    include: { signers: { orderBy: { signingOrder: "asc" } } },
  });
  if (!req) return null;
  // On the business's own domain once verified (§423); otherwise `origin`, as before.
  const host = await loadPublicHost(req.workspaceId);
  return {
    id: req.id,
    status: req.status,
    sentAt: req.sentAt,
    signers: req.signers.map((s) => ({
      role: s.role,
      name: s.name,
      email: s.email,
      status: s.status,
      signUrl: publicLinkUrl("sign", s.accessToken, { appOrigin: origin, host }),
    })),
  };
}

/**
 * Send the saved file to DocuSeal with one signer per role it asks for. Sending again revokes the
 * request in flight; a document that has been fully signed is never resent.
 */
export async function sendPressForSignature(input: { doc: PressSignDoc; senderId: string; signers: PressSigner[]; origin: string }) {
  const { doc } = input;
  const roles = pressSignRoles(doc);
  if (doc.archivedAt) throw new PressSignRefused("An archived document can't be sent.", 409);
  if (!doc.pressDoc || !roles.length)
    throw new PressSignRefused("Add a signature first: Insert → Signature, then save, then send.", 400);

  const byRole = new Map(input.signers.map((s) => [s.role.toLowerCase(), s]));
  const missing = roles.filter((r) => !byRole.has(r.toLowerCase()));
  if (missing.length) throw new PressSignRefused(`Who signs as ${missing.join(", ")}?`, 400);
  // Only the roles the document asks for: a signer with no field to sign would never finish.
  const signers = roles.map((role) => ({ ...byRole.get(role.toLowerCase())!, role }));

  const completed = await prisma.signatureRequest.findFirst({ where: { documentId: doc.id, status: "COMPLETED" }, select: { id: true } });
  if (completed) throw new PressSignRefused("This document has been signed. Duplicate it to send an amended version.", 409);

  const submission = await createDocuSealDocxSubmission({
    title: doc.title,
    docxBase64: Buffer.from(doc.pressDoc).toString("base64"),
    submitters: signers,
  });

  // One request at a time: what was out for signature before is withdrawn, in DocuSeal too.
  const replaced = await prisma.signatureRequest.findMany({
    where: { documentId: doc.id, status: { in: ["DRAFT", "SENT"] }, docusealSubmissionId: { not: null } },
    select: { docusealSubmissionId: true },
  });
  await prisma.signatureRequest.updateMany({
    where: { documentId: doc.id, status: { in: ["DRAFT", "SENT"] } },
    data: { status: "REVOKED" },
  });
  await Promise.all(replaced.map((r) => archiveDocuSealSubmission(r.docusealSubmissionId!)));
  const created = await createSignatureRequest({
    documentId: doc.id,
    workspaceId: doc.workspaceId,
    createdById: input.senderId,
    signers: signers.map((s) => ({
      name: s.name,
      email: s.email,
      role: s.role,
      organization: s.role === PRESS_SIGN_ROLES.client ? (doc.client?.name ?? undefined) : undefined,
    })),
  });
  await prisma.signatureRequest.update({
    where: { id: created.id },
    data: { status: "SENT", sentAt: new Date(), docusealSubmissionId: String(submission.id) },
  });
  await Promise.all(
    created.signers.map((signer, index) => {
      const sub = submission.submitters.find((s) => s.role.toLowerCase() === signer.role.toLowerCase()) ?? submission.submitters[index];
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
  return pressSignatureInFlight(doc.id, input.origin);
}
