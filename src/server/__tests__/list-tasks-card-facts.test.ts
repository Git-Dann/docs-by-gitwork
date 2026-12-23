/** What a task card is told: blocked, how many subtasks are done, and no long text unless asked (§458). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ task: {} as Record<string, unknown>, saved: null as Record<string, unknown> | null, projectChecks: 0 }));

const row = {
  id: "t1", workspaceId: "w1", client: { id: "c1", name: "Acme", slug: "acme" }, assignees: [], assignee: null, createdBy: null,
  flaggedBy: null, flaggedAt: null, featureBlock: null, release: null, parentId: null, title: "Build it", description: "Long words",
  acceptanceCriteria: "Lots", status: "DOING", priority: "LOW", label: null, orderKey: 1, dueDate: null, startedAt: null, completedAt: null,
  archivedAt: null, blockedReason: "x".repeat(900), blockedAt: new Date("2026-12-01T00:00:00Z"), blockedResponse: "Client words",
  blockedResponseAt: null, metadata: null, productCardId: null, itemType: null,
  createdAt: new Date("2026-12-01T00:00:00Z"), updatedAt: new Date("2026-12-01T00:00:00Z"),
  _count: { comments: 0, subtasks: 3, attachments: 0 },
};

vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspaceClient: { findFirst: vi.fn(async () => ({ id: "c1" })) },
    project: { findFirst: vi.fn(async () => { db.projectChecks += 1; return null; }) },
    meetingActionItem: { findMany: vi.fn(async () => []) },
    meeting: { findMany: vi.fn(async () => []) },
    taskClientFeedback: { findMany: vi.fn(async () => []) },
    task: {
      findMany: vi.fn(async () => [row]),
      groupBy: vi.fn(async () => [{ parentId: "t1", _count: { _all: 2 } }]),
      findFirst: vi.fn(async () => db.task),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        db.saved = data;
        throw new Error("stop after update");
      }),
    },
  },
}));
vi.mock("@/server/bootstrap", () => ({ ensureBaseRecords: vi.fn(async () => ({})) }));
vi.mock("@/server/client-assignments", () => ({ placementClientIds: vi.fn(async () => []) }));
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));
vi.mock("@/server/auth/effective-user", () => ({ ForbiddenError: class ForbiddenError extends Error {}, canSeeAllClients: () => true }));

import { listTasks, updateTask } from "../tasks";

const admin = { id: "u1", workspaceId: "w1", role: "SUPER_ADMIN", permissions: [] } as never;

beforeEach(() => {
  db.saved = null;
  db.projectChecks = 0;
  db.task = { clientId: "c1", status: "TODO", startedAt: null, assigneeId: null, assignees: [], projectId: "archived-project" };
});

describe("the task list", () => {
  it("says a task is blocked and how far its subtasks are, without the long text", async () => {
    const [t] = await listTasks(admin, { clientId: "c1" });
    expect(t).toMatchObject({ subtaskCount: 3, subtaskDoneCount: 2, description: null, acceptanceCriteria: null, blockedResponse: null });
    expect(t!.blockedReason).toHaveLength(200);
  });

  it("sends the description when asked", async () => {
    expect((await listTasks(admin, { clientId: "c1", withDescriptions: true }))[0]!.description).toBe("Long words");
  });
});

describe("a task on a project that's since been archived", () => {
  it("can still be saved", async () => {
    await expect(updateTask(admin, "t1", { title: "New name", projectId: "archived-project" })).rejects.toThrow("stop after update");
    expect(db.projectChecks).toBe(0);
    expect(db.saved).toMatchObject({ title: "New name" });
  });

  it("but can't be moved to a project that isn't the client's", async () => {
    await expect(updateTask(admin, "t1", { projectId: "someone-elses" })).rejects.toThrow("That project isn't on this client.");
  });
});
