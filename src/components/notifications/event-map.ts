// Maps each notification event to an icon + a short module label for the feed row.
// The `?? fallback` in eventMeta() means a server-first new event still renders (generic
// bell) rather than crashing the panel.

import {
  ArrowPathRoundedSquareIcon,
  BanknotesIcon,
  BeakerIcon,
  BellIcon,
  CalendarDaysIcon,
  ChatBubbleLeftEllipsisIcon,
  CheckBadgeIcon,
  AtSymbolIcon,
  ClipboardDocumentCheckIcon,
  DocumentCheckIcon,
  DocumentTextIcon,
  ExclamationTriangleIcon,
  EyeIcon,
  InboxArrowDownIcon,
  LifebuoyIcon,
  SignalIcon,
  UserGroupIcon,
  UserPlusIcon,
} from "@heroicons/react/24/outline";
import type { NotificationEvent } from "@/types/notifications";

type IconType = typeof BellIcon;
type EventMeta = { icon: IconType; label: string };

export const EVENT_META: Record<NotificationEvent, EventMeta> = {
  "pulse.scan_failed": { icon: ExclamationTriangleIcon, label: "Pulse" },
  "pulse.monitor_drift": { icon: SignalIcon, label: "Pulse" },
  "study.report_ready": { icon: BeakerIcon, label: "Study" },
  "care.ticket_created": { icon: LifebuoyIcon, label: "Care" },
  "care.waiting_too_long": { icon: LifebuoyIcon, label: "Care" },
  "care.connector_failing": { icon: ExclamationTriangleIcon, label: "Care" },
  "docs.viewed_by_client": { icon: EyeIcon, label: "Docs" },
  "docs.signed": { icon: DocumentCheckIcon, label: "Docs" },
  "docs.accepted": { icon: CheckBadgeIcon, label: "Docs" },
  "docs.declined": { icon: ExclamationTriangleIcon, label: "Docs" },
  "team.member_added": { icon: UserPlusIcon, label: "Team" },
  "tasks.assigned": { icon: ClipboardDocumentCheckIcon, label: "Tasks" },
  "tasks.status_changed": { icon: ArrowPathRoundedSquareIcon, label: "Tasks" },
  "tasks.commented": { icon: ChatBubbleLeftEllipsisIcon, label: "Tasks" },
  "tasks.client_request": { icon: InboxArrowDownIcon, label: "Client request" },
  "tasks.client_feedback": { icon: ChatBubbleLeftEllipsisIcon, label: "Client feedback" },
  "tasks.mentioned": { icon: AtSymbolIcon, label: "Tasks" },
  "tasks.blocker_response": { icon: ChatBubbleLeftEllipsisIcon, label: "Tasks" },
  "backstage.leave_submitted": { icon: CalendarDaysIcon, label: "Backstage" },
  "backstage.leave_decided": { icon: CalendarDaysIcon, label: "Backstage" },
  "backstage.expense_submitted": { icon: BanknotesIcon, label: "Backstage" },
  "backstage.expense_decided": { icon: BanknotesIcon, label: "Backstage" },
  "meetings.notes_ready": { icon: ChatBubbleLeftEllipsisIcon, label: "Scribe" },
  "clients.onboarded": { icon: UserGroupIcon, label: "Portal" },
  "clients.feed_failing": { icon: ExclamationTriangleIcon, label: "Portal" },
  "clients.monitor_alert": { icon: ExclamationTriangleIcon, label: "Monitors" },
  "wiki.request_mention": { icon: AtSymbolIcon, label: "Requests" },
  "wiki.board_activity": { icon: CalendarDaysIcon, label: "Client plan" },
  "foreman.digest": { icon: ExclamationTriangleIcon, label: "Delivery watch" },
  "provenance.recheck": { icon: CheckBadgeIcon, label: "Provenance" },
  "hr.weekly_digest": { icon: UserGroupIcon, label: "HR" },
  "team.message": { icon: ChatBubbleLeftEllipsisIcon, label: "Message" },
  "system.ops_alert": { icon: ExclamationTriangleIcon, label: "Platform" },
  "ai.budget_alert": { icon: ExclamationTriangleIcon, label: "AI budget" },
  "dispatch.year_review": { icon: DocumentTextIcon, label: "Year in review" },
};

export function eventMeta(event: NotificationEvent): EventMeta {
  return EVENT_META[event] ?? { icon: BellIcon, label: "Foundry" };
}
