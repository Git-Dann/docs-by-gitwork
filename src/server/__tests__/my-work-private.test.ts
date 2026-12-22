import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * My work is private to its owner (§282). Three parts:
 *  1. every query in src/server/my-work.ts is scoped to the caller's userId AND workspaceId, and
 *     a guest or a "view as" preview is refused;
 *  2. a repeating to-do ticked off adds its next one, and old Desk reminders move in once;
 *  3. nothing else in src/ reads the tables, so no client wiki, Dispatch answer, Slack update or
 *     export can carry someone's personal list. A new reader has to be added here on purpose.
 *
 * Foundry for Mac's to-do list is My work too (§370): its Commitments routes call the Mac
 * functions in src/server/my-work.ts, which are held to the same rules here.
 */

type Call = { op: string; args: Record<string, unknown> };
const calls: Call[] = [];
const state: {
  found: Record<string, unknown> | null;
  reminders: Record<string, unknown>[];
  commitment: Record<string, unknown> | null;
  todos: Record<string, unknown>[];
  lists: Record<string, unknown>[];
} = {
  found: null,
  reminders: [],
  commitment: null,
  todos: [],
  lists: [],
};
const rec = (op: string, result: () => unknown) =>
  vi.fn(async (args: Record<string, unknown>) => {
    calls.push({ op, args });
    return result();
  });
const ROW = { id: "i1", title: "t", note: null, listId: null, dueDate: null, dueTime: null, repeat: null, status: "TODO", orderKey: 0, completedAt: null, source: "MANUAL", extras: null, createdAt: new Date(), updatedAt: new Date() };

// Set to true to make the next "tick it off" update find the item already DONE (a second,
// concurrent tick that lost the race).
let alreadyTicked = false;
vi.mock("@/lib/prisma", () => ({
  prisma: {
    // Both forms: an array of queries, or an interactive callback handed this same client.
    $transaction: vi.fn(async (ops: Promise<unknown>[] | ((tx: unknown) => Promise<unknown>)) => {
      if (typeof ops === "function") {
        const { prisma } = await import("@/lib/prisma");
        return ops(prisma);
      }
      return Promise.all(ops);
    }),
    commitment: {
      findFirst: rec("commitment.findFirst", () => state.commitment),
      findMany: rec("commitment.findMany", () => state.todos),
      update: rec("commitment.update", () => state.commitment),
      updateMany: rec("commitment.updateMany", () => ({ count: state.todos.length })),
    },
    commitmentList: {
      findMany: rec("commitmentList.findMany", () => state.lists),
      updateMany: rec("commitmentList.updateMany", () => ({ count: state.lists.length })),
    },
    deskReminder: {
      findMany: rec("reminder.findMany", () => state.reminders),
      deleteMany: rec("reminder.deleteMany", () => ({ count: state.reminders.length })),
    },
    myWorkItem: {
      findMany: rec("item.findMany", () => []),
      findFirst: rec("item.findFirst", () => state.found),
      create: rec("item.create", () => ROW),
      createMany: rec("item.createMany", () => ({ count: 0 })),
      updateMany: rec("item.updateMany", () => ({ count: state.found && !alreadyTicked ? 1 : 0 })),
      deleteMany: rec("item.deleteMany", () => ({ count: 0 })),
      findFirstOrThrow: rec("item.findFirstOrThrow", () => ROW),
    },
    myWorkList: {
      findMany: rec("list.findMany", () => []),
      findFirst: rec("list.findFirst", () => null),
      createMany: rec("list.createMany", () => ({ count: 0 })),
      count: rec("list.count", () => 0),
      create: rec("list.create", () => ({ id: "l", name: "n", orderKey: 0 })),
      updateMany: rec("list.updateMany", () => ({ count: 0 })),
      deleteMany: rec("list.deleteMany", () => ({ count: 0 })),
      findFirstOrThrow: rec("list.findFirstOrThrow", () => ({ id: "l", name: "n", orderKey: 0 })),
    },
  },
}));

// The real module pulls in NextAuth; only its two error classes are used here.
vi.mock("@/server/auth/effective-user", () => ({
  ForbiddenError: class extends Error {
    status = 403;
  },
  NotFoundError: class extends Error {
    status = 404;
  },
}));

const mw = await import("../my-work");

