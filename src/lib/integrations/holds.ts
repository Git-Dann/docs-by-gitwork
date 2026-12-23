/**
 * What two-way sync has decided NOT to send, per field of a linked card (CLAUDE.md §447). Pure.
 *
 * A card and its item can differ for good reasons: they differed when they were linked, the tool
 * has no such status, or it refused the change. Each is remembered as the Foundry value at the
 * time. While the card still has that value nothing is sent; the moment somebody edits the field
 * it's a new change, and goes. `why` is set when a person ought to know.
 */

import type { FieldMap, FieldValue } from "@/lib/integrations/three-way";

export interface Hold {
  value: FieldValue;
  why?: string;
  // It WAS sent; the tool just says it differently (it has no "In review", or tidied the text).
  sent?: true;
  // Somebody did ask for it; the tool has no such release yet. It goes once there is one.
  later?: true;
  // The tool has nowhere to put it, so what it seems to say about it doesn't replace ours.
  own?: true;
}
export type Holds = Record<string, Hold>;

const same = (a: FieldValue | undefined, b: FieldValue | undefined) => (a ?? null) === (b ?? null);

export function parseHolds(raw: unknown): Holds {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Holds = {};
  for (const [field, h] of Object.entries(raw as Record<string, unknown>)) {
    if (!h || typeof h !== "object" || !("value" in h)) continue;
    const { value, why, sent, later, own } = h as { value: unknown; why?: unknown; sent?: unknown; later?: unknown; own?: unknown };
    if (value !== null && !["string", "number", "boolean"].includes(typeof value)) continue;
    out[field] = { value: value as FieldValue, ...(typeof why === "string" ? { why } : {}), ...(sent === true ? { sent: true as const } : {}), ...(later === true ? { later: true as const } : {}), ...(own === true ? { own: true as const } : {}) };
  }
  return out;
}

export function isHeld(holds: Holds, field: string, local: FieldMap): boolean {
  return Object.hasOwn(holds, field) && same(holds[field].value, local[field]);
}

/** Hold every field where the two differ now, so only edits made from here on are sent. */
export function holdDifferences(local: FieldMap, external: FieldMap): Holds {
  const out: Holds = {};
  for (const f of Object.keys(external)) if (!same(local[f], external[f])) out[f] = { value: local[f] ?? null };
  return out;
}

/** The holds still in force: not for a field that now agrees, or has been edited since. */
export function currentHolds(holds: Holds, local: FieldMap, external: FieldMap): Holds {
  return Object.fromEntries(Object.entries(holds).filter(([f]) => isHeld(holds, f, local) && !same(local[f], external[f])));
}

/** What Foundry has changed since the two agreed, and hasn't been told to keep to itself. */
export function toSend(base: FieldMap, local: FieldMap, holds: Holds): FieldMap {
  return Object.fromEntries(Object.keys(base).flatMap((f) => (same(local[f], base[f]) || isHeld(holds, f, local) ? [] : [[f, local[f] ?? null]])));
}

export const isStuck = (holds: Holds): boolean => Object.values(holds).some((h) => h.why !== undefined);
