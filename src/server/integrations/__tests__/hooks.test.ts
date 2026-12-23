/**
 * Being told of changes as they happen (CLAUDE.md §480), for every tool that offers it: how it's
 * asked for, what's believed, and that one call reads one item rather than the whole board.
 */
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Row } from "./fake-db";

const h = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof import("./fake-db").fakeDb>, refusal: null as string | null, busy: false }));
vi.mock("@/lib/prisma", async () => {
  h.db = (await import("./fake-db")).fakeDb();
  return { prisma: h.db.prisma };
});
vi.mock("@/lib/encryption", () => ({ encrypt: (s: string) => `sealed:${s}`, decrypt: (s: string) => s.replace(/^sealed:/, "") }));
vi.mock("@/server/workspaces/gate", () => ({ ACTIVE_WORKSPACE: {}, workspaceRefusal: async () => h.refusal }));
vi.mock("@/server/rate-limit", () => ({
  assertWithinRateLimit: async () => {
    if (h.busy) throw new Error("slow down");
  },
}));
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: vi.fn(async () => undefined) }));
vi.mock("@/server/public-links", () => ({ loadPublicHost: async () => null }));
vi.mock("@/server/integrations/credentials", () => ({
  accessTokenFor: async () => "token",
  openSecrets: () => ({ apiKey: "KEY-abc", apiToken: "TOKEN-xyz" }),
  sealSecrets: () => "",
  sealTokens: () => "",
  markNeedsReconnect: async () => undefined,
}));

import { disconnectConnection, listClientConnections, setSendChanges } from "@/server/integrations/connections";
import { runConnectionSync, runWaiting } from "@/server/integrations/engine";
import { askToBeTold, HOOK_PROVIDERS, hookInUse, receiveHook } from "@/server/integrations/hooks";
import { syncWaiting } from "@/server/integrations/sync";
import { hashToken } from "@/server/integrations/tokens";
import { asana, clickup, github, gitlab, json, linear, monday, trello, type FakeTool } from "./two-way-tools";

const T = () => h.db.tables;
const scope = { workspaceId: "ws1", clientId: "c1" };
const conn = () => T().connections[0];
/** The first item's card, wherever the tool lists it. */
let first = "";
const card = () => T().tasks.find((c) => c.id === first)!;
const hmac = (secret: string, body: string) => createHmac("sha256", secret).update(body).digest("hex");

interface Hooked {
  tool: FakeTool;
  /** Its answer to being asked; null for a request that isn't about that. */
  answer(method: string, url: URL, body: Row): Response | null;
  /** What it was asked to call, and what it signs with. */
  address(body: Row): string;
  /** A call about an item. */
  call(id: string, secret: string): { body: string; headers: Record<string, string> };
  signs: boolean;
}

const gql = (b: Row) => String(b.query ?? "");
const vars = (b: Row) => (b.variables ?? {}) as Row;
let asked: { method: string; path: string; body: Row }[] = [];
let handshake: { status: number; headers?: Record<string, string> } | null = null;

