import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordMessageActivity } from "@/server/support";
import { apiError, fromError } from "@/lib/api-response";
import { assertWorkspaceUsable } from "@/server/workspaces/gate";
import { assertWithinRateLimit, clientIpFrom } from "@/server/rate-limit";
import {
  isPlausibleWebhookToken,
  parseWebhookReceivedAt,
  webhookConversationExternalId,
  webhookMessageExternalId,
  webhookPayloadSchema,
  webhookTokenMatches,
  type WebhookPayload,
} from "@/server/support-webhook";

// Public endpoint — authenticated by the per-connection webhookToken in scraperConfig.
// No API_KEY header required; the token in the URL is the secret.

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;

  // §430: a token that can't be one is refused before any lookup, and every caller is held to a
  // per-IP rate, because the lookup below decrypts every encrypted WEBHOOK connection in every
  // business. The real fix is a hashed, indexed token column (needs a schema change).
  if (!isPlausibleWebhookToken(token)) return apiError("Invalid webhook token", 404);
  try {
    await assertWithinRateLimit({
      bucket: `support-webhook:${clientIpFrom(req.headers) ?? "unknown"}`,
      max: 120,
      windowMs: 60_000,
    });
  } catch (err) {
    return fromError(err);
  }

  // O(1) lookup by webhookToken stored inside scraperConfig JSON.
  // Handles both plaintext and enc:-prefixed tokens (enc: prefix is tried second).
  const plainConn = await prisma.accountConnection.findFirst({
    where: {
      source: "WEBHOOK",
      scraperConfig: { path: ["webhookToken"], equals: token },
    },
    include: { client: { select: { id: true, workspaceId: true } } },
  });

  // If no plaintext match, check encrypted tokens (enc: prefix).
  const { decryptScraperConfig } = await import("@/server/support");
  const conn = plainConn ?? await (async () => {
    const candidates = await prisma.accountConnection.findMany({
      where: { source: "WEBHOOK", scraperConfig: { path: ["webhookToken"], string_starts_with: "enc:" } },
      include: { client: { select: { id: true, workspaceId: true } } },
    });
    return candidates.find((c) => {
      const cfg = decryptScraperConfig(c.scraperConfig as Record<string, unknown> | null);
      return webhookTokenMatches(cfg?.webhookToken, token);
    }) ?? null;
  })();

  if (!conn) {
    return apiError("Invalid webhook token", 404);
  }

  // §368/§430: a suspended business takes no inbound messages. "read", not "write": one that is
  // only read-only for billing still receives its clients' messages.
  try {
    await assertWorkspaceUsable(conn.client.workspaceId, { use: "read" });
  } catch (err) {
    return fromError(err);
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return apiError("Invalid JSON body", 400);
  }
  // §430: checked and capped, not cast (subject/body length, at most 20 tags of 40 characters).
  const parsed = webhookPayloadSchema.safeParse(raw);
  if (!parsed.success) return apiError("Invalid webhook payload", 400, parsed.error.issues);
  const payload: WebhookPayload = parsed.data;

  const body = payload.body?.trim();
  if (!body) return apiError("body is required", 400);

  const now = new Date();
  const receivedAt = parseWebhookReceivedAt(payload.receivedAt, now);
  if (!receivedAt) return apiError("receivedAt must be an ISO 8601 date", 400);
  // §430: no externalId → derived from the message, not random, so a re-delivery joins the
  // conversation it already opened instead of starting another.
  const externalId =
    payload.externalId?.trim() ||
    webhookConversationExternalId({
      messageId: payload.messageId,
      customerLabel: payload.customerLabel,
      subject: payload.subject,
      body,
      receivedAt: payload.receivedAt,
    });
  const subject = payload.subject?.trim() || "Webhook message";
  const customerLabel = payload.customerLabel?.trim() || "anonymous";
  const tags = ["webhook", ...(payload.tags ?? [])];

  // Upsert conversation.
  let conv = await prisma.supportConversation.findFirst({
    where: {
      clientId: conn.client.id,
      source: "WEBHOOK",
      externalId,
      OR: [{ connectionId: conn.id }, { connectionId: null }],
    },
  });

  if (!conv) {
    conv = await prisma.supportConversation.create({
      data: {
        clientId: conn.client.id,
        connectionId: conn.id,
        source: "WEBHOOK",
        externalId,
        customerLabel,
        subject,
        preview: body.slice(0, 150),
        receivedAt,
        unread: true,
        tags,
      },
    });
  }

  if (conv.connectionId === null) {
    await prisma.supportConversation.update({
      where: { id: conv.id },
      data: { connectionId: conn.id },
    });
  }

  // Upsert message (idempotent on re-delivery).
  const msgExternalId = webhookMessageExternalId(externalId, {
    messageId: payload.messageId,
    body,
    // `now` is returned only when the sender gave no receivedAt (parseWebhookReceivedAt).
    receivedAt: receivedAt === now ? null : receivedAt,
  });
  const already = await prisma.supportMessage.findFirst({
    where: { conversationId: conv.id, externalId: msgExternalId },
    select: { id: true },
  });

  if (!already) {
    await prisma.supportMessage.create({
      data: {
        conversationId: conv.id,
        direction: "inbound",
        authorLabel: customerLabel,
        body: body.slice(0, 4000),
        externalId: msgExternalId,
        createdAt: receivedAt,
      },
    });

    /*
     * ⚠️ This used to set `unread: true` by hand and never call `recordMessageActivity`, so a
     * webhook conversation was born with all three activity stamps null. `deriveReplyState` reads
     * null `lastInboundAt` as `no_inbound` — "Sent by us" — so an inbound webhook message landed
     * in Care already looking answered and never appeared in the awaiting queue. It also raised
     * `unread` for ANY message including our own, which is the defect §42.2 removed everywhere
     * else. One writer for the stamps, on every ingest path (§42.2).
     */
    await prisma.supportConversation.update({
      where: { id: conv.id },
      data: { preview: body.slice(0, 150) },
    });

    await recordMessageActivity(conv.id, [{ direction: "inbound", createdAt: receivedAt }]);

    await prisma.accountConnection.update({
      where: { id: conn.id },
      data: { lastSyncedAt: now },
    });
  }

  return NextResponse.json({ ok: true, conversationId: conv.id });
}
