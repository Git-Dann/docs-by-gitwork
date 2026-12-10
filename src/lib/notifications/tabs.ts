/**
 * Which tab of the bell a notification sits in (§285). Pure, so it is tested and the server
 * and the panel agree.
 *
 *   for-you    aimed at you, or needs you to act. The only tab the bell's badge counts.
 *   clients    what clients and the team did: Board edits, notes ready, a document viewed.
 *   monitoring the machinery: staging monitors, recoveries, Delivery watch, Pulse, digests.
 *
 * Clients and Monitoring never ring and never count on the bell, and anything in them reads as
 * read after two days, so they can't pile up into a backlog nobody gets through.
 */

import type { NotificationEvent } from "@/server/notification-events";

export const NOTIFICATION_TABS = ["for-you", "clients", "monitoring"] as const;
export type NotificationTab = (typeof NOTIFICATION_TABS)[number];

export const TAB_LABEL: Record<NotificationTab, string> = {
  "for-you": "For you",
  clients: "Clients",
  monitoring: "Monitoring",
};

/** Clients and Monitoring rows count as read once this old. */
export const QUIET_AFTER_MS = 2 * 24 * 60 * 60 * 1000;

/** Every event's home. A monitor alert moves to For you when it is urgent (see below). */
export const EVENT_TAB: Record<NotificationEvent, NotificationTab> = {
  // Aimed at you
  "tasks.assigned": "for-you",
  "tasks.commented": "for-you",
  "tasks.mentioned": "for-you",
  "tasks.blocker_response": "for-you",
  "wiki.request_mention": "for-you",
  "team.message": "for-you",
  // A client asking for something new, or saying something about the work
  "tasks.client_request": "for-you",
  "tasks.client_feedback": "for-you",
  // Waiting on you, or a decision about something of yours
  "backstage.leave_submitted": "for-you",
  "backstage.expense_submitted": "for-you",
  "backstage.leave_decided": "for-you",
  "backstage.expense_decided": "for-you",
  "docs.signed": "for-you",
  "docs.accepted": "for-you",
  "docs.declined": "for-you",
  "care.waiting_too_long": "for-you",
  // Once per outage, and something has actually stopped
  "clients.feed_failing": "for-you",
  "care.connector_failing": "for-you",
  "system.ops_alert": "for-you",
  "ai.budget_alert": "for-you",
  // Something you asked Dispatch for, finished in the background (§292)
  "dispatch.year_review": "for-you",

  // What clients and the team did
  "wiki.board_activity": "clients",
  "tasks.status_changed": "clients",
  "docs.viewed_by_client": "clients",
  "meetings.notes_ready": "clients",
  "clients.onboarded": "clients",
  "care.ticket_created": "clients",
  "study.report_ready": "clients",
  "team.member_added": "clients",

  // The machinery
  "clients.monitor_alert": "monitoring",
  "foreman.digest": "monitoring",
  "pulse.scan_failed": "monitoring",
  "pulse.monitor_drift": "monitoring",
  "provenance.recheck": "monitoring",
  "hr.weekly_digest": "monitoring",
};

type Classifiable = { event: string; title: string; metadata: Record<string, unknown> | null };

/**
 * A production service down, or a certificate or domain that has expired, is on fire for
 * someone: For you. Staging, a recovery, "stable again" or a warning: Monitoring. New alerts say
 * so in `metadata.urgent`; older rows are read from their title (🔴 and not staging).
 */
export function isUrgentMonitorAlert(n: Classifiable): boolean {
  const flag = n.metadata?.urgent;
  if (typeof flag === "boolean") return flag;
  return n.title.startsWith("🔴") && !/\bstaging\b/i.test(n.title);
}

export function notificationTab(n: Classifiable): NotificationTab {
  if (n.event === "clients.monitor_alert") return isUrgentMonitorAlert(n) ? "for-you" : "monitoring";
  return EVENT_TAB[n.event as NotificationEvent] ?? "clients";
}

/** The events a tab can hold, for a database filter (a monitor alert can be in either). */
export function eventsForTab(tab: NotificationTab): NotificationEvent[] {
  const out = (Object.keys(EVENT_TAB) as NotificationEvent[]).filter((e) => EVENT_TAB[e] === tab);
  if (tab === "for-you") out.push("clients.monitor_alert");
  return out;
}

/** Whether a row shows as unread: really unread, and not a quiet tab's row gone stale. */
export function showsUnread(n: Classifiable & { read: boolean; updatedAt: string | Date }, now = Date.now()): boolean {
  if (n.read) return false;
  if (notificationTab(n) === "for-you") return true;
  return now - new Date(n.updatedAt).getTime() < QUIET_AFTER_MS;
}