const TOOLS: Hooked[] = [
  {
    tool: github(),
    answer: (m, u) => (/\/hooks(\/|$)/.test(u.pathname) ? (m === "POST" ? json({ id: 77 }, 201) : json(null, 204)) : null),
    address: (b) => String((b.config as Row).url),
    call: (id, secret) => {
      const body = JSON.stringify({ action: "edited", issue: { id: 5000 + Number(id), number: Number(id) } });
      return { body, headers: { "x-hub-signature-256": `sha256=${hmac(secret, body)}` } };
    },
    signs: true,
  },
  {
    tool: gitlab(),
    answer: (m, u) => (/\/hooks(\/|$)/.test(u.pathname) ? (m === "POST" ? json({ id: 77 }, 201) : json(null, 204)) : null),
    address: (b) => String(b.url),
    call: (id, secret) => ({ body: JSON.stringify({ object_kind: "issue", object_attributes: { id: gitlabId(id), iid: Number(id) } }), headers: { "x-gitlab-token": secret } }),
    signs: true,
  },
  {
    tool: linear(),
    answer: (_m, _u, b) => (gql(b).includes("webhookCreate") ? json({ data: { webhookCreate: { success: true, webhook: { id: "hook-1" } } } }) : gql(b).includes("webhookDelete") ? json({ data: { webhookDelete: { success: true } } }) : null),
    address: (b) => String((vars(b).input as Row).url),
    call: (id, secret) => {
      const body = JSON.stringify({ action: "update", type: "Issue", data: { id: externalId(id) } });
      return { body, headers: { "linear-signature": hmac(secret, body) } };
    },
    signs: true,
  },
  {
    tool: trello(),
    answer: (m, u) => (u.pathname.startsWith("/1/webhooks") ? json({ id: "hook-1" }) : null),
    address: (b) => String(b.callbackURL),
    call: (id) => ({ body: JSON.stringify({ action: { type: "updateCard", data: { card: { id: externalId(id) } } } }), headers: {} }),
    signs: false,
  },
  {
    tool: asana(),
    answer: (m, u) => (u.pathname.includes("/webhooks") ? json({ data: m === "POST" ? { gid: "hook-1" } : {}, ...(m === "POST" ? { "X-Hook-Secret": "asana-made-this" } : {}) }) : null),
    address: (b) => String((b.data as Row).target),
    call: (id) => {
      const body = JSON.stringify({ events: [{ action: "changed", resource: { gid: externalId(id), resource_type: "task" } }, { action: "added", resource: { gid: "9", resource_type: "story" } }] });
      return { body, headers: { "x-hook-signature": hmac("asana-made-this", body) } };
    },
    signs: true,
  },
  {
    tool: clickup(),
    answer: (m, u) => {
      if (/\/webhook(\/|$)/.test(u.pathname)) return m === "POST" ? json({ id: "hook-1", webhook: { id: "hook-1", secret: "clickup-made-this" } }) : json({});
      if (u.pathname.endsWith("/team")) return json({ teams: [{ id: "7" }, { id: "8" }] });
      if (u.pathname.endsWith("/space")) return json({ spaces: u.pathname.includes("/8/") ? [{ id: "s1" }] : [] });
      return m === "GET" && /\/list\/[^/]+$/.test(u.pathname) && asked.length === 0 ? json({ id: "1", space: { id: "s1" } }) : null;
    },
    address: (b) => String(b.endpoint),
    call: (id) => {
      const body = JSON.stringify({ event: "taskUpdated", task_id: externalId(id) });
      return { body, headers: { "x-signature": hmac("clickup-made-this", body) } };
    },
    signs: true,
  },
  {
    tool: monday(),
    answer: (_m, _u, b) => (gql(b).includes("create_webhook") ? json({ data: { create_webhook: { id: String(asked.length) } } }) : gql(b).includes("delete_webhook") ? json({ data: { delete_webhook: { id: "1" } } }) : null),
    address: (b) => String(vars(b).url),
    call: (id) => ({ body: JSON.stringify({ event: { type: "update_column_value", pulseId: Number(externalId(id)) } }), headers: {} }),
    signs: false,
  },
];

const externalId = (_n: string) => String(T().links.find((l) => l.localId === first)!.externalId);
const gitlabId = externalId;

let calls: string[] = [];
function connect(t: Hooked) {
  t.tool.reset();
  h.db.reset();
  h.refusal = null;
  h.busy = false;
  calls = [];
  asked = [];
  handshake = null;
  T().connections.push({ id: "conn1", ...scope, provider: t.tool.provider, status: "CONNECTED", scopeKey: t.tool.scopeKey, scopeName: "Acme", siteId: t.tool.siteId ?? null, siteUrl: null, siteName: null, credentials: "x", config: null, createdById: "u1", sendChanges: true, lastSyncedAt: null, syncLockedUntil: null, hookId: null, hookSecret: null, hookKeyHash: null, hookAskedAt: null, hookHeardAt: null, createdAt: new Date() });
  vi.stubGlobal("fetch", async (address: string, init: RequestInit) => {
    const url = new URL(address);
    const body = init.body ? (JSON.parse(String(init.body)) as Row) : {};
    const method = init.method ?? "GET";
    calls.push(`${method} ${url.pathname}`);
    const own = t.answer(method, url, body);
    if (own) {
      if (method !== "GET") {
        asked.push({ method, path: url.pathname, body });
        // Asana calls the address, with the secret, before it answers.
        if (t.tool.provider === "ASANA" && method === "POST") handshake = await receiveHook(keyOf(t.address(body)), new Headers({ "x-hook-secret": "asana-made-this" }), "");
      }
      return own;
    }
    const r = t.tool.handle(method, url, body);
    return new Response(r.status === 204 ? null : await r.text(), { status: r.status });
  });
}
const keyOf = (address: string) => address.split("/").pop()!;
const secretNow = () => String(conn().hookSecret).replace("sealed:", "");

