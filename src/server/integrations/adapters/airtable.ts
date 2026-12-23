/**
 * Airtable: a table's records, with a personal access token (CLAUDE.md §448). Columns are read by
 * name like a feed's; the table's first column is the title. The whole table is read each time:
 * a record doesn't say when it changed, and one that hasn't costs the engine nothing.
 */

import { asArray, asObject, prop, text, type ExternalItem } from "@/lib/integrations/item";
import { FEED_MAX_ITEMS, rowItem, withBlankReleases } from "@/lib/integrations/feed-map";
import { apiJson } from "@/server/integrations/adapters/http";
import { ProviderError, type ProviderAdapter, type ProviderScope } from "@/server/integrations/adapters/types";

const API = "https://api.airtable.com/v0";
const MAX_BASES = 50;
const get = (key: string, path: string) => apiJson<unknown>("Airtable", `${API}${path}`, { headers: { Authorization: `Bearer ${key}` } });

interface Column {
  name: string;
  type: string;
}
interface Table {
  id: string;
  name: string;
  title: string | null;
  columns: Column[];
}

function readTable(t: unknown): Table | null {
  const id = text(prop(t, "id"), 100);
  if (!id) return null;
  const fields = asArray(prop(t, "fields"));
  const primary = fields.find((f) => prop(f, "id") === prop(t, "primaryFieldId"));
  return {
    id,
    name: text(prop(t, "name"), 200) ?? "Untitled table",
    title: text(prop(primary, "name"), 300),
    columns: fields.flatMap((f) => {
      const name = text(prop(f, "name"), 300);
      return name ? [{ name, type: text(prop(f, "type"), 50) ?? "" }] : [];
    }),
  };
}

const tablesOf = async (key: string, base: string) => asArray(prop(await get(key, `/meta/bases/${encodeURIComponent(base)}/tables`), "tables")).flatMap((t) => readTable(t) ?? []);

/** Linked records come as ids and people as objects: neither is a value a card can use. */
function cell(v: unknown): unknown {
  if (Array.isArray(v)) return v.filter((x) => typeof x === "string" && !/^rec[A-Za-z0-9]{14}$/.test(x)).join(", ") || undefined;
  return v;
}

export function airtableItem(record: unknown, base: string, table: Table): ExternalItem | null {
  const id = text(prop(record, "id"), 100);
  const fields = asObject(prop(record, "fields"));
  if (!id || !fields) return null;
  const only = (type: string) => {
    const of = table.columns.filter((c) => c.type === type);
    return of.length === 1 ? cell(prop(fields, of[0].name)) : null;
  };
  const row = Object.fromEntries(Object.entries(fields).flatMap(([k, v]) => (k === table.title ? [] : [[k, cell(v)]])));
  return rowItem(row, {
    id,
    title: table.title ? cell(prop(fields, table.title)) : null,
    url: `https://airtable.com/${encodeURIComponent(base)}/${encodeURIComponent(table.id)}/${encodeURIComponent(id)}`,
    status: only("singleSelect"),
    due: only("date"),
  });
}

export const airtableAdapter: ProviderAdapter = {
  provider: "AIRTABLE",
  oldestFirst: false,
  // Airtable names a token's owner only with a permission we don't ask for.
  async account() {
    return null;
  },
  async listScopes({ secrets }) {
    const out: ProviderScope[] = [];
    const bases = asArray(prop(await get(secrets.apiKey, "/meta/bases"), "bases")).slice(0, MAX_BASES);
    for (const b of bases) {
      const groupId = text(prop(b, "id"), 100);
      if (!groupId) continue;
      for (const t of await tablesOf(secrets.apiKey, groupId)) out.push({ id: t.id, name: t.name, url: `https://airtable.com/${groupId}/${t.id}`, groupId, groupName: text(prop(b, "name"), 200) ?? "Base" });
    }
    return out;
  },
  async *items({ secrets, siteId, scopeKey, note }) {
    const base = siteId ?? "";
    const table = (await tablesOf(secrets.apiKey, base)).find((t) => t.id === scopeKey);
    if (!table) throw new ProviderError("That table isn't in Airtable any more, or the token can't see it.", false, 422);
    const items: ExternalItem[] = [];
    let offset: string | null = null;
    do {
      const res: unknown = await get(secrets.apiKey, `/${encodeURIComponent(base)}/${encodeURIComponent(scopeKey)}?pageSize=100${offset ? `&offset=${encodeURIComponent(offset)}` : ""}`);
      items.push(...asArray(prop(res, "records")).flatMap((r) => airtableItem(r, base, table) ?? []));
      offset = text(prop(res, "offset"), 1000);
      if (offset && items.length >= FEED_MAX_ITEMS) {
        note(`Only the first ${FEED_MAX_ITEMS.toLocaleString("en-GB")} records were read.`);
        break;
      }
    } while (offset);
    yield* withBlankReleases(items);
  },
};
