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
  input: { messageId?: unknown; body: string; receivedAt: Date },
): string {
  const raw = input.messageId;
  const own = typeof raw === "string" || typeof raw === "number" ? String(raw).trim().slice(0, 200) : "";
  if (own) return `${conversationExternalId}:msg:${own}`;
  const digest = createHash("sha256").update(`${input.receivedAt.toISOString()}\n${input.body}`).digest("hex").slice(0, 32);
  return `${conversationExternalId}:msg:${digest}`;
}

/** `receivedAt` from the body: absent → now; present but not a date → null (a 400, not a 500). */
export function parseWebhookReceivedAt(raw: unknown, now: Date): Date | null {
  if (raw === undefined || raw === null || raw === "") return now;
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}
