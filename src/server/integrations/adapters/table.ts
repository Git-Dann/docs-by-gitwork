/**
 * Changing a row whose columns are the client's own: Notion, Airtable, monday.com (CLAUDE.md
 * §453). Each field goes back to the column it was read from. This decides which column gets what,
 * in our words; the adapter writes it in the tool's.
 */

import { parseChoices, type ColumnField, type ColumnOption } from "@/lib/integrations/columns";
import { columnFor, otherDate, saysDone } from "@/lib/integrations/feed-map";
import { priorityFromName, statusFromName, statusGuess } from "@/lib/integrations/item";
import { releaseIdFromName } from "@/lib/integrations/release";
import { labelMeaning } from "@/lib/integrations/write-back";
import type { WriteContext } from "@/server/integrations/adapters/types";
import { placeAndTick, placeFor, placeStatus, type Job } from "@/server/integrations/adapters/writer";

export interface Column {
  id: string;
  name: string;
  /** What we can put in it. "fixed" is one we can read but not set (a formula, people, tags). */
  kind: "text" | "date" | "choice" | "tick" | "fixed";
  /** As the adapter gives it to rowItem. */
  value: unknown;
  /** "choice": what it may be. */
  options?: readonly string[];
  /** The tool itself says this is the status, so its options needn't. */
  sure?: boolean;
  /** "date": the day a range starts, when it is a range. */
  from?: string | null;
}

/** The columns that count whatever they're called, as the adapter told rowItem. */
export interface Fallbacks {
  status: Column[];
  due: Column[];
}

/** What goes in a column: words, YYYY-MM-DD, an option's name, ticked or not. Null empties it. */
export type Cells = Map<Column, string | boolean | null>;

/**
 * The only pick-list isn't a status for being the only one: "Discipline" and "Priority" are read
 * as one harmlessly, but writing there would spoil it. It is if its options start somewhere and
 * end in done, or the team has said where one of them goes.
 */
const statusColumns = (columns: readonly Column[], { status }: Fallbacks, ctx: WriteContext) =>
  status.filter((c) => {
    if (["priority", "release"].some((f) => columnFor(f as ColumnField, columns, [], parseChoices(ctx.config))?.id === c.id)) return false;
    if (c.sure) return true;
    const reads = (c.options ?? []).map((o) => statusGuess(o));
    const said = (c.options ?? []).some((o) => placeStatus(ctx, { id: o, name: o, status: "TODO" }) !== "TODO");
    return said || (reads.includes("DONE") && reads.some((s) => s && s !== "DONE"));
  });

/** A table's columns for the matching dialog (§481), and the ones that count whatever they're called. */
export interface TableColumns {
  columns: ColumnOption[];
  status?: string;
  due?: string;
}
export const offered = (columns: readonly Column[], { status, due }: Fallbacks): TableColumns => ({
  columns: columns.flatMap((c) => (c.name ? [{ name: c.name, kind: c.kind === "fixed" ? ("other" as const) : c.kind }] : [])),
  status: status[0]?.name,
  due: due.find((c) => !otherDate(c.name))?.name,
});

const FIELDS: Record<string, ColumnField> = { description: "description", priority: "priority", dueDate: "due", release: "release" };
const fallbackFor = (f: string, fallback: Fallbacks) => (f === "dueDate" ? fallback.due.filter((c) => !otherDate(c.name)) : []);

/** Fields this table has no column for: ours stay on the card. */
export function tableLacks(columns: readonly Column[], fallback: Fallbacks, ctx: WriteContext): string[] {
  const said = parseChoices(ctx.config);
  const without = Object.entries(FIELDS).flatMap(([f, c]) => (columnFor(c, columns, fallbackFor(f, fallback), said) ? [] : [f]));
  return columnFor("status", columns, statusColumns(columns, fallback, ctx), said) || columnFor("done", columns, [], said) ? without : [...without, "status"];
}

