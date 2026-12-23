/**
 * Integrations on a real Postgres (§445): the parts an in-memory stand-in can't prove. Two runs, or
 * a run and a person, must never make the same card twice, and one business's board is never matched
 * to another's.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ExternalItem } from "@/lib/integrations/item";

const h = vi.hoisted(() => ({ items: [] as unknown[], sent: [] as unknown[] }));
vi.mock("@/auth", () => ({ auth: async () => null }));
vi.mock("@/server/integrations/adapters", () => {
  const adapter = {
    oldestFirst: true,
    async *items() {
      yield* h.items;
    },
  };
  const writer = {
    read: async (_ctx: unknown, id: string) => (h.items as { id: string }[]).find((i) => i.id === id) ?? null,
    send: async (_ctx: unknown, id: string, changes: Record<string, unknown>) => {
      h.sent.push({ id, changes });
      return changes.title === "Refused" ? { sent: {}, refused: { title: "No." } } : { sent: changes, refused: {} };
    },
    create: async () => "",
  };
  return { ADAPTERS: { LINEAR: adapter, AI: adapter, JIRA: { ...adapter, writer } } };
});

import { prisma } from "@/lib/prisma";
import { runConnectionSync } from "@/server/integrations/engine";
import { decideReviews, listReviews } from "@/server/integrations/reviews";
import { removeConnection } from "@/server/integrations/connections";

const WS = ["iso-int-ws-a", "iso-int-ws-b"];
const USER = "iso-int-user";
const clear = async () => {
  await prisma.workspace.deleteMany({ where: { id: { in: WS } } });
  await prisma.user.deleteMany({ where: { id: USER } });
};
const item = (n: number, title: string): ExternalItem => ({
  id: `e${n}`,
  key: `ENG-${n}`,
  url: null,
  updatedAt: new Date("2026-12-01T00:00:00Z"),
  parentId: null,
  archived: false,
  meta: {},
  fields: { title, description: null, status: "TODO", priority: "MEDIUM", dueDate: null },
});
const connection = (id: string, provider: "LINEAR" | "AI" | "JIRA", sendChanges = false) =>
  prisma.integrationConnection.create({ data: { id, workspaceId: WS[0], clientId: `${WS[0]}-c`, provider, status: "CONNECTED", scopeKey: id, sendChanges, createdById: USER } });
const titles = async (ws: string) => (await prisma.task.findMany({ where: { workspaceId: ws }, orderBy: { orderKey: "asc" } })).map((t) => t.title);

beforeAll(async () => {
  await clear();
  await prisma.user.create({ data: { id: USER, email: "iso-int@example.test", name: "Iso" } });
  for (const id of WS) {
    await prisma.workspace.create({ data: { id, name: id, slug: id } });
    await prisma.workspaceClient.create({ data: { id: `${id}-c`, workspaceId: id, name: "Same Name", slug: `${id}-c` } });
  }
  await prisma.task.create({ data: { id: "iso-int-b-task", workspaceId: WS[1], clientId: `${WS[1]}-c`, title: "Shared title", createdById: USER, orderKey: 1 } });
});
afterAll(async () => {
  await clear();
  await prisma.$disconnect();
});

describe("integrations on Postgres", () => {
  it("makes cards on the right board only, and two runs at once make them once", async () => {
    await connection("iso-int-1", "LINEAR");
    h.items = [item(1, "Shared title"), item(2, "Another piece of work")];
    const runs = await Promise.all([runConnectionSync("iso-int-1"), runConnectionSync("iso-int-1")]);
    expect(runs.map((r) => r.status).sort()).toEqual(["busy", "synced"]);
    expect(await titles(WS[0])).toEqual(["Shared title", "Another piece of work"]);
    expect(await titles(WS[1])).toEqual(["Shared title"]);
    expect(await prisma.integrationLink.findFirst({ where: { localId: "iso-int-b-task" } })).toBeNull();
    expect(await runConnectionSync("iso-int-1")).toMatchObject({ stats: { created: 0, updated: 0, matched: 0 } });
  });

  it("two people deciding at the same moment make one card", async () => {
    await connection("iso-int-2", "AI");
    h.items = [item(3, "Collected idea")];
    expect(await runConnectionSync("iso-int-2")).toMatchObject({ stats: { created: 0, toReview: 1 } });
    const scope = { workspaceId: WS[0], clientId: `${WS[0]}-c`, connectionId: "iso-int-2" };
    const { reviews } = await listReviews(scope);
    const results = await Promise.all([1, 2, 3, 4].map(() => decideReviews(scope, [{ id: reviews[0].id, action: "create" }], USER)));
    expect(results.reduce((n, r) => n + r.created, 0)).toBe(1);
    expect(results.reduce((n, r) => n + r.failed.length, 0)).toBe(3);
    expect((await titles(WS[0])).filter((t) => t === "Collected idea")).toHaveLength(1);
    expect((await listReviews(scope)).total).toBe(0);
  });

  it("two items can't both take one card", async () => {
    await connection("iso-int-3", "AI");
    await prisma.task.create({ data: { id: "iso-int-target", workspaceId: WS[0], clientId: `${WS[0]}-c`, title: "Target", createdById: USER, orderKey: 50 } });
    h.items = [item(4, "First claim"), item(5, "Second claim")];
    await runConnectionSync("iso-int-3");
    const scope = { workspaceId: WS[0], clientId: `${WS[0]}-c`, connectionId: "iso-int-3" };
    const { reviews } = await listReviews(scope);
    const results = await Promise.all(reviews.map((r) => decideReviews(scope, [{ id: r.id, action: "link", taskId: "iso-int-target" }], USER)));
    expect(results.reduce((n, r) => n + r.linked, 0)).toBe(1);
    expect(await prisma.integrationLink.count({ where: { localId: "iso-int-target" } })).toBe(1);
  });

  it("finds the cards edited since they were last compared, however they were edited (§447)", async () => {
    await connection("iso-int-4", "JIRA", true);
    h.items = [item(6, "Sent card"), item(7, "Untouched card")];
    await runConnectionSync("iso-int-4");
    await runConnectionSync("iso-int-4");
    expect(h.sent).toEqual([]);
    const where = { title: "Sent card", workspaceId: WS[0] };
    await prisma.task.updateMany({ where, data: { priority: "HIGH" } });
    expect(await runConnectionSync("iso-int-4")).toMatchObject({ stats: { sent: 1 } });
    expect(h.sent).toEqual([{ id: "e6", changes: { priority: "HIGH" } }]);
    // A refusal waits for Sync now; it isn't asked again every five minutes.
    await prisma.task.updateMany({ where, data: { title: "Refused" } });
    for (const retry of [false, false, true]) await runConnectionSync("iso-int-4", { retry });
    expect(h.sent.slice(1)).toEqual([{ id: "e6", changes: { title: "Refused" } }, { id: "e6", changes: { title: "Refused" } }]);
    expect(await prisma.integrationLink.count({ where: { connectionId: "iso-int-4", stuck: true } })).toBe(1);
    expect(await prisma.taskComment.count({ where: { task: { title: "Refused" } } })).toBe(1);
  });

  it("removing a connection takes its links and reviews, and leaves the cards", async () => {
    const before = await titles(WS[0]);
    await removeConnection({ workspaceId: WS[0], clientId: `${WS[0]}-c`, connectionId: "iso-int-3", actorId: USER });
    expect(await prisma.integrationReview.count({ where: { connectionId: "iso-int-3" } })).toBe(0);
    expect(await prisma.integrationLink.count({ where: { connectionId: "iso-int-3" } })).toBe(0);
    expect(await titles(WS[0])).toEqual(before);
  });
});
