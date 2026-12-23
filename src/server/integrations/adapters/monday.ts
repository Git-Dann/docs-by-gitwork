/**
 * monday.com: a board's items, over its GraphQL API with a personal token (CLAUDE.md §448).
 * Columns are read by name like a feed's, then by kind: a Status column is the status and a Date
 * or Timeline column the due date, whatever the board calls them. No Status column: the group is.
 */

import { asArray, prop, text, type ExternalItem } from "@/lib/integrations/item";
import { rowItem, withBlankReleases } from "@/lib/integrations/feed-map";
import { apiJson } from "@/server/integrations/adapters/http";
import { ProviderError, type ProviderAdapter, type ProviderScope } from "@/server/integrations/adapters/types";

const ENDPOINT = "https://api.monday.com/v2";
/** Required on every call, and each lasts about a year: monday.com's versioning page has the dates. */
const VERSION = "2026-10";
const PAGE = 100;
const ITEM = "id name url updated_at state group { title } column_values { type text column { title } }";

async function query(key: string, q: string, variables: Record<string, unknown> = {}): Promise<unknown> {
  const res = await apiJson<unknown>("monday.com", ENDPOINT, { method: "POST", headers: { Authorization: key, "API-Version": VERSION }, body: { query: q, variables } });
  const error = asArray(prop(res, "errors"))[0];
  if (error) {
    const code = text(prop(prop(error, "extensions"), "code"), 100) ?? "";
    if (/LIMIT|COMPLEXITY|CONCURRENCY/i.test(code)) throw new ProviderError("monday.com asked us to slow down. The next sync will carry on.", false, 503);
    const auth = /UNAUTHENTICATED|UNAUTHORIZED|NOT_AUTHENTICATED/i.test(code);
    throw new ProviderError(auth ? "monday.com refused the token. It may have been regenerated." : `monday.com couldn't answer: ${text(prop(error, "message"), 200) ?? "unknown error"}`, auth, 422);
  }
  return prop(res, "data");
}

/** Links to other boards: their words aren't always given, so an empty one may not be. */
const LINKED = ["board_relation", "mirror", "dependency"];

/** "2026-12-01 - 2026-12-20" is due on the 20th; "2026-12-20 09:00" on the 20th too. */
const lastDay = (v: unknown) => text(v, 100)?.match(/\d{4}-\d{2}-\d{2}/g)?.at(-1) ?? null;

export function mondayItem(n: unknown): ExternalItem | null {
  const id = text(prop(n, "id"), 100);
  if (!id) return null;
  const cells = asArray(prop(n, "column_values")).map((c) => ({ name: text(prop(prop(c, "column"), "title"), 300) ?? "", type: text(prop(c, "type"), 50) ?? "", text: text(prop(c, "text"), 50_000) }));
  const only = (...types: string[]) => {
    const of = cells.filter((c) => types.includes(c.type));
    return of.length === 1 ? of[0].text : null;
  };
  const row = Object.fromEntries(cells.map((c) => [c.name, ["date", "timeline"].includes(c.type) ? lastDay(c.text) : LINKED.includes(c.type) && !c.text ? undefined : c.text]));
  return rowItem(row, {
    id,
    title: prop(n, "name"),
    url: prop(n, "url"),
    updatedAt: prop(n, "updated_at"),
    archived: ["archived", "deleted"].includes(text(prop(n, "state"), 50) ?? ""),
    status: cells.some((c) => c.type === "status") ? only("status") : prop(prop(n, "group"), "title"),
    due: lastDay(only("date") ?? only("timeline")),
  });
}

export const mondayAdapter: ProviderAdapter = {
  provider: "MONDAY",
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
  async *items({ secrets, scopeKey, since }) {
    let data = prop(asArray(prop(await query(secrets.apiKey, `query ($board: [ID!]) { boards(ids: $board) { items_page(limit: ${PAGE}) { cursor items { ${ITEM} } } } }`, { board: [scopeKey] }), "boards"))[0], "items_page");
    if (!data) throw new ProviderError("That board isn't in monday.com any more, or the token can't see it.", false, 422);
    for (;;) {
      const items = withBlankReleases(asArray(prop(data, "items")).flatMap((n) => mondayItem(n) ?? []));
      // It can't be asked for what changed, so what hasn't is dropped here.
      for (const i of items) if (!since || !i.updatedAt || i.updatedAt >= since) yield i;
      const cursor = text(prop(data, "cursor"), 5000);
      if (!cursor) return;
      data = prop(await query(secrets.apiKey, `query ($cursor: String!) { next_items_page(limit: ${PAGE}, cursor: $cursor) { cursor items { ${ITEM} } } }`, { cursor }), "next_items_page");
    }
  },
};
