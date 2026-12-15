/**
 * The workspace gate and the seat limit against a real database (§368).
 *
 * Business A is Gitwork (the fixtures give it the `gitwork` slug); B is a second business. Each
 * entry point is called as B while B is suspended, then while it is read-only for billing, and
 * as Gitwork with the same columns set, which must never be refused. The source checks that
 * every entry point calls the gate are in src/server/__tests__/workspace-gate-entry-points.test.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { ctx } from "./context";
import { IDS, identity, seedBoth, type Side } from "./fixtures";

const LAPSED = { billingStatus: "CANCELED" as const, suspendedAt: null };
const SUSPENDED = { billingStatus: "ACTIVE" as const, suspendedAt: new Date(), suspendedReason: "isolation suite" };
const CLEAR = { billingStatus: "COMPLIMENTARY" as const, suspendedAt: null, suspendedReason: null };

const as = (side: Side) => {
  ctx.session = { user: identity(side) };
  ctx.headers = new Headers();
};
const req = (method: string, path: string, init: { headers?: Record<string, string>; body?: unknown } = {}) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", ...(init.headers ?? {}) },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
const set = (side: Side, data: Record<string, unknown>) =>
  prisma.workspace.update({ where: { id: IDS[side].workspace }, data });

beforeAll(async () => {
  await seedBoth(prisma);
  process.env.STRIPE_SECRET_KEY = "sk_test_isolation";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_isolation";
}, 120_000);

beforeEach(async () => {
  await set("a", CLEAR);
  await set("b", CLEAR);
});

afterAll(async () => {
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  await prisma.$disconnect();
});

async function statusOf(p: Promise<unknown>): Promise<number | "ok"> {
  try {
    await p;
    return "ok";
  } catch (err) {
    return (err as { status?: number }).status ?? 500;
  }
}

describe("the browser, iOS app and workspace API keys (requireAuthedUser)", () => {
  it("a suspended business is refused reads and writes; Gitwork with the same column is not", async () => {
    const { requireAuthedUser } = await import("@/server/auth/effective-user");
    await set("b", SUSPENDED);
    as("b");
    expect(await statusOf(requireAuthedUser(req("GET", "/api/tasks")))).toBe(403);
    expect(await statusOf(requireAuthedUser(req("POST", "/api/tasks")))).toBe(403);
    expect(await statusOf(requireAuthedUser(req("POST", "/api/billing/checkout")))).toBe(403);
    expect(await statusOf(requireAuthedUser(req("POST", "/api/auth/signout")))).toBe("ok");

    await set("a", SUSPENDED);
    as("a");
    expect(await statusOf(requireAuthedUser(req("POST", "/api/tasks")))).toBe("ok");
  });

  it("a lapsed business keeps its reads and can pay, but can't write", async () => {
    const { requireAuthedUser } = await import("@/server/auth/effective-user");
    await set("b", LAPSED);
    as("b");
    expect(await statusOf(requireAuthedUser(req("GET", "/api/tasks")))).toBe("ok");
    expect(await statusOf(requireAuthedUser(req("POST", "/api/tasks")))).toBe(402);
    expect(await statusOf(requireAuthedUser(req("POST", "/api/billing/checkout")))).toBe("ok");
  });

  it("a workspace API key is refused the same way", async () => {
    const { createApiKey } = await import("@/server/api-keys");
    const { requireAuthedUser } = await import("@/server/auth/effective-user");
    const { token } = await createApiKey({ workspaceId: IDS.b.workspace, createdById: IDS.b.user, name: "isolation" });
    ctx.session = null;
    ctx.headers = new Headers();
    const bearer = { authorization: `Bearer ${token}` };
    expect(await statusOf(requireAuthedUser(req("GET", "/api/tasks", { headers: bearer })))).toBe("ok");
    await set("b", SUSPENDED);
    expect(await statusOf(requireAuthedUser(req("GET", "/api/tasks", { headers: bearer })))).toBe(403);
    await set("b", LAPSED);
    expect(await statusOf(requireAuthedUser(req("POST", "/api/tasks", { headers: bearer })))).toBe(402);
  });
});

describe("the MCP, per tool call", () => {
  async function call(side: Side, name: string) {
    const { requireAuthedUser } = await import("@/server/auth/effective-user");
    const { dispatch } = await import("@/server/mcp/handler");
    as(side);
    // Resolved while the business is usable, then the state changes under it: the gate is
    // re-checked on every call (§110), not only when the connection is made.
    const user = await requireAuthedUser(req("GET", "/api/mcp"));
    return { user, run: () => dispatch(user, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } }) };
  }
  const text = (r: unknown) => JSON.stringify(r);

  it("refuses every tool to a suspended business", async () => {
    const { run } = await call("b", "whoami");
    await set("b", SUSPENDED);
    expect(text(await run())).toContain("This business is suspended");
  });

  it("lets a lapsed business read, and refuses its writes", async () => {
    const read = await call("b", "whoami");
    const write = await call("b", "create_task");
    await set("b", LAPSED);
    expect(text(await read.run())).not.toContain("read-only");
    expect(text(await read.run())).not.toContain("suspended");
    const refused = text(await write.run());
    expect(refused).toContain("isError");
    expect(refused).toMatch(/Billing|read-only|subscription|trial/i);
  });

  it("never refuses Gitwork", async () => {
    const { run } = await call("a", "whoami");
    await set("a", SUSPENDED);
    expect(text(await run())).not.toContain("suspended");
  });
});

describe("Slack and Dispatch", () => {
  it("Slack gets one plain line for a suspended or lapsed business, nothing for Gitwork", async () => {
    const { workspaceRefusal } = await import("@/server/workspaces/gate");
    await set("b", SUSPENDED);
    expect(await workspaceRefusal(IDS.b.workspace, "write")).toContain("This business is suspended");
    await set("b", LAPSED);
    expect(await workspaceRefusal(IDS.b.workspace, "write")).toBeTruthy();
    await set("a", SUSPENDED);
    expect(await workspaceRefusal(IDS.a.workspace, "write")).toBeNull();
  });

  it("Dispatch refuses a suspended business's question before any model call", async () => {
    const { requireAuthedUser } = await import("@/server/auth/effective-user");
    const { runTurn, DispatchLimitError } = await import("@/server/dispatch/assistant/loop");
    as("b");
    const user = await requireAuthedUser(req("GET", "/api/dispatch"));
    await set("b", SUSPENDED);
    const scope = {
      user,
      client: { id: IDS.b.client, name: "Client", slug: IDS.b.clientSlug },
      surface: "web" as const,
      canSeeMoney: false,
      isAdmin: true,
      documentTypes: [],
    };
    const err = await runTurn({ scope, question: "What's due this week?", emit: () => undefined } as never).catch((e) => e);
    expect(err).toBeInstanceOf(DispatchLimitError);
    expect(String(err.message)).toContain("This business is suspended");
  });
});

describe("the Pulse agent route", () => {
  const scan = async () => {
    const { POST } = await import("@/app/api/agents/pulse-scan/route");
    return (await POST(req("POST", "/api/agents/pulse-scan", { body: { url: "https://example.com" } }) as never)).status;
  };

  it("refuses a suspended or lapsed business before scanning", async () => {
    as("b");
    await set("b", SUSPENDED);
    expect(await scan()).toBe(403);
    await set("b", LAPSED);
    expect(await scan()).toBe(402);
  });
});

describe("scheduled work", () => {
  it("forEachWorkspace skips a suspended business and still runs Gitwork", async () => {
    const { forEachWorkspace } = await import("@/server/workspaces/for-each");
    await set("b", SUSPENDED);
    const runs = await forEachWorkspace({ select: { slug: true } }, async (w) => w.slug);
    const ids = runs.map((r) => r.workspaceId);
    expect(ids).toContain(IDS.a.workspace);
    expect(ids).not.toContain(IDS.b.workspace);
  });
});

describe("the seat limit", () => {
  it("refuses the next member once a plan's seats are taken, and never limits Gitwork", async () => {
    const { countActiveSeats, seatRefusal } = await import("@/server/billing/seats");
    const { createInvite } = await import("@/server/team");
    const used = await countActiveSeats(IDS.b.workspace);
    const plan = await prisma.plan.create({ data: { name: "Isolation", seatLimit: used } });
    await set("b", { planId: plan.id });
    await set("a", { planId: plan.id });
    try {
      expect(await seatRefusal(IDS.b.workspace)).toMatch(/all of them are in use/);
      expect(await statusOf(createInvite(IDS.b.workspace, IDS.b.user, { inviterRole: "SUPER_ADMIN" }))).toBe(409);
      expect(await seatRefusal(IDS.a.workspace)).toBeNull();
      await prisma.plan.update({ where: { id: plan.id }, data: { seatLimit: used + 1 } });
      expect(await seatRefusal(IDS.b.workspace)).toBeNull();
    } finally {
      await set("a", { planId: null });
      await set("b", { planId: null });
      await prisma.plan.delete({ where: { id: plan.id } });
    }
  });
});

describe("suspending from the Platform console", () => {
  it("refuses Gitwork, needs a reason, and writes an audit entry", async () => {
    const { setWorkspaceSuspension } = await import("@/server/platform/suspension");
    expect(await statusOf(setWorkspaceSuspension(IDS.a.user, IDS.a.workspace, { suspend: true, reason: "never" }))).toBe(400);
    expect(await statusOf(setWorkspaceSuspension(IDS.a.user, IDS.b.workspace, { suspend: true }))).toBe(400);

    const out = await setWorkspaceSuspension(IDS.a.user, IDS.b.workspace, { suspend: true, reason: "unpaid since October" });
    expect(out?.suspendedAt).toBeTruthy();
    const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: IDS.b.workspace } });
    expect(ws.suspendedReason).toBe("unpaid since October");
    expect(await prisma.auditLog.count({ where: { action: "platform.workspace.suspended" } })).toBeGreaterThan(0);

    await setWorkspaceSuspension(IDS.a.user, IDS.b.workspace, { suspend: false });
    const lifted = await prisma.workspace.findUniqueOrThrow({ where: { id: IDS.b.workspace } });
    expect(lifted.suspendedAt).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: "platform.workspace.unsuspended" } })).toBeGreaterThan(0);
  });
});
