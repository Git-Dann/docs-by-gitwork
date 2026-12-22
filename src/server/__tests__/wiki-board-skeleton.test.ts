/**
 * The wiki's light load sends only the Board's summary (`board: false` → `liteBoard`), and builds
 * it from `loadWikiBoardSkeleton` instead of the full `loadWikiBoard` (§434). The summary must be
 * exactly what the full Board would have given: the team's copy, the client's copy
 * (`forPublicBoard`), with dev tasks shown or hidden, and a link scoped to another section.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  wiki: { boardEnabled: true, boardShowAllTasks: false },
  rows: [] as Array<Record<string, unknown>>,
  feedback: [] as Array<{ taskId: string; kind: string; createdAt: Date }>,
  taskSelects: [] as unknown[],
  touched: new Set<string>(),
}));

vi.mock("@/lib/prisma", () => {
  const track = (name: string, fn: (...a: never[]) => unknown) => (...a: never[]) => {
    db.touched.add(name);
    return fn(...a);
  };
  const prisma = {
    clientWiki: {
      findUnique: track("clientWiki.findUnique", async () => ({
        id: "w1",
        intakeEnabled: false,
        ...db.wiki,
        client: { workspaceId: "ws", taskBoardColumns: null, releasesUseChangelog: false },
      })),
    },
    task: {
      findMany: track("task.findMany", async (args: { where: { id?: { in: string[] } }; select: unknown }) => {
        if (args.where.id) return args.where.id.in.map((id) => ({ id, description: `notes ${id}` }));
        db.taskSelects.push(args.select);
        return db.rows;
      }),
      groupBy: track("task.groupBy", async () => []),
    },
    taskClientFeedback: {
      findMany: track("taskClientFeedback.findMany", async (args: { where: { taskId: { in: string[] } } }) =>
        db.feedback.filter((f) => args.where.taskId.in.includes(f.taskId)),
      ),
    },
    clientRelease: { findMany: track("clientRelease.findMany", async () => []) },
    taskAttachment: { findMany: track("taskAttachment.findMany", async () => []) },
    wikiBoardKeyDate: { findMany: track("wikiBoardKeyDate.findMany", async () => []) },
    $queryRaw: track("$queryRaw", async () => []),
  };
  return { prisma };
});
vi.mock("@/server/release-changelog-sync", () => ({ ensureReleasesForChangelog: vi.fn(async () => db.touched.add("ensureReleases")) }));
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));
vi.mock("@/server/tasks", () => ({ moveTaskForClient: vi.fn(), assertClientInScope: vi.fn() }));

import { forPublicBoard, loadWikiBoard, loadWikiBoardSkeleton, scopeBoardToSection } from "../wiki-board";
import { liteBoard, summariseBoard } from "@/lib/wiki-board-summary";

function row(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    title: `Task ${id}`,
    parentId: null,
    status: "TODO",
    boardColumnId: null,
    orderKey: 1,
    priority: "MEDIUM",
    estimateHours: null,
    dueDate: null,
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    completedAt: null,
    acceptanceCriteria: null,
    itemType: "feature",
    tier: null,
    area: null,
    boardList: null,
    releaseId: null,
    metadata: null,
    assignee: null,
    assignees: [],
    subtasks: [],
    ...over,
  };
}

const at = (d: number) => new Date(Date.UTC(2026, 0, 1 + d));

function fixture() {
  const rows = [
    row("todo-card"),
    row("todo-dev", { itemType: null }),
    row("added-by-client", { itemType: null, metadata: { addedByClient: true } }),
    row("review-waiting", { status: "IN_REVIEW" }),
    row("review-go-ahead", { status: "IN_REVIEW" }),
    row("review-approved", { status: "IN_REVIEW" }),
    row("review-changes", { status: "IN_REVIEW" }),
    row("progress-dev", { status: "DOING", itemType: null }),
    // A legacy status with no lane: neither copy counts it.
    row("legacy-ui-done", { status: "UI_DONE" }),
    row("early-approved", { status: "TODO" }),
  ];
  // More Done cards than a Done column sends, so the cap is part of what must match.
  for (let i = 0; i < 60; i++) rows.push(row(`done-card-${i}`, { status: "DONE", completedAt: at(i), updatedAt: at(i) }));
  for (let i = 0; i < 55; i++) rows.push(row(`done-dev-${i}`, { status: "DONE", itemType: null, completedAt: at(i) }));
  // An old approved card that falls outside the cap: the full board doesn't count it, nor may we.
  db.feedback = [
    { taskId: "review-go-ahead", kind: "go_ahead", createdAt: at(1) },
    { taskId: "review-approved", kind: "approved", createdAt: at(1) },
    { taskId: "review-changes", kind: "approved", createdAt: at(1) },
    { taskId: "review-changes", kind: "changes_requested", createdAt: at(2) },
    { taskId: "review-waiting", kind: "comment", createdAt: at(1) },
    { taskId: "early-approved", kind: "approved", createdAt: at(1) },
    { taskId: "done-card-0", kind: "approved", createdAt: at(1) },
    { taskId: "done-card-59", kind: "approved", createdAt: at(1) },
    { taskId: "done-card-58", kind: "changes_requested", createdAt: at(1) },
  ];
  return rows;
}

beforeEach(() => {
  db.rows = fixture();
  db.wiki = { boardEnabled: true, boardShowAllTasks: false };
  db.taskSelects = [];
  db.touched = new Set();
});

describe("the Board's summary from the skeleton (§434)", () => {
  for (const showAll of [false, true]) {
    it(`matches the full Board's, team and client copies, dev tasks ${showAll ? "shown" : "hidden"}`, async () => {
      db.wiki.boardShowAllTasks = showAll;
      const full = await loadWikiBoard("c1");
      const skeleton = await loadWikiBoardSkeleton("c1");
      expect(summariseBoard(full).cards).toBeGreaterThan(0);
      expect(liteBoard(skeleton)).toEqual(liteBoard(full));
      expect(liteBoard(forPublicBoard(skeleton))).toEqual(liteBoard(forPublicBoard(full)));
      for (const section of [null, "board", "changelog"]) {
        const scoped = (b: typeof full) => scopeBoardToSection({ board: forPublicBoard(b) }, section).board;
        expect(liteBoard(scoped(skeleton))).toEqual(liteBoard(scoped(full)));
      }
    });
  }

  it("the fixture exercises every figure", async () => {
    const s = summariseBoard(await loadWikiBoard("c1"));
    expect(s).toMatchObject({ waiting: 2, approved: 2, changes: 2 });
    expect(s.items).toBe(db.rows.length - 1);
  });

  it("matches while the Board is off", async () => {
    db.wiki.boardEnabled = false;
    expect(liteBoard(await loadWikiBoardSkeleton("c1"))).toEqual(liteBoard(await loadWikiBoard("c1")));
  });

  it("reads only what the summary needs", async () => {
    await loadWikiBoardSkeleton("c1");
    expect(db.taskSelects).toEqual([{ id: true, status: true, boardColumnId: true, itemType: true, updatedAt: true, completedAt: true }]);
    for (const heavy of ["ensureReleases", "clientRelease.findMany", "taskAttachment.findMany", "task.groupBy", "wikiBoardKeyDate.findMany", "$queryRaw"]) {
      expect(db.touched.has(heavy), heavy).toBe(false);
    }
  });
});
