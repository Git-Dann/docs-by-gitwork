import { describe, expect, it } from "vitest";
import { NOTIFICATION_EVENTS } from "@/server/notification-events";
import { EVENT_TAB, eventsForTab, notificationTab, showsUnread } from "../tabs";

const n = (event: string, title = "x", metadata: Record<string, unknown> | null = null) => ({ event, title, metadata });

describe("the bell's tabs (§285)", () => {
  it("gives every event a tab", () => {
    for (const e of NOTIFICATION_EVENTS) expect(EVENT_TAB[e], e).toBeDefined();
  });

  it("keeps a client's Board edits out of For you, and a real request in it", () => {
    expect(notificationTab(n("wiki.board_activity"))).toBe("clients");
    expect(notificationTab(n("tasks.client_request"))).toBe("for-you");
    expect(notificationTab(n("tasks.mentioned"))).toBe("for-you");
    expect(notificationTab(n("foreman.digest"))).toBe("monitoring");
  });

  it("puts a production outage in For you, and staging or a recovery in Monitoring", () => {
    expect(notificationTab(n("clients.monitor_alert", "🟢 back", { urgent: false }))).toBe("monitoring");
    expect(notificationTab(n("clients.monitor_alert", "🔴 down", { urgent: true }))).toBe("for-you");
    // Older rows, from their title
    expect(notificationTab(n("clients.monitor_alert", "🔴 Wedge — API is down"))).toBe("for-you");
    expect(notificationTab(n("clients.monitor_alert", "🔴 Campfire — Spark API (Staging) is down"))).toBe("monitoring");
    expect(notificationTab(n("clients.monitor_alert", "🟢 Campfire — Spark API (Staging) is stable"))).toBe("monitoring");
    expect(eventsForTab("for-you")).toContain("clients.monitor_alert");
    expect(eventsForTab("monitoring")).toContain("clients.monitor_alert");
  });

  it("lets a quiet tab's unread row go quiet after two days; For you stays until read", () => {
    const now = Date.parse("2026-12-10T12:00:00Z");
    const old = "2026-12-07T12:00:00Z";
    expect(showsUnread({ ...n("meetings.notes_ready"), read: false, updatedAt: old }, now)).toBe(false);
    expect(showsUnread({ ...n("meetings.notes_ready"), read: false, updatedAt: "2026-12-10T09:00:00Z" }, now)).toBe(true);
    expect(showsUnread({ ...n("tasks.mentioned"), read: false, updatedAt: old }, now)).toBe(true);
    expect(showsUnread({ ...n("tasks.mentioned"), read: true, updatedAt: old }, now)).toBe(false);
  });
});
