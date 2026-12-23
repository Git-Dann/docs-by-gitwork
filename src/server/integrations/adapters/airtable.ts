/**
 * Airtable: a table's records, with a personal access token (CLAUDE.md §448). Columns are read by
 * name like a feed's; the table's first column is the title. The whole table is read each time:
 * a record doesn't say when it changed, and one that hasn't costs the engine nothing.
 */

import { parseChoices, settled, unclaimed, type Choices } from "@/lib/integrations/columns";
import { asArray, asObject, prop, text, type ExternalItem } from "@/lib/integrations/item";
import { columnFor, named, otherDate, FEED_MAX_ITEMS, rowItem, withBlankReleases } from "@/lib/integrations/feed-map";
import { apiJson, orGone } from "@/server/integrations/adapters/http";
import { ProviderError, RefusedError, type ProviderAdapter, type ProviderScope } from "@/server/integrations/adapters/types";
import { merged, offered, onDay, tableCells, tableLacks, type Column as Cell, type Fallbacks } from "@/server/integrations/adapters/table";
import { makeWriter } from "@/server/integrations/adapters/writer";

const API = "https://api.airtable.com/v0";
const MAX_BASES = 50;
const get = (key: string, path: string) => apiJson<unknown>("Airtable", `${API}${path}`, { headers: { Authorization: `Bearer ${key}` } });

interface Column {
  id: string;
  options: string[];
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
    title: named(prop(primary, "name"))[0] ?? null,
    columns: fields.flatMap((f) => {
      const [name] = named(prop(f, "name"));
      return name ? [{ id: text(prop(f, "id"), 100) ?? name, name, type: text(prop(f, "type"), 50) ?? "", options: asArray(prop(prop(f, "options"), "choices")).flatMap((c) => named(prop(c, "name"))) }] : [];
    }),
  };
}

const tablesOf = async (key: string, base: string) => asArray(prop(await get(key, `/meta/bases/${encodeURIComponent(base)}/tables`), "tables")).flatMap((t) => readTable(t) ?? []);

/** Linked records come as ids and people as objects: neither is a value a card can use. */
function cell(v: unknown): unknown {
  if (Array.isArray(v)) return v.filter((x) => typeof x === "string" && !/^rec[A-Za-z0-9]{14}$/.test(x)).join(", ") || undefined;
  return v;
}

export function airtableItem(record: unknown, base: string, table: Table, said: Choices = {}): ExternalItem | null {
  const id = text(prop(record, "id"), 100);
  const fields = asObject(prop(record, "fields"));
  if (!id || !fields) return null;
  const choices = settled(said, table.columns.map((c) => c.name));
  const only = (type: string) => {
    const of = table.columns.filter((c) => c.type === type);
    return of.length === 1 && unclaimed(choices, of[0].name) && !(type === "date" && otherDate(of[0].name)) ? cell(prop(fields, of[0].name)) : null;
  };
  // It leaves out a box that isn't ticked, which is an answer like any other.
  const boxes = Object.fromEntries(table.columns.flatMap((c) => (c.type === "checkbox" ? [[c.name, false]] : [])));
  const row = Object.fromEntries(Object.entries({ ...boxes, ...fields }).flatMap(([k, v]) => (k === table.title ? [] : [[k, cell(v)]])));
  return rowItem(row, {
    id,
    title: table.title ? cell(prop(fields, table.title)) : null,
    url: `https://airtable.com/${encodeURIComponent(base)}/${encodeURIComponent(table.id)}/${encodeURIComponent(id)}`,
    status: only("singleSelect"),
    due: only("date"),
  }, choices);
}

const KIND: Record<string, Cell["kind"]> = { singleLineText: "text", multilineText: "text", richText: "text", date: "date", dateTime: "date", singleSelect: "choice", checkbox: "tick" };

interface AirtableCell extends Cell {
  type: string;
  raw: unknown;
}
interface AirtableRow {
  record: unknown;
  base: string;
  table: Table;
  columns: AirtableCell[];
  fallback: Fallbacks;
}

function airtableRow(record: unknown, base: string, table: Table): AirtableRow {
  const columns = table.columns.filter((c) => c.name !== table.title).map((c): AirtableCell => {
    const raw = prop(prop(record, "fields"), c.name);
    return { id: c.id, name: c.name, type: c.type, raw, kind: KIND[c.type] ?? "fixed", value: cell(raw), options: c.options };
  });
  const only = (type: string) => {
    const of = columns.filter((c) => c.type === type);
    return of.length === 1 ? of : [];
  };
  return { record, base, table, columns, fallback: { status: only("singleSelect"), due: only("date") } };
}

