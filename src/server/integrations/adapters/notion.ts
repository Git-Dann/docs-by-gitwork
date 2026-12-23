/**
 * Notion: a database's rows, with an internal integration's secret (CLAUDE.md §448). It only sees
 * what the client has shared with that integration. Columns are the client's own, so they are
 * read by name like a feed's, with Notion's Status and Date columns as the fallback.
 */

import { parseChoices, settled, unclaimed, type Choices } from "@/lib/integrations/columns";
import { asArray, asObject, prop, text, type ExternalItem } from "@/lib/integrations/item";
import { columnFor, named, otherDate, rowItem, withBlankReleases } from "@/lib/integrations/feed-map";
import { apiJson, orGone } from "@/server/integrations/adapters/http";
import type { ProviderAdapter, ProviderScope } from "@/server/integrations/adapters/types";
import { merged, offered, onDay, tableCells, tableLacks, type Column, type Fallbacks } from "@/server/integrations/adapters/table";
import { makeWriter } from "@/server/integrations/adapters/writer";

const API = "https://api.notion.com/v1";
/** ⚠️ Pinned. From 2026-12-01 a query gives back only the title unless every column is named. */
const VERSION = "2025-09-03";
const headers = (key: string) => ({ Authorization: `Bearer ${key}`, "Notion-Version": VERSION });
const post = (key: string, path: string, body: unknown) => apiJson<unknown>("Notion", `${API}${path}`, { method: "POST", headers: headers(key), body });

/** Runs of text, cut wherever the formatting changes: the spaces between them are in them. */
const joined = (v: unknown): string => asArray(v).flatMap((t) => prop(t, "plain_text")).filter((s) => typeof s === "string").join("");
const words = (v: unknown): string | null => text(joined(v), 50_000);

/** What a cell says, as text, a number, a date or yes and no. Undefined for a kind we can't read (a relation). */
export function notionValue(p: unknown): unknown {
  const type = text(prop(p, "type"), 50) ?? "";
  const v = prop(p, type);
  switch (type) {
    case "title":
    case "rich_text":
      return words(v);
    case "status":
    case "select":
      return text(prop(v, "name"), 200);
    case "multi_select":
      return asArray(v).flatMap((o) => text(prop(o, "name"), 200) ?? []).join(", ") || null;
    // A range is due when it ends.
    case "date":
      return text(prop(v, "end"), 40) ?? text(prop(v, "start"), 40);
    case "unique_id": {
      const n = text(prop(v, "number"), 20);
      const prefix = text(prop(v, "prefix"), 50);
      return n && (prefix ? `${prefix}-${n}` : n);
    }
    case "formula":
      return notionValue(v);
    case "checkbox":
    case "boolean":
      return v === true;
    case "number":
    case "string":
    case "url":
      return v ?? null;
    default:
      return undefined;
  }
}

export function notionItem(page: unknown, said: Choices = {}): ExternalItem | null {
  const id = text(prop(page, "id"), 100);
  const properties = asObject(prop(page, "properties"));
  if (!id || !properties) return null;
  const cells = Object.entries(properties);
  const choices = settled(said, cells.map(([name]) => name));
  const first = (type: string) => notionValue(cells.find(([name, p]) => prop(p, "type") === type && unclaimed(choices, name))?.[1]);
  const dates = cells.filter(([, p]) => prop(p, "type") === "date");
  const number = cells.find(([, p]) => prop(p, "type") === "unique_id");
  return rowItem(
    { ...Object.fromEntries(cells.filter(([, p]) => prop(p, "type") !== "title").map(([name, p]) => [name, notionValue(p)])), key: number ? notionValue(number[1]) : null },
    {
      id,
      title: first("title"),
      url: prop(page, "url"),
      updatedAt: prop(page, "last_edited_time"),
      archived: prop(page, "in_trash") === true || prop(page, "archived") === true,
      status: first("status"),
      // One date column can only be the date. Of several, only a name says which.
      due: dates.length === 1 && !otherDate(dates[0][0]) && unclaimed(choices, dates[0][0]) ? notionValue(dates[0][1]) : null,
    },
    choices,
  );
}

