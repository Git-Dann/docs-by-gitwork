/** The phone's home screen (§443): the person's own day, and an unread calendar never looks empty. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  connections: vi.fn(), events: vi.fn(), due: vi.fn(), items: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { meetingActionItem: { findMany: m.items } } }));
vi.mock("@/server/backstage-gcal", () => ({ listCalendarConnections: m.connections, getCalendarEventsBetween: m.events }));
vi.mock("@/server/tasks", () => ({ listMyDueTasks: m.due }));

import type { OsActor } from "@/server/os/auth";
import { osCalendar, osToday } from "@/server/os/today";

const actor = { userId: "u1", workspaceId: "w1", user: { id: "u1", workspaceId: "w1" } } as unknown as OsActor;
const NOW = new Date("2026-12-23T09:00:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  m.connections.mockResolvedValue({ selfConnected: true, members: [] });
  m.events.mockResolvedValue([{ id: "e1", userId: "u1", userName: "D", summary: "Kick-off", start: "2026-12-23T10:00:00Z", end: "2026-12-23T11:00:00Z", allDay: false, meetLink: "https://meet.google.com/x", outOfOffice: false }]);
  m.due.mockResolvedValue({ overdue: 1, tasks: [{ id: "t1", title: "Proposal", dueDate: new Date("2026-12-21T00:00:00Z"), client: { name: "Acme", slug: "acme" } }] });
  m.items.mockResolvedValue([{ id: "a1", title: null, text: "Send the files", dueDate: null, meeting: { id: "m1", title: "Kick-off" } }]);
});

describe("osToday", () => {
  it("returns the caller's meetings, tasks and action items", async () => {
    const day = await osToday(actor, NOW);
    expect(day).toMatchObject({
      calendar: "connected",
      events: [{ id: "e1", title: "Kick-off", joinUrl: "https://meet.google.com/x" }],
      overdue: 1,
      tasks: [{ id: "t1", client: "Acme", dueDate: "2026-12-21" }],
      actionItems: [{ id: "a1", title: "Send the files", meetingId: "m1" }],
    });
    expect(day.tasks[0].url).toMatch(/^https:\/\/.+\/app\/portal\/acme\/tasks\?task=t1$/);
  });

  it("only ever asks for the caller's own calendar and recordings", async () => {
    await osToday(actor, NOW);
    expect(m.events.mock.calls[0][1]).toEqual(["u1"]);
    expect(m.items.mock.calls[0][0].where).toMatchObject({ done: false, meeting: { ownerUserId: "u1", workspaceId: "w1", source: "FOUNDRY_OS" } });
  });

  it("says when the calendar isn't connected, or is but couldn't be read", async () => {
    m.events.mockImplementation(async (_u, _ids, _w, onUnread) => (onUnread("u1"), []));
    expect((await osToday(actor, NOW)).calendar).toBe("unavailable");
    m.connections.mockResolvedValue({ selfConnected: false, members: [] });
    m.events.mockClear();
    expect((await osToday(actor, NOW)).calendar).toBe("not_connected");
    expect(m.events).not.toHaveBeenCalled();
  });
});

describe("osCalendar", () => {
  it("covers yesterday to a fortnight ahead, the caller's own only", async () => {
    expect((await osCalendar(actor, NOW)).events).toHaveLength(1);
    const [, ids, window] = m.events.mock.calls[0];
    expect(ids).toEqual(["u1"]);
    expect(window).toEqual({ from: new Date("2026-12-22T09:00:00Z"), to: new Date("2027-01-07T09:00:00Z") });
  });
});
