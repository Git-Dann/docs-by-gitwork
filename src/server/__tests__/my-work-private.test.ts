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
 */

type Call = { op: string; args: Record<string, unknown> };
const calls: Call[] = [];
const state: { found: Record<string, unknown> | null; reminders: Record<string, unknown>[]; commitment: Record<string, unknown> | null } = {
  found: null,
  reminders: [],
  commitment: null,
};
const rec = (op: string, result: () => unknown) =>
  vi.fn(async (args: Record<string, unknown>) => {
    calls.push({ op, args });
    return result();
  });
const ROW = { id: "i1", title: "t", note: null, listId: null, dueDate: null, dueTime: null, repeat: null, status: "TODO", orderKey: 0, completedAt: null, source: "MANUAL", createdAt: new Date() };

vi.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
    commitment: {
      findFirst: rec("commitment.findFirst", () => state.commitment),
      update: rec("commitment.update", () => state.commitment),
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
      updateMany: rec("item.updateMany", () => ({ count: state.found ? 1 : 0 })),
      deleteMany: rec("item.deleteMany", () => ({ count: 0 })),
      findFirstOrThrow: rec("item.findFirstOrThrow", () => ROW),
    },
    myWorkList: {
      findMany: rec("list.findMany", () => []),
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

  it("moves the caller's own commitment into My work, and nobody else's (§360)", async () => {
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

describe("nothing else reads My work's tables", () => {
  const ALLOWED = new Set(["src/server/my-work.ts"]);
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
    // Who may import My work's server module at all: its own routes and Slack /desk, which only adds.
    const importers = walk(join(root, "src"))
      .filter((p) => /from ["']@\/server\/my-work["']|import\(["']@\/server\/my-work["']\)/.test(readFileSync(p, "utf8")))
      .map((p) => relative(root, p))
      .filter((r) => !r.startsWith("src/app/api/my-work/"));
    expect(importers).toEqual(["src/server/slack/commands.ts"]);
  });
});
