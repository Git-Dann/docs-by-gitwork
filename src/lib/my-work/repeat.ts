/**
 * Repeating to-dos (§282). Ticking one off finishes that one and puts the next on the list.
 *
 * The next day is the first one in the pattern that is after BOTH the day it was due and today:
 * a daily to-do due Monday and ticked off on Thursday comes back on Friday, not as three overdue
 * copies for Tuesday to Thursday. Pure: today is passed in (the owner's own calendar day).
 */

import { addDays, weekdayOf } from "./quick-add";

export const REPEATS = ["DAILY", "WEEKDAYS", "WEEKLY", "MONTHLY"] as const;
export type Repeat = (typeof REPEATS)[number];

export const REPEAT_LABEL: Record<Repeat, string> = {
  DAILY: "Every day",
  WEEKDAYS: "Every weekday",
  WEEKLY: "Every week",
  MONTHLY: "Every month",
};

function daysInMonth(y: number, m0: number): number {
  return new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
}

/** The same day of the month, n months on; the 31st becomes the month's last day. */
function addMonths(ymd: string, n: number, dayOfMonth: number): string {
  const [y, m] = ymd.split("-").map(Number);
  const total = (m - 1) + n;
  const ny = y + Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12;
  const d = Math.min(dayOfMonth, daysInMonth(ny, nm));
  return `${ny}-${String(nm + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function step(ymd: string, repeat: Repeat, dayOfMonth: number, n: number): string {
  switch (repeat) {
    case "DAILY":
      return addDays(ymd, n);
    case "WEEKLY":
      return addDays(ymd, 7 * n);
    case "MONTHLY":
      return addMonths(ymd, n, dayOfMonth);
    case "WEEKDAYS": {
      let d = ymd;
      for (let i = 0; i < n; i++) {
        d = addDays(d, 1);
        while (weekdayOf(d) === 0 || weekdayOf(d) === 6) d = addDays(d, 1);
      }
      return d;
    }
  }
}

export function nextOccurrence(dueDate: string, repeat: Repeat, today: string): string {
  const floor = dueDate > today ? dueDate : today;
  const dayOfMonth = Number(dueDate.slice(8, 10));
  // Counted from the original due date each time, so a monthly 31st stays on month-ends.
  for (let n = 1; n < 2000; n++) {
    const next = step(dueDate, repeat, dayOfMonth, n);
    if (next > floor) return next;
  }
  return addDays(floor, 1);
}

export function isRepeat(v: unknown): v is Repeat {
  return typeof v === "string" && (REPEATS as readonly string[]).includes(v);
}
