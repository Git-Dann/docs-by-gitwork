/**
 * Licence codes, pure (CLAUDE.md §422, docs/setup/licences.md). A licence code pays for a plan
 * without a card: sold outside Stripe (a marketplace, a deal), redeemed at sign-up or in
 * Settings → Billing. The server (src/server/billing/licences.ts) stores only the SHA-256 of a
 * code, so everything here works on the code's canonical text.
 *
 * Format: FNDY-XXXX-XXXX-XXXX, from an alphabet with no characters that read as others (no 0/O,
 * 1/I/L, and no U), so a code read aloud or typed from a receipt comes out right. Twelve random
 * characters from 30 is about 59 bits: with redemption rate-limited, guessing is not a strategy.
 */

import { toCsv } from "@/lib/payments-rules";

export const LICENCE_PREFIX = "FNDY";
export const LICENCE_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
const GROUPS = 3;
const GROUP_LENGTH = 4;
const BODY_LENGTH = GROUPS * GROUP_LENGTH;

/** At most this many codes in one batch. */
export const MAX_LICENCE_BATCH = 100;
export const MAX_LICENCE_MONTHS = 120;
export const MAX_LICENCE_REDEMPTIONS = 10_000;
export const LICENCE_NOTE_MAX = 300;

export class LicenceInputError extends Error {
  status = 400;
}

/**
 * Pure: a new code from random bytes. Bytes that would bias the alphabet (256 is not a multiple
 * of 30) are skipped, so `random` must yield more bytes than it is asked for; it is called again
 * until there are enough.
 */
export function generateLicenceCode(random: (n: number) => Uint8Array): string {
  const limit = 256 - (256 % LICENCE_ALPHABET.length);
  let body = "";
  while (body.length < BODY_LENGTH) {
    for (const byte of random(BODY_LENGTH * 2)) {
      if (byte >= limit) continue;
      body += LICENCE_ALPHABET[byte % LICENCE_ALPHABET.length];
      if (body.length === BODY_LENGTH) break;
    }
  }
  return formatLicenceBody(body);
}

function formatLicenceBody(body: string): string {
  const groups: string[] = [];
  for (let i = 0; i < BODY_LENGTH; i += GROUP_LENGTH) groups.push(body.slice(i, i + GROUP_LENGTH));
  return [LICENCE_PREFIX, ...groups].join("-");
}

/**
 * Pure: the canonical form of what someone typed, or null when it can't be a code. Case, spaces
 * and dashes don't matter, and the FNDY prefix may be left off.
 */
export function normaliseLicenceCode(input: string | null | undefined): string | null {
  let s = (input ?? "").toUpperCase().replace(/[\s-]+/g, "");
  if (s.startsWith(LICENCE_PREFIX) && s.length === LICENCE_PREFIX.length + BODY_LENGTH) s = s.slice(LICENCE_PREFIX.length);
  if (s.length !== BODY_LENGTH) return null;
  for (const ch of s) if (!LICENCE_ALPHABET.includes(ch)) return null;
  return formatLicenceBody(s);
}

/** Pure: the four characters a list shows to recognise a code, from its canonical form. */
export function licenceCodePrefix(code: string): string {
  return code.slice(LICENCE_PREFIX.length + 1, LICENCE_PREFIX.length + 1 + GROUP_LENGTH);
}

export interface LicenceState {
  archivedAt: Date | string | null;
  expiresAt: Date | string | null;
  redemptions: number;
  maxRedemptions: number;
}

