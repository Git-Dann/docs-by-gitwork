/**
 * Integrations on a real Postgres (§445): the parts an in-memory stand-in can't prove. Two runs, or
 * a run and a person, must never make the same card twice, and one business's board is never matched
 * to another's.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ExternalItem } from "@/lib/integrations/item";

const h = vi.hoisted(() => ({ items: [] as unknown[], sent: [] as unknown[], releases: [] as unknown[] }));
vi.mock("@/auth", () => ({ auth: async () => null }));
vi.mock("@/server/integrations/adapters", () => {
  const adapter = {
    oldestFirst: true,
    async *items() {
      yield* h.items;
    },
    releases: async () => h.releases,
  };
  const writer = {
    read: async (_ctx: unknown, { id }: { id: string }) => (h.items as { id: string }[]).find((i) => i.id === id) ?? null,
    send: async (_ctx: unknown, { id }: { id: string }, changes: Record<string, unknown>) => {
      h.sent.push({ id, changes });
      return changes.title === "Refused" ? { sent: {}, refused: { title: "No." } } : { sent: changes, refused: {} };
    },
    create: async () => ({ id: "", key: null }),
  };
  return { ADAPTERS: { LINEAR: adapter, AI: adapter, JIRA: { ...adapter, writer }, PUSH: { oldestFirst: false, async *items() {} } } };
});

import { prisma } from "@/lib/prisma";
import { runConnectionSync } from "@/server/integrations/engine";
import { runWaitingSyncs } from "@/server/integrations/sync";
import { decideReviews, listReviews } from "@/server/integrations/reviews";
import { connectionForPush, receivePush } from "@/server/integrations/push";
import { createPushAddress, removeConnection, setStatusNames } from "@/server/integrations/connections";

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
const connection = (id: string, provider: "LINEAR" | "AI" | "JIRA" | "TRELLO", sendChanges = false) =>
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

  it("two tools with the same release at the same moment make one of it, on the right client (§448)", async () => {
    await connection("iso-int-5", "LINEAR");
    await connection("iso-int-6", "JIRA");
    const [a, b] = WS.map((w) => ({ workspaceId: w, clientId: `${w}-c` }));
    await prisma.clientRelease.create({ data: { id: "iso-int-b-release", ...b, version: "9.1", orderKey: 1 } });
    h.releases = [{ id: "r1", name: "9.1 - Relaunch", startDate: "2027-01-01", endDate: "2027-01-31", released: false, archived: false }];
    h.items = [{ ...item(8, "Work for the relaunch"), releaseId: "r1" }];
    await Promise.all([runConnectionSync("iso-int-5"), runConnectionSync("iso-int-6")]);
    const made = await prisma.clientRelease.findMany({ where: a });
    expect(made).toMatchObject([{ version: "9.1", name: "Relaunch", endDate: new Date("2027-01-31T00:00:00.000Z") }]);
    expect(await prisma.integrationLink.count({ where: { entityType: "RELEASE", localId: made[0].id } })).toBe(2);
    expect(await prisma.task.count({ where: { title: "Work for the relaunch", releaseId: made[0].id } })).toBeGreaterThan(0);
    expect(await prisma.clientRelease.findUnique({ where: { id: "iso-int-b-release" } })).toMatchObject({ name: null, endDate: null });
    h.releases = [];
  });

  it("work sent twice at once lands once, and only through a live address (§448)", async () => {
    const made = await createPushAddress({ workspaceId: WS[0], clientId: `${WS[0]}-c`, actorId: USER });
    const key = made.connectUrl.split("/").pop()!;
    const c = await connectionForPush(key);
    const body = JSON.stringify({ id: "p1", title: "Sent by an automation", release: "Sprint 9" });
    await Promise.all([receivePush(c.id, body, false), receivePush(c.id, body, false)]);
    expect((await titles(WS[0])).filter((t) => t === "Sent by an automation")).toHaveLength(1);
    expect(await prisma.clientRelease.count({ where: { version: "Sprint 9" } })).toBe(1);
    await prisma.workspace.update({ where: { id: WS[0] }, data: { suspendedAt: new Date() } });
    await expect(connectionForPush(key)).rejects.toMatchObject({ status: 403 });
    await prisma.workspace.update({ where: { id: WS[0] }, data: { suspendedAt: null } });
  });

  it("where statuses go is one client's answer, and waits for a run to finish (§448)", async () => {
    const id = "iso-int-status";
    await connection(id, "TRELLO");
    const at = { clientId: `${WS[0]}-c`, connectionId: id, actorId: USER, statusNames: [{ name: "Cooking", status: "DOING" as const }] };
    await expect(setStatusNames({ ...at, workspaceId: WS[1] })).rejects.toMatchObject({ status: 404 });
    await prisma.integrationConnection.update({ where: { id }, data: { syncLockedUntil: new Date(Date.now() + 60_000) } });
    await expect(setStatusNames({ ...at, workspaceId: WS[0] })).rejects.toMatchObject({ status: 409 });
    await prisma.integrationConnection.update({ where: { id }, data: { syncLockedUntil: null, config: { kept: 1 }, lastSyncedAt: new Date() } });
    await setStatusNames({ ...at, workspaceId: WS[0] });
    expect(await prisma.integrationConnection.findUnique({ where: { id } })).toMatchObject({ lastSyncedAt: null, config: { kept: 1, statusNames: [{ name: "Cooking", status: "DOING" }] } });
  });

  it("removing a connection takes its links and reviews, and leaves the cards", async () => {
    const before = await titles(WS[0]);
    await removeConnection({ workspaceId: WS[0], clientId: `${WS[0]}-c`, connectionId: "iso-int-3", actorId: USER });
    expect(await prisma.integrationReview.count({ where: { connectionId: "iso-int-3" } })).toBe(0);
    expect(await prisma.integrationLink.count({ where: { connectionId: "iso-int-3" } })).toBe(0);
    expect(await titles(WS[0])).toEqual(before);
  });

  it("every minute, looks only where something is waiting (§470)", async () => {
    await connection("iso-int-now", "JIRA", true);
    h.items = [item(71, "Told about"), item(72, "Changed here"), item(73, "Left alone")];
    await runConnectionSync("iso-int-now");
    await runWaitingSyncs();
    expect(await runWaitingSyncs()).toEqual({ connections: 0, failed: 0, asked: 0 });

    h.sent = [];
    h.items = [item(71, "Told about it"), item(72, "Changed here"), item(73, "Nobody said")];
    await prisma.integrationNudge.createMany({ data: ["e71", "e71", "e-gone"].map((externalId) => ({ connectionId: "iso-int-now", externalId })) });
    const local = async (e: string) => (await prisma.integrationLink.findFirstOrThrow({ where: { connectionId: "iso-int-now", externalId: e } })).localId;
    await prisma.task.update({ where: { id: await local("e72") }, data: { title: "Changed here, sent there" } });
    expect(await runWaitingSyncs()).toMatchObject({ connections: 1, failed: 0 });
    expect((await prisma.task.findUniqueOrThrow({ where: { id: await local("e71") } })).title).toBe("Told about it");
    expect((await prisma.task.findUniqueOrThrow({ where: { id: await local("e73") } })).title).toBe("Left alone");
    expect(h.sent).toEqual([{ id: "e72", changes: { title: "Changed here, sent there" } }]);
    expect(await prisma.integrationNudge.count({ where: { connectionId: "iso-int-now" } })).toBe(0);

    // What arrived touched its card, which is worth one look: nothing to send.
    await runWaitingSyncs();
    expect(await runWaitingSyncs()).toMatchObject({ connections: 0 });

    // An old edit that's still being turned away is the scheduled run's, and a suspended business is nobody's.
    await prisma.integrationNudge.create({ data: { connectionId: "iso-int-now", externalId: "e73" } });
    await prisma.workspace.update({ where: { id: WS[0] }, data: { suspendedAt: new Date() } });
    expect(await runWaitingSyncs()).toMatchObject({ connections: 0 });
    await prisma.workspace.update({ where: { id: WS[0] }, data: { suspendedAt: null } });
    await prisma.integrationNudge.deleteMany({});
    await prisma.$executeRaw`UPDATE "Task" SET "title" = 'Old edit', "updatedAt" = now() - interval '1 hour' WHERE "id" = ${await local("e73")}`;
    await prisma.$executeRaw`UPDATE "IntegrationLink" SET "localSeenAt" = now() - interval '2 hours' WHERE "localId" = ${await local("e73")}`;
    expect(await runWaitingSyncs()).toMatchObject({ connections: 0 });
  });
});
