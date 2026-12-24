/**
 * Reading work items out of JSON or CSV nobody designed for us (CLAUDE.md §445). Pure.
 *
 * The list is the biggest array of objects in the document, and each field is found by the names
 * real exports use. A row with no title is skipped; no id means the title stands in for one.
 */

import { settled, unclaimed, type Choices, type ColumnField, type ColumnsResponse } from "@/lib/integrations/columns";
import { asArray, asObject, day, httpUrl, itemFields, moment, priorityFromName, prop, statusFromName, text, type ExternalItem } from "@/lib/integrations/item";
import { releaseIdFromName } from "@/lib/integrations/release";
import { parseDelimited } from "@/lib/delimited";
import { stripTags } from "@/lib/strip-tags";

export const FEED_MAX_ITEMS = 5_000;
const MAX_DEPTH = 5;

/** In order of preference: the first one a row has with a value wins. */
const NAMES = {
  id: ["id", "uuid", "gid", "taskid", "itemid", "ticketid", "key", "ref", "reference", "number"],
  key: ["key", "identifier", "ref", "reference", "number", "code", "ticket"],
  title: ["title", "name", "summary", "subject", "task", "taskname", "item", "feature", "issue"],
  description: ["description", "desc", "body", "notes", "details", "content", "comments"],
  status: ["status", "state", "stage", "column", "list", "section", "progress"],
  done: ["done", "completed", "complete", "closed", "iscompleted", "isdone"],
  priority: ["priority", "importance", "severity"],
  due: ["duedate", "due", "dueon", "deadline", "targetdate", "targetrelease", "enddate"],
  updated: ["updatedat", "updated", "modifiedat", "modified", "lastmodified", "lastupdated", "dateupdated"],
  url: ["url", "link", "permalink", "href", "htmlurl", "weburl"],
  parent: ["parentid", "parent"],
  release: ["release", "releasename", "fixversion", "milestone", "sprint", "iteration", "launch"],
} as const;

const squash = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, "");

/** `{ name: "Done" }`, `{ rendered: "<p>…" }` and the like: the words inside. */
function plain(v: unknown): unknown {
  const o = asObject(v);
  if (!o) return v;
  for (const k of ["name", "title", "label", "value", "rendered", "id"]) {
    const inner = prop(o, k);
    if (typeof inner === "string") return k === "rendered" ? stripTags(inner) : inner;
    if (typeof inner === "number") return inner;
  }
  return null;
}

/** Whether the row has a column for this at all, blank or not. An adapter gives undefined for one it can't read, which isn't the same as blank. */
const hasColumn = (row: Record<string, unknown>, field: keyof typeof NAMES): boolean => Object.entries(row).some(([k, v]) => v !== undefined && (NAMES[field] as readonly string[]).includes(squash(k)));

function reader(row: Record<string, unknown>): (field: keyof typeof NAMES) => unknown {
  const byName = new Map<string, unknown>();
  for (const [k, v] of Object.entries(row)) {
    const name = squash(k);
    if (name && !byName.has(name)) byName.set(name, plain(v));
  }
  return (field) => {
    for (const n of NAMES[field]) {
      const v = byName.get(n);
      if (v !== undefined && v !== null && v !== "") return v;
    }
    return null;
  };
}

/** The biggest list of objects anywhere in the document. */
export function findRows(doc: unknown): Record<string, unknown>[] {
  let best: Record<string, unknown>[] = [];
  const look = (v: unknown, depth: number) => {
    if (depth > MAX_DEPTH) return;
    if (Array.isArray(v)) {
      const rows = v.filter((r): r is Record<string, unknown> => asObject(r) !== null);
      if (rows.length > best.length) best = rows;
      return;
    }
    const o = asObject(v);
    if (o) for (const inner of Object.values(o)) look(inner, depth + 1);
  };
  look(doc, 0);
  return best;
}

/**
 * The column a field was read from, so a change goes back to the same one: a name we know that has
 * something in it, then what the tool itself said (`fallback`), then a blank one we could fill in.
 * Null when the table has no column for it. What the team chose (§481) comes before all of that.
 */
export function columnFor<C extends { name: string; value: unknown; kind: string }>(field: ColumnField, columns: readonly C[], fallback: readonly C[] = [], said: Choices = {}): C | null {
  const choices = settled(said, columns.map((c) => c.name));
  const chosen = choices[field];
  if (chosen !== undefined) return columns.find((c) => c.name === chosen) ?? null;
  const free = columns.filter((c) => unclaimed(choices, c.name));
  const named = (NAMES[field] as readonly string[]).flatMap((n) => free.find((c) => squash(c.name) === n) ?? []);
  const all = [...named, ...fallback.filter((c) => unclaimed(choices, c.name))];
  const filled = all.find((c) => {
    const v = plain(c.value);
    return v !== undefined && v !== null && v !== "";
  });
  return filled ?? all.find((c) => c.kind !== "fixed") ?? all[0] ?? null;
}

