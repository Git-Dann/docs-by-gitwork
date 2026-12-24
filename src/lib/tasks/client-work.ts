/**
 * What needs a look across every client (§482): one group per open task, whichever tool it came
 * from. Pure, and shared by the page, Dispatch and the MCP so none of them can disagree.
 */

import { daysInProgress, isStuck, DEFAULT_STALE_DAYS } from "./stuck";

export const WORK_GROUPS = ["replied", "late", "waiting", "stuck", "soon"] as const;
export type WorkGroup = (typeof WORK_GROUPS)[number];

export const WORK_GROUP_LABEL: Record<WorkGroup, string> = {
  replied: "Client replied",
  late: "Late",
  waiting: "Waiting on client",
  stuck: "Stuck",
  soon: "Due this week",
};

/** How far ahead "due this week" looks, today included. */
export const SOON_DAYS = 7;
const DAY_MS = 86_400_000;

export interface WorkTask {
  status: string;
  dueDate: Date | null;
  startedAt: Date | null;
  blockedReason: string | null;
  blockedAt: Date | null;
  blockedResponseAt: Date | null;
}

const day = (d: Date) => Math.floor(d.getTime() / DAY_MS);

/**
 * The group a task goes in, the days that say how bad it is, and whether it's late as well. In
 * the order somebody should act: a client who has answered is waiting on us, whatever the date;
 * a task waiting on the client isn't ours to finish, so it's counted there even once it's late.
 */
export function groupOf(t: WorkTask, now: Date = new Date()): { group: WorkGroup; days: number; late: number } | null {
  if (t.status === "DONE") return null;
  const left = t.dueDate ? day(t.dueDate) - day(now) : null;
  const late = left !== null && left < 0 ? -left : 0;
  if (t.blockedReason) {
    const since = t.blockedResponseAt ?? t.blockedAt;
    return { group: t.blockedResponseAt ? "replied" : "waiting", days: since ? Math.max(0, day(now) - day(since)) : 0, late };
  }
  if (late) return { group: "late", days: late, late };
  if (isStuck(t, DEFAULT_STALE_DAYS, now)) return { group: "stuck", days: daysInProgress(t, now) ?? 0, late: 0 };
  if (left !== null && left < SOON_DAYS) return { group: "soon", days: left, late: 0 };
  return null;
}

const n = (k: number) => `${k} day${k === 1 ? "" : "s"}`;

/** Why it's on the list, in a few words. */
export function workWhy(i: { group: WorkGroup; days: number; late: number }): string {
  const late = i.late ? `, ${n(i.late)} late` : "";
  switch (i.group) {
    case "replied":
      return `${i.days ? `Replied ${n(i.days)} ago` : "Replied today"}${late}`;
    case "waiting":
      return `${i.days ? `Waiting ${n(i.days)}` : "Asked today"}${late}`;
    case "late":
      return `${n(i.late)} late`;
    case "stuck":
      return `In progress ${n(i.days)}`;
    case "soon":
      return i.days === 0 ? "Due today" : i.days === 1 ? "Due tomorrow" : `Due in ${n(i.days)}`;
  }
}

/** Groups in order; the longest first, except what's due, where the soonest is. */
export function compareWork(a: { group: WorkGroup; days: number }, b: { group: WorkGroup; days: number }): number {
  return WORK_GROUPS.indexOf(a.group) - WORK_GROUPS.indexOf(b.group) || (a.group === "soon" ? a.days - b.days : b.days - a.days);
}

export type WorkCounts = Record<WorkGroup, number>;
export const noWork = (): WorkCounts => ({ replied: 0, late: 0, waiting: 0, stuck: 0, soon: 0 });
