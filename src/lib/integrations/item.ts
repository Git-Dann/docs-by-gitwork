/**
 * One work item from any outside tool, in the shape the sync engine works on (CLAUDE.md §445).
 * Pure. Every value comes from someone else's system, so the readers here take unknown and cap it.
 */

import type { ItemPeople } from "@/lib/integrations/people";
import type { FieldMap } from "@/lib/integrations/three-way";

export type FoundryTaskStatus = "BACKLOG" | "TODO" | "DOING" | "IN_REVIEW" | "UI_DONE" | "DONE";
export type FoundryTaskPriority = "LOW" | "MEDIUM" | "HIGH";

export const ITEM_TITLE_MAX = 500;
export const ITEM_DESCRIPTION_MAX = 50_000;

export interface ExternalItem {
  /** Stable in the tool, whatever happens to its key or title. */
  id: string;
  /** What people call it: "ABC-123", "#42". */
  key: string;
  url: string | null;
  /** When it last changed there; null when the tool doesn't say. */
  updatedAt: Date | null;
  fields: FieldMap;
  /** The item this one is a sub-task of, by the tool's own id. */
  parentId: string | null;
  /** The release it ships in there, by the tool's id for it; null for none. Left out when the tool has no such thing. */
  releaseId?: string | null;
  /** Its release's name, from a tool that can't list its releases: one is made from the name. */
  releaseName?: string | null;
  /** The bigger piece of work it is part of (an epic), by that item's id. Left out as above. */
  epicId?: string | null;
  /** It IS one of those: it becomes a product card, and its items the work that delivers it. */
  isEpic?: boolean;
  /** Who's on it there (§484). Left out as above. */
  people?: ItemPeople;
  /** Archived or closed off there: never makes a new card, but a linked card still follows it. */
  archived: boolean;
  /** Ticked off as done there, whichever list or status it is under. */
  finished?: boolean;
  /** Shown on the card, never synced back. */
  meta: Record<string, string | null>;
}

export function asObject(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

export function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

/** An own property, so "constructor" from a feed never reaches a built-in. */
export function prop(o: unknown, key: string): unknown {
  const obj = asObject(o);
  return obj && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

/** Trimmed text, or null. Numbers become text (a feed's ids are often numbers). */
export function text(v: unknown, max = 1000): string | null {
  const s = typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : null;
  const t = s?.trim();
  return t ? t.slice(0, max) : null;
}

export function httpUrl(v: unknown): string | null {
  const s = text(v, 2000);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** A moment from ISO text or epoch milliseconds (a number, or digits in text). */
export function moment(v: unknown): Date | null {
  const raw = typeof v === "string" && /^\d{12,14}$/.test(v.trim()) ? Number(v) : v;
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  if (typeof raw === "string" && !raw.trim()) return null;
  const d = new Date(raw);
  const y = d.getTime();
  return Number.isNaN(y) || y < 0 || d.getUTCFullYear() > 2200 ? null : d;
}

/**
 * A calendar day as YYYY-MM-DD. Takes ISO dates and times, epoch milliseconds, and the day-first
 * form a UK sheet exports (24/12/2026). An impossible date is null, never the nearest real one.
 */
export function day(v: unknown): string | null {
  const s = text(v, 40);
  if (!s) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(s);
  const uk = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(s);
  const parts = iso ? [iso[1], iso[2], iso[3]] : uk ? [uk[3], uk[2].padStart(2, "0"), uk[1].padStart(2, "0")] : null;
  if (parts) {
    const out = parts.join("-");
    const d = new Date(`${out}T00:00:00.000Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === out ? out : null;
  }
  return /^\d{12,14}$/.test(s) ? (moment(s)?.toISOString().slice(0, 10) ?? null) : null;
}

const REVIEW_WORDS = /\b(review|qa|testing|test|verify|verification|uat|staging)\b/;
const DONE_WORDS = /\b(done|complete|completed|closed|finished|shipped|released|live|resolved|cancell?ed|won ?t do|merged|deployed)\b/;
const DOING_WORDS = /\b(doing|working on|progress|started|active|building|development|developing|wip|ongoing|underway)\b/;
const BACKLOG_WORDS = /\b(backlog|icebox|ideas?|someday|later|triage|parked)\b/;

/**
 * A Foundry status from the name of a status, list or column, for tools that don't say what kind
 * it is. "Not started" and "to do" win over the words inside them. Unknown is To do: visible, and
 * claims nothing.
 */
export function statusFromName(name: unknown): FoundryTaskStatus {
  return statusGuess(name) ?? "TODO";
}

/** The same, but null when nothing in the name says. */
export function statusGuess(name: unknown): FoundryTaskStatus | null {
  const s = (text(name, 200) ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (!s || /\b(not started|not done|to ?do|todo|unstarted|incomplete|not complete|open|new|next|ready|planned)\b/.test(s)) {
    return REVIEW_WORDS.test(s) ? "IN_REVIEW" : "TODO";
  }
  if (DONE_WORDS.test(s)) return "DONE";
  if (REVIEW_WORDS.test(s)) return "IN_REVIEW";
  if (DOING_WORDS.test(s)) return "DOING";
  if (BACKLOG_WORDS.test(s)) return "BACKLOG";
  return null;
}

export function priorityFromName(name: unknown): FoundryTaskPriority {
  const s = (text(name, 100) ?? "").toLowerCase();
  if (/\b(urgent|critical|blocker|highest|high|p0|p1)\b/.test(s)) return "HIGH";
  if (/\b(low|lowest|minor|trivial|p3|p4)\b/.test(s)) return "LOW";
  return "MEDIUM";
}

/** The synced fields, capped, in the one shape the three-way compare uses. */
export function itemFields(input: {
  title: unknown;
  /** Used when there is no title at all. */
  fallbackTitle: string;
  description: unknown;
  status: FoundryTaskStatus;
  priority: FoundryTaskPriority;
  dueDate: unknown;
}): FieldMap {
  return {
    title: text(input.title, ITEM_TITLE_MAX) ?? input.fallbackTitle.slice(0, ITEM_TITLE_MAX),
    description: text(input.description, ITEM_DESCRIPTION_MAX),
    status: input.status,
    priority: input.priority,
    dueDate: day(input.dueDate),
  };
}
