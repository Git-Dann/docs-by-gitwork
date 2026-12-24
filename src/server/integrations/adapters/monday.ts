/**
 * monday.com: a board's items, over its GraphQL API with a personal token (CLAUDE.md §448).
 * Columns are read by name like a feed's, then by kind: a Status column is the status and a Date
 * or Timeline column the due date, whatever the board calls them. No Status column: the group is.
 */

import { parseChoices, settled, unclaimed, type Choices } from "@/lib/integrations/columns";
import { asArray, prop, text, type ExternalItem } from "@/lib/integrations/item";
import { columnFor, named, otherDate, rowItem, withBlankReleases } from "@/lib/integrations/feed-map";
import { COMMENT_PAGES, externalComment, madeComment } from "@/server/integrations/adapters/comment-parts";
import { apiJson } from "@/server/integrations/adapters/http";
import { hookId } from "@/server/integrations/adapters/hook-parts";
import { ProviderError, ReadOnlyKeyError, RefusedError, type ProviderAdapter, type ProviderHooks, type ProviderScope, type ProviderComments, type ExternalComment } from "@/server/integrations/adapters/types";
import { merged, offered, shiftDays, tableCells, tableLacks, type Column, type Fallbacks } from "@/server/integrations/adapters/table";
import { makeWriter } from "@/server/integrations/adapters/writer";

const ENDPOINT = "https://api.monday.com/v2";
/** Required on every call, and each lasts about a year: monday.com's versioning page has the dates. */
const VERSION = "2026-10";
const PAGE = 100;
const ITEM = "id name url updated_at state group { title } column_values { type text column { title } }";

async function query(key: string, q: string, variables: Record<string, unknown> = {}, write = false, version = VERSION): Promise<unknown> {
  const res = await apiJson<unknown>("monday.com", ENDPOINT, { method: "POST", headers: { Authorization: key, "API-Version": version }, body: { query: q, variables }, errorsInBody: true, write, once: q.startsWith("mutation Create") });
  const error = asArray(prop(res, "errors"))[0];
  if (error) {
    const code = text(prop(prop(error, "extensions"), "code"), 100) ?? "";
    if (/LIMIT(?!ATION)|COMPLEXITY|CONCURRENCY|TEMPORARILY/i.test(code)) throw new ProviderError("monday.com asked us to slow down. The next sync will carry on.", false, 503);
    const said = text(prop(error, "message"), 200);
    if (write) {
      if (/UNAUTHORI[SZ]ED|PERMISSION|FORBIDDEN|ACCESS_DENIED/i.test(code)) throw new ReadOnlyKeyError("monday.com");
      if (/INTERNAL/i.test(code)) throw new ProviderError("monday.com had a problem of its own. The next sync will try again.");
      if (!/UNAUTHENTICATED|NOT_AUTHENTICATED/i.test(code)) throw new RefusedError("monday.com", said);
    }
    const auth = /UNAUTHENTICATED|UNAUTHORIZED|NOT_AUTHENTICATED/i.test(code);
    throw new ProviderError(auth ? "monday.com refused the token. It may have been regenerated." : `monday.com couldn't answer: ${said ?? "unknown error"}`, auth, 422);
  }
  return prop(res, "data");
}

/** Links to other boards: their words aren't always given, so an empty one may not be. */
const LINKED = ["board_relation", "mirror", "dependency"];

/** "2026-12-01 - 2026-12-20" is due on the 20th; "2026-12-20 09:00" on the 20th too. */
const lastDay = (v: unknown) => text(v, 100)?.match(/\d{4}-\d{2}-\d{2}/g)?.at(-1) ?? null;

export function mondayItem(n: unknown, said: Choices = {}): ExternalItem | null {
  const id = text(prop(n, "id"), 100);
  if (!id) return null;
  const cells = asArray(prop(n, "column_values")).map((c) => ({ name: text(prop(prop(c, "column"), "title"), 300) ?? "", type: text(prop(c, "type"), 50) ?? "", text: text(prop(c, "text"), 50_000) }));
  const choices = settled(said, cells.map((c) => c.name));
  const only = (...types: string[]) => {
    const of = cells.filter((c) => types.includes(c.type));
    return of.length === 1 && unclaimed(choices, of[0].name) && !(types[0] !== "status" && otherDate(of[0].name)) ? of[0].text : null;
  };
  // Two columns can share a name: the first is the one we read, and the one we change.
  const row: Record<string, unknown> = {};
  for (const c of cells) if (!Object.hasOwn(row, c.name)) row[c.name] = ["date", "timeline"].includes(c.type) ? lastDay(c.text) : LINKED.includes(c.type) && !c.text ? undefined : c.text;
  return rowItem(row, {
    id,
    title: prop(n, "name"),
    url: prop(n, "url"),
    updatedAt: prop(n, "updated_at"),
    archived: ["archived", "deleted"].includes(text(prop(n, "state"), 50) ?? ""),
    status: cells.some((c) => c.type === "status") ? only("status") : prop(prop(n, "group"), "title"),
    due: lastDay(only("date") ?? only("timeline")),
  }, choices);
}

