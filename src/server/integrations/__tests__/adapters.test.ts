/**
 * Each tool's adapter (CLAUDE.md §445) against replies shaped like the real API's: what is asked
 * for, how pages are followed, and what each item becomes. No key ever travels in an address.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExternalItem } from "@/lib/integrations/item";
import type { FetchContext, ProviderAdapter } from "@/server/integrations/adapters/types";

const feed = vi.hoisted(() => ({ calls: [] as unknown[][], reply: null as null | (() => Response) }));
vi.mock("@/server/pulse-lite/url-guard", () => {
  class UrlNotScannableError extends Error {}
  return {
    UrlNotScannableError,
    fetchScannableUrl: async (...a: unknown[]) => {
      feed.calls.push(a);
      if (String(a[0]).includes("10.0.0.1")) throw new UrlNotScannableError("That address can't be scanned.");
      return feed.reply!();
    },
  };
});

import { apiJson, retryWait } from "@/server/integrations/adapters/http";
import { ProviderError } from "@/server/integrations/adapters/types";
import { linearAdapter } from "@/server/integrations/adapters/linear";
import { githubAdapter } from "@/server/integrations/adapters/github";
import { trelloAdapter } from "@/server/integrations/adapters/trello";
import { asanaAdapter } from "@/server/integrations/adapters/asana";
import { clickupAdapter } from "@/server/integrations/adapters/clickup";
import { feedAdapter } from "@/server/integrations/adapters/feed";

interface Call {
  url: URL;
  headers: Record<string, string>;
  body: { query: string; variables: Record<string, unknown> } | undefined;
}
let calls: Call[] = [];
let answer: (c: Call) => unknown = () => ({});

beforeEach(() => {
  calls = [];
  feed.calls.length = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const c: Call = { url: new URL(url), headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    const r = answer(c);
    return r instanceof Response ? r : new Response(JSON.stringify(r), { status: 200 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const SECRETS = { apiKey: "KEY-abc", apiToken: "TOKEN-xyz" };
const SINCE = new Date("2026-12-01T00:00:00.000Z");
const source = { connectionId: "c", workspaceId: "w", secrets: SECRETS, sites: [] };
async function read(a: ProviderAdapter, scopeKey: string, since: Date | null = null, secrets: Record<string, string> = SECRETS) {
  const out: ExternalItem[] = [];
  const notes: string[] = [];
  const ctx: FetchContext = { ...source, secrets, siteId: null, scopeKey, config: null, since, startedAt: new Date(), note: (m) => void notes.push(m) };
  for await (const i of a.items(ctx)) out.push(i);
  return { items: out, notes };
}
const noKeyInAddresses = () => {
  for (const c of calls) expect(c.url.href).not.toMatch(/KEY-abc|TOKEN-xyz/);
};

describe("Linear", () => {
  const issue = (n: number, over = {}) => ({ id: `id${n}`, identifier: `ENG-${n}`, title: `T${n}`, description: "**md**", url: `https://linear.app/a/issue/ENG-${n}`, updatedAt: "2026-12-02T00:00:00.000Z", archivedAt: null, dueDate: "2027-01-01", priority: 1, state: { name: "Todo", type: "unstarted" }, parent: null, ...over });
  it("follows the cursor and maps by the state's kind, not its name", async () => {
    answer = (c) =>
      c.body!.variables.after
        ? { data: { issues: { nodes: [issue(3, { state: { name: "Whatever", type: "canceled" }, priority: 4, archivedAt: "2026-12-02T00:00:00Z", parent: { id: "id1" } })], pageInfo: { hasNextPage: false } } } }
        : { data: { issues: { nodes: [issue(1), issue(2, { state: { name: "In Review", type: "started" }, priority: 0 })], pageInfo: { hasNextPage: true, endCursor: "CUR" } } } };
    const { items } = await read(linearAdapter, "team1", SINCE);
    expect(items.map((i) => [i.key, i.fields.status, i.fields.priority, i.archived, i.parentId])).toEqual([
      ["ENG-1", "TODO", "HIGH", false, null],
      ["ENG-2", "IN_REVIEW", "MEDIUM", false, null],
      ["ENG-3", "DONE", "LOW", true, "id1"],
    ]);
    expect(calls[0].body!.variables).toEqual({ team: "team1", after: null, since: SINCE.toISOString() });
    expect(calls[0].headers.Authorization).toBe("KEY-abc");
  });
  it("tells a refused key (a 200 or 400 with errors) from another failure", async () => {
    answer = () => ({ errors: [{ message: "Authentication required", extensions: { code: "AUTHENTICATION_ERROR" } }] });
    await expect(linearAdapter.listScopes(source)).rejects.toMatchObject({ needsReconnect: true });
    answer = () => ({ errors: [{ message: "Query too complex" }] });
    await expect(linearAdapter.listScopes(source)).rejects.toMatchObject({ needsReconnect: false, message: "Linear couldn't answer: Query too complex" });
  });
  it("lists teams under the workspace", async () => {
    answer = () => ({ data: { organization: { id: "o", name: "Acme", urlKey: "acme" }, teams: { nodes: [{ id: "t", key: "ENG", name: "Engineering" }] } } });
    expect(await linearAdapter.listScopes(source)).toEqual([{ id: "t", name: "Engineering", url: "https://linear.app/acme/team/ENG", groupId: "o", groupName: "Acme" }]);
  });
});

describe("GitHub", () => {
  const at = (n: number) => new Date(Date.UTC(2026, 11, 1) + n * 1000).toISOString();
  const issue = (n: number, over = {}) => ({ id: n, number: n, title: `T${n}`, body: "b", state: "open", html_url: `https://github.com/a/b/issues/${n}`, updated_at: at(n), labels: [], ...over });
  it("leaves out pull requests and reads labels for what open and closed can't say", async () => {
    answer = () => [issue(1, { labels: [{ name: "in progress" }, { name: "P1" }] }), issue(2, { pull_request: {} }), issue(3, { state: "closed" }), issue(4, { milestone: { due_on: "2027-02-01T08:00:00Z" } })];
    const { items } = await read(githubAdapter, "a/b", SINCE);
    expect(items.map((i) => [i.key, i.fields.status, i.fields.priority, i.fields.dueDate])).toEqual([
      ["#1", "DOING", "HIGH", null],
      ["#3", "DONE", "MEDIUM", null],
      ["#4", "TODO", "MEDIUM", "2027-02-01"],
    ]);
    expect(calls[0].url.pathname).toBe("/repos/a/b/issues");
    expect(calls[0].url.searchParams.get("since")).toBe(SINCE.toISOString());
    noKeyInAddresses();
  });
  it("pages by time, so an issue edited while it reads doesn't push another off the page", async () => {
    let all = Array.from({ length: 250 }, (_, i) => issue(i + 1));
    answer = (c) => {
      const since = c.url.searchParams.get("since");
      const page = Number(c.url.searchParams.get("page"));
      const out = all.filter((i) => !since || i.updated_at >= since).slice((page - 1) * 100, page * 100);
      // Someone edits issue 1 after the first page is read: it moves to the end.
      if (calls.length === 1) all = [...all.slice(1), { ...all[0], updated_at: at(9999) }];
      return out;
    };
    const { items } = await read(githubAdapter, "a/b");
    expect(new Set(items.map((i) => i.key)).size).toBe(250);
    expect(calls.length).toBeLessThan(6);
  });
  it("still ends when more than a page changed in the same second", async () => {
    const all = Array.from({ length: 230 }, (_, i) => issue(i + 1, { updated_at: at(1) }));
    answer = (c) => all.slice((Number(c.url.searchParams.get("page")) - 1) * 100, Number(c.url.searchParams.get("page")) * 100);
    expect((await read(githubAdapter, "a/b")).items).toHaveLength(230);
  });
  it("can't be sent to another path by a repository's name", async () => {
    answer = () => [];
    await read(githubAdapter, "a/b?x=1#y");
    expect(calls[0].url.pathname).toBe("/repos/a/b%3Fx%3D1%23y/issues");
    expect(calls[0].url.host).toBe("api.github.com");
  });
});

describe("Trello", () => {
  it("reads a card's list as its status, keeps the key out of the address, and drops what hasn't changed", async () => {
    const c = (id: string, over = {}) => ({ id, idShort: 1, name: id, desc: "", due: "2027-01-02T17:00:00.000Z", dueComplete: false, closed: false, idList: "l1", labels: [], dateLastActivity: "2026-12-05T00:00:00Z", shortUrl: "https://trello.com/c/x", ...over });
    answer = (x) => (x.url.pathname.endsWith("/lists") ? [{ id: "l1", name: "In Progress" }, { id: "l2", name: "Backlog" }] : [c("a"), c("b", { dueComplete: true }), c("c", { idList: "l2", closed: true, labels: [{ name: "Urgent" }] }), c("old", { dateLastActivity: "2026-01-01T00:00:00Z" })]);
    const { items } = await read(trelloAdapter, "board", SINCE);
    expect(items.map((i) => [i.id, i.fields.status, i.archived, i.fields.priority, i.fields.dueDate])).toEqual([
      ["a", "DOING", false, "MEDIUM", "2027-01-02"],
      ["b", "DONE", false, "MEDIUM", "2027-01-02"],
      ["c", "BACKLOG", true, "HIGH", "2027-01-02"],
    ]);
    expect(calls[0].headers.Authorization).toBe('OAuth oauth_consumer_key="KEY-abc", oauth_token="TOKEN-xyz"');
    noKeyInAddresses();
  });
  it("asks for older cards until a page is short", async () => {
    const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: String(from - i).padStart(8, "0"), name: "x", idList: "l1" }));
    answer = (x) => (x.url.pathname.endsWith("/lists") ? [] : x.url.searchParams.get("before") ? page(1000, 3) : page(2000, 1000));
    expect((await read(trelloAdapter, "b")).items).toHaveLength(1003);
    expect(calls[2].url.searchParams.get("before")).toBe("00001001");
  });
});

describe("Asana", () => {
  it("follows offsets, and takes the section in THIS project as the status", async () => {
    const t = (gid: string, over = {}) => ({ gid, name: gid, notes: "", completed: false, due_on: "2027-03-01", modified_at: "2026-12-05T00:00:00Z", permalink_url: "https://app.asana.com/0/0/1", parent: null, memberships: [{ project: { gid: "other" }, section: { name: "Done" } }, { project: { gid: "p1" }, section: { name: "In review" } }], ...over });
    answer = (c) => (c.url.searchParams.get("offset") ? { data: [t("b", { completed: true })], next_page: null } : { data: [t("a"), t("s", { resource_subtype: "section" })], next_page: { offset: "OFF" } });
    const { items } = await read(asanaAdapter, "p1", SINCE);
    expect(items.map((i) => [i.id, i.fields.status, i.fields.dueDate])).toEqual([["a", "IN_REVIEW", "2027-03-01"], ["b", "DONE", "2027-03-01"]]);
    expect(calls[0].url.searchParams.get("modified_since")).toBe(SINCE.toISOString());
    expect(calls[0].headers.Authorization).toBe("Bearer KEY-abc");
  });
  it("lists the projects in every workspace", async () => {
    answer = (c) => (c.url.pathname.endsWith("/workspaces") ? { data: [{ gid: "w1", name: "One" }, { gid: "w2", name: "Two" }] } : { data: [{ gid: `p-${c.url.searchParams.get("workspace")}`, name: "Site" }] });
    expect((await asanaAdapter.listScopes(source)).map((s) => [s.id, s.groupName])).toEqual([["p-w1", "One"], ["p-w2", "Two"]]);
  });
});

describe("ClickUp", () => {
  it("believes ClickUp on what's finished, never a status's name", async () => {
    const t = (id: string, status: unknown, over = {}) => ({ id, custom_id: null, name: id, status, priority: { priority: "urgent" }, date_updated: "1796083200000", due_date: "1798070400000", url: "https://app.clickup.com/t/1", ...over });
    answer = (c) =>
      c.url.searchParams.get("page") === "0"
        ? { tasks: [t("a", { status: "QA complete", type: "custom" }), t("b", { status: "in progress", type: "custom" }, { parent: "a", custom_id: "WEB-2" })], last_page: false }
        : { tasks: [t("c", { status: "Shipped", type: "closed" })], last_page: true };
    const { items } = await read(clickupAdapter, "list1", SINCE);
    expect(items.map((i) => [i.key, i.fields.status, i.parentId, i.fields.dueDate])).toEqual([
      ["a", "IN_REVIEW", null, "2026-12-24"],
      ["WEB-2", "DOING", "a", "2026-12-24"],
      ["c", "DONE", null, "2026-12-24"],
    ]);
    expect(calls[0].url.searchParams.get("date_updated_gt")).toBe(String(SINCE.getTime()));
  });
  it("lists loose lists and lists in folders", async () => {
    answer = (c) => {
      const p = c.url.pathname;
      if (p.endsWith("/team")) return { teams: [{ id: "9", name: "T" }] };
      if (p.endsWith("/space")) return { spaces: [{ id: "s", name: "Web" }] };
      return p.endsWith("/list") ? { lists: [{ id: "1", name: "Bugs" }] } : { folders: [{ name: "App", lists: [{ id: "2", name: "iOS" }] }] };
    };
    expect((await clickupAdapter.listScopes(source)).map((s) => [s.id, s.name, s.groupName])).toEqual([["1", "Bugs", "Web"], ["2", "App / iOS", "Web"]]);
  });
});

describe("a data feed", () => {
  const secrets = { url: "https://api.acme.test/tasks?key=s3cret", authorization: "Bearer zzz" };
  it("goes through the address guard, and its header never follows a redirect to another host", async () => {
    feed.reply = () => new Response('[{"id":1,"name":"A"},{"id":2}]');
    const { items, notes } = await read(feedAdapter, "feed", null, secrets);
    expect(items).toHaveLength(1);
    expect(notes).toEqual(["1 row was skipped: no title, or the same id twice."]);
    expect(feed.calls[0][1]).toMatchObject({ headers: { Authorization: "Bearer zzz" } });
    expect(feed.calls[0][3]).toEqual({ sameOriginRedirectsOnly: true });
    expect(calls).toHaveLength(0);
  });
  it("names the site but never the address, which can hold a key", async () => {
    feed.reply = () => new Response('[{"id":1,"name":"A"}]');
    const [scope] = await feedAdapter.listScopes({ ...source, secrets });
    expect(scope.name).toBe("api.acme.test (1 item)");
    expect(JSON.stringify(scope)).not.toContain("s3cret");
  });
  it("says what's wrong in words", async () => {
    await expect(read(feedAdapter, "feed", null, { url: "http://10.0.0.1/x" })).rejects.toThrow("That address can't be used.");
    feed.reply = () => new Response("", { status: 401 });
    await expect(read(feedAdapter, "feed", null, secrets)).rejects.toMatchObject({ needsReconnect: true, status: 422 });
  });
});

describe("the shared HTTP layer", () => {
  const go = () => apiJson("Tool", "https://api.tool.test/x", { headers: { Authorization: "KEY-abc" } });
  it.each([
    [401, true, /refused the key/],
    [403, true, /can't see that/],
    [404, false, /can't find that/],
    [500, false, /\(500\)/],
  ])("%s: reconnect %s, in words, without our API repeating the status or the key", async (status, needsReconnect, message) => {
    answer = () => new Response("KEY-abc secret detail", { status });
    const err = (await go().catch((e: unknown) => e)) as ProviderError;
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.message).toMatch(message);
    expect(err.message).not.toContain("KEY-abc");
    expect(err.needsReconnect).toBe(needsReconnect);
    expect([401, 403, 404]).not.toContain(err.status);
  });
  it("waits when asked to, then carries on", async () => {
    vi.useFakeTimers();
    answer = () => (calls.length === 1 ? new Response("", { status: 429, headers: { "retry-after": "5" } }) : { ok: 1 });
    const p = go();
    await vi.advanceTimersByTimeAsync(4_900);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(await p).toEqual({ ok: 1 });
  });
  it("doesn't sit out a long wait, and it isn't a broken key", async () => {
    answer = () => new Response("", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 1800) } });
    await expect(go()).rejects.toMatchObject({ needsReconnect: false, message: expect.stringMatching(/slow down/) });
    expect(calls).toHaveLength(1);
  });
  it("a plain 403 isn't a rate limit", () => expect(retryWait(new Response("", { status: 403, headers: { "x-ratelimit-remaining": "12" } }), 0)).toBeNull());
});