function airtableCell(c: AirtableCell, v: string | boolean | null): unknown {
  if (c.type !== "dateTime" || v === null) return v;
  const was = text(c.raw, 40);
  return was ? onDay(was, String(v)) : `${v}T12:00:00.000Z`;
}

const path = (base: string, table: string, record?: string) => `/${encodeURIComponent(base)}/${encodeURIComponent(table)}${record ? `/${encodeURIComponent(record)}` : ""}`;
const change = (key: string, method: string, at: string, fields: Record<string, unknown>) =>
  apiJson<unknown>("Airtable", `${API}${at}`, { headers: { Authorization: `Bearer ${key}` }, write: true, once: method === "POST", method, body: { fields } });
const tableOf = async (key: string, base: string, id: string) => (await tablesOf(key, base)).find((t) => t.id === id) ?? null;

const airtableWriter = makeWriter<AirtableRow>({
  label: "Airtable",
  async fetch({ secrets, siteId, scopeKey }, ref) {
    const base = siteId ?? "";
    const record = await orGone(get(secrets.apiKey, path(base, scopeKey, ref.id)));
    const table = record ? await tableOf(secrets.apiKey, base, scopeKey) : null;
    return table && airtableRow(record, base, table);
  },
  item: ({ record, base, table }, { config }) => airtableItem(record, base, table, parseChoices(config)),
  description: ({ columns }, { config }) => columnFor("description", columns, [], parseChoices(config))?.raw,
  lacks: ({ columns, fallback }, ctx) => tableLacks(columns, fallback, ctx),
  async change(job) {
    const { ctx, changes, wants, raw, refuse } = job;
    const { base, table } = raw;
    const { fields, body } = merged(tableCells(job, "Airtable", raw.columns, raw.fallback), (c, v) => airtableCell(c as AirtableCell, v));
    if (wants("title")) {
      const first = table.columns.find((c) => c.name === table.title);
      if (!first || KIND[first.type] !== "text") refuse("title", `Airtable works out “${table.title ?? "its first column"}” by itself. Change it there.`);
      else {
        body[first.id] = changes.title;
        fields.push("title");
      }
    }
    if (!fields.length) return raw;
    // No typecast: with it, Airtable would add an option it hasn't got.
    const record = await job.attempt(fields, () => change(ctx.secrets.apiKey, "PATCH", path(base, ctx.scopeKey, job.ref.id), body));
    return record ? airtableRow(record, base, table) : null;
  },
  async create({ secrets, siteId, scopeKey }, title) {
    const base = siteId ?? "";
    const table = await tableOf(secrets.apiKey, base, scopeKey);
    const first = table?.columns.find((c) => c.name === table.title);
    if (!first || KIND[first.type] !== "text") throw new RefusedError("Airtable", "that table's first column isn't one we can write a title in");
    const id = text(prop(await change(secrets.apiKey, "POST", path(base, scopeKey), { [first.id]: title }), "id"), 100);
    return id ? { id, key: null } : null;
  },
});

export const airtableAdapter: ProviderAdapter = {
  provider: "AIRTABLE",
  writer: airtableWriter,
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
  async columns({ secrets, siteId, scopeKey }) {
    const table = await tableOf(secrets.apiKey, siteId ?? "", scopeKey);
    if (!table) throw new ProviderError("That table isn't in Airtable any more, or the token can't see it.", false, 422);
    const { columns, fallback } = airtableRow({}, siteId ?? "", table);
    return offered(columns, fallback);
  },
  async *items({ secrets, siteId, scopeKey, note, config }) {
    const choices = parseChoices(config);
    const base = siteId ?? "";
    const table = (await tablesOf(secrets.apiKey, base)).find((t) => t.id === scopeKey);
    if (!table) throw new ProviderError("That table isn't in Airtable any more, or the token can't see it.", false, 422);
    const items: ExternalItem[] = [];
    let offset: string | null = null;
    do {
      const res: unknown = await get(secrets.apiKey, `/${encodeURIComponent(base)}/${encodeURIComponent(scopeKey)}?pageSize=100${offset ? `&offset=${encodeURIComponent(offset)}` : ""}`);
      items.push(...asArray(prop(res, "records")).flatMap((r) => airtableItem(r, base, table, choices) ?? []));
      offset = text(prop(res, "offset"), 1000);
      if (offset && items.length >= FEED_MAX_ITEMS) {
        note(`Only the first ${FEED_MAX_ITEMS.toLocaleString("en-GB")} records were read.`);
        break;
      }
    } while (offset);
    yield* withBlankReleases(items);
  },
};
