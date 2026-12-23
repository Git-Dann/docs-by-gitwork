import { beforeEach, describe, expect, it, vi } from "vitest";

// gatherWorkspace's queries (§430): a block counts only live top-level tasks, and a person who
// has left is never an assignee.
const prismaMock = {
  workspaceClient: { findMany: vi.fn() },
  task: { findMany: vi.fn() },
  featureBlock: { findMany: vi.fn() },
  milestone: { findMany: vi.fn() },
  workspaceMember: { findMany: vi.fn() },
};
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

const { gatherWorkspace } = await import("../scan");

const due = new Date("2026-12-01T00:00:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.workspaceClient.findMany.mockResolvedValue([{ id: "c1", name: "Acme", slug: "acme" }]);
  prismaMock.task.findMany.mockImplementation(async (args: { where: { status?: unknown } }) =>
    args.where.status === "DONE"
      ? []
      : [
          {
            id: "t1",
            clientId: "c1",
            title: "Open task",
            status: "TODO",
            dueDate: due,
            startedAt: null,
            featureBlockId: null,
            releaseId: null,
            updatedAt: due,
            assigneeId: null,
            assignee: null,
            assignees: [
              { id: "here", name: "Still Here" },
              { id: "gone", name: "Has Left" },
            ],
          },
        ],
  );
  prismaMock.featureBlock.findMany.mockResolvedValue([]);
  prismaMock.milestone.findMany.mockResolvedValue([]);
  prismaMock.workspaceMember.findMany.mockResolvedValue([{ userId: "here" }]);
});

describe("gatherWorkspace (§430)", () => {
  it("counts a block's top-level tasks, leaving out ones archived unfinished", async () => {
    await gatherWorkspace("w1");
    const args = prismaMock.featureBlock.findMany.mock.calls[0][0];
    expect(args.select.tasks.where).toEqual({ parentId: null, OR: [{ archivedAt: null }, { status: "DONE" }] });
  });

  it("drops assignees who are no longer active members", async () => {
    const data = await gatherWorkspace("w1");
    expect(prismaMock.workspaceMember.findMany.mock.calls[0][0].where).toEqual({ workspaceId: "w1", archivedAt: null });
    expect(data.tasks[0].assignees).toEqual([{ id: "here", name: "Still Here" }]);
  });
});
