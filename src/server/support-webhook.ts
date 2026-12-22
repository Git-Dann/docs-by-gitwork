/**
 * Pure helpers for the Care inbound webhook, POST /api/support/webhook/[token] (§430). Here, not
 * in the route file, because a Next.js route may only export its handlers.
 */

import { createHash } from "node:crypto";

/**
 * The externalId a webhook message is stored under (§430). It used to be `${externalId}:msg`
 * for every message, so the second message on a conversation was taken for a re-delivery of the
 * first and dropped. A re-delivery of the same message still lands on the same id.
 */
export function webhookMessageExternalId(
  conversationExternalId: string,
  input: { messageId?: unknown; body: string; receivedAt: Date | null },
): string {
  const raw = input.messageId;
  const own = typeof raw === "string" || typeof raw === "number" ? String(raw).trim().slice(0, 200) : "";
  if (own) return `${conversationExternalId}:msg:${own}`;
  // §430: null when the sender gave no receivedAt. Hashing the time of arrival instead made a
  // re-delivery a different message.
  const when = input.receivedAt ? input.receivedAt.toISOString() : "";
  const digest = createHash("sha256").update(`${when}\n${input.body}`).digest("hex").slice(0, 32);
  return `${conversationExternalId}:msg:${digest}`;
}

/**
 * The conversation id for a webhook POST that didn't send an `externalId` (§430). It was random,
 * so a re-delivery of the same message opened a second conversation. Now derived from the
 * message itself: its own `messageId` when it has one, else a hash of who sent what (and when,
 * if the sender said). A re-delivery lands on the same conversation; different content doesn't.
 */
export function webhookConversationExternalId(input: {
  messageId?: unknown;
  customerLabel?: unknown;
  subject?: unknown;
  body: string;
  receivedAt?: unknown;
}): string {
  const raw = input.messageId;
  const own = typeof raw === "string" || typeof raw === "number" ? String(raw).trim().slice(0, 200) : "";
  if (own) return `webhook:${own}`;
  const part = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
  const digest = createHash("sha256")
    .update([part(input.customerLabel), part(input.subject), part(input.receivedAt), input.body].join("\n"))
    .digest("hex")
    .slice(0, 32);
  return `webhook:${digest}`;
}

/** `receivedAt` from the body: absent → now; present but not a date → null (a 400, not a 500). */
export function parseWebhookReceivedAt(raw: unknown, now: Date): Date | null {
  if (raw === undefined || raw === null || raw === "") return now;
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}