/** The column a field is read from when nobody says, given what's been said about the others. */
export function columnByName(field: ColumnField, { columns, status, due }: Pick<ColumnsResponse, "columns" | "status" | "due">, choices: Choices): string | null {
  const { [field]: _own, ...others } = choices;
  const own = field === "status" ? status : field === "due" ? due : undefined;
  return columnFor(field, columns.map((c) => ({ ...c, value: null })), own ? [{ name: own, kind: "other", value: null }] : [], others)?.name ?? null;
}

/** A column's or option's name exactly as it's kept: tools match " High" and "High" as two. */
export const named = (v: unknown): string[] => (typeof v === "string" && v.trim() ? [v] : []);

/** A date column that says it's some other date: never the due date just for being the only one. */
export const otherDate = (name: string): boolean => /\b(start|starts|started|begin|begins|kick ?off|created|added|updated|modified|opened|sent|received|from|birthday|dob|last)\b/i.test(name.replace(/[_-]+/g, " "));

/** Whether a cell says "done", as rowItem reads it. */
export const saysDone = (v: unknown): boolean => v === true || YES.test(text(v, 20) ?? "");

const YES = /^(true|yes|y|1|done|complete|completed|x|v|✓)$/i;

/** A short stable id from a title (two 32-bit FNV-1a passes), for rows that have none of their own. */
export function idFromTitle(title: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9747b28c;
  for (const ch of title.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim()) {
    const c = ch.codePointAt(0) ?? 0;
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
  }
  return `t${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

/** What a tool with columns of its own already knows about a row, whatever its columns are called. */
export interface RowFacts {
  id: string;
  title?: unknown;
  url?: unknown;
  updatedAt?: unknown;
  archived?: boolean;
  /** Used where no column has a name we recognise: the tool says this IS its status, or a date. */
  status?: unknown;
  due?: unknown;
}

/**
 * An item from a row: a feed's, or a table's in Notion, Airtable or monday.com. Each field is the
 * the column the team chose for it (§481), or the first with a name real exports use, then whatever
 * the tool itself could say. `choices` are settled: a chosen column this row hasn't got is blank.
 */
export function rowItem(all: Record<string, unknown>, facts?: RowFacts, choices: Choices = {}): ExternalItem | null {
  const row = Object.fromEntries(Object.entries(all).filter(([name]) => unclaimed(choices, name)));
  const byName = reader(row);
  const get = (f: keyof typeof NAMES): unknown => {
    const chosen = f in choices ? choices[f as ColumnField] : undefined;
    if (chosen === undefined) return byName(f);
    const v = chosen === null ? null : plain(all[chosen]);
    return v === "" ? null : (v ?? null);
  };
  const has = (f: ColumnField) => (choices[f] === undefined ? hasColumn(row, f) : choices[f] !== null);
  const title = text(facts?.title, 500) ?? text(get("title"), 500);
  const id = facts?.id ?? text(get("id"), 200) ?? (title ? idFromTitle(title) : null);
  if (!title || !id) return null;
  const key = text(facts ? prop(row, "key") : get("key"), 100);
  const status = text(get("status"), 200) ?? (choices.status === undefined ? text(facts?.status, 200) : null);
  const done = get("done");
  const finished = done === true || YES.test(text(done, 20) ?? "");
  const release = text(get("release"), 300);
  // Told not to read it: it says nothing, which isn't the same as saying it's blank.
  const silent = { description: choices.description === null, status: choices.status === null && !has("done"), priority: choices.priority === null, dueDate: choices.due === null };
  const fields = itemFields({
    title,
    fallbackTitle: id,
    description: get("description"),
    status: finished ? "DONE" : statusFromName(status),
    priority: priorityFromName(get("priority")),
    dueDate: day(get("due")) ?? (choices.due === undefined ? facts?.due : null),
  });
  return {
    id,
    key: key ?? id,
    url: httpUrl(facts?.url) ?? httpUrl(get("url")),
    updatedAt: moment(facts?.updatedAt ?? get("updated")),
    fields: Object.fromEntries(Object.entries(fields).filter(([f]) => !silent[f as keyof typeof silent])),
    parentId: facts ? null : text(get("parent"), 200),
    // A release column left blank says "in none"; no such column says nothing (withBlankReleases).
    ...(release ? { releaseId: releaseIdFromName(release), releaseName: release } : has("release") ? { releaseId: null } : {}),
    archived: facts?.archived ?? false,
    finished,
    meta: { key, status, assignee: null },
  };
}

/**
 * JSON and Airtable leave a blank out altogether. If any row here says what it ships in, one that
 * doesn't is in no release; if none does, the tool has no opinion and ours is left alone.
 */
export function withBlankReleases(items: ExternalItem[]): ExternalItem[] {
  return items.some((i) => i.releaseId) ? items.map((i) => (i.releaseId === undefined ? { ...i, releaseId: null } : i)) : items;
}

/**
 * Something an automation sent us (§448). Only what it sent is taken: { id, status } moves a card
 * and leaves the rest of it alone. No title is fine for one that's already here.
 */
export function pushedItem(row: Record<string, unknown>): ExternalItem | null {
  const sent = (f: keyof typeof NAMES) => hasColumn(row, f);
  const get = reader(row);
  const title = text(get("title"), 500);
  const id = text(get("id"), 200) ?? (title ? idFromTitle(title) : null);
  const item = id ? rowItem(row, { id, title: title ?? id }) : null;
  if (!item) return null;
  const keep: Record<string, boolean> = { title: title !== null, description: sent("description"), status: sent("status") || sent("done"), priority: sent("priority"), dueDate: sent("due") };
  return {
    ...item,
    key: text(get("key"), 100) ?? item.id,
    fields: Object.fromEntries(Object.entries(item.fields).filter(([f]) => keep[f])),
    parentId: text(get("parent"), 200),
  };
}

export type FeedResult = { items: ExternalItem[]; skipped: number; truncated: boolean } | { error: string };

/** The list at an address, whatever it's kept in. */
export function feedRows(body: string): Record<string, unknown>[] | { error: string } {
  const raw = body.replace(/^\uFEFF/, "").trim();
  if (!raw) return { error: "That address came back empty." };
  let rows: Record<string, unknown>[];
  if (raw[0] === "[" || raw[0] === "{") {
    try {
      rows = findRows(JSON.parse(raw));
    } catch {
      return { error: "That address returned JSON that couldn't be read. It may be cut off (10 MB is the most we read)." };
    }
  } else if (raw[0] === "<") {
    return { error: "That address is a web page, not data. Use an address that returns JSON or CSV, or let the AI collector read the page." };
  } else {
    const table = parseDelimited(raw);
    rows = asArray(table.rows).map((cells) => Object.fromEntries(table.headers.map((h, i) => [h, (cells as string[])[i] ?? ""])));
  }
  return rows.length ? rows : { error: "There's no list of items at that address." };
}

/** Every column any row has: JSON leaves a blank out of the ones that haven't got it. */
export const columnNames = (rows: readonly Record<string, unknown>[]): string[] => [...new Set(rows.slice(0, FEED_MAX_ITEMS).flatMap((r) => Object.keys(r)))];

export function parseFeed(body: string, said: Choices = {}): FeedResult {
  const rows = feedRows(body);
  if (!Array.isArray(rows)) return rows;
  const choices = settled(said, columnNames(rows));
  const seen = new Set<string>();
  const items: ExternalItem[] = [];
  let skipped = 0;
  for (const row of rows.slice(0, FEED_MAX_ITEMS)) {
    const item = rowItem(row, undefined, choices);
    if (!item || seen.has(item.id)) {
      skipped++;
      continue;
    }
    seen.add(item.id);
    items.push(item);
  }
  if (!items.length) return { error: "None of the items there have a title. Each one needs a title, name or summary." };
  return { items: withBlankReleases(items), skipped, truncated: rows.length > FEED_MAX_ITEMS };
}

/** The most one push may carry. An automation usually sends one. */
export const PUSH_MAX_ITEMS = 200;

/**
 * What an automation sent: one item, a list of them, or { items: [...] }, as JSON or as a form.
 * Unlike a feed there's no hunting for the list: an item's own lists (labels, people) aren't items.
 */
export function parsePush(body: string, form: boolean): { items: ExternalItem[]; skipped: number } | { error: string } {
  let doc: unknown;
  if (form) doc = Object.fromEntries(new URLSearchParams(body));
  else {
    try {
      doc = JSON.parse(body.replace(/^\uFEFF/, ""));
    } catch {
      return { error: "Send JSON: one item, or a list of them." };
    }
  }
  const inner = prop(doc, "items");
  const rows = Array.isArray(doc) ? doc : Array.isArray(inner) ? inner : [doc];
  if (rows.length > PUSH_MAX_ITEMS) return { error: `Send up to ${PUSH_MAX_ITEMS} items at a time.` };
  // The last word on each one wins, as it would have if they'd been sent one by one.
  const byId = new Map<string, ExternalItem>();
  let skipped = 0;
  for (const row of rows) {
    const o = asObject(row);
    const item = o && pushedItem(o);
    if (!item) skipped++;
    else byId.set(item.id, byId.has(item.id) ? { ...byId.get(item.id)!, ...item, fields: { ...byId.get(item.id)!.fields, ...item.fields } } : item);
  }
  if (!byId.size) return { error: "Each item needs an id or a title." };
  return { items: [...byId.values()], skipped };
}
