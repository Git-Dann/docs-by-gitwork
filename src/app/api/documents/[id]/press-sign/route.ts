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
 * The sending itself lives in `src/server/documents/press-sign.ts`, shared with the MCP (§345).
 */

import { NextRequest } from "next/server";
import { z } from "zod";

import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { originFrom } from "@/lib/request-origin";
import { canShareDocs, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { documentForViewerWhere } from "@/server/documents-scope";
import {
  PRESS_SIGN_SELECT,
  PressSignRefused,
  pressSignRoles,
  pressSignatureInFlight,
  sendPressForSignature,
  suggestedSigner,
} from "@/server/documents/press-sign";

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
  const doc = await prisma.document.findFirst({ where: await scope(id, user), select: PRESS_SIGN_SELECT });
  if (!doc) return { ok: false as const, response: apiError("Document not found", 404) };
  return { ok: true as const, user, doc };
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const loaded = await load(request, context, (id, user) => documentForViewerWhere(id, user));
    if (!loaded.ok) return loaded.response;
    const { user, doc } = loaded;
    const roles = pressSignRoles(doc);
    return apiOk({
      roles: roles.map((role) => ({ role, ...suggestedSigner(doc, user, role) })),
      request: await pressSignatureInFlight(doc.id, originFrom(request)),
    });
  } catch (error) {
    if (error instanceof PressSignRefused) return apiError(error.message, error.status);
    return fromError(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const loaded = await load(request, context, (id, user) => documentForViewerWhere(id, user));
    if (!loaded.ok) return loaded.response;
    const { user, doc } = loaded;
    // Refusals about the document come before the body is read, as they always have.
    const roles = pressSignRoles(doc);
    if (doc.archivedAt) return apiError("An archived document can't be sent.", 409);
    if (!doc.pressDoc || !roles.length) return apiError("Add a signature first: Insert → Signature, then save, then send.", 400);
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return apiError("Each signer needs a role, a name and a valid email.", 400);
    return apiOk({
      request: await sendPressForSignature({ doc, senderId: user.id, signers: parsed.data.signers, origin: originFrom(request) }),
    });
  } catch (error) {
    if (error instanceof PressSignRefused) return apiError(error.message, error.status);
    return fromError(error);
  }
}