const KIND: Record<string, Column["kind"]> = { text: "text", long_text: "text", date: "date", timeline: "date", status: "choice", checkbox: "tick" };
/** The group an item is in, which is its status on a board with no Status column. */
const GROUP = "\u0000group";

interface MondayColumn extends Column {
  type: string;
  shown: string | null;
  raw: unknown;
}
interface MondayRow {
  item: unknown;
  columns: MondayColumn[];
  fallback: Fallbacks;
  groups: { id: string; name: string }[];
}

function parsed(v: unknown): unknown {
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
}

function mondayRow(item: unknown): MondayRow {
  const board = prop(item, "board");
  const settings = new Map(asArray(prop(board, "columns")).map((c) => [text(prop(c, "id"), 200), parsed(prop(c, "settings"))]));
  const columns = asArray(prop(item, "column_values")).flatMap((c): MondayColumn[] => {
    const id = text(prop(c, "id"), 200);
    const type = text(prop(c, "type"), 50) ?? "";
    const shown = text(prop(c, "text"), 1_000_000);
    if (!id) return [];
    const options = asArray(prop(settings.get(id), "labels")).flatMap((l) => (prop(l, "is_deactivated") === true ? [] : named(prop(l, "label"))));
    const dates = shown?.match(/\d{4}-\d{2}-\d{2}/g) ?? [];
    return [{ id, name: text(prop(prop(c, "column"), "title"), 300) ?? "", type, shown, raw: prop(c, "value"), kind: KIND[type] ?? "fixed", value: KIND[type] === "date" ? lastDay(shown) : shown, options, from: type === "timeline" ? (dates[0] ?? null) : null }];
  });
  const groups = asArray(prop(board, "groups")).flatMap((g) => {
    const id = text(prop(g, "id"), 200);
    return id ? [{ id, name: text(prop(g, "title"), 200) ?? "" }] : [];
  });
  const only = (type: string) => {
    const of = columns.filter((c) => c.type === type);
    return of.length === 1 ? of : [];
  };
  const inGroup: MondayColumn = { id: GROUP, name: "Group", type: "group", kind: "choice", shown: null, raw: null, value: text(prop(prop(item, "group"), "title"), 200), options: groups.map((g) => g.name) };
  return { item, columns, groups, fallback: { status: columns.some((c) => c.type === "status") ? only("status") : [inGroup], due: [...only("date"), ...only("timeline")] } };
}

function mondayCell(c: MondayColumn, v: string | boolean | null): unknown {
  if (c.type === "group") return undefined;
  if (v === null || v === false) return null;
  if (c.type === "checkbox") return { checked: "true" };
  if (c.type === "status") return { label: v };
  if (c.type === "long_text") return { text: v };
  if (c.type === "timeline") return { from: c.from ?? v, to: v };
  if (c.type !== "date") return v;
  const was = parsed(c.raw);
  const [day, time, shown] = [text(prop(was, "date"), 10), text(prop(was, "time"), 8), lastDay(c.shown)];
  if (!day || !time || !shown) return { date: v };
  // Its time is kept in UTC and shown in the client's own zone.
  const at = shiftDays(`${day}T${time}Z`, shown, String(v)).toISOString();
  return { date: at.slice(0, 10), time: at.slice(11, 19) };
}

/** Only this version says whether long text is more than words. If it can't, we don't risk it. */
const RICH_VERSION = "2027-01";
async function formatted(key: string, item: string, column: string): Promise<string | null> {
  const data = await query(key, "query ($id: [ID!], $column: [String!]) { items(ids: $id) { column_values(ids: $column) { ... on LongTextValue { rich_text(format: html) } } } }", { id: [item], column: [column] }, false, RICH_VERSION).catch((err: unknown) => {
    if (err instanceof ProviderError && err.status === 503) throw err;
    return null;
  });
  if (!data) return "We couldn't check whether monday.com's version has formatting, which ours would remove. Change it in monday.com.";
  const html = prop(asArray(prop(asArray(prop(data, "items"))[0], "column_values"))[0], "rich_text");
  return typeof html === "string" && /<(?!\/?(p|br|div|span)\b)[a-z]/i.test(html) ? "monday.com's version has formatting, which ours would remove. Change it in monday.com." : null;
}