const ME = { id: "u1", email: "a@x", name: "A", avatarUrl: null, role: "DEVELOPER", permissions: [], workspaceId: "w1", membershipId: "m1" };
const scopeOf = (c: Call) => {
  const a = c.args as { where?: Record<string, unknown>; data?: Record<string, unknown> | Record<string, unknown>[] };
  if (a.where) return a.where;
  return Array.isArray(a.data) ? a.data[0] : a.data;
};

describe("My work stays with its owner", () => {
  beforeEach(() => {
    calls.length = 0;
    state.found = null;
    state.reminders = [];
    state.commitment = null;
    state.todos = [];
    state.lists = [];
  });

  it("scopes every read and write to the caller and their business", async () => {
    await mw.loadMyWork(ME);
    await mw.createMyWorkItem(ME, { title: "x" });
    await expect(mw.updateMyWorkItem(ME, "someone-elses", { title: "y" })).rejects.toThrow(/doesn't exist/);
    await expect(mw.updateMyWorkItem(ME, "someone-elses", { status: "DONE" })).rejects.toThrow(/doesn't exist/);
    await expect(mw.deleteMyWorkItem(ME, "someone-elses")).rejects.toThrow(/doesn't exist/);
    await expect(mw.createMyWorkItem(ME, { title: "x", listId: "their-list" })).rejects.toThrow(/doesn't exist/);
    await expect(mw.renameMyWorkList(ME, "their-list", "n")).rejects.toThrow(/doesn't exist/);
    await expect(mw.deleteMyWorkList(ME, "their-list")).rejects.toThrow(/doesn't exist/);
    expect(calls.length).toBeGreaterThan(5);
    for (const c of calls) expect(scopeOf(c), c.op).toMatchObject({ userId: "u1", workspaceId: "w1" });
  });

  it("moves the caller's own commitment into My work, and nobody else's (§365)", async () => {
    await expect(mw.createMyWorkItemFromCommitment(ME, "theirs")).rejects.toThrow(/already been dealt with/);
    expect(calls[0].args.where).toMatchObject({ id: "theirs", userId: "u1", workspaceId: "w1", state: { not: "done" } });
    expect(calls.some((c) => c.op === "item.create" || c.op === "commitment.update")).toBe(false);

    calls.length = 0;
    state.commitment = {
      id: "c1",
      title: "Send Fairway the revised timeline",
      notes: null,
      quote: "I'll get it over by Thursday",
      counterpart: "Priya",
      dueAt: new Date("2026-12-18T17:00:00Z"),
      evidenceLabel: "Your sent email",
      evidenceUrl: "https://mail.google.com/x",
    };
    await mw.createMyWorkItemFromCommitment(ME, "c1");
    const create = calls.find((c) => c.op === "item.create")!;
    expect(create.args.data).toMatchObject({
      userId: "u1",
      workspaceId: "w1",
      title: "Send Fairway the revised timeline",
      dueDate: "2026-12-18",
      source: "COMMITMENT",
    });
    expect(String((create.args.data as { note: string }).note)).toContain("“I'll get it over by Thursday” (to Priya)");
    expect(String((create.args.data as { note: string }).note)).toContain("Your sent email: https://mail.google.com/x");
    const update = calls.find((c) => c.op === "commitment.update")!;
    expect(update.args).toMatchObject({ where: { id: "c1" }, data: { state: "done", reason: mw.MOVED_TO_MY_WORK } });
  });

  it("a commitment's note keeps only what it has", () => {
    expect(mw.commitmentNote({ notes: null, quote: null, counterpart: null, evidenceLabel: null, evidenceUrl: null })).toBeNull();
    expect(mw.commitmentNote({ notes: " ", quote: null, counterpart: "Sam", evidenceLabel: null, evidenceUrl: "https://x" })).toBe(
      "To Sam\n\nWhere it was said: https://x",
    );
  });

  it("a preview can't move someone's commitment", async () => {
    state.commitment = { id: "c1", title: "t", notes: null, quote: null, counterpart: null, dueAt: null, evidenceLabel: null, evidenceUrl: null };
    await expect(mw.createMyWorkItemFromCommitment({ ...ME, previewedBy: "admin" }, "c1")).rejects.toThrow(/private/);
    expect(calls).toHaveLength(0);
  });

  it("refuses a guest, and a Super Admin viewing as someone", async () => {
    await expect(mw.loadMyWork({ ...ME, role: "GUEST" })).rejects.toThrow();
    await expect(mw.loadMyWork({ ...ME, previewedBy: "admin" })).rejects.toThrow(/private/);
    await expect(mw.createMyWorkItem({ ...ME, previewedBy: "admin" }, { title: "x" })).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it("ticking off a repeating one adds the next, after today, and moves the repeat onto it", async () => {
    state.found = { ...ROW, dueDate: "2026-12-07", repeat: "DAILY", status: "TODO" };
    await mw.updateMyWorkItem(ME, "i1", { status: "DONE", today: "2026-12-10" });
    const created = calls.find((c) => c.op === "item.create")!.args as { data: Record<string, unknown> };
    expect(created.data).toMatchObject({ userId: "u1", workspaceId: "w1", dueDate: "2026-12-11", repeat: "DAILY" });
    const done = calls.find((c) => c.op === "item.updateMany")!.args as { data: Record<string, unknown> };
    expect(done.data).toMatchObject({ status: "DONE", repeat: null });
    // The tick only lands if it isn't already done, still scoped to the owner.
    expect((done as unknown as { where: Record<string, unknown> }).where).toMatchObject({
      id: "i1",
      userId: "u1",
      workspaceId: "w1",
      status: { not: "DONE" },
    });
  });

  it("a second tick at the same moment adds no second next occurrence", async () => {
    // Both ticks read the item as not done; the second's conditional update matches nothing.
    state.found = { ...ROW, dueDate: "2026-12-07", repeat: "DAILY", status: "TODO" };
    alreadyTicked = true;
    try {
      await mw.updateMyWorkItem(ME, "i1", { status: "DONE", today: "2026-12-10" });
    } finally {
      alreadyTicked = false;
    }
    expect(calls.filter((c) => c.op === "item.create")).toHaveLength(0);
  });

  it("moves the caller's open Desk reminders into the Inbox once, and only theirs", async () => {
    state.reminders = [{ id: "r1", body: "chase the DPA", source: "SLACK", createdAt: new Date("2026-12-09") }];
    await mw.loadMyWork(ME);
    const moved = calls.find((c) => c.op === "item.createMany")!.args as { data: Record<string, unknown>[] };
    expect(moved.data).toEqual([expect.objectContaining({ userId: "u1", workspaceId: "w1", title: "chase the DPA", source: "SLACK" })]);
    const gone = calls.find((c) => c.op === "reminder.deleteMany")!.args as { where: Record<string, unknown> };
    expect(gone.where).toMatchObject({ userId: "u1", workspaceId: "w1", id: { in: ["r1"] } });
  });
});

describe("Foundry for Mac's to-dos are My work (§370)", () => {
  beforeEach(() => {
    calls.length = 0;
    state.found = null;
    state.reminders = [];
    state.commitment = null;
    state.todos = [];
    state.lists = [];
  });

  const COMMITMENT = {
    id: "c1",
    title: "Send the timeline",
    notes: null,
    dueAt: new Date("2026-12-18T17:00:00Z"),
    state: "open",
    source: "manual",
    counterpart: "Priya",
    quote: null,
    evidenceLabel: null,
    evidenceUrl: null,
    evidenceAt: null,
    reason: null,
    snoozedUntil: null,
    doneAt: null,
    listId: "l1",
    tags: ["client"],
    priority: 2,
    startAt: null,
    evening: false,
    someday: false,
    remindAt: null,
    recurrence: "weekly",
    checklist: [],
    orderKey: 3,
    createdAt: new Date("2026-12-01T09:00:00Z"),
    updatedAt: new Date("2026-12-01T09:00:00Z"),
  };

  it("moves the caller's lists and to-dos once, with the same ids, and marks them moved", async () => {
    state.lists = [{ id: "l1", name: "Clients", orderKey: 1, color: "blue", symbol: null, area: null, createdAt: new Date() }];
    state.todos = [COMMITMENT];
    await mw.loadMyWork(ME);
    const read = calls.find((c) => c.op === "commitment.findMany")!.args as { where: Record<string, unknown> };
    expect(read.where).toMatchObject({ userId: "u1", workspaceId: "w1" });
    // A suggestion stays a suggestion; a moved one isn't read again.
    expect(JSON.stringify(read.where)).not.toContain('"suggested"');
    expect(JSON.stringify(read.where)).toContain(mw.MOVED_TO_MY_WORK);

    const lists = calls.find((c) => c.op === "list.createMany")!.args as { data: Record<string, unknown>[]; skipDuplicates: boolean };
    expect(lists.skipDuplicates).toBe(true);
    expect(lists.data[0]).toMatchObject({ id: "l1", userId: "u1", workspaceId: "w1", name: "Clients", extras: { color: "blue" } });
    const items = calls.find((c) => c.op === "item.createMany" && (c.args.data as { id?: string }[])[0]?.id === "c1")!.args as {
      data: Record<string, unknown>[];
      skipDuplicates: boolean;
    };
    expect(items.skipDuplicates).toBe(true);
    expect(items.data[0]).toMatchObject({
      id: "c1",
      userId: "u1",
      workspaceId: "w1",
      listId: "l1",
      dueDate: "2026-12-18",
      repeat: "WEEKLY",
      status: "TODO",
      orderKey: 3,
      extras: { counterpart: "Priya", tags: ["client"], priority: 2, recurrence: "weekly", dueAt: "2026-12-18T17:00:00.000Z" },
    });
    const marked = calls.find((c) => c.op === "commitment.updateMany")!.args as { where: Record<string, unknown>; data: Record<string, unknown> };
    expect(marked.where).toMatchObject({ userId: "u1", workspaceId: "w1", id: { in: ["c1"] } });
    expect(marked.data).toMatchObject({ state: "done", reason: mw.MOVED_TO_MY_WORK });
    const archived = calls.find((c) => c.op === "commitmentList.updateMany")!.args as { where: Record<string, unknown> };
    expect(archived.where).toMatchObject({ userId: "u1", workspaceId: "w1", id: { in: ["l1"] } });
  });

  it("writes nothing when there's nothing left to move", async () => {
    await mw.carryOverCommitmentTodos(ME);
    expect(calls.map((c) => c.op).sort()).toEqual(["commitment.findMany", "commitmentList.findMany"]);
  });

  it("scopes every Mac read and write to the caller and their business", async () => {
    await mw.listMacTodos(ME);
    await mw.listMacLists(ME);
    await mw.myMacTodoIds(ME, ["x"]);
    await mw.createMacTodo(ME, { title: "Ring Sam" });
    await expect(mw.createMacTodo(ME, { title: "x", listId: "their-list" })).rejects.toThrow(/isn't one of yours/);
    await expect(mw.updateMacTodo(ME, "someone-elses", { title: "y" })).rejects.toThrow(/not found/);
    await expect(mw.deleteMacTodo(ME, "someone-elses")).rejects.toThrow(/not found/);
    await expect(mw.updateMacList(ME, "their-list", { name: "n" })).rejects.toThrow(/not found/);
    await expect(mw.deleteMacList(ME, "their-list")).rejects.toThrow(/not found/);
    await mw.reorderMacTodos(ME, [{ id: "a", orderKey: 0 }]);
    expect(await mw.acceptCommitmentAsMacTodo(ME, "theirs", { state: "open" })).toBeNull();
    expect(calls.length).toBeGreaterThan(8);
    for (const c of calls) expect(scopeOf(c), c.op).toMatchObject({ userId: "u1", workspaceId: "w1" });
  });

  it("a to-do from the Mac keeps what My work has no column for", async () => {
    await mw.createMacTodo(ME, { title: "Ring Sam", dueAt: "2026-12-18T09:30:00Z", tags: ["calls"], priority: 3, recurrence: "every:2:week" });
    const create = calls.find((c) => c.op === "item.create")!.args as { data: Record<string, unknown> };
    expect(create.data).toMatchObject({
      userId: "u1",
      workspaceId: "w1",
      title: "Ring Sam",
      dueDate: "2026-12-18",
      repeat: null,
      orderKey: 0,
      source: "MANUAL",
      extras: { tags: ["calls"], priority: 3, recurrence: "every:2:week", dueAt: "2026-12-18T09:30:00.000Z" },
    });
  });

  it("refuses a guest and a preview, and the routes keep Commitments for them", async () => {
    await expect(mw.listMacTodos({ ...ME, role: "GUEST" })).rejects.toThrow();
    await expect(mw.createMacTodo({ ...ME, previewedBy: "admin" }, { title: "x" })).rejects.toThrow(/private/);
    expect(calls).toHaveLength(0);
    expect(mw.usesMyWork(ME)).toBe(true);
    expect(mw.usesMyWork({ ...ME, role: "GUEST" })).toBe(false);
    expect(mw.usesMyWork({ ...ME, previewedBy: "admin" })).toBe(false);
  });

  it("a suggestion typed by nobody can't be deleted from the Mac, only dismissed", async () => {
    state.found = { ...ROW, extras: { source: "gmail" } };
    await expect(mw.deleteMacTodo(ME, "i1")).rejects.toThrow(/dismissed, not deleted/);
    expect(calls.some((c) => c.op === "item.deleteMany")).toBe(false);
  });

  it("completing a repeating to-do from the Mac adds the next one, only if this write completed it (§430)", async () => {
    const updatedAt = new Date("2026-12-10T09:00:00Z");
    state.found = { ...ROW, dueDate: "2026-12-07", repeat: "DAILY", status: "TODO", updatedAt };
    await mw.updateMacTodo(ME, "i1", { state: "done" });
    const tick = calls.find((c) => c.op === "item.updateMany")!.args as { where: Record<string, unknown> };
    expect(tick.where).toMatchObject({ id: "i1", userId: "u1", workspaceId: "w1", status: "TODO", updatedAt });
    expect(calls.filter((c) => c.op === "item.create")).toHaveLength(1);

    // A second completion at the same moment: its conditional update matches nothing.
    calls.length = 0;
    alreadyTicked = true;
    try {
      const { next } = await mw.updateMacTodo(ME, "i1", { state: "done" });
      expect(next).toBeNull();
    } finally {
      alreadyTicked = false;
    }
    expect(calls.filter((c) => c.op === "item.create")).toHaveLength(0);
  });
});

describe("nothing else reads My work's tables", () => {
  // §425, on purpose: the owner's own "Download my data" (the right of access has to include their
  // own list; the route refuses "view as"), and "Erase this person", which deletes it.
  const ALLOWED = new Set(["src/server/my-work.ts", "src/server/privacy/personal-export.ts", "src/server/privacy/erasure.ts"]);
  const root = join(__dirname, "../../..");
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) return f === "__tests__" || f === "node_modules" ? [] : walk(p);
      return /\.(ts|tsx)$/.test(f) ? [p] : [];
    });

  it("only src/server/my-work.ts touches prisma.myWorkItem / myWorkList", () => {
    const readers = walk(join(root, "src"))
      .filter((p) => /\.(myWorkItem|myWorkList)\b/.test(readFileSync(p, "utf8")))
      .map((p) => relative(root, p));
    expect(readers.filter((r) => !ALLOWED.has(r))).toEqual([]);
    expect(readers).toContain("src/server/my-work.ts");
  });

  it("no model ever sees it: Dispatch has no tool for it, and nothing else exports it (§291)", () => {
    const tools = readFileSync(join(root, "src/server/dispatch/assistant/tools.ts"), "utf8");
    expect(tools).not.toMatch(/server\/my-work/);
    expect(tools).not.toMatch(/name: "my_todos"/);
    const sources = readFileSync(join(root, "src/lib/dispatch/sources.ts"), "utf8");
    expect(sources).not.toMatch(/"my_todos"/);
    const server = readFileSync(join(root, "src/server/my-work.ts"), "utf8");
    expect(server).not.toMatch(/ForDispatch/);
    // Who may import My work's server module at all: its own routes, Slack /desk, which only adds,
    // and the Commitments routes, which are Foundry for Mac's way into the owner's own list (§370).
    // Those routes are the caller's own, behind `commitmentsUser`, and refuse "view as".
    const importers = walk(join(root, "src"))
      .filter((p) => /from ["']@\/server\/my-work["']|import\(["']@\/server\/my-work["']\)/.test(readFileSync(p, "utf8")))
      .map((p) => relative(root, p))
      .filter((r) => !r.startsWith("src/app/api/my-work/") && !r.startsWith("src/app/api/backstage/commitments/"));
    expect(importers).toEqual(["src/server/slack/commands.ts"]);
  });
});
