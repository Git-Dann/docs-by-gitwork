/**
 * GitLab, Notion, Airtable and monday.com (CLAUDE.md §448), against replies shaped as their API
 * documentation shows them, and the rules every adapter keeps whatever it's sent.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExternalItem } from "@/lib/integrations/item";
import type { FetchContext, ProviderAdapter } from "@/server/integrations/adapters/types";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/server/pulse-lite/url-guard", () => ({ UrlNotScannableError: class extends Error {}, fetchScannableUrl: async () => new Response("{}") }));
vi.mock("@/server/integrations/credentials", () => ({ accessTokenFor: async () => "KEY-abc" }));

import { ADAPTERS } from "@/server/integrations/adapters";
import { PROVIDERS } from "@/lib/integrations/providers";

type Call = { url: URL; method: string; headers: Record<string, string>; body: Record<string, unknown> | undefined };
let calls: Call[] = [];
let answer: (c: Call) => unknown = () => ({});
beforeEach(() => {
  calls = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const c: Call = { url: new URL(url), method: init.method ?? "GET", headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    const r = answer(c);
    return r instanceof Response ? r : new Response(JSON.stringify(r));
  });
});
afterEach(() => void vi.unstubAllGlobals());

const secrets = { apiKey: "KEY-abc", apiToken: "KEY-abc", url: "https://a.test/feed" };
const source = { connectionId: "c", workspaceId: "w", secrets, sites: [{ id: "g", url: "https://a.test", name: "A" }] };
const context = (scopeKey: string, over: Partial<FetchContext> = {}): FetchContext => ({ ...source, siteId: "g", scopeKey, config: null, since: null, startedAt: new Date(), note: () => undefined, ...over });
async function read(a: ProviderAdapter, scopeKey: string, over: Partial<FetchContext> = {}): Promise<ExternalItem[]> {
  const out: ExternalItem[] = [];
  for await (const i of a.items(context(scopeKey, over))) out.push(i);
  return out;
}

describe("GitLab", () => {
  const issue = (n: number, over = {}) => ({ id: 1000 + n, iid: n, title: `Issue ${n}`, description: "x", state: "opened", labels: ["In progress"], due_date: "2027-01-05", web_url: `https://gitlab.com/a/b/-/issues/${n}`, updated_at: new Date(Date.parse("2026-12-01T00:00:00Z") + n * 1000).toISOString(), milestone: { id: 9 }, assignees: [{ name: "Sam" }], ...over });
  it("reads issues in full, by time, whatever happens while it's reading", async () => {
    const all = Array.from({ length: 230 }, (_, i) => issue(i + 1));
    answer = (c) => {
      const after = c.url.searchParams.get("updated_after");
      const from = all.filter((i) => !after || i.updated_at > after);
      const page = Number(c.url.searchParams.get("page"));
      return from.slice((page - 1) * 100, page * 100);
    };
    const items = await read(ADAPTERS.GITLAB, "42");
    expect(new Set(items.map((i) => i.id)).size).toBe(230);
    expect(items[0]).toMatchObject({ key: "#1", releaseId: "9", fields: { status: "DOING", dueDate: "2027-01-05" }, meta: { assignee: "Sam" } });
    expect(calls[0].headers["PRIVATE-TOKEN"]).toBe("KEY-abc");
  });
  it("reads milestones as releases", async () => {
    answer = () => [{ id: 9, title: "2.1", start_date: "2027-01-01", due_date: "2027-01-31", state: "active" }, { id: 8, title: "2.0", start_date: null, due_date: null, state: "closed" }];
    expect(await ADAPTERS.GITLAB.releases!(context("42"))).toMatchObject([{ id: "9", name: "2.1", startDate: "2027-01-01", endDate: "2027-01-31", released: false }, { id: "8", released: true }]);
    expect(calls[0].url.pathname).toBe("/api/v4/projects/42/milestones");
  });
});

describe("Notion", () => {
  const page = (id: string, properties: object, over = {}) => ({ object: "page", id, url: `https://www.notion.so/${id}`, last_edited_time: "2026-12-01T10:00:00.000Z", in_trash: false, properties, ...over });
  const title = (t: string) => ({ type: "title", title: [{ plain_text: t }] });
  it("reads a database's rows by what each column is", async () => {
    answer = (c) =>
      c.body?.start_cursor
        ? { results: [page("p2", { Task: title("Second"), Stage: { type: "status", status: { name: "Done" } } })], has_more: false, next_cursor: null }
        : {
            results: [
              page("p1", {
                Task: title("Rebuild checkout"),
                Stage: { type: "status", status: { name: "In progress" } },
                When: { type: "date", date: { start: "2027-01-01", end: "2027-01-20" } },
                Priority: { type: "select", select: { name: "High" } },
                Sprint: { type: "select", select: { name: "Sprint 4" } },
                Ref: { type: "unique_id", unique_id: { prefix: "WEB", number: 12 } },
                Notes: { type: "rich_text", rich_text: [{ plain_text: "Some " }, { plain_text: "notes" }] },
                Owner: { type: "people", people: [{ name: "Sam" }] },
              }),
              page("gone", { Task: title("Old") }, { in_trash: true }),
              page("blank", { Task: { type: "title", title: [] } }),
            ],
            has_more: true,
            next_cursor: "next",
          };
    const items = await read(ADAPTERS.NOTION, "ds1", { since: new Date("2026-11-30T00:00:00Z") });
    expect(items.map((i) => i.id)).toEqual(["p1", "gone", "p2"]);
    expect(items[0]).toMatchObject({ key: "WEB-12", url: "https://www.notion.so/p1", releaseName: "Sprint 4", fields: { title: "Rebuild checkout", status: "DOING", dueDate: "2027-01-20", priority: "HIGH" } });
    expect(items[1].archived).toBe(true);
    expect(calls[0].headers["Notion-Version"]).toBe("2025-09-03");
    expect(calls[0].body).toMatchObject({ filter: { last_edited_time: { on_or_after: "2026-11-30T00:00:00.000Z" } } });
  });
  it("lists the databases it's been given", async () => {
    answer = (c) => (c.url.pathname.endsWith("/users/me") ? { name: "Foundry", bot: { workspace_name: "Acme" } } : { results: [{ id: "ds1", title: [{ plain_text: "Roadmap" }] }, { id: "ds2", title: [], in_trash: true }], has_more: false });
    expect(await ADAPTERS.NOTION.listScopes(source)).toEqual([{ id: "ds1", name: "Roadmap", url: null, groupId: "notion", groupName: "Acme" }]);
  });
});

describe("Airtable", () => {
  const tables = { tables: [{ id: "tbl1", name: "Tasks", primaryFieldId: "f1", fields: [{ id: "f1", name: "Thing", type: "singleLineText" }, { id: "f2", name: "Stage", type: "singleSelect" }, { id: "f3", name: "When", type: "date" }, { id: "f4", name: "Milestone", type: "multipleRecordLinks" }] }] };
  it("reads every record, titled by the table's first column", async () => {
    answer = (c) =>
      c.url.pathname.startsWith("/v0/meta")
        ? tables
        : c.url.searchParams.get("offset")
          ? { records: [{ id: "rec2", fields: { Thing: "Second" } }, { id: "rec3", fields: {} }] }
          : { records: [{ id: "rec1", fields: { Thing: "First", Stage: "In progress", When: "2027-01-05", Milestone: ["recABCDEFGHIJKLMN"] } }], offset: "o1" };
    const items = await read(ADAPTERS.AIRTABLE, "tbl1", { siteId: "app1" });
    expect(items.map((i) => i.id)).toEqual(["rec1", "rec2"]);
    expect(items[0]).toMatchObject({ url: "https://airtable.com/app1/tbl1/rec1", fields: { title: "First", status: "DOING", dueDate: "2027-01-05" } });
    // A linked record is only an id: no use as a release's name.
    expect(items[0].releaseId).toBeUndefined();
  });
  it("says when the table has gone", async () => {
    answer = () => ({ tables: [] });
    await expect(read(ADAPTERS.AIRTABLE, "tbl1", { siteId: "app1" })).rejects.toThrow(/isn't in Airtable any more/);
  });
});

describe("monday.com", () => {
  const cell = (t: string, type: string, text: string | null) => ({ type, text, column: { title: t } });
  const row = (id: string, cells: object[], over = {}) => ({ id, name: `Item ${id}`, url: `https://acme.monday.com/boards/1/pulses/${id}`, updated_at: "2026-12-01T10:00:00Z", state: "active", group: { title: "Doing" }, column_values: cells, ...over });
  it("reads a board by the kind of each column, over every page", async () => {
    answer = (c) =>
      String(c.body?.query).includes("next_items_page")
        ? { data: { next_items_page: { cursor: null, items: [row("3", [])] } } }
        : { data: { boards: [{ items_page: { cursor: "n", items: [row("1", [cell("Where it's at", "status", "Done"), cell("Dates", "timeline", "2027-01-01 - 2027-01-20"), cell("Sprint", "dropdown", "Sprint 4")]), row("2", [], { state: "archived" })] } }] } };
    const items = await read(ADAPTERS.MONDAY, "1");
    expect(items).toMatchObject([
      { id: "1", releaseName: "Sprint 4", fields: { title: "Item 1", status: "DONE", dueDate: "2027-01-20" } },
      { id: "2", archived: true },
      { id: "3", fields: { status: "DOING" } },
    ]);
    expect(calls[0].headers).toMatchObject({ Authorization: "KEY-abc", "API-Version": "2026-10" });
    calls = [];
    expect(await read(ADAPTERS.MONDAY, "1", { since: new Date("2026-12-02T00:00:00Z") })).toEqual([]);
  });
  it("reads an error that comes back as a success", async () => {
    answer = () => ({ errors: [{ message: "Daily limit", extensions: { code: "DAILY_LIMIT_EXCEEDED" } }] });
    await expect(read(ADAPTERS.MONDAY, "1")).rejects.toMatchObject({ message: expect.stringMatching(/slow down/), needsReconnect: false });
    answer = () => ({ errors: [{ message: "Not Authenticated", extensions: { code: "UNAUTHENTICATED" } }] });
    await expect(read(ADAPTERS.MONDAY, "1")).rejects.toMatchObject({ needsReconnect: true });
  });
  it("offers boards, not the hidden ones that hold subitems", async () => {
    answer = () => ({ data: { boards: [{ id: "1", name: "Work", url: "https://x", type: "board", workspace: null }, { id: "2", name: "Subitems of Work", type: "sub_items_board" }] } });
    expect(await ADAPTERS.MONDAY.listScopes(source)).toMatchObject([{ id: "1", groupName: "Main workspace" }]);
  });
});

describe("every adapter", () => {
  const ones = PROVIDERS.filter((p) => p.auth === "key" || p.auth === "oauth");
  const attempt = async (f: () => Promise<unknown>) => f().then(() => null, (e: unknown) => e as Error);
  const everything = (a: ProviderAdapter) => [() => a.account(source, "g"), () => a.listScopes(source), () => read(a, "a/b"), () => a.releases?.(context("a/b")) ?? Promise.resolve([])];

  it("is there for every provider, and lists releases only where the picker says so", () => {
    for (const p of PROVIDERS) expect(ADAPTERS[p.id]?.provider, p.id).toBe(p.id);
    for (const p of PROVIDERS) if (ADAPTERS[p.id].releases) expect(p.releases, p.id).toBe(true);
  });
  it.each(ones)("$id: a nonsense reply is an empty answer or an error in words", async (p) => {
    for (const junk of [{}, [], null, "x", 4, { data: null }, { results: [null, 1, { id: {} }] }, [null, { id: [] }]]) {
      answer = () => junk;
      for (const f of everything(ADAPTERS[p.id])) {
        const e = await attempt(f);
        expect(e instanceof TypeError || e instanceof RangeError, `${p.id} ${JSON.stringify(junk)}: ${e?.stack}`).toBe(false);
      }
    }
  });
  it.each(ones)("$id: a refused key is said so, and never repeated or put in an address", async (p) => {
    answer = () => new Response(JSON.stringify({ message: "KEY-abc is wrong" }), { status: 401 });
    const e = await attempt(() => ADAPTERS[p.id].listScopes(source));
    if (calls.length) expect(e?.message).toBeTruthy();
    expect(e?.message ?? "").not.toContain("KEY-abc");
    answer = () => ({});
    for (const f of everything(ADAPTERS[p.id])) await attempt(f);
    for (const c of calls) {
      expect(c.url.href).not.toContain("KEY-abc");
      expect(c.url.protocol).toBe("https:");
    }
  });
});
