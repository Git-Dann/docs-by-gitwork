import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * My work is private to its owner (§282). Two halves:
 *  1. every query in src/server/my-work.ts is scoped to the caller's userId AND workspaceId, and
 *     a guest or a "view as" preview is refused;
 *  2. nothing else in src/ reads the tables, so no client wiki, Dispatch answer, Slack update or
 *     export can ever carry someone's personal list. A new reader has to be added here on purpose.
 */

const calls: { op: string; args: { where?: Record<string, unknown> } }[] = [];
const rec = (op: string, result: unknown) =>
  vi.fn(async (args: { where?: Record<string, unknown> }) => {
    calls.push({ op, args });
    return result;
  });
const ROW = { id: "i1", title: "t", note: null, listId: null, dueDate: null, dueTime: null, status: "TODO", orderKey: 0, completedAt: null, source: "MANUAL", createdAt: new Date() };

vi.mock("@/lib/prisma", () => ({
  prisma: {
    myWorkItem: {
      findMany: rec("item.findMany", []),
      create: rec("item.create", ROW),
      updateMany: rec("item.updateMany", { count: 0 }),
      deleteMany: rec("item.deleteMany", { count: 0 }),
      findFirstOrThrow: rec("item.findFirstOrThrow", ROW),
    },
    myWorkList: {
      findMany: rec("list.findMany", []),
      count: rec("list.count", 0),
      create: rec("list.create", { id: "l", name: "n", orderKey: 0 }),
      updateMany: rec("list.updateMany", { count: 0 }),
      deleteMany: rec("list.deleteMany", { count: 0 }),
      findFirstOrThrow: rec("list.findFirstOrThrow", { id: "l", name: "n", orderKey: 0 }),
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

describe("My work stays with its owner", () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it("scopes every read and write to the caller and their business", async () => {
    await mw.loadMyWork(ME);
    await mw.createMyWorkItem(ME, { title: "x" });
    await expect(mw.updateMyWorkItem(ME, "someone-elses", { title: "y" })).rejects.toThrow(/doesn't exist/);
    await expect(mw.deleteMyWorkItem(ME, "someone-elses")).rejects.toThrow(/doesn't exist/);
    await expect(mw.createMyWorkItem(ME, { title: "x", listId: "their-list" })).rejects.toThrow(/doesn't exist/);
    await expect(mw.renameMyWorkList(ME, "their-list", "n")).rejects.toThrow(/doesn't exist/);
    await expect(mw.deleteMyWorkList(ME, "their-list")).rejects.toThrow(/doesn't exist/);
    expect(calls.length).toBeGreaterThan(5);
    for (const c of calls) {
      const scope = (c.args.where ?? (c.args as { data?: Record<string, unknown> }).data) as Record<string, unknown>;
      expect(scope, c.op).toMatchObject({ userId: "u1", workspaceId: "w1" });
    }
  });

  it("refuses a guest, and a Super Admin viewing as someone", async () => {
    await expect(mw.loadMyWork({ ...ME, role: "GUEST" })).rejects.toThrow();
    await expect(mw.loadMyWork({ ...ME, previewedBy: "admin" })).rejects.toThrow(/private/);
    await expect(mw.createMyWorkItem({ ...ME, previewedBy: "admin" }, { title: "x" })).rejects.toThrow();
    expect(calls).toHaveLength(0);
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
});