async function* pages(key: string, path: string, body: Record<string, unknown>): AsyncGenerator<unknown[]> {
  let cursor: string | null = null;
  do {
    const res: unknown = await post(key, path, { ...body, page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) });
    yield asArray(prop(res, "results"));
    cursor = prop(res, "has_more") === true ? text(prop(res, "next_cursor"), 1000) : null;
  } while (cursor);
}

const KIND: Record<string, Column["kind"]> = { rich_text: "text", date: "date", status: "choice", select: "choice", checkbox: "tick" };

interface NotionColumn extends Column {
  type: string;
  raw: unknown;
}
interface NotionRow {
  page: unknown;
  title: { id: string; runs: unknown } | null;
  columns: NotionColumn[];
  fallback: Fallbacks;
}

function notionRow(page: unknown): NotionRow {
  const cells = Object.entries(asObject(prop(page, "properties")) ?? {}).map(([name, p]): NotionColumn => {
    const type = text(prop(p, "type"), 50) ?? "";
    const raw = prop(p, type);
    return { id: text(prop(p, "id"), 200) ?? name, name, type, raw, sure: type === "status", kind: KIND[type] ?? "fixed", value: notionValue(p), from: type === "date" && prop(raw, "end") ? (text(prop(raw, "start"), 40)?.slice(0, 10) ?? null) : null };
  });
  const title = cells.find((c) => c.type === "title");
  const columns = cells.filter((c) => c.type !== "title");
  const dates = columns.filter((c) => c.type === "date");
  return { page, title: title ? { id: title.id, runs: title.raw } : null, columns, fallback: { status: columns.filter((c) => c.type === "status").slice(0, 1), due: dates.length === 1 ? dates : [] } };
}

/** Bold, a link, a mention: anything plain words would lose. */
const styled = (runs: unknown): boolean =>
  asArray(runs).some((r) => (prop(r, "type") ?? "text") !== "text" || Boolean(prop(r, "href")) || Object.entries(asObject(prop(r, "annotations")) ?? {}).some(([k, v]) => (k === "color" ? v !== "default" : v === true)));
/** Words as Notion takes them: 2,000 characters to a run, and a hundred runs. */
const RUN = 2000;
function runs(s: string) {
  const out: { type: "text"; text: { content: string } }[] = [];
  for (let at = 0; at < s.length; ) {
    // Never through the middle of an emoji.
    const end = at + RUN < s.length && /[\uD800-\uDBFF]/.test(s[at + RUN - 1]) ? at + RUN - 1 : at + RUN;
    out.push({ type: "text", text: { content: s.slice(at, end) } });
    at = end;
  }
  return out;
}

function notionCell(c: NotionColumn, v: string | boolean | null): unknown {
  if (c.type === "rich_text") return { rich_text: runs(String(v ?? "")) };
  if (c.type === "checkbox") return { checkbox: v === true };
  if (c.type !== "date") return { [c.type]: v === null ? null : { name: v } };
  if (v === null) return { date: null };
  const at = (key: string) => text(prop(c.raw, key), 40);
  const moved = c.from ? { start: at("start"), end: onDay(at("end") ?? "", String(v)) } : { start: onDay(at("start") ?? "", String(v)), end: null };
  return { date: { ...moved, time_zone: prop(c.raw, "time_zone") ?? null } };
}

const change = (key: string, method: string, path: string, body: unknown) => apiJson<unknown>("Notion", `${API}${path}`, { headers: headers(key), write: true, once: method === "POST", method, body });
const sameId = (a: unknown, b: string) => text(a, 100)?.replace(/-/g, "") === b.replace(/-/g, "");
const schema = async (key: string, scopeKey: string) => asObject(prop(await apiJson("Notion", `${API}/data_sources/${encodeURIComponent(scopeKey)}`, { headers: headers(key) }), "properties")) ?? {};

