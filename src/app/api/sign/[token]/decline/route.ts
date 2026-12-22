/**
 * POST /api/sign/[token]/decline
 *
 * Public signer endpoint — signer formally declines to sign. Body: { reason?: string }.
 * Flips both the signer and the parent SignatureRequest to DECLINED.
 */

import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { clientIpFrom } from "@/server/rate-limit";
import { declineSignature, findSignerByToken } from "@/server/signatures";
import { assertWorkspaceUsable } from "@/server/workspaces/gate";
import { notifyDocumentEvent } from "@/server/slack-notify";

interface RouteContext {
  params: Promise<{ token: string }>;
}

const declineSchema = z.object({
  reason: z.string().max(1000).optional(),
});

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const { token } = await context.params;
    const body = declineSchema.parse(await request.json().catch(() => ({})));

    const found = await findSignerByToken(token);
    if (!found) return apiError("Unknown signing link.", 404);
    // §368/§430: a suspended business takes nothing in through a public link. "read", not
    // "write": a business that is only read-only for billing still lets its client act.
    await assertWorkspaceUsable(found.signer.request.workspaceId, { use: "read" });
    if (found.gate) return apiError("This signing link is no longer active.", 410);
    if (found.signer.status === "SIGNED") {
      return apiError("You have already signed. Contact Gitwork to amend.", 409);
    }

    // §430: the signature evidence records the address our proxy saw, not the leftmost
    // X-Forwarded-For hop, which is whatever the client claimed.
    const ip = clientIpFrom(request.headers) ?? undefined;
    const userAgent = request.headers.get("user-agent") || undefined;

    const updated = await declineSignature(found.signer.id, body.reason, { ip, userAgent });

    const doc = found.signer.request.document;
    void notifyDocumentEvent({
      workspaceId: doc.workspaceId,
      documentId: doc.id,
      documentTitle: doc.title,
      documentType: doc.documentType,
      kind: "DOC_DECLINED",
      detail: `${found.signer.name} declined${body.reason ? `: ${body.reason.slice(0, 200)}` : ""}`,
    });

    return apiOk({ request: updated });
  } catch (error) {
    return fromError(error);
  }
}
