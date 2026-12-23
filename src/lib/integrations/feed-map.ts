/**
 * Reading work items out of JSON or CSV nobody designed for us (CLAUDE.md §445). Pure.
 *
 * The list is the biggest array of objects in the document, and each field is found by the names
 * real exports use. A row with no title is skipped; no id means the title stands in for one.
 */

import { asArray, asObject, httpUrl, itemFields, moment, priorityFromName, prop, statusFromName, text, type ExternalItem } from "@/lib/integrations/item";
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

const YES = /^(true|yes|y|1|done|complete|completed|x|✓)$/i;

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

function rowItem(row: Record<string, unknown>): ExternalItem | null {
  const get = reader(row);
  const title = text(get("title"), 500);
  if (!title) return null;
  const id = text(get("id"), 200) ?? idFromTitle(title);
  const status = text(get("status"), 200);
  const done = get("done");
  return {
    id,
    key: text(get("key"), 100) ?? id,
    url: httpUrl(get("url")),
    updatedAt: moment(get("updated")),
    fields: itemFields({
      title,
      fallbackTitle: id,
      description: get("description"),
      status: done === true || YES.test(text(done, 20) ?? "") ? "DONE" : statusFromName(status),
      priority: priorityFromName(get("priority")),
      dueDate: get("due"),
    }),
    parentId: text(get("parent"), 200),
    archived: false,
    meta: { key: text(get("key"), 100), status, assignee: null },
  };
}

export type FeedResult = { items: ExternalItem[]; skipped: number; truncated: boolean } | { error: string };

export function parseFeed(body: string): FeedResult {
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
  if (!rows.length) return { error: "There's no list of items at that address." };
  const seen = new Set<string>();
  const items: ExternalItem[] = [];
  let skipped = 0;
  for (const row of rows.slice(0, FEED_MAX_ITEMS)) {
    const item = rowItem(row);
    if (!item || seen.has(item.id)) {
      skipped++;
      continue;
    }
    seen.add(item.id);
    items.push(item);
  }
  if (!items.length) return { error: "None of the items there have a title. Each one needs a title, name or summary." };
  return { items, skipped, truncated: rows.length > FEED_MAX_ITEMS };
}