const notionWriter = makeWriter<NotionRow>({
  label: "Notion",
  titleMax: RUN,
  async fetch({ secrets, scopeKey }, ref) {
    const page = await orGone(apiJson<unknown>("Notion", `${API}/pages/${encodeURIComponent(ref.id)}`, { headers: headers(secrets.apiKey) }));
    const here = page && sameId(prop(prop(page, "parent"), "data_source_id"), scopeKey) && prop(page, "in_trash") !== true && prop(page, "archived") !== true;
    return here ? notionRow(page) : null;
  },
  item: ({ page }, { config }) => notionItem(page, parseChoices(config)),
  description: ({ columns }, { config }) => joined(columnFor("description", columns, [], parseChoices(config))?.raw),
  unsafe: ({ columns }, _ours, { config }) => (styled(columnFor("description", columns, [], parseChoices(config))?.raw) ? "Notion's version has formatting, which ours would remove. Change it in Notion." : null),
  lacks: ({ columns, fallback }, ctx) => tableLacks(columns, fallback, ctx),
  async change(job) {
    const { ctx, changes, wants, raw, refuse } = job;
    let { columns } = raw;
    if (["status", "priority", "release"].some(wants)) {
      const props = await schema(ctx.secrets.apiKey, ctx.scopeKey);
      columns = columns.map((c) => (c.kind === "choice" ? { ...c, options: asArray(prop(prop(props[c.name], c.type), "options")).flatMap((o) => named(prop(o, "name"))) } : c));
    }
    const byId = (list: Column[]) => list.flatMap((c) => columns.find((x) => x.id === c.id) ?? []);
    const { fields, body } = merged(tableCells(job, "Notion", columns, { status: byId(raw.fallback.status), due: byId(raw.fallback.due) }), (c, v) => notionCell(c as NotionColumn, v));
    if (wants("title")) {
      if (!raw.title || styled(raw.title.runs)) refuse("title", "Notion's title has formatting or a mention in it, which ours would remove. Change it in Notion.");
      else {
        body[raw.title.id] = { title: runs(String(changes.title)) };
        fields.push("title");
      }
    }
    if (!fields.length) return raw;
    const page = await job.attempt(fields, () => change(ctx.secrets.apiKey, "PATCH", `/pages/${encodeURIComponent(job.ref.id)}`, { properties: body }));
    return page ? notionRow(page) : null;
  },
  async create({ secrets, scopeKey }, title) {
    const name = Object.entries(await schema(secrets.apiKey, scopeKey)).find(([, p]) => prop(p, "type") === "title")?.[0] ?? "Name";
    const id = text(prop(await change(secrets.apiKey, "POST", "/pages", { parent: { type: "data_source_id", data_source_id: scopeKey }, properties: { [name]: { title: runs(title) } } }), "id"), 100);
    return id ? { id, key: null } : null;
  },
});

export const notionAdapter: ProviderAdapter = {
  provider: "NOTION",
  writer: notionWriter,
  oldestFirst: true,
  async account({ secrets }) {
    const me = await apiJson("Notion", `${API}/users/me`, { headers: headers(secrets.apiKey) });
    const owner = prop(prop(me, "bot"), "owner");
    return text(prop(prop(owner, "user"), "name"), 200) ?? text(prop(me, "name"), 200);
  },
  async listScopes({ secrets }) {
    const me = await apiJson("Notion", `${API}/users/me`, { headers: headers(secrets.apiKey) });
    const space = text(prop(prop(me, "bot"), "workspace_name"), 200) ?? "Notion";
    const out: ProviderScope[] = [];
    for await (const list of pages(secrets.apiKey, "/search", { filter: { property: "object", value: "data_source" } })) {
      for (const d of list) {
        const id = text(prop(d, "id"), 100);
        if (id && prop(d, "in_trash") !== true) out.push({ id, name: words(prop(d, "title")) ?? "Untitled database", url: null, groupId: "notion", groupName: space });
      }
      if (out.length >= 1000) break;
    }
    return out;
  },
  async columns({ secrets, scopeKey }) {
    // A row with every column in it, blank, so it's read exactly as a real one is.
    const props = await schema(secrets.apiKey, scopeKey);
    const { columns, fallback } = notionRow({ properties: props });
    return offered(columns, fallback);
  },
  async *items({ secrets, scopeKey, since, config }) {
    const choices = parseChoices(config);
    const body = {
      sorts: [{ timestamp: "last_edited_time", direction: "ascending" }],
      ...(since ? { filter: { timestamp: "last_edited_time", last_edited_time: { on_or_after: since.toISOString() } } } : {}),
    };
    for await (const list of pages(secrets.apiKey, `/data_sources/${encodeURIComponent(scopeKey)}/query`, body)) {
      const items = list.flatMap((p) => notionItem(p, choices) ?? []);
      yield* withBlankReleases(items);
    }
  },
};

