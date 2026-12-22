/**
 * Promoting a client's request to a task: assignees must belong to the client's business
 * (§355), whichever route calls it, and two promotes at once make one task, not two.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({
  item: null as Row | null,
  members: [] as string[],
  tasksCreated: [] as Row[],
  tasksCommitted: [] as string[],
  // Set to make the guarded link find the request already taken, as a concurrent promote would.
  raceWinnerTaskId: null as string | null,
  failAttachment: false,
}));

vi.mock("@/lib/prisma", () => {
  let n = 0;
  const prisma = {
    // A tiny transaction: tasks made inside it only "commit" if the callback returns.
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => {
      const before = db.tasksCreated.length;
      const result = await fn(prisma);
      db.tasksCommitted.push(...db.tasksCreated.slice(before).map((t) => t.id as string));
      return result;
    }),
    workspaceMember: {
      findMany: vi.fn(async ({ where }: { where: { userId: { in: string[] } } }) =>
        where.userId.in.filter((id) => db.members.includes(id)).map((userId) => ({ userId })),
      ),
    },
    clientWikiIntakeItem: {
      findUnique: vi.fn(async () => (db.item ? { ...db.item } : null)),
      findUniqueOrThrow: vi.fn(async () => ({ ...db.item })),
      updateMany: vi.fn(async ({ where, data }: { where: { taskId: null }; data: Row }) => {
        if (db.raceWinnerTaskId) {
          Object.assign(db.item!, { status: "PROMOTED", taskId: db.raceWinnerTaskId });
          return { count: 0 };
        }
        if (where.taskId !== null || db.item!.taskId) return { count: 0 };
        Object.assign(db.item!, data);
        return { count: 1 };
      }),
    },
    task: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }: { data: Row }) => {
        const t = { id: `t${++n}`, ...data };
        db.tasksCreated.push(t);
        return { id: t.id };
      }),
    },
    taskAttachment: {
      create: vi.fn(async () => {
        if (db.failAttachment) throw new Error("disk full");
        return { id: "a1" };
      }),
    },
    clientRelease: { findFirst: vi.fn(async () => null) },
  };
  return { prisma };
});
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));
vi.mock("../wiki-intake-webhook", () => ({ deliverIntakeWebhook: vi.fn(async () => {}) }));

import { promoteWikiIntakeItemToTask } from "../wiki";

function itemRow(over: Row = {}): Row {
  const now = new Date("2026-10-01T10:00:00Z");
  return {
    id: "i1", wikiId: "w1", type: "BUG", title: "Crash", description: null, priority: "MEDIUM", status: "NEW",
    requestedBy: null, externalRef: null, taskId: null, source: null, image: null, thumb: null, mime: null,
    filename: null, storageKey: null, label: null, releaseId: null, createdAt: now, updatedAt: now,
    wiki: { client: { id: "c1", workspaceId: "ws1", slug: "acme", name: "Acme" } },
    ...over,
  };
}

beforeEach(() => {
  db.item = itemRow();
  db.members = ["u1", "u2"];
  db.tasksCreated = [];
  db.tasksCommitted = [];
  db.raceWinnerTaskId = null;
  db.failAttachment = false;
});

describe("promoting a request", () => {
  it("assigns people in the client's business", async () => {
    const out = await promoteWikiIntakeItemToTask("i1", "u1", { assigneeIds: ["u2"] });
    expect(out.taskId).toBe(db.tasksCommitted[0]);
    expect(db.item!.status).toBe("PROMOTED");
  });

  it("refuses an assignee from another business, and makes no task", async () => {
    await expect(promoteWikiIntakeItemToTask("i1", "u1", { assigneeIds: ["outsider"] })).rejects.toThrow(/Only people in this workspace/);
    expect(db.tasksCreated).toEqual([]);
    expect(db.item!.taskId).toBeNull();
  });

  it("losing a race to another promote rolls back its own task and returns the winner's", async () => {
    db.raceWinnerTaskId = "winner";
    const out = await promoteWikiIntakeItemToTask("i1", "u1");
    expect(out.taskId).toBe("winner");
    expect(db.tasksCreated).toHaveLength(1);
    expect(db.tasksCommitted).toEqual([]);
  });

  it("a failure after the task is made leaves the request unpromoted", async () => {
    db.item = itemRow({ image: Buffer.from([1]), mime: "image/png" });
    db.failAttachment = true;
    await expect(promoteWikiIntakeItemToTask("i1", "u1")).rejects.toThrow("disk full");
    expect(db.tasksCommitted).toEqual([]);
    expect(db.item!).toMatchObject({ status: "NEW", taskId: null });
  });

  it("an already-promoted request returns its task without making another", async () => {
    db.item = itemRow({ status: "PROMOTED", taskId: "t-old" });
    const out = await promoteWikiIntakeItemToTask("i1", "u1", { assigneeIds: ["outsider"] });
    expect(out.taskId).toBe("t-old");
    expect(db.tasksCreated).toEqual([]);
  });
});
