/**
 * Foundry for Mac's to-do list is My work (§370). The Mac app reads and writes its to-dos through
 * the Commitments routes (`/api/backstage/commitments`, docs/commitments.md), and that contract
 * stays as it was: same routes, same fields, same response shapes. Under it, every to-do is a
 * `MyWorkItem`, so one added on the Mac lands in My work and the web has one list.
 *
 * This file is the translation, and it's pure so every rule is tested:
 *
 *   Commitment field      My work
 *   ────────────────      ───────
 *   title, notes          title, note
 *   listId, orderKey      listId (a MyWorkList), orderKey
 *   state                 status: open → TODO/DOING, done → DONE, dismissed → DONE + extras.dismissed
 *   doneAt                completedAt (done only)
 *   dueAt                 dueDate, its UTC day (as Commitments and §365 count days); the exact time
 *                         is kept in extras until the web changes the day or time
 *   recurrence            extras.recurrence, and `repeat` when the rule is one My work has
 *                         (daily · weekdays · weekly · monthly) and there's a day
 *   everything else       extras: tags, priority, startAt, evening, someday, remindAt, checklist,
 *                         counterpart, snoozedUntil, and an accepted suggestion's source, quote,
 *                         evidence and reason
 *
 * A to-do made on the web has no extras and reads as a plain manual one.
 */

import {
  applyWhen,
  clipText,
  isPriority,
  isValidRecurrence,
  nextOccurrenceFields,
  normaliseChecklist,
  normaliseTags,
  readChecklist,
  RECURRENCE_ERROR,
  TITLE_MAX,
  transition,
  COMMITMENT_SOURCES,
  type ChecklistItem,
  type CommitmentPriority,
  type CommitmentSource,
  type CommitmentState,
} from "@/lib/commitments";
import { isRepeat, type Repeat } from "@/lib/my-work/repeat";
import type { CommitmentDTO, CommitmentListDTO } from "@/types/commitments";

/** What My work keeps for the Mac on `MyWorkItem.extras`. Defaults are left out. */
export interface MacExtras {
  source?: CommitmentSource;
  counterpart?: string;
  quote?: string;
  evidenceLabel?: string;
  evidenceUrl?: string;
  evidenceAt?: string;
  reason?: string;
  snoozedUntil?: string;
  dismissed?: true;
  tags?: string[];
  priority?: number;
  startAt?: string;
  evening?: true;
  someday?: true;
  remindAt?: string;
  recurrence?: string;
  checklist?: ChecklistItem[];
  /** The exact time the Mac gave, while `dueDate` is still its day. */
  dueAt?: string;
}

export interface MacListExtras {
  color?: string;
  symbol?: string;
  area?: string;
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
const iso = (v: unknown): string | undefined => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : undefined);

/** Reads stored extras defensively: anything malformed is dropped, never thrown. */
export function readExtras(stored: unknown): MacExtras {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
  const s = stored as Record<string, unknown>;
  const out: MacExtras = {};
  if ((COMMITMENT_SOURCES as readonly unknown[]).includes(s.source)) out.source = s.source as CommitmentSource;
  for (const k of ["counterpart", "quote", "evidenceLabel", "evidenceUrl", "reason", "recurrence"] as const) {
    const v = str(s[k]);
    if (v) out[k] = v;
  }
  for (const k of ["evidenceAt", "snoozedUntil", "startAt", "remindAt", "dueAt"] as const) {
    const v = iso(s[k]);
    if (v) out[k] = v;
  }
  if (s.dismissed === true) out.dismissed = true;
  if (s.evening === true) out.evening = true;
  if (s.someday === true) out.someday = true;
  if (Array.isArray(s.tags)) {
    const tags = s.tags.filter((t): t is string => typeof t === "string" && t.length > 0);
    if (tags.length) out.tags = tags;
  }
  if (isPriority(s.priority) && s.priority > 0) out.priority = s.priority;
  const checklist = readChecklist(s.checklist);
  if (checklist.length) out.checklist = checklist;
  return out;
}

