import { describe, expect, it } from "vitest";
import { groupByDay, rowsForView } from "../views";
import type { MyWorkItemDTO } from "@/types/my-work";
import type { TaskDTO } from "@/types/tasks";

const TODAY = "2026-12-10";

function item(over: Partial<MyWorkItemDTO>): MyWorkItemDTO {
  return {
    id: over.id ?? "i",
    title: over.title ?? "x",
    note: null,
    listId: null,
    dueDate: null,
    dueTime: null,
    repeat: null,
    status: "TODO",
    orderKey: 0,
    completedAt: null,
    source: "MANUAL",
    createdAt: "2026-12-01T00:00:00.000Z",
    ...over,
  };
}

function task(over: Partial<TaskDTO> & { id: string }): TaskDTO {
  return {
    client: { id: "c", name: "Wedge", slug: "wedge" },
    title: "Task",
    status: "TODO",
    dueDate: null,
    archivedAt: null,
    orderKey: 0,
    ...over,
  } as TaskDTO;
}

const ITEMS = [
  item({ id: "inbox" }),
  item({ id: "listed", listId: "l1" }),
  item({ id: "late", dueDate: "2026-12-08" }),
  item({ id: "today-9", dueDate: TODAY, dueTime: "09:00" }),
  item({ id: "today-untimed", dueDate: TODAY }),
  item({ id: "fri", dueDate: "2026-12-11" }),
  item({ id: "done-today", dueDate: TODAY, status: "DONE", completedAt: "2026-12-10T08:00:00.000Z" }),
  item({ id: "done-before", dueDate: "2026-12-07", status: "DONE", completedAt: "2026-12-07T08:00:00.000Z" }),
];
const TASKS = [
  task({ id: "t-due", dueDate: "2026-12-10T00:00:00.000Z" }),
  task({ id: "t-doing", status: "DOING" }),
  task({ id: "t-later", dueDate: "2026-12-20T00:00:00.000Z" }),
  task({ id: "t-done", status: "DONE", dueDate: "2026-12-10T00:00:00.000Z" }),
  task({ id: "t-archived", archivedAt: "2026-12-01T00:00:00.000Z", dueDate: "2026-12-09T00:00:00.000Z" }),
];

const ids = (rows: { key: string }[]) => rows.map((r) => r.key);

describe("My work views (§282)", () => {
  it("Today's done list reads the tick's time on the person's own clock", () => {
    // 23:30 UTC on 14 July is 00:30 BST on the 15th: ticked today, for someone in London.
    const before = process.env.TZ;
    process.env.TZ = "Europe/London";
    try {
      const late = item({ id: "late-done", dueDate: "2026-07-10", status: "DONE", completedAt: "2026-07-14T23:30:00.000Z" });
      const { done } = rowsForView({ kind: "today" }, [late], [], "2026-07-15", { includeTasks: false });
      expect(ids(done)).toEqual(["i:late-done"]);
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });

  it("Inbox is items with no day and no list", () => {
    expect(ids(rowsForView({ kind: "inbox" }, ITEMS, TASKS, TODAY, { includeTasks: true }).open)).toEqual(["i:inbox"]);
  });

  it("Today rolls late items forward, times first, then client work due or in progress", () => {
    const { open, done } = rowsForView({ kind: "today" }, ITEMS, TASKS, TODAY, { includeTasks: true });
    expect(ids(open)).toEqual(["i:late", "i:today-9", "i:today-untimed", "t:t-due", "t:t-doing"]);
    // Only what was finished today; yesterday's ticks don't linger.
    expect(ids(done)).toEqual(["i:done-today"]);
  });

  it("Only mine leaves every client task out", () => {
    const { open } = rowsForView({ kind: "today" }, ITEMS, TASKS, TODAY, { includeTasks: false });
    expect(open.every((r) => r.kind === "item")).toBe(true);
  });

  it("Upcoming is everything after today, grouped by day", () => {
    const { open } = rowsForView({ kind: "upcoming" }, ITEMS, TASKS, TODAY, { includeTasks: true });
    expect(groupByDay(open).map((g) => [g.date, ids(g.rows)])).toEqual([
      ["2026-12-11", ["i:fri"]],
      ["2026-12-20", ["t:t-later"]],
    ]);
  });

  it("A list shows its own items and never a client task", () => {
    expect(ids(rowsForView({ kind: "list", listId: "l1" }, ITEMS, TASKS, TODAY, { includeTasks: true }).open)).toEqual(["i:listed"]);
  });

  it("a client task opens its own card", () => {
    const row = rowsForView({ kind: "today" }, [], TASKS, TODAY, { includeTasks: true }).open[0];
    expect(row.kind === "task" && row.href).toBe("/app/portal/wedge/tasks?task=t-due");
  });
});

describe("My work calendar (§282)", () => {
  it("takes every list's dated items in the span, done ones too, and open client tasks", async () => {
    const { calendarRows } = await import("../views");
    const rows = calendarRows(ITEMS, TASKS, "2026-12-07", "2026-12-13", { includeTasks: true });
    expect(ids(rows)).toEqual([
      "i:done-before",
      "i:late",
      "i:today-9",
      "i:today-untimed",
      "i:done-today",
      "t:t-due",
      "i:fri",
    ]);
    expect(calendarRows(ITEMS, TASKS, "2026-12-07", "2026-12-13", { includeTasks: false }).every((r) => r.kind === "item")).toBe(true);
  });

  it("weeks start on Monday, and a month is whole weeks", async () => {
    const { monthGrid, weekStart } = await import("../views");
    expect(weekStart("2026-12-10")).toBe("2026-12-07");
    expect(weekStart("2026-12-13")).toBe("2026-12-07");
    const grid = monthGrid("2026-12-10");
    expect(grid[0][0]).toBe("2026-11-30");
    expect(grid.at(-1)!.at(-1)).toBe("2027-01-03");
    expect(grid.every((w) => w.length === 7)).toBe(true);
  });
});