beforeEach(() => {
  process.env.NEXTAUTH_URL = "https://foundry.example";
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-02T00:00:00Z") });
});
afterEach(() => {
  delete process.env.NEXTAUTH_URL;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("covers every tool that offers it", () => {
  expect([...HOOK_PROVIDERS].sort()).toEqual(["JIRA", ...TOOLS.map((t) => t.tool.provider)].sort());
});

describe.each(TOOLS.map((t) => [t.tool.provider, t] as const))("%s", (_name, t) => {
  let key = "";
  beforeEach(async () => {
    connect(t);
    t.tool.put("1");
    t.tool.put("2");
    await runConnectionSync("conn1");
    first = String(T().tasks.find((c) => c.title === "Item 1")!.id);
    asked = [];
    expect(await askToBeTold("conn1")).toBe(true);
    key = keyOf(t.address(asked[0].body));
  });

  it("asks with a secret address, kept only as a hash", async () => {
    expect(t.address(asked[0].body)).toBe(`https://foundry.example/api/integration-hook/${key}`);
    expect(conn()).toMatchObject({ hookKeyHash: hashToken(key), hookError: null });
    expect(JSON.stringify(conn())).not.toContain(key);
    expect(await hookInUse(key)).toBe(true);
    expect(await hookInUse("x".repeat(43))).toBe(false);
    if (t.tool.provider === "ASANA") expect(handshake).toMatchObject({ status: 200, headers: { "x-hook-secret": "asana-made-this" } });
  });

  it("brings across the one item it's told about, and nothing else is read", async () => {
    t.tool.client("1", { title: "Changed there" });
    const { body, headers } = t.call("1", secretNow());
    expect(await receiveHook(key, new Headers(headers), body)).toMatchObject({ status: 200, look: ["conn1"] });
    const at = conn().lastSyncedAt;
    calls = [];
    await syncWaiting("conn1");
    expect(card().title).toBe("Changed there");
    expect(calls.length).toBeLessThanOrEqual(2);
    expect(T().nudges).toEqual([]);
    // The scheduled run's place is its own.
    expect(conn()).toMatchObject({ lastSyncedAt: at, syncLockedUntil: null });
    expect((await listClientConnections("ws1", "c1"))[0].instant).toBe(true);
  });

  it("sends an edit made here without reading the board", async () => {
    await h.db.prisma.task.updateMany({ where: { id: card().id }, data: { title: "Ours" } });
    await syncWaiting("conn1");
    expect(t.tool.see("1").title).toBe("Ours");
    // The call our own change sets off changes nothing.
    vi.setSystemTime(Date.now() + 6 * 60_000);
    const { body, headers } = t.call("1", secretNow());
    await receiveHook(key, new Headers(headers), body);
    await syncWaiting("conn1");
    expect(card().title).toBe("Ours");
    expect(T().comments).toEqual([]);
  });

  it("believes only the tool", async () => {
    const { body, headers } = t.call("1", secretNow());
    expect(await receiveHook("y".repeat(43), new Headers(headers), body)).toMatchObject({ status: 410, look: [] });
    if (!t.signs) return;
    expect(await receiveHook(key, new Headers(), body)).toMatchObject({ status: 403, look: [] });
    const forged = t.call("1", "not-the-secret");
    if (JSON.stringify(forged) !== JSON.stringify({ body, headers })) expect(await receiveHook(key, new Headers(forged.headers), forged.body)).toMatchObject({ status: 403 });
    expect(await receiveHook(key, new Headers({ "x-hook-secret": "swapped" }), body)).toMatchObject({ status: 403 });
    expect(T().nudges).toEqual([]);
    expect(conn().hookHeardAt).toBeNull();
  });

  it("is cancelled when the connection goes, or stops sending", async () => {
    asked = [];
    await setSendChanges({ ...scope, connectionId: "conn1", actorId: "u1", sendChanges: false });
    expect(asked.length).toBeGreaterThan(0);
    expect(conn()).toMatchObject({ hookId: null, hookKeyHash: null, hookSecret: null, hookAskedAt: expect.any(Date) });
    expect(await askToBeTold("conn1")).toBe(false);
    await setSendChanges({ ...scope, connectionId: "conn1", actorId: "u1", sendChanges: true });
    expect(conn().hookAskedAt).toBeNull();
    asked = [];
    expect(await askToBeTold("conn1")).toBe(true);
    asked = [];
    await disconnectConnection({ ...scope, connectionId: "conn1", actorId: "u1" });
    expect(asked.length).toBeGreaterThan(0);
    expect(conn()).toMatchObject({ status: "DISCONNECTED", hookId: null, hookKeyHash: null });
  });
});

describe("whatever the tool", () => {
  const t = TOOLS[0];
  let key = "";
  beforeEach(async () => {
    connect(t);
    t.tool.put("1");
    await runConnectionSync("conn1");
    first = String(T().tasks.find((c) => c.title === "Item 1")!.id);
    asked = [];
    await askToBeTold("conn1");
    key = keyOf(t.address(asked[0].body));
  });
  const ring = (id = "1") => {
    const { body, headers } = t.call(id, secretNow());
    return receiveHook(key, new Headers(headers), body);
  };

  it("carries on with the regular check when the key isn't allowed to ask", async () => {
    vi.stubGlobal("fetch", async () => json({ message: "Resource not accessible by personal access token" }, 403));
    expect(await askToBeTold("conn1")).toBe(false);
    expect(conn()).toMatchObject({ status: "CONNECTED", hookId: null, hookKeyHash: null, hookError: expect.stringContaining("GitHub") });
    expect(conn().lastSyncError ?? null).toBeNull();
  });

  it("asks afresh for a new address and drops the old one", async () => {
    asked = [];
    await askToBeTold("conn1");
    expect(asked.map((a) => a.method)).toEqual(["DELETE", "POST"]);
    expect(await ring()).toMatchObject({ status: 410 });
  });

  it("takes a suspended business's calls and does nothing with them", async () => {
    h.refusal = "suspended";
    expect(await ring()).toMatchObject({ status: 200, look: [] });
    expect(T().nudges).toEqual([]);
  });

  it("looks at everything, once, when there's a flood or no telling which", async () => {
    h.busy = true;
    await ring();
    await ring();
    expect(T().nudges.map((n) => n.externalId)).toEqual(["*"]);
    t.tool.client("1", { title: "Found by looking" });
    await syncWaiting("conn1");
    expect(card().title).toBe("Found by looking");
    expect(T().nudges).toEqual([]);
  });

  it("leaves nothing behind when it's disconnected while asking", async () => {
    const real = t.answer;
    let n = 0;
    vi.spyOn(t, "answer").mockImplementation((m, u, b) => {
      if (m === "POST" && u.pathname.endsWith("/hooks") && !n++) Object.assign(conn(), { hookKeyHash: null, hookId: null, status: "DISCONNECTED" });
      return real(m, u, b);
    });
    asked = [];
    expect(await askToBeTold("conn1")).toBe(false);
    vi.restoreAllMocks();
    expect(asked.map((a) => a.method)).toEqual(["DELETE", "POST", "DELETE"]);
    expect(conn()).toMatchObject({ hookId: null, hookKeyHash: null });
  });

  it("asks again in an hour after a bad moment, in a week after a no", async () => {
    const wait = () => Date.now() - (conn().hookAskedAt as Date).getTime();
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 502, headers: { "retry-after": "3600" } }));
    await askToBeTold("conn1");
    expect(wait()).toBe(7 * 86_400_000 - 3_600_000);
    vi.stubGlobal("fetch", async () => json({}, 403));
    await askToBeTold("conn1");
    expect(wait()).toBe(0);
  });

  it("stops for a while when it's told to slow down, and keeps what's waiting", async () => {
    await ring();
    const working = globalThis.fetch;
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 429, headers: { "retry-after": "3600" } }));
    await syncWaiting("conn1");
    expect((conn().waitUntil as Date).getTime()).toBe(Date.now() + 30 * 60_000);
    vi.stubGlobal("fetch", working);
    t.tool.client("1", { title: "Later" });
    await ring();
    await syncWaiting("conn1");
    expect(T().nudges).toHaveLength(1);
    vi.setSystemTime(Date.now() + 31 * 60_000);
    await syncWaiting("conn1");
    expect(card().title).toBe("Later");
  });

  it("reads a Trello board afresh when a list is renamed", async () => {
    connect(TOOLS[3]);
    TOOLS[3].tool.put("1");
    await runConnectionSync("conn1");
    await askToBeTold("conn1");
    const k = keyOf(TOOLS[3].address(asked[0].body));
    await receiveHook(k, new Headers(), JSON.stringify({ action: { type: "updateList", data: { list: { id: "l1", name: "Done" } } } }));
    expect(T().nudges.map((n) => n.externalId)).toEqual(["**"]);
    expect(await runWaiting("conn1")).toEqual({ status: "everything", full: true });
  });

  it("keeps what arrives during a sync for the next minute", async () => {
    conn().syncLockedUntil = new Date(Date.now() + 60_000);
    await ring();
    await syncWaiting("conn1");
    expect(T().nudges).toHaveLength(1);
  });

  it("answers monday.com's question about the address, and nobody else's", async () => {
    connect(TOOLS[6]);
    await askToBeTold("conn1");
    const k = keyOf(TOOLS[6].address(asked[0].body));
    expect(await receiveHook(k, new Headers(), '{"challenge":"abc"}')).toEqual({ status: 200, body: { challenge: "abc" }, look: [] });
  });
});

