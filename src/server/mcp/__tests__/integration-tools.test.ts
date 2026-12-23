/** The integration tools (§445): who may use them, on whose client, and that no key goes through. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EffectiveUser } from "@/server/auth/effective-user";

const h = vi.hoisted(() => ({
  conns: [] as Record<string, unknown>[],
  calls: [] as [string, unknown][],
  sync: async (): Promise<unknown> => ({ status: "synced", stats: {} }),
}));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/server/client-assignments", () => ({
  assertClientAccess: async (_u: unknown, id: string) => {
    if (id !== "c1") throw new Error("Not your client");
  },
}));
vi.mock("@/server/integrations/connections", () => ({
  listClientConnections: async (ws: string, client: string) => (ws === "ws1" && client === "c1" ? h.conns : []),
  createConnectLink: async (a: unknown) => (h.calls.push(["link", a]), { connection: h.conns[0], connectUrl: "https://x.test/connect/tok" }),
  createCollector: async (a: unknown) => (h.calls.push(["collector", a]), h.conns[0]),
  disconnectConnection: async (a: unknown) => void h.calls.push(["disconnect", a]),
}));
vi.mock("@/server/integrations/reviews", () => ({
  listReviews: async (_s: unknown, page = 0) => ({ reviews: [], total: 3, page, pageSize: 10 }),
  decideReviews: async (_s: unknown, d: unknown[]) => (h.calls.push(["decide", d]), { created: 1, linked: 0, skipped: 0, failed: [] }),
}));
vi.mock("@/server/integrations/sync", () => ({ runConnectionSync: (id: string) => (h.calls.push(["sync", id]), h.sync()) }));

import { buildIntegrationTools } from "@/server/mcp/integration-tools";
import { PROVIDERS } from "@/lib/integrations/providers";

const tools = buildIntegrationTools({
  resolveClient: async (_u, input) => ({ id: input === "Acme" ? "c1" : "c9", slug: input.toLowerCase(), name: input }),
  textResult: (payload, summary) => ({ content: [{ type: "text", text: `${summary}\n${JSON.stringify(payload)}` }] }),
});
const admin = { id: "u1", workspaceId: "ws1", role: "ADMIN", permissions: [] } as unknown as EffectiveUser;
const call = async (name: string, args: Record<string, unknown>, user = admin) => (await tools.find((t) => t.name === name)!.handler(user, { client: "Acme", ...args })).content[0].text;
const ARGS: Record<string, Record<string, unknown>> = {
  list_integrations: {},
  create_integration_link: { tool: "LINEAR" },
  sync_integration: { connection: "k1" },
  collect_work_items: { text: "x" },
  list_integration_reviews: { connection: "k1" },
  decide_integration_reviews: { connection: "k1", decisions: [{ id: "r", action: "create" }] },
  disconnect_integration: { connection: "k1" },
};

beforeEach(() => {
  h.calls = [];
  h.sync = async () => ({ status: "synced", stats: {} });
  h.conns = [
    { id: "k1", provider: "LINEAR", scopeName: "Engineering", status: "CONNECTED", linkedCount: 4, reviewCount: 2, lastSyncedAt: null, lastSyncError: null, lastSyncStats: null },
    { id: "k2", provider: "TRELLO", scopeName: "Launch", status: "CONNECTED", linkedCount: 0, reviewCount: 0 },
    { id: "k3", provider: "TRELLO", scopeName: "launch", status: "DISCONNECTED", linkedCount: 0, reviewCount: 0 },
  ];
});

describe("who may use them", () => {
  it("covers every tool", () => expect(Object.keys(ARGS).sort()).toEqual(tools.map((t) => t.name).sort()));
  it.each(Object.keys(ARGS))("%s refuses anyone below Admin, and a client they can't see, and does nothing", async (name) => {
    for (const role of ["STAFF", "DEVELOPER", "CLIENT"]) await expect(call(name, ARGS[name], { ...admin, role } as EffectiveUser)).rejects.toThrow();
    await expect(call(name, { ...ARGS[name], client: "Other" })).rejects.toThrow("Not your client");
    expect(h.calls).toEqual([]);
  });
});

it("says what's connected and what's waiting", async () => {
  expect(await call("list_integrations", {})).toMatch(/^Acme has 3 integrations, with 2 items waiting for review\./);
});

it("finds a connection by id or name, and never guesses between two", async () => {
  await call("sync_integration", { connection: "engineering" });
  expect(h.calls).toEqual([["sync", "k1"]]);
  await expect(call("sync_integration", { connection: "Launch" })).rejects.toThrow('2 connections called "Launch"');
  await expect(call("sync_integration", { connection: "Nope" })).rejects.toThrow("It has: Engineering");
});

it("doesn't hold the call open for a long sync", async () => {
  vi.useFakeTimers();
  try {
    h.sync = () => new Promise(() => undefined);
    const p = call("sync_integration", { connection: "k1" });
    await vi.advanceTimersByTimeAsync(51_000);
    expect(await p).toMatch(/still running/);
  } finally {
    vi.useRealTimers();
  }
});

it("collects without putting anything on the board, and says so", async () => {
  const out = await call("collect_work_items", { links: ["https://a.test"], brief: "checkout" });
  expect(h.calls).toEqual([["collector", { workspaceId: "ws1", clientId: "c1", actorId: "u1", name: undefined, links: ["https://a.test"], text: undefined, brief: "checkout" }], ["sync", "k1"]]);
  expect(out).toMatch(/^Found 3 items for Acme\. They're waiting for review; nothing is on the board yet\./);
});

it("has no way to pass a key, and offers exactly the tools a client can connect", async () => {
  for (const t of tools) expect(JSON.stringify(t.inputSchema), t.name).not.toMatch(/key|secret|password|"token/i);
  await expect(call("create_integration_link", { tool: "LINEAR", apiKey: "x" })).rejects.toThrow();
  await expect(call("create_integration_link", { tool: "AI" })).rejects.toThrow();
  const offered = (tools.find((t) => t.name === "create_integration_link")!.inputSchema as { properties: { tool: { enum: string[] } } }).properties.tool.enum;
  expect(offered).toEqual(PROVIDERS.filter((p) => !["AI", "PUSH"].includes(p.id)).map((p) => p.id));
});
