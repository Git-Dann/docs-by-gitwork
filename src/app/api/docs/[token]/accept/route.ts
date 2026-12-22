/**
 * POST /api/docs/[token]/accept
 *
 * Public, token-gated. The in-page conversion event: a client accepts (or declines) the document
 * straight from /docs/[token]. Flips the document status to ACCEPTED / DECLINED, stamps the
 * timestamp (first action wins), records the actor's name/email/note on metadata.acceptance for
 * the audit trail, and fires the matching Slack alert. This is the signal win-rate is computed
 * from.
 *
 * Not for documents out for e-signature — those convert through /sign/[token]. This is the
 * lightweight "looks good, let's go" path for proposals shared as a web link.
 */

import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { notifyDocumentEvent } from "@/server/slack-notify";
import { dispatchNotification } from "@/server/notifications";
import { assertWorkspaceUsable } from "@/server/workspaces/gate";
import { assertWithinRateLimit, clientIpFrom } from "@/server/rate-limit";

const acceptSchema = z.object({
  action: z.enum(["accept", "decline"]),
  name: z.string().trim().max(120).optional(),
  email: z.string().trim().email().max(160).optional(),
  note: z.string().trim().max(2000).optional(),
});

interface RouteContext {
  params: Promise<{ token: string }>;
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const { token } = await context.params;
    if (!token || token.length < 16) return apiError("Bad token", 400);
    // §430: every click posted to Slack and the bell, with no limit.
    await assertWithinRateLimit({
      bucket: `doc-accept:${clientIpFrom(request.headers) ?? "unknown"}:${token.slice(0, 64)}`,
      max: 10,
      windowMs: 10 * 60_000,
    });

    const doc = await prisma.document.findFirst({
      where: { shareToken: token, isShared: true, archivedAt: null },
      select: {
        id: true,
        workspaceId: true,
        title: true,
        documentType: true,
        status: true,
        acceptedAt: true,
        declinedAt: true,
        metadata: true,
      },
    });
    if (!doc) return apiError("Not shared", 404);
    // §368/§430: a suspended business takes nothing in through a public link. "read", not
    // "write": a business that is only read-only for billing still lets its client act.
    await assertWorkspaceUsable(doc.workspaceId, { use: "read" });

    const payload = acceptSchema.parse(await request.json());
    const now = new Date();
    const isAccept = payload.action === "accept";

    // Changing one's mind is allowed (the latest decision stands), but the same decision again
    // changes nothing (§430): it rewrote the audit record and re-fired Slack and the bell.
    if (doc.status === (isAccept ? "ACCEPTED" : "DECLINED")) {
      return apiOk({ ok: true, status: doc.status, unchanged: true });
    }

    const metadata = {
      ...((doc.metadata as Record<string, unknown> | null) ?? {}),
      acceptance: {
        action: payload.action,
        name: payload.name ?? null,
        email: payload.email ?? null,
        note: payload.note ?? null,
        at: now.toISOString(),
      },
    };

    await prisma.document.update({
      where: { id: doc.id },
      data: {
        status: isAccept ? "ACCEPTED" : "DECLINED",
        // First action of each kind wins, so the audit timestamp is stable on re-clicks. The
        // other one is cleared: the latest decision stands, and a document accepted and then
        // declined must stop counting as won (Money reads acceptedAt).
        ...(isAccept
          ? { acceptedAt: doc.acceptedAt ?? now, declinedAt: null }
          : { declinedAt: doc.declinedAt ?? now, acceptedAt: null }),
        metadata: metadata as object,
      },
    });

    const who = payload.name || payload.email || "Client";
    void notifyDocumentEvent({
      workspaceId: doc.workspaceId,
      documentId: doc.id,
      documentTitle: doc.title,
      documentType: doc.documentType,
      kind: isAccept ? "DOC_ACCEPTED" : "DOC_DECLINED",
      detail: `${who} ${isAccept ? "accepted" : "declined"}${payload.note ? ` — “${payload.note.slice(0, 120)}”` : ""}`,
    });

    // In-app bell/push to the docs team (conversion is the win-rate signal).
    dispatchNotification({
      event: isAccept ? "docs.accepted" : "docs.declined",
      workspaceId: doc.workspaceId,
      target: { kind: "permission", permission: "docs.manage" },
      title: `${who} ${isAccept ? "accepted" : "declined"}: ${doc.title}`,
      body: payload.note ? payload.note.slice(0, 140) : null,
      actionUrl: `/app/docs/${doc.id}`,
      groupKey: `docs.${isAccept ? "accepted" : "declined"}:${doc.id}`,
    });

    return apiOk({ ok: true, status: isAccept ? "ACCEPTED" : "DECLINED" });
  } catch (error) {
    return fromError(error);
  }
}
