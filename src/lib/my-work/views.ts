/**
 * Which rows each My work view shows (§282). Pure, so the rules are tested on their own and the
 * page, HQ's card and the drawer all agree.
 *
 *   Unsorted  your items with no day and no list
 *   Today     your items for today or earlier (an unfinished day rolls forward, never piles up
 *             as "overdue" somewhere else), plus your client tasks that are due by today or that
 *             you're doing now
 *   Upcoming  everything with a day after today, grouped by day
 *   A list    that list's items, whatever their day
 *
 * Client tasks come from the task board (assigned to you, not done, not archived) and open their
 * real card. They are only ever shown here, never written: My work changes none of them.
 */

import type { MyWorkItemDTO } from "@/types/my-work";
import type { TaskDTO } from "@/types/tasks";

export type MyWorkView = { kind: "inbox" } | { kind: "today" } | { kind: "upcoming" } | { kind: "list"; listId: string };

export type MyWorkRow =
  | { kind: "item"; key: string; item: MyWorkItemDTO; date: string | null; time: string | null }
  | {
      kind: "task";
      key: string;
      task: TaskDTO;
      date: string | null;
      time: null;
      href: string;
    };

export interface MyWorkViewRows {
  open: MyWorkRow[];
  done: MyWorkRow[];
}

const ACTIVE_TASK = new Set(["DOING", "IN_REVIEW", "UI_DONE"]);

function taskDay(t: TaskDTO): string | null {
  return t.dueDate ? t.dueDate.slice(0, 10) : null;
}

export function taskHref(t: { id: string; client: { slug: string } }): string {
  return `/app/portal/${t.client.slug}/tasks?task=${t.id}`;
}

function itemRow(item: MyWorkItemDTO): MyWorkRow {
  return { kind: "item", key: `i:${item.id}`, item, date: item.dueDate, time: item.dueTime };
}

function taskRow(task: TaskDTO): MyWorkRow {
  return { kind: "task", key: `t:${task.id}`, task, date: taskDay(task), time: null, href: taskHref(task) };
}

/** Earliest day first, then timed before untimed, then by time, then your own order. */
export function compareRows(a: MyWorkRow, b: MyWorkRow): number {
  const da = a.date ?? "9999-99-99";
  const db = b.date ?? "9999-99-99";
  if (da !== db) return da < db ? -1 : 1;
  if (a.time && b.time && a.time !== b.time) return a.time < b.time ? -1 : 1;
  if (a.time && !b.time) return -1;
  if (!a.time && b.time) return 1;
  const oa = a.kind === "item" ? a.item.orderKey : a.task.orderKey;
  const ob = b.kind === "item" ? b.item.orderKey : b.task.orderKey;
  return oa - ob;
}

function inView(item: MyWorkItemDTO, view: MyWorkView, today: string): boolean {
  switch (view.kind) {
    case "inbox":
      return !item.dueDate && !item.listId;
    case "today":
      return Boolean(item.dueDate && item.dueDate <= today);
    case "upcoming":
      return Boolean(item.dueDate && item.dueDate > today);
    case "list":
      return item.listId === view.listId;
  }
}

function taskInView(task: TaskDTO, view: MyWorkView, today: string): boolean {
  if (task.status === "DONE" || task.archivedAt) return false;
  const day = taskDay(task);
  if (view.kind === "today") return Boolean((day && day <= today) || ACTIVE_TASK.has(task.status));
  if (view.kind === "upcoming") return Boolean(day && day > today && !ACTIVE_TASK.has(task.status));
  return false;
}

export function rowsForView(
  view: MyWorkView,
  items: MyWorkItemDTO[],
  tasks: TaskDTO[],
  today: string,
  opts: { includeTasks: boolean },
): MyWorkViewRows {
  const mine = items.filter((i) => inView(i, view, today));
  const open = mine.filter((i) => i.status !== "DONE").map(itemRow);
  // Done rows: in Today, only what was finished today, so yesterday's ticks don't linger.
  // "Today" is the person's own calendar day, so the tick's time is read on the same clock:
  // its UTC date would put something ticked at 00:30 BST on the day before.
  const done = mine
    .filter((i) => i.status === "DONE")
    .filter(
      (i) =>
        view.kind !== "today" ||
        (i.completedAt ? localToday(new Date(i.completedAt)) >= today : false) ||
        (i.dueDate ?? "") === today,
    )
    .map(itemRow);
  const taskRows = opts.includeTasks ? tasks.filter((t) => taskInView(t, view, today)).map(taskRow) : [];
  return {
    open: [...open, ...taskRows].sort(compareRows),
    done: done.sort((a, b) => ((b.kind === "item" ? b.item.completedAt ?? "" : "") < (a.kind === "item" ? a.item.completedAt ?? "" : "") ? -1 : 1)),
  };
}

/** The open count beside each place in the rail. Client tasks count only in Today. */
export function viewCount(view: MyWorkView, items: MyWorkItemDTO[], tasks: TaskDTO[], today: string, includeTasks: boolean): number {
  return rowsForView(view, items, tasks, today, { includeTasks }).open.length;
}

/** Upcoming's rows, grouped under the day they're for, in day order. */
export function groupByDay(rows: MyWorkRow[]): { date: string; rows: MyWorkRow[] }[] {
  const groups = new Map<string, MyWorkRow[]>();
  for (const r of rows) {
    const d = r.date ?? "";
    groups.set(d, [...(groups.get(d) ?? []), r]);
  }
  return [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, rows]) => ({ date, rows }));
}

/** The person's own calendar day, "YYYY-MM-DD", from their browser's clock. */
export function localToday(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * The Calendar view's rows for a span of days (inclusive), from every list: your own items with a
 * day in the span (done ones too, struck through), and, if shown, your open client tasks due in it.
 */
export function calendarRows(
  items: MyWorkItemDTO[],
  tasks: TaskDTO[],
  from: string,
  to: string,
  opts: { includeTasks: boolean },
): MyWorkRow[] {
  const inSpan = (d: string | null) => Boolean(d && d >= from && d <= to);
  const mine = items.filter((i) => inSpan(i.dueDate)).map(itemRow);
  const theirs = opts.includeTasks
    ? tasks.filter((t) => t.status !== "DONE" && !t.archivedAt && inSpan(taskDay(t))).map(taskRow)
    : [];
  return [...mine, ...theirs].sort(compareRows);
}

/** Monday of the week a day is in. */
export function weekStart(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7));
  return dt.toISOString().slice(0, 10);
}

/** The Mondays-first weeks covering a month, as 7-day rows of "YYYY-MM-DD". */
export function monthGrid(anyDayInMonth: string): string[][] {
  const first = `${anyDayInMonth.slice(0, 8)}01`;
  const [y, m] = first.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const weeks: string[][] = [];
  let cur = weekStart(first);
  while (cur <= last) {
    const week: string[] = [];
    for (let i = 0; i < 7; i++) {
      week.push(cur);
      const [cy, cm, cd] = cur.split("-").map(Number);
      cur = new Date(Date.UTC(cy, cm - 1, cd + 1)).toISOString().slice(0, 10);
    }
    weeks.push(week);
  }
  return weeks;
}
