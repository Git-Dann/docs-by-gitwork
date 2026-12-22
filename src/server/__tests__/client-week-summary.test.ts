import { beforeEach, describe, expect, it, vi } from "vitest";

const clients = vi.fn();
const tasks = vi.fn();
const updates: Array<{ where: unknown; data: Record<string, unknown> }> = [];
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspaceClient: {
      findMany: (a: unknown) => clients(a),
      updateMany: async (a: { where: unknown; data: Record<string, unknown> }) => {
        updates.push(a);
        return { count: 1 };
      },
    },
    task: { findMany: (a: unknown) => tasks(a) },
  },
}));

const { summariseWorkspaceWeek } = await import("../client-week-summary");

const FRIDAY = new Date("2026-12-18T16:00:00Z");

beforeEach(() => {
  clients.mockReset();
  tasks.mockReset();
  updates.length = 0;
});

describe("one workspace's Friday (§395)", () => {
  it("summarises finished top-level tasks, once a client, and records empty weeks without AI", async () => {
    clients.mockResolvedValue([
      { id: "a", name: "Alpha", weekSummaryWeek: null },
      { id: "b", name: "Bravo", weekSummaryWeek: null },
      { id: "c", name: "Charlie", weekSummaryWeek: "2026-12-14" },
    ]);
    tasks.mockResolvedValue([
      { clientId: "a", title: "Search filters" },
      { clientId: "a", title: "Login bug" },
    ]);
    const summarise = vi.fn(async () => "Finished search filters and fixed login.");
    const report = await summariseWorkspaceWeek("ws1", summarise, FRIDAY);

    expect(report).toEqual({ clients: 3, written: 1, nothingFinished: 1, alreadyDone: 1, failed: 0 });
    expect(summarise).toHaveBeenCalledTimes(1);
    expect(summarise).toHaveBeenCalledWith("Alpha", ["Search filters", "Login bug"]);

    // Only top-level, done, finished since Monday UK, in this workspace, for the due clients.
    const where = (tasks.mock.calls[0][0] as { where: Record<string, unknown> }).where;
    expect(where).toMatchObject({
      workspaceId: "ws1",
      clientId: { in: ["a", "b"] },
      parentId: null,
      status: "DONE",
      completedAt: { gte: new Date("2026-12-14T00:00:00Z"), lte: FRIDAY },
    });
    expect(where).not.toHaveProperty("archivedAt");

    expect(updates).toEqual([
      { where: { id: "a", workspaceId: "ws1" }, data: expect.objectContaining({ weekSummary: "Finished search filters and fixed login.", weekSummaryWeek: "2026-12-14", weekSummaryTasks: 2 }) },
      { where: { id: "b", workspaceId: "ws1" }, data: expect.objectContaining({ weekSummary: null, weekSummaryWeek: "2026-12-14", weekSummaryTasks: 0 }) },
    ]);
  });

  it("makes no AI call and writes nothing for a busy client when AI is off", async () => {
    clients.mockResolvedValue([{ id: "a", name: "Alpha", weekSummaryWeek: null }]);
    tasks.mockResolvedValue([{ clientId: "a", title: "Search filters" }]);
    const report = await summariseWorkspaceWeek("ws1", null, FRIDAY);
    expect(report.written).toBe(0);
    expect(updates).toEqual([]);
  });

  it("leaves a client to retry when its call fails, and carries on", async () => {
    clients.mockResolvedValue([
      { id: "a", name: "Alpha", weekSummaryWeek: null },
      { id: "b", name: "Bravo", weekSummaryWeek: null },
    ]);
    tasks.mockResolvedValue([
      { clientId: "a", title: "One" },
      { clientId: "b", title: "Two" },
    ]);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const summarise = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce("Did two.");
    const report = await summariseWorkspaceWeek("ws1", summarise, FRIDAY);
    err.mockRestore();
    expect(report).toMatchObject({ written: 1, failed: 1 });
    expect(updates.map((u) => (u.where as { id: string }).id)).toEqual(["b"]);
  });
});
