/** The phone's task list (§453): only ever the caller's own tasks, and Undo knows where one was. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { task: db, clientAssignment: { findMany: vi.fn(async () => [{ clientId: "c1" }]) }, workspaceClient: { findFirst: vi.fn(async () => ({ id: "c1" })) } } }));
vi.mock("@/server/bootstrap", () => ({ ensureBaseRecords: vi.fn(async () => ({})) }));
vi.mock("@/server/client-assignments", () => ({ placementClientIds: vi.fn(async () => []) }));
vi.mock("@/server/auth/effective-user", () => ({ ForbiddenError: class ForbiddenError extends Error {}, canSeeAllClients: () => false }));
vi.mock("@/server/os/auth", () => ({}));
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));

import type { OsActor } from "@/server/os/auth";
import { osTasks, setOsTaskStatus } from "@/server/os/tasks";
import { osTaskPatchSchema } from "@/server/validators";

const user = { id: "u1", workspaceId: "w1", role: "MEMBER", permissions: [], assignedClientIds: ["c1"] };
const actor = { userId: "u1", workspaceId: "w1", user } as unknown as OsActor;
const MINE = [{ assignees: { some: { id: "u1" } } }, { assigneeId: "u1" }];
const row = (n: number) => ({ id: `t${n}`, title: `Task ${n}`, status: "TODO", priority: "HIGH", blockedReason: n === 1 ? "Waiting on copy" : null, dueDate: n === 1 ? new Date("2026-12-24T00:00:00Z") : null, client: { name: "Acme", slug: "acme" } });

beforeEach(() => vi.clearAllMocks());

describe("osTasks", () => {
  it("asks for the caller's own open tasks, on clients they can see, and sends few fields", async () => {
    db.findMany.mockResolvedValue([row(1), row(2)]);
    const out = await osTasks(actor);
    expect(db.findMany.mock.calls[0][0].where).toMatchObject({ workspaceId: "w1", archivedAt: null, status: { not: "DONE" }, OR: MINE });
    expect(out.more).toBe(false);
    expect(out.tasks[0]).toMatchObject({ id: "t1", client: "Acme", dueDate: "2026-12-24", blocked: true, status: "TODO" });
    expect(JSON.stringify(out)).not.toContain("Waiting on copy");
    expect(out.tasks[1].dueDate).toBeNull();
  });

  it("says when there are more than it sends", async () => {
    db.findMany.mockResolvedValue(Array.from({ length: 201 }, (_, i) => row(i)));
    const out = await osTasks(actor);
    expect(out.tasks).toHaveLength(200);
    expect(out.more).toBe(true);
  });
});

describe("setOsTaskStatus", () => {
  it("refuses a task that isn't theirs, and changes nothing", async () => {
    db.findFirst.mockResolvedValue(null);
    await expect(setOsTaskStatus(actor, "t9", "DONE")).rejects.toMatchObject({ status: 404 });
    expect(db.findFirst.mock.calls[0][0].where).toMatchObject({ id: "t9", workspaceId: "w1", OR: MINE });
    expect(db.update).not.toHaveBeenCalled();
  });

  it("returns where it was, and doesn't touch one that's already there", async () => {
    db.findFirst.mockResolvedValue({ clientId: "c1", status: "DONE" });
    expect(await setOsTaskStatus(actor, "t1", "DONE")).toEqual({ id: "t1", status: "DONE", was: "DONE" });
    expect(db.update).not.toHaveBeenCalled();
  });

  it("takes a status and nothing else", () => {
    expect(osTaskPatchSchema.safeParse({ status: "DONE" }).success).toBe(true);
    expect(osTaskPatchSchema.safeParse({ status: "GONE" }).success).toBe(false);
    expect(osTaskPatchSchema.safeParse({ status: "DONE", clientId: "c2" }).success).toBe(false);
  });
});