describe("Jira's one shared address", () => {
  const jwt = (secret: string, exp = Date.now() / 1000 + 60, alg = "HS256") => {
    const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
    const head = `${part({ alg, typ: "JWT" })}.${part({ exp })}`;
    return `Bearer ${head}.${createHmac("sha256", secret).update(head).digest("base64url")}`;
  };
  const about = (self: string, ids = [1000]) => JSON.stringify({ webhookEvent: "jira:issue_updated", matchedWebhookIds: ids, issue: { id: "10001", key: "ABC-1", self } });
  const ring = (auth: string, body: string) => receiveHook("jira", new Headers({ authorization: auth }), body);

  beforeEach(() => {
    h.db.reset();
    h.refusal = null;
    h.busy = false;
    process.env.ATLASSIAN_CLIENT_SECRET = "app-secret";
    const base = { ...scope, provider: "JIRA", status: "CONNECTED", scopeKey: "ABC", credentials: "x", sendChanges: true, hookId: "1000", hookHeardAt: null, syncLockedUntil: null };
    T().connections.push({ id: "one", ...base, siteId: "cloud-1", siteUrl: "https://one.atlassian.net" }, { id: "two", ...base, workspaceId: "ws2", siteId: "cloud-2", siteUrl: "https://two.atlassian.net" });
  });
  afterEach(() => void delete process.env.ATLASSIAN_CLIENT_SECRET);

  it("finds whose it is by the id and the site, however the site is written", async () => {
    expect((await ring(jwt("app-secret"), about("https://one.atlassian.net/rest/api/2/issue/10001"))).look).toEqual(["one"]);
    expect((await ring(jwt("app-secret"), about("https://api.atlassian.com/ex/jira/cloud-2/rest/api/2/issue/10001"))).look).toEqual(["two"]);
    expect((await ring(jwt("app-secret"), about("https://one.atlassian.net.evil.example/rest"))).look).toEqual([]);
    expect((await ring(jwt("app-secret"), about("https://one.atlassian.net/rest/x", [5]))).look).toEqual([]);
    expect(T().nudges).toMatchObject([{ connectionId: "one", externalId: "10001", externalKey: "ABC-1" }, { connectionId: "two" }]);
  });

  it("takes nothing that isn't signed by Atlassian for us", async () => {
    const body = about("https://one.atlassian.net/rest/api/2/issue/10001");
    for (const auth of ["", "Bearer a.b.c", jwt("another-secret"), jwt("app-secret", Date.now() / 1000 - 3600), jwt("app-secret", undefined, "none")]) expect((await ring(auth, body)).status).toBe(403);
    delete process.env.ATLASSIAN_CLIENT_SECRET;
    expect((await ring(jwt(""), body)).status).toBe(403);
  });

  it("asks Jira for the project's issues and versions, and reads why it said no", async () => {
    process.env.NEXTAUTH_URL = "https://foundry.example";
    let reply: unknown = { webhookRegistrationResult: [{ createdWebhookId: 2000 }] };
    const sent: Row[] = [];
    vi.stubGlobal("fetch", async (_a: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)) as Row);
      return init.method === "DELETE" ? new Response("", { status: 202 }) : json(reply);
    });
    expect(await askToBeTold("one")).toBe(true);
    expect(sent).toMatchObject([{ webhookIds: [1000] }, { url: "https://foundry.example/api/integration-hook/jira", webhooks: [{ jqlFilter: 'project = "ABC"' }] }]);
    expect(conn().hookId).toBe("2000");
    reply = { webhookRegistrationResult: [{ errors: ["Too many webhooks"] }] };
    expect(await askToBeTold("one")).toBe(false);
    expect(conn()).toMatchObject({ hookId: null, hookError: expect.stringContaining("Too many webhooks") });
  });
});