/** Extras with the defaults taken out, or null when nothing is left. */
export function compactExtras(x: MacExtras): MacExtras | null {
  const out: MacExtras = {};
  for (const [k, v] of Object.entries(x) as Array<[keyof MacExtras, unknown]>) {
    if (v === undefined || v === null || v === false || v === "" || v === 0) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    (out as Record<string, unknown>)[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

export function readListExtras(stored: unknown): MacListExtras {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
  const s = stored as Record<string, unknown>;
  const out: MacListExtras = {};
  for (const k of ["color", "symbol", "area"] as const) {
    const v = str(s[k]);
    if (v) out[k] = v;
  }
  return out;
}

// ── Repeat ───────────────────────────────────────────────────────────────────

const RULE_TO_REPEAT: Record<string, Repeat> = { daily: "DAILY", weekdays: "WEEKDAYS", weekly: "WEEKLY", monthly: "MONTHLY" };

/** My work's repeat for a Commitments rule, when it has one (and only with a day to repeat from). */
export function repeatForRule(rule: string | null | undefined, dueDate: string | null): Repeat | null {
  return rule && dueDate ? (RULE_TO_REPEAT[rule] ?? null) : null;
}

export function ruleForRepeat(repeat: string | null | undefined): string | null {
  return isRepeat(repeat) ? repeat.toLowerCase() : null;
}

// ── Reading: a My work row as the Mac sees it ────────────────────────────────

export interface MacItemRow {
  id: string;
  title: string;
  note: string | null;
  listId: string | null;
  dueDate: string | null;
  dueTime: string | null;
  repeat: string | null;
  status: string;
  orderKey: number;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  extras: unknown;
}

/** The UTC day of an instant, the way Commitments has always counted due days. */
export const utcDay = (d: Date): string => d.toISOString().slice(0, 10);

/** The Mac's due time: the exact one it gave while the day is unchanged, else the day itself. */
export function dueAtFor(dueDate: string | null, dueTime: string | null, exact: string | undefined): string | null {
  if (!dueDate) return null;
  if (exact && utcDay(new Date(exact)) === dueDate) return new Date(exact).toISOString();
  return `${dueDate}T${dueTime ?? "00:00"}:00.000Z`;
}

export function macStateOf(status: string, x: MacExtras): CommitmentState {
  if (status !== "DONE") return "open";
  return x.dismissed ? "dismissed" : "done";
}

export function toCommitmentDTO(row: MacItemRow): CommitmentDTO {
  const x = readExtras(row.extras);
  const state = macStateOf(row.status, x);
  return {
    id: row.id,
    title: row.title,
    notes: row.note,
    dueAt: dueAtFor(row.dueDate, row.dueTime, x.dueAt),
    state,
    source: x.source ?? "manual",
    counterpart: x.counterpart ?? null,
    quote: x.quote ?? null,
    evidenceLabel: x.evidenceLabel ?? null,
    evidenceUrl: x.evidenceUrl ?? null,
    evidenceAt: x.evidenceAt ?? null,
    reason: x.reason ?? null,
    snoozedUntil: state === "open" ? (x.snoozedUntil ?? null) : null,
    doneAt: state === "done" && row.completedAt ? row.completedAt.toISOString() : null,
    listId: row.listId,
    tags: x.tags ?? [],
    priority: (x.priority ?? 0) as CommitmentPriority,
    startAt: x.startAt ?? null,
    evening: Boolean(x.evening),
    someday: Boolean(x.someday),
    remindAt: x.remindAt ?? null,
    recurrence: x.recurrence ?? ruleForRepeat(row.dueDate ? row.repeat : null),
    checklist: x.checklist ?? [],
    orderKey: row.orderKey,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toCommitmentListDTO(row: { id: string; name: string; orderKey: number; createdAt: Date; updatedAt: Date; extras: unknown }): CommitmentListDTO {
  const x = readListExtras(row.extras);
  return {
    id: row.id,
    name: row.name,
    color: x.color ?? null,
    symbol: x.symbol ?? null,
    area: x.area ?? null,
    orderKey: row.orderKey,
    archived: false,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// ── Writing: what the Mac sends, as a My work row ────────────────────────────

/** The fields `POST` and `PATCH /api/backstage/commitments` take (docs/commitments.md). */
export interface MacTodoInput {
  title?: string;
  notes?: string | null;
  dueAt?: string | null;
  counterpart?: string | null;
  state?: CommitmentState;
  snoozedUntil?: string | null;
  listId?: string | null;
  tags?: string[] | null;
  priority?: number;
  startAt?: string | null;
  evening?: boolean;
  someday?: boolean;
  remindAt?: string | null;
  recurrence?: string | null;
  checklist?: Array<{ id?: string | null; text: string; done?: boolean }> | null;
  orderKey?: number;
}

/** The row's columns a write sets. Only what changed. */
export interface MacColumns {
  title?: string;
  note?: string | null;
  listId?: string | null;
  dueDate?: string | null;
  dueTime?: string | null;
  repeat?: Repeat | null;
  status?: "TODO" | "DONE";
  completedAt?: Date | null;
  orderKey?: number;
}

export interface MacPlan {
  columns: MacColumns;
  extras: MacExtras | null;
  /** When this write completes a repeating to-do: the next one to add. */
  next: { columns: Required<Pick<MacColumns, "title" | "note" | "listId" | "dueDate" | "repeat" | "orderKey">>; extras: MacExtras | null } | null;
}

type Result<T> = { value: T } | { error: string };

function parseDate(input: string | null | undefined): Result<Date | null> {
  if (input == null || input === "") return { value: null };
  const d = new Date(input);
  return Number.isNaN(d.getTime()) ? { error: "That date isn't valid." } : { value: d };
}

/** The current row as the planner needs it. A new to-do starts from `EMPTY_ROW`. */
export interface PlanFrom {
  title: string;
  note: string | null;
  listId: string | null;
  dueDate: string | null;
  dueTime: string | null;
  repeat: string | null;
  status: string;
  orderKey: number;
  completedAt: Date | null;
  extras: unknown;
}

export const EMPTY_ROW: PlanFrom = {
  title: "",
  note: null,
  listId: null,
  dueDate: null,
  dueTime: null,
  repeat: null,
  status: "TODO",
  orderKey: 0,
  completedAt: null,
  extras: null,
};

/**
 * Plans a create (from `EMPTY_ROW`) or a PATCH, with the same rules the Commitments routes
 * always had: a title is needed and clipped to 140; tags, priority, repeat rule and checklist are
 * validated; someday and a start date exclude each other; nothing goes back to "suggested"; and
 * completing a repeating to-do adds the next one, with its dates moved on and its checklist
 * unticked, while this one stops repeating so reopening it can't make a second.
 */
export function planMacWrite(from: PlanFrom, input: MacTodoInput, opts: { create: boolean; now: Date; newId: () => string }): Result<MacPlan> {
  const x = readExtras(from.extras);
  const columns: MacColumns = {};

  if (input.title !== undefined || opts.create) {
    const title = clipText(input.title ?? "", TITLE_MAX);
    if (!title) return { error: "A commitment needs a title." };
    columns.title = title;
  }
  if (input.notes !== undefined) columns.note = input.notes?.trim() || null;
  if (input.counterpart !== undefined) {
    const c = input.counterpart?.trim() ? clipText(input.counterpart, 80) : "";
    if (c) x.counterpart = c;
    else delete x.counterpart;
  }
  if (input.listId !== undefined) columns.listId = input.listId || null;
  if (input.tags !== undefined) {
    const tags = normaliseTags(input.tags ?? []);
    if ("error" in tags) return tags;
    x.tags = tags.value;
  }
  if (input.priority !== undefined) {
    if (!isPriority(input.priority)) return { error: "Priority is 0 (none) to 3 (high)." };
    x.priority = input.priority;
  }
  if (input.checklist !== undefined) {
    if (input.checklist) {
      const list = normaliseChecklist(input.checklist, opts.newId);
      if ("error" in list) return list;
      x.checklist = list.value;
    } else delete x.checklist;
  }
  if (input.remindAt !== undefined) {
    const r = parseDate(input.remindAt);
    if ("error" in r) return r;
    x.remindAt = r.value?.toISOString();
  }
  if (input.orderKey !== undefined) {
    if (!Number.isFinite(input.orderKey)) return { error: "That order isn't a valid number." };
    columns.orderKey = input.orderKey;
  }
  if (input.startAt !== undefined || input.evening !== undefined || input.someday !== undefined) {
    const start = input.startAt === undefined ? undefined : parseDate(input.startAt);
    if (start && "error" in start) return start;
    const when = applyWhen(
      { startAt: x.startAt ? new Date(x.startAt) : null, evening: Boolean(x.evening), someday: Boolean(x.someday) },
      { startAt: start ? start.value : undefined, evening: input.evening, someday: input.someday },
    );
    if ("error" in when) return when;
    x.startAt = when.value.startAt?.toISOString();
    x.evening = when.value.evening ? true : undefined;
    x.someday = when.value.someday ? true : undefined;
  }

  // The day and the exact time it's due.
  let dueDate = from.dueDate;
  if (input.dueAt !== undefined) {
    const due = parseDate(input.dueAt);
    if ("error" in due) return due;
    dueDate = due.value ? utcDay(due.value) : null;
    x.dueAt = due.value?.toISOString();
    columns.dueDate = dueDate;
    columns.dueTime = null;
  }

  // The repeat rule, and My work's own repeat when it has one like it.
  let rule = x.recurrence ?? ruleForRepeat(from.dueDate ? from.repeat : null);
  if (input.recurrence !== undefined) {
    rule = input.recurrence?.trim() || null;
    if (rule && !isValidRecurrence(rule)) return { error: RECURRENCE_ERROR };
  }
  x.recurrence = rule ?? undefined;
  if (input.recurrence !== undefined || input.dueAt !== undefined) columns.repeat = repeatForRule(rule, dueDate);

  // State.
  const before = macStateOf(from.status, readExtras(from.extras));
  let snoozed = x.snoozedUntil ? new Date(x.snoozedUntil) : null;
  if (input.snoozedUntil !== undefined) {
    const s = parseDate(input.snoozedUntil);
    if ("error" in s) return s;
    snoozed = s.value;
  }
  let after = before;
  if (input.state !== undefined) {
    const t = transition({ state: before, doneAt: from.completedAt, snoozedUntil: snoozed }, input.state, opts.now);
    if ("error" in t) return t;
    after = t.state;
    snoozed = t.snoozedUntil;
    if (after !== before) {
      columns.status = after === "open" ? "TODO" : "DONE";
      columns.completedAt = after === "done" ? opts.now : after === "dismissed" ? (from.completedAt ?? opts.now) : null;
    }
  }
  x.snoozedUntil = after === "open" ? snoozed?.toISOString() : undefined;
  x.dismissed = after === "dismissed" ? true : undefined;

  // Completing a repeating one: the next one, and this one stops repeating.
  let next: MacPlan["next"] = null;
  if (after === "done" && before !== "done" && rule && isValidRecurrence(rule)) {
    const dueAt = dueAtFor(dueDate, columns.dueTime !== undefined ? columns.dueTime : from.dueTime, x.dueAt);
    const shifted = nextOccurrenceFields(
      rule,
      {
        dueAt: dueAt ? new Date(dueAt) : null,
        startAt: x.startAt ? new Date(x.startAt) : null,
        remindAt: x.remindAt ? new Date(x.remindAt) : null,
        checklist: x.checklist ?? [],
      },
      opts.now,
    );
    const nextDay = shifted.dueAt ? utcDay(shifted.dueAt) : null;
    next = {
      columns: {
        title: columns.title ?? from.title,
        note: columns.note !== undefined ? columns.note : from.note,
        listId: columns.listId !== undefined ? columns.listId : from.listId,
        dueDate: nextDay,
        repeat: repeatForRule(rule, nextDay),
        orderKey: columns.orderKey ?? from.orderKey,
      },
      extras: compactExtras({
        counterpart: x.counterpart,
        tags: x.tags,
        priority: x.priority,
        evening: x.evening,
        recurrence: rule,
        checklist: shifted.checklist,
        dueAt: shifted.dueAt?.toISOString(),
        startAt: shifted.startAt?.toISOString(),
        remindAt: shifted.remindAt?.toISOString(),
      }),
    };
    x.recurrence = undefined;
    columns.repeat = null;
  }

  return { value: { columns, extras: compactExtras(x), next } };
}

/**
 * A web edit in My work keeps the Mac's copy honest (§370): a new day or time drops the exact
 * due time, a repeat set or cleared on the web replaces the Mac's rule, and reopening a
 * dismissed one makes it open again. Returns the new extras, or undefined when nothing changes.
 */
export function extrasAfterWebEdit(
  stored: unknown,
  edit: { dueDate?: string | null; dueTime?: string | null; repeat?: string | null; status?: string },
  resultingRepeat: string | null,
): MacExtras | null | undefined {
  if (!stored) return undefined;
  const x = readExtras(stored);
  let changed = false;
  if ((edit.dueDate !== undefined || edit.dueTime !== undefined) && x.dueAt) {
    delete x.dueAt;
    changed = true;
  }
  if (edit.repeat !== undefined || edit.dueDate === null) {
    const rule = ruleForRepeat(resultingRepeat) ?? undefined;
    if (x.recurrence !== rule) {
      x.recurrence = rule;
      changed = true;
    }
  }
  if (edit.status !== undefined && edit.status !== "DONE" && x.dismissed) {
    delete x.dismissed;
    changed = true;
  }
  return changed ? compactExtras(x) : undefined;
}

/** A Commitments row, as the one-off move into My work reads it. */
export interface CommitmentRowForMove {
  id: string;
  title: string;
  notes: string | null;
  dueAt: Date | null;
  state: string;
  source: string;
  counterpart: string | null;
  quote: string | null;
  evidenceLabel: string | null;
  evidenceUrl: string | null;
  evidenceAt: Date | null;
  reason: string | null;
  snoozedUntil: Date | null;
  doneAt: Date | null;
  listId: string | null;
  tags: string[];
  priority: number;
  startAt: Date | null;
  evening: boolean;
  someday: boolean;
  remindAt: Date | null;
  recurrence: string | null;
  checklist: unknown;
  orderKey: number;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * A commitment to-do as a My work row with the SAME id, so the Mac's copy of it still matches.
 * `listIds` are the lists that exist in My work; a list that doesn't (archived before the move)
 * becomes no list, as archiving always did.
 */
export function myWorkRowFromCommitment(c: CommitmentRowForMove, listIds: ReadonlySet<string>) {
  const state = (["open", "done", "dismissed"].includes(c.state) ? c.state : "open") as "open" | "done" | "dismissed";
  const dueDate = c.dueAt ? utcDay(c.dueAt) : null;
  const rule = c.recurrence && isValidRecurrence(c.recurrence) ? c.recurrence : null;
  const extras = compactExtras({
    source: (COMMITMENT_SOURCES as readonly string[]).includes(c.source) && c.source !== "manual" ? (c.source as CommitmentSource) : undefined,
    counterpart: c.counterpart ?? undefined,
    quote: c.quote ?? undefined,
    evidenceLabel: c.evidenceLabel ?? undefined,
    evidenceUrl: c.evidenceUrl ?? undefined,
    evidenceAt: c.evidenceAt?.toISOString(),
    reason: c.reason ?? undefined,
    snoozedUntil: state === "open" ? c.snoozedUntil?.toISOString() : undefined,
    dismissed: state === "dismissed" ? true : undefined,
    tags: c.tags,
    priority: isPriority(c.priority) ? c.priority : undefined,
    startAt: c.startAt?.toISOString(),
    evening: c.evening ? true : undefined,
    someday: c.someday ? true : undefined,
    remindAt: c.remindAt?.toISOString(),
    recurrence: rule ?? undefined,
    checklist: readChecklist(c.checklist),
    dueAt: c.dueAt?.toISOString(),
  });
  return {
    id: c.id,
    title: c.title,
    note: c.notes,
    listId: c.listId && listIds.has(c.listId) ? c.listId : null,
    dueDate,
    dueTime: null,
    repeat: repeatForRule(rule, dueDate),
    status: state === "open" ? "TODO" : "DONE",
    completedAt: state === "done" ? (c.doneAt ?? c.updatedAt) : state === "dismissed" ? c.updatedAt : null,
    orderKey: c.orderKey,
    source: c.source === "manual" ? "MANUAL" : "COMMITMENT",
    extras,
    createdAt: c.createdAt,
  };
}

/**
 * The Mac's one list: suggestions still in Commitments and to-dos in My work, in the order
 * Commitments always used (orderKey, then newest first). An id in both is shown once, from My work.
 */
export function mergeCommitments(suggestions: CommitmentDTO[], todos: CommitmentDTO[]): CommitmentDTO[] {
  const ids = new Set(todos.map((t) => t.id));
  return [...todos, ...suggestions.filter((s) => !ids.has(s.id))].sort(
    (a, b) => a.orderKey - b.orderKey || b.createdAt.localeCompare(a.createdAt),
  );
}