const mondayWriter = makeWriter<MondayRow>({
  label: "monday.com",
  titleMax: 255,
  async fetch({ secrets, scopeKey }, ref) {
    const item = asArray(
      prop(await query(secrets.apiKey, "query ($id: [ID!]) { items(ids: $id) { id name url updated_at state group { title } board { id groups { id title } columns { id settings } } column_values { id type text value column { title } } } }", { id: [ref.id] }), "items"),
    )[0];
    const here = item && text(prop(prop(item, "board"), "id"), 100) === scopeKey && !["archived", "deleted"].includes(text(prop(item, "state"), 50) ?? "");
    return here ? mondayRow(item) : null;
  },
  item: ({ item }, { config }) => mondayItem(item, parseChoices(config)),
  description: ({ columns }, { config }) => columnFor("description", columns, [], parseChoices(config))?.shown,
  lacks: ({ columns, fallback }, ctx) => tableLacks(columns, fallback, ctx),
  async change(job) {
    const { ctx, changes, wants, raw, ref } = job;
    const key = ctx.secrets.apiKey;
    const cells = tableCells(job, "monday.com", raw.columns, raw.fallback);
    const { fields, body } = merged(cells, (c, v) => mondayCell(c as MondayColumn, v));
    const words = columnFor("description", raw.columns, [], parseChoices(ctx.config));
    const why = words?.type === "long_text" && words.shown && wants("description") ? await formatted(key, ref.id, words.id) : null;
    if (words && why) {
      job.refuse("description", why);
      delete body[words.id];
      fields.splice(fields.indexOf("description"), 1);
    }
    if (wants("title")) {
      body.name = changes.title;
      fields.push("title");
    }
    // Never create_labels_if_missing: a status it hasn't got is refused instead.
    if (fields.length) await job.attempt(fields, () => query(key, "mutation Update($item: ID!, $board: ID!, $values: JSON!) { change_multiple_column_values(item_id: $item, board_id: $board, column_values: $values) { id } }", { item: ref.id, board: ctx.scopeKey, values: JSON.stringify(body) }, true));
    const group = [...(cells.get("status") ?? [])].find(([c]) => c.id === GROUP)?.[1];
    const to = group ? raw.groups.find((g) => g.name === group)?.id : undefined;
    if (to && wants("status")) await job.attempt(["status"], () => query(key, "mutation Move($item: ID!, $group: String!) { move_item_to_group(item_id: $item, group_id: $group) { id } }", { item: ref.id, group: to }, true));
    return null;
  },
  async create({ secrets, scopeKey }, name) {
    const id = text(prop(prop(await query(secrets.apiKey, "mutation Create($board: ID!, $name: String!) { create_item(board_id: $board, item_name: $name) { id } }", { board: scopeKey, name }, true), "create_item"), "id"), 100);
    return id ? { id, key: null } : null;
  },
});

/** Each is a subscription of its own there. */
const MONDAY_EVENTS = ["create_item", "change_column_value", "change_name", "item_moved_to_any_group", "item_restored", "create_update"];
const dropMonday = (key: string, id: string) => query(key, "mutation Drop($id: ID!) { delete_webhook(id: $id) { id } }", { id }, true);

const mondayHooks: ProviderHooks = {
  // Only an app's own notifications are signed, and this is a person's token: the address is what's checked.
  async subscribe({ secrets, scopeKey }, url) {
    const ids: string[] = [];
    try {
      for (const event of MONDAY_EVENTS) {
        const made = await query(secrets.apiKey, "mutation CreateHook($board: ID!, $url: String!, $event: WebhookEventType!) { create_webhook(board_id: $board, url: $url, event: $event) { id } }", { board: scopeKey, url, event }, true);
        ids.push(hookId("monday.com", prop(prop(made, "create_webhook"), "id")));
      }
    } catch (err) {
      for (const id of ids) await dropMonday(secrets.apiKey, id).catch(() => undefined);
      throw err;
    }
    return { id: ids.join(",") };
  },
  async unsubscribe({ secrets }, id) {
    // The client may have deleted one of them: that's no reason to leave the rest.
    for (const one of id.split(",")) await dropMonday(secrets.apiKey, one).catch(() => undefined);
  },
  about(payload) {
    const id = text(prop(prop(payload, "event"), "pulseId"), 100);
    return id ? [{ id, key: null }] : [];
  },
};

