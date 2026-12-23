/**
 * §430: a deleted (hidden) client's tasks stay out of cross-client task reads, and a drop between
 * two cards that share an order key re-spaces the lane instead of saving a key that moves nothing.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const seen = vi.hoisted(() => ({ where: null as Record<string, unknown> | null, groupWhere: null as Record<string, unknown> | null }));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    task: {
      findMany: vi.fn(async (args: { where: Record<string, unknown> }) => {
        seen.where = args.where;
        return [];
      }),
      groupBy: vi.fn(async (args: { where: Record<string, unknown> }) => {
        seen.groupWhere = args.where;
        return [];
      }),
    },
    clientAssignment: { findMany: vi.fn(async () => [{ clientId: "c1" }]) },
    workspaceClient: { findFirst: vi.fn(async () => ({ id: "c1" })) },
  },
}));
vi.mock("@/server/bootstrap", () => ({ ensureBaseRecords: vi.fn(async () => ({})) }));
vi.mock("@/server/client-assignments", () => ({ placementClientIds: vi.fn(async () => []) }));
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));
vi.mock("@/server/auth/effective-user", () => ({
  ForbiddenError: class ForbiddenError extends Error {},
  canSeeAllClients: (u: { role: string; permissions: string[] }) =>
    u.role === "SUPER_ADMIN" || u.permissions.includes("seeAllClients"),
}));

import { getWorkspaceTaskCounts, listTasks, planLaneRespace } from "../tasks";

const admin = { id: "u1", workspaceId: "w1", role: "SUPER_ADMIN", permissions: [] } as never;
const dev = { id: "u2", workspaceId: "w1", role: "STAFF", permissions: [] } as never;

beforeEach(() => {
  seen.where = null;
  seen.groupWhere = null;
});

describe("hidden clients stay out of cross-client task reads", () => {
  it("My tasks, for someone who sees every client", async () => {
    await listTasks(admin, { assigneeId: "me" });
    expect(seen.where!.client).toEqual({ hidden: false });
  });

  it("My tasks, for someone limited to their clients", async () => {
    await listTasks(dev, {});
    expect(seen.where!.client).toEqual({ hidden: false });
    expect(seen.where!.clientId).toEqual({ in: ["c1"] });
  });

  it("the HQ counts", async () => {
    await getWorkspaceTaskCounts(admin);
    expect(seen.groupWhere!.client).toEqual({ hidden: false });
  });

  it("one named client still reads its own board", async () => {
    await listTasks(admin, { clientId: "c1" });
    expect(seen.where!.clientId).toBe("c1");
    expect(seen.where).not.toHaveProperty("client");
  });
});

describe("planLaneRespace", () => {
  const lane = [
    { id: "a", orderKey: 1 },
    { id: "b", orderKey: 2 },
    { id: "c", orderKey: 2 },
    { id: "d", orderKey: 3 },
  ];

  it("leaves a key with room around it alone", () => {
    expect(planLaneRespace(lane, "x", 2.5, "d")).toBeNull();
  });

  it("re-spaces the lane when the key collides, placing the card before the one it was dropped on", () => {
    const plan = planLaneRespace(lane, "x", 2, "c")!;
    const order = [...plan.others, { id: "x", orderKey: plan.orderKey }].sort((p, q) => p.orderKey - q.orderKey).map((p) => p.id);
    expect(order).toEqual(["a", "b", "x", "c", "d"]);
    expect(new Set([...plan.others.map((o) => o.orderKey), plan.orderKey]).size).toBe(5);
  });

  it("with no card named, it goes before the run of equal keys", () => {
    const plan = planLaneRespace(lane, "x", 2, null)!;
    const order = [...plan.others, { id: "x", orderKey: plan.orderKey }].sort((p, q) => p.orderKey - q.orderKey).map((p) => p.id);
    expect(order).toEqual(["a", "x", "b", "c", "d"]);
  });

  it("a key within a hair of a neighbour counts as a collision", () => {
    expect(planLaneRespace([{ id: "a", orderKey: 1 }, { id: "b", orderKey: 1 + 1e-12 }], "x", 1 + 5e-13, "b")).not.toBeNull();
  });
});
