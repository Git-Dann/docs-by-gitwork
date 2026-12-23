// The phone's home screen (§443): the person's own calendar, their dated tasks, and action items
// still open from their own recordings. Nothing about anyone else.

import { taskHref } from "@/lib/my-work/views";
import { prisma } from "@/lib/prisma";
import { getCalendarEventsBetween, listCalendarConnections } from "@/server/backstage-gcal";
import type { OsActor } from "@/server/os/auth";
import { ownOsMeetings } from "@/server/os/meetings";
import { appUrl } from "@/server/platform/workspaces";
import { listMyDueTasks } from "@/server/tasks";

const DAY_MS = 24 * 60 * 60_000;

export async function osToday(actor: OsActor, now = new Date()) {
  const [calendar, due, actionItems] = await Promise.all([ownCalendar(actor, now), listMyDueTasks(actor.user), openActionItems(actor, now)]);
  return {
    ...calendar,
    overdue: due.overdue,
    tasks: due.tasks.map((t) => ({
      id: t.id,
      title: t.title,
      client: t.client.name,
      dueDate: t.dueDate?.toISOString().slice(0, 10) ?? null,
      url: `${appUrl()}${taskHref(t)}`,
    })),
    actionItems,
  };
}

/**
 * Yesterday to the day after tomorrow, so "today" and "tomorrow" are whole days wherever the
 * phone is: it picks them out in its own timezone. "unavailable" is a calendar that is connected
 * but couldn't be read, which must not look like an empty day.
 */
async function ownCalendar(actor: OsActor, now: Date) {
  const { selfConnected } = await listCalendarConnections(actor.user);
  if (!selfConnected) return { calendar: "not_connected" as const, events: [] };
  let unread = false;
  const window = { from: new Date(now.getTime() - DAY_MS), to: new Date(now.getTime() + 2 * DAY_MS) };
  const found = await getCalendarEventsBetween(actor.user, [actor.userId], window, () => (unread = true));
  return {
    calendar: unread ? ("unavailable" as const) : ("connected" as const),
    events: found.map((e) => ({ id: e.id, title: e.summary, start: e.start, end: e.end, allDay: e.allDay, joinUrl: e.meetLink, outOfOffice: e.outOfOffice })),
  };
}

/** From the last 30 days: older ones that nobody ticked off are history, not today. */
async function openActionItems(actor: OsActor, now: Date) {
  const items = await prisma.meetingActionItem.findMany({
    where: { done: false, meeting: { ...ownOsMeetings(actor), startedAt: { gte: new Date(now.getTime() - 30 * DAY_MS) } } },
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
    take: 10,
    select: { id: true, title: true, text: true, dueDate: true, meeting: { select: { id: true, title: true } } },
  });
  return items.map((i) => ({
    id: i.id,
    title: i.title ?? i.text,
    meetingId: i.meeting.id,
    meetingTitle: i.meeting.title,
    dueDate: i.dueDate ? new Date(i.dueDate).toISOString().slice(0, 10) : null,
  }));
}
