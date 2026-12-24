/** Client work on a real Postgres (§482): only the caller's clients, and only their business's. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: async () => null }));

import { prisma } from "@/lib/prisma";
import { loadClientWork } from "@/server/client-work";
import type { EffectiveUser } from "@/server/auth/effective-user";

const WS = ["iso-work-a", "iso-work-b"];
const DEV = "iso-work-dev";
const NOW = new Date("2026-12-24T09:00:00Z");
const who = (over: Partial<EffectiveUser>) => ({ id: DEV, email: "iso-work@example.test", workspaceId: WS[0], role: "SUPER_ADMIN", permissions: ["clients"], ...over }) as EffectiveUser;
const clear = async () => {
  await prisma.workspace.deleteMany({ where: { id: { in: WS } } });
  await prisma.user.deleteMany({ where: { id: DEV } });
};
const client = (id: string, ws: string, over: object = {}) => prisma.workspaceClient.create({ data: { id, workspaceId: ws, name: id, slug: id, status: "ACTIVE", ...over } });
const late = (id: string, ws: string, clientId: string, over: object = {}) =>
  prisma.task.create({ data: { id, workspaceId: ws, clientId, title: id, dueDate: new Date("2026-12-20"), ...over } });

beforeAll(async () => {
  await clear();
  await prisma.user.create({ data: { id: DEV, email: "iso-work@example.test", name: "Iso" } });
  for (const id of WS) await prisma.workspace.create({ data: { id, name: id, slug: id } });
  await client("iso-work-mine", WS[0]);
  await client("iso-work-other", WS[0]);
  await client("iso-work-gone", WS[0], { hidden: true });
  await client("iso-work-paused", WS[0], { status: "INACTIVE" });
  await client("iso-work-theirs", WS[1]);
  await prisma.clientAssignment.create({ data: { workspaceId: WS[0], clientId: "iso-work-mine", userId: DEV } });
  await late("t-mine", WS[0], "iso-work-mine", { assignees: { connect: { id: DEV } } });
  await late("t-sub", WS[0], "iso-work-mine", { parentId: "t-mine" });
  await late("t-archived", WS[0], "iso-work-mine", { archivedAt: NOW });
  await late("t-asked", WS[0], "iso-work-other", { blockedReason: "Which logo?", blockedAt: new Date("2026-12-22") });
  await late("t-gone", WS[0], "iso-work-gone");
  await late("t-paused", WS[0], "iso-work-paused");
  await late("t-theirs", WS[1], "iso-work-theirs");
  await prisma.integrationConnection.create({ data: { id: "iso-work-conn", workspaceId: WS[0], clientId: "iso-work-mine", provider: "LINEAR", status: "NEEDS_RECONNECT" } });
  await prisma.integrationLink.create({ data: { connectionId: "iso-work-conn", entityType: "TASK", localId: "t-mine", externalId: "1", externalKey: "ENG-1" } });
  await prisma.integrationReview.create({ data: { connectionId: "iso-work-conn", externalId: "2", title: "New", fields: {}, reason: "New", candidates: [] } });
});
afterAll(async () => {
  await clear();
  await prisma.$disconnect();
});

describe("client work on Postgres", () => {
  it("gives a Super Admin every active client's, and nobody else's business", async () => {
    const { clients, items, more } = await loadClientWork(who({}), NOW);
    expect(clients.map((c) => c.id)).toEqual(["iso-work-mine", "iso-work-other"]);
    expect(items.map((i) => [i.id, i.group])).toEqual([["t-mine", "late"], ["t-asked", "waiting"]]);
    expect(items[0]).toMatchObject({ days: 4, tool: { provider: "LINEAR", key: "ENG-1" }, people: [{ name: "Iso" }] });
    expect(clients[0]).toMatchObject({ open: 1, counts: { late: 1, waiting: 0 }, tools: [{ provider: "LINEAR", problem: "Needs reconnecting", reviews: 1 }] });
    expect(more).toBe(0);
  });

  it("gives a developer only the clients they're on, without the tools' problems they can't fix", async () => {
    const { clients, items } = await loadClientWork(who({ role: "DEVELOPER" }), NOW);
    expect(clients.map((c) => c.id)).toEqual(["iso-work-mine"]);
    expect(items.map((i) => i.id)).toEqual(["t-mine"]);
    expect(clients[0].tools).toEqual([{ provider: "LINEAR", problem: null, reviews: 0 }]);
  });

  it("refuses a guest, and anybody without Portal", async () => {
    await expect(loadClientWork(who({ role: "GUEST" }), NOW)).rejects.toThrow("access to clients");
    await expect(loadClientWork(who({ role: "DEVELOPER", permissions: [] }), NOW)).rejects.toThrow("access to clients");
  });
});
