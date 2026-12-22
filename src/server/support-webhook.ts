/**
 * Pure helpers for the Care inbound webhook, POST /api/support/webhook/[token] (§430). Here, not
 * in the route file, because a Next.js route may only export its handlers.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/**
 * Does this look like a webhook token at all (§430)? Care's connector makes them with
 * `crypto.randomUUID()`; anything outside 16–128 URL-safe characters is refused before the
 * route touches the database. Every lookup decrypts every encrypted WEBHOOK connection in
 * every business, so a random string must not get that far.
 */
export function isPlausibleWebhookToken(token: unknown): token is string {
  return typeof token === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(token);
}

/** Constant-time token comparison (§430): equal-length buffers, false on any mismatch. */
export function webhookTokenMatches(stored: unknown, given: string): boolean {
  if (typeof stored !== "string") return false;
  const a = Buffer.from(stored, "utf8");
  const b = Buffer.from(given, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * The body a webhook POST may carry (§430). It was cast, not checked: a 5MB subject or a
 * thousand tags went straight into the conversation row.
 */
export const webhookPayloadSchema = z.object({
  externalId: z.string().max(200).optional(),
  customerLabel: z.string().max(200).optional(),
  subject: z.string().max(500).optional(),
  body: z.string().max(50_000),
  receivedAt: z.union([z.string().max(64), z.number()]).optional(),
  messageId: z.union([z.string().max(200), z.number()]).optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
});
export type WebhookPayload = z.infer<typeof webhookPayloadSchema>;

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