/** Which cells to change, by the field each is for. Refuses what can't be put there, in words. */
export function tableCells<Raw>(job: Job<Raw>, label: string, columns: readonly Column[], fallback: Fallbacks): Map<string, Cells> {
  const { changes, wants, refuse, asIs, ctx } = job;
  const said = parseChoices(ctx.config);
  const out = new Map<string, Cells>();
  const put = (f: string, c: Column, v: string | boolean | null) => void out.set(f, (out.get(f) ?? new Map()).set(c, v));
  const fixed = (f: string, c: Column) => refuse(f, `“${c.name.trim()}” isn't a kind of column we can change. Change it in ${label}.`);

  for (const f of Object.keys(FIELDS)) {
    if (!wants(f)) continue;
    const c = columnFor(FIELDS[f], columns, fallbackFor(f, fallback), said);
    if (!c) continue;
    const want = changes[f];
    if (f === "description") {
      if (c.kind !== "text") fixed(f, c);
      else put(f, c, want === null ? null : String(want));
    } else if (f === "dueDate") {
      if (c.kind !== "date") fixed(f, c);
      else if (c.from && (want === null || String(want) < c.from)) refuse(f, want === null ? `“${c.name}” has a start date too, which this would remove. Change it in ${label}.` : `“${c.name}” starts on ${c.from}, after that. Change it in ${label}.`);
      else put(f, c, want === null ? null : String(want));
    } else if (c.kind !== "choice") fixed(f, c);
    else if (f === "release") {
      const pick = want === null ? null : c.options?.find((o) => releaseIdFromName(o) === want);
      if (pick === undefined) refuse(f, `“${c.name}” has no option for that release.`);
      else put(f, c, pick);
    } else {
      const fits = (c.options ?? []).flatMap((name) => {
        const m = labelMeaning("priority", name);
        return m?.value === want && priorityFromName(name) === want ? [{ name, rank: m.rank }] : [];
      });
      const pick = fits.sort((a, b) => a.rank - b.rank)[0]?.name;
      // Blank reads as Medium. With no option for the others, it's as near as it gets.
      if (pick) put(f, c, pick);
      else if (want === "MEDIUM") put(f, c, null);
      else asIs(f);
    }
  }

  if (wants("status")) {
    const c = columnFor("status", columns, statusColumns(columns, fallback, ctx), said);
    const done = columnFor("done", columns, [], said);
    const ticked = saysDone(done?.value);
    const places = c?.kind === "choice" ? (c.options ?? []).map((name) => ({ id: name, name, status: statusFromName(name) })) : [];
    const words = { one: "option", many: "options" };
    const now = placeStatus(ctx, c && typeof c.value === "string" ? { id: c.value, name: c.value, status: statusFromName(c.value) } : undefined);
    if (c && c.kind !== "choice") fixed("status", c);
    else if (done?.kind === "tick") {
      const { to, tick } = placeAndTick(job, label, places, now, ticked, words);
      if (c && to) put("status", c, to.name);
      // Done in its status is done; without one that says so, tick it.
      if (tick === false || (tick && !to && now !== "DONE")) put("status", done, tick);
    } else if (ticked && done && !c) fixed("status", done);
    else {
      const to = placeFor(job, label, places, now, words);
      if (c && to) put("status", c, to.name);
    }
  }
  return out;
}

/**
 * Put them in, in as few calls as there are. `encode` says a cell in the tool's own words, or
 * undefined when that column goes another way (monday.com's groups).
 */
export function merged(cells: Map<string, Cells>, encode: (c: Column, v: string | boolean | null) => unknown): { fields: string[]; body: Record<string, unknown> } {
  const fields: string[] = [];
  const body: Record<string, unknown> = {};
  for (const [f, of] of cells)
    for (const [c, v] of of) {
      const said = encode(c, v);
      if (said === undefined) continue;
      body[c.id] = said;
      if (!fields.includes(f)) fields.push(f);
    }
  return { fields, body };
}

/**
 * A moment moved to another day, at the time of day the client set. As written: across a clock
 * change it shows an hour out in their zone, which none of the three tells us.
 */
export const onDay = (was: string, day: string): string => day + was.slice(10);
/** The same, for a time kept in UTC but shown in the client's own zone as `shown`. */
export function shiftDays(utc: string, shown: string, day: string): Date {
  return new Date(Date.parse(utc) + Date.parse(day) - Date.parse(shown));
}