const html = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");

/** monday.com calls them updates. */
const mondayComments: ProviderComments = {
  everywhere: true,
  async read({ secrets, scopeKey }, since) {
    const out: ExternalComment[] = [];
    for (let page = 1; page <= COMMENT_PAGES; page++) {
      const board = asArray(prop(await query(secrets.apiKey, "query ($board: [ID!], $page: Int!) { boards(ids: $board) { updates(limit: 100, page: $page) { id item_id text_body created_at creator { name } } } }", { board: [scopeKey], page }), "boards"))[0];
      const list = asArray(prop(board, "updates"));
      const recent = list.flatMap((u) => externalComment(since, { id: prop(u, "id"), item: { id: prop(u, "item_id") }, author: prop(prop(u, "creator"), "name"), body: prop(u, "text_body"), at: prop(u, "created_at") }));
      out.push(...recent);
      // Newest first, and it can't be asked for "since".
      if (list.length < 100 || !recent.length) break;
    }
    return out;
  },
  async add({ secrets }, item, body) {
    const made = await query(secrets.apiKey, "mutation CreateUpdate($item: ID!, $body: String!) { create_update(item_id: $item, body: $body) { id } }", { item: item.id, body: html(body) }, true);
    return madeComment("monday.com", prop(prop(made, "create_update"), "id"));
  },
};

export const mondayAdapter: ProviderAdapter = {
  provider: "MONDAY",
  writer: mondayWriter,
  hooks: mondayHooks,
  comments: mondayComments,
  oldestFirst: false,
  async account({ secrets }) {
    return text(prop(prop(await query(secrets.apiKey, "query { me { id name } }"), "me"), "name"), 200);
  },
  async listScopes({ secrets }) {
    const out: ProviderScope[] = [];
    for (let page = 1; page <= 10; page++) {
      const boards = asArray(prop(await query(secrets.apiKey, `query ($page: Int!) { boards(limit: ${PAGE}, page: $page, state: active) { id name url type workspace { id name } } }`, { page }), "boards"));
      for (const b of boards) {
        const id = text(prop(b, "id"), 100);
        // Docs, and the hidden boards that hold subitems, come back as boards too.
        if (!id || (prop(b, "type") ?? "board") !== "board") continue;
        const space = prop(b, "workspace");
        out.push({ id, name: text(prop(b, "name"), 200) ?? "Untitled board", url: text(prop(b, "url"), 2000), groupId: text(prop(space, "id"), 100) ?? "main", groupName: text(prop(space, "name"), 200) ?? "Main workspace" });
      }
      if (boards.length < PAGE) break;
    }
    return out;
  },
  async columns({ secrets, scopeKey }) {
    const board = asArray(prop(await query(secrets.apiKey, "query ($board: [ID!]) { boards(ids: $board) { columns { id title type } } }", { board: [scopeKey] }), "boards"))[0];
    if (!board) throw new ProviderError("That board isn't in monday.com any more, or the token can't see it.", false, 422);
    const cells = asArray(prop(board, "columns")).filter((c) => !["name", "subtasks"].includes(text(prop(c, "type"), 50) ?? ""));
    const { columns, fallback } = mondayRow({ column_values: cells.map((c) => ({ id: prop(c, "id"), type: prop(c, "type"), text: null, column: { title: prop(c, "title") } })) });
    return offered(columns, fallback);
  },
  async *items({ secrets, scopeKey, since, config }) {
    const choices = parseChoices(config);
    let data = prop(asArray(prop(await query(secrets.apiKey, `query ($board: [ID!]) { boards(ids: $board) { items_page(limit: ${PAGE}) { cursor items { ${ITEM} } } } }`, { board: [scopeKey] }), "boards"))[0], "items_page");
    if (!data) throw new ProviderError("That board isn't in monday.com any more, or the token can't see it.", false, 422);
    for (;;) {
      const items = withBlankReleases(asArray(prop(data, "items")).flatMap((n) => mondayItem(n, choices) ?? []));
      // It can't be asked for what changed, so what hasn't is dropped here.
      for (const i of items) if (!since || !i.updatedAt || i.updatedAt >= since) yield i;
      const cursor = text(prop(data, "cursor"), 5000);
      if (!cursor) return;
      data = prop(await query(secrets.apiKey, `query ($cursor: String!) { next_items_page(limit: ${PAGE}, cursor: $cursor) { cursor items { ${ITEM} } } }`, { cursor }), "next_items_page");
    }
  },
};
