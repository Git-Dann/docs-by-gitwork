/**
 * Notion: a database's rows, with an internal integration's secret (CLAUDE.md §448). It only sees
 * what the client has shared with that integration. Columns are the client's own, so they are
 * read by name like a feed's, with Notion's Status and Date columns as the fallback.
 */

import { asArray, asObject, prop, text, type ExternalItem } from "@/lib/integrations/item";
import { rowItem, withBlankReleases } from "@/lib/integrations/feed-map";
import { apiJson } from "@/server/integrations/adapters/http";
import type { ProviderAdapter, ProviderScope } from "@/server/integrations/adapters/types";

const API = "https://api.notion.com/v1";
/** ⚠️ Pinned. From 2026-12-01 a query gives back only the title unless every column is named. */
const VERSION = "2025-09-03";
const headers = (key: string) => ({ Authorization: `Bearer ${key}`, "Notion-Version": VERSION });
const post = (key: string, path: string, body: unknown) => apiJson<unknown>("Notion", `${API}${path}`, { method: "POST", headers: headers(key), body });

const words = (v: unknown): string | null => text(asArray(v).map((t) => text(prop(t, "plain_text"), 5000) ?? "").join(" "), 50_000);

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

export function notionItem(page: unknown): ExternalItem | null {
  const id = text(prop(page, "id"), 100);
  const properties = asObject(prop(page, "properties"));
  if (!id || !properties) return null;
  const cells = Object.entries(properties);
  const first = (type: string) => notionValue(cells.find(([, p]) => prop(p, "type") === type)?.[1]);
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
      due: dates.length === 1 ? notionValue(dates[0][1]) : null,
    },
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

export const notionAdapter: ProviderAdapter = {
  provider: "NOTION",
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
  async *items({ secrets, scopeKey, since }) {
    const body = {
      sorts: [{ timestamp: "last_edited_time", direction: "ascending" }],
      ...(since ? { filter: { timestamp: "last_edited_time", last_edited_time: { on_or_after: since.toISOString() } } } : {}),
    };
    for await (const list of pages(secrets.apiKey, `/data_sources/${encodeURIComponent(scopeKey)}/query`, body)) {
      const items = list.flatMap((p) => notionItem(p) ?? []);
      yield* withBlankReleases(items);
    }
  },
};