function time(v: Date | string | null | undefined): number | null {
  if (!v) return null;
  const t = v instanceof Date ? v.getTime() : Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

/** What an unknown code is told. The same words whatever was typed, so a guess learns nothing. */
export const LICENCE_UNKNOWN = "That licence code isn't valid. Check it and try again.";

/**
 * Pure: why this code can't be redeemed now, or null when it can. `plan` is the code's plan, null
 * when it no longer exists.
 */
export function licenceRefusal(
  code: LicenceState | null,
  plan: { archivedAt: Date | string | null } | null,
  now: Date = new Date(),
): string | null {
  if (!code) return LICENCE_UNKNOWN;
  if (code.archivedAt) return "This licence code is no longer valid.";
  const expires = time(code.expiresAt);
  if (expires !== null && now.getTime() >= expires) return "This licence code has expired.";
  if (code.redemptions >= code.maxRedemptions) return "This licence code has already been used.";
  if (!plan || plan.archivedAt) return "This licence code is for a plan that is no longer offered. Contact Foundry support.";
  return null;
}

/** Pure: `from` plus whole calendar months, in UTC (31 Jan + 1 month is 28 or 29 Feb). */
export function addMonths(from: Date, months: number): Date {
  const d = new Date(from.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

/**
 * Pure: when a licence redeemed now runs until. Null: for good. A business already licensed until
 * a later date gets the new months on top of it, so redeeming a renewal early loses nothing.
 */
export function licensedUntilFor(
  months: number | null,
  now: Date,
  current: { status: string | null | undefined; licensedUntil: Date | string | null | undefined },
): Date | null {
  if (months === null) return null;
  const currentUntil = current.status === "LICENSED" ? time(current.licensedUntil) : null;
  const start = currentUntil !== null && currentUntil > now.getTime() ? new Date(currentUntil) : now;
  return addMonths(start, months);
}

export interface LicenceBatchInput {
  planId: string;
  seats?: number | null;
  months?: number | null;
  maxRedemptions?: number;
  expiresAt?: string | null;
  note?: string | null;
  count?: number;
}

export interface CheckedLicenceBatch {
  planId: string;
  seats: number | null;
  months: number | null;
  maxRedemptions: number;
  expiresAt: Date | null;
  note: string | null;
  count: number;
}

/** Pure: a checked batch of codes to make, or a LicenceInputError naming what to fix. */
export function planLicenceBatch(input: LicenceBatchInput, now: Date = new Date()): CheckedLicenceBatch {
  if (!input.planId) throw new LicenceInputError("Choose a plan.");
  const seats = input.seats ?? null;
  if (seats !== null && (!Number.isInteger(seats) || seats < 1 || seats > 10_000)) {
    throw new LicenceInputError("Seats is a whole number from 1, or blank for the plan's own limit.");
  }
  const months = input.months ?? null;
  if (months !== null && (!Number.isInteger(months) || months < 1 || months > MAX_LICENCE_MONTHS)) {
    throw new LicenceInputError(`Months is a whole number from 1 to ${MAX_LICENCE_MONTHS}, or blank for a licence that never ends.`);
  }
  const maxRedemptions = input.maxRedemptions ?? 1;
  if (!Number.isInteger(maxRedemptions) || maxRedemptions < 1 || maxRedemptions > MAX_LICENCE_REDEMPTIONS) {
    throw new LicenceInputError(`Uses per code is a whole number from 1 to ${MAX_LICENCE_REDEMPTIONS}.`);
  }
  let expiresAt: Date | null = null;
  if (input.expiresAt) {
    const t = Date.parse(input.expiresAt.length === 10 ? `${input.expiresAt}T23:59:59Z` : input.expiresAt);
    if (!Number.isFinite(t)) throw new LicenceInputError("Choose a date for the codes to stop working, or none.");
    if (t <= now.getTime()) throw new LicenceInputError("The codes would already have stopped working. Choose a later date.");
    expiresAt = new Date(t);
  }
  const note = (input.note ?? "").trim().replace(/\s+/g, " ") || null;
  if (note && note.length > LICENCE_NOTE_MAX) throw new LicenceInputError(`Keep the note under ${LICENCE_NOTE_MAX} characters.`);
  const count = input.count ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > MAX_LICENCE_BATCH) {
    throw new LicenceInputError(`Make 1 to ${MAX_LICENCE_BATCH} codes at a time.`);
  }
  return { planId: input.planId, seats, months, maxRedemptions, expiresAt, note, count };
}

/** Pure: a CSV of new codes, made once and never again (only their hashes are kept). */
export function licenceCodesCsv(
  codes: string[],
  batch: { planName: string; seats: number | null; months: number | null; expiresAt: Date | null; note: string | null },
): string {
  return toCsv(
    ["code", "plan", "seats", "length", "redeem by", "note"],
    codes.map((code) => [
      code,
      batch.planName,
      batch.seats === null ? "plan limit" : batch.seats,
      describeLicenceLength(batch.months),
      batch.expiresAt ? batch.expiresAt.toISOString().slice(0, 10) : "",
      batch.note ?? "",
    ]),
  );
}

/** Pure: how a licence's length reads ("12 months", "For good"). */
export function describeLicenceLength(months: number | null): string {
  if (months === null) return "For good";
  return months === 1 ? "1 month" : `${months} months`;
}
