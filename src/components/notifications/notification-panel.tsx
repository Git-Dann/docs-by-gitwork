"use client";

/**
 * The bell's panel (§285), in three tabs so what's for you isn't buried:
 *   For you     mentions, assignments, a client's new request, approvals, decisions, outages.
 *               The only tab the badge counts.
 *   Clients     what clients and the team did: plan changes (one row a client a day), notes
 *               ready, documents viewed.
 *   Monitoring  staging monitors, recoveries, Delivery watch, Pulse, digests.
 * Clients and Monitoring never ring, and their rows go quiet after two days. Which tab a row is
 * in comes from the server (src/lib/notifications/tabs.ts).
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { XMarkIcon } from "@heroicons/react/24/outline";
import { cn } from "@/lib/format";
import { useMarkAllRead, useMarkRead, useNotifications, useUnreadByTab } from "@/hooks/use-notifications";
import { NOTIFICATION_TABS, TAB_LABEL, type NotificationTab } from "@/lib/notifications/tabs";
import type { NotificationDTO } from "@/types/notifications";
import { NotificationItem } from "./notification-item";

const EMPTY: Record<NotificationTab, { title: string; hint: string }> = {
  "for-you": { title: "Nothing needs you", hint: "Mentions, requests, approvals and outages land here." },
  clients: { title: "No client activity", hint: "Plan changes, notes and document views land here, one row a client a day." },
  monitoring: { title: "All quiet", hint: "Staging monitors, recoveries and Delivery watch land here." },
};

export function NotificationPanel({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [tab, setTab] = useState<NotificationTab>("for-you");
  const { data, isLoading, isError } = useNotifications({ tab });
  const byTab = useUnreadByTab().data;
  const markRead = useMarkRead();
  const markAll = useMarkAllRead();
  const items = data ?? [];
  // The tab's own count: unread ones can be past the end of the list.
  const hasUnread = (byTab?.[tab] ?? 0) > 0 || items.some((n) => !n.read);

  function activate(n: NotificationDTO) {
    if (!n.read) markRead.mutate([n.id]);
    if (n.actionUrl) {
      onClose();
      router.push(n.actionUrl);
    }
  }

  return (
    <div className="flex max-h-[75vh] min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-2)] bg-[var(--surface-0)] px-4 py-2">
        <div role="tablist" aria-label="Notifications" className="-mb-2 flex min-w-0 gap-1 overflow-x-auto">
          {NOTIFICATION_TABS.map((t) => {
            const on = t === tab;
            const n = byTab?.[t] ?? 0;
            return (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setTab(t)}
                className={cn(
                  "flex shrink-0 items-center gap-1.5 border-b-2 px-2 pb-2 pt-1 text-[13px] font-medium transition",
                  on ? "border-[var(--brand-600)] text-[var(--text-1)]" : "border-transparent text-[var(--text-3)] hover:text-[var(--text-1)]",
                )}
              >
                {TAB_LABEL[t]}
                {n > 0 ? (
                  <span
                    className={cn(
                      "rounded-[4px] px-1.5 py-px font-mono text-[10px] tabular-nums",
                      t === "for-you" ? "bg-[var(--brand-600)] text-white" : "bg-[var(--surface-2)] text-[var(--text-3)]",
                    )}
                  >
                    {n > 99 ? "99+" : n}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <button
            type="button"
            onClick={() => markAll.mutate(tab)}
            disabled={!hasUnread || markAll.isPending}
            className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--brand-700)] transition disabled:cursor-default disabled:text-[var(--text-4)]"
          >
            Mark read
          </button>
          {/* Explicit close for the mobile sheet — desktop dismisses via click-outside. */}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close notifications"
            className="-mr-1 rounded-[4px] p-1 text-[var(--text-4)] transition hover:text-[var(--text-1)] lg:hidden"
          >
            <XMarkIcon className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div role="tabpanel" aria-label={TAB_LABEL[tab]} className="min-h-0 flex-1 divide-y divide-[var(--border-3)] overflow-y-auto">
        {isLoading ? (
          <div className="px-4 py-10 text-center text-sm text-[var(--text-3)]">Loading…</div>
        ) : isError && !data ? (
          <div className="px-4 py-10 text-center text-sm text-[var(--text-3)]">Couldn&apos;t load your notifications. Please try again.</div>
        ) : items.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <p className="text-sm font-medium text-[var(--text-2)]">{EMPTY[tab].title}</p>
            <p className="mt-1 text-xs text-[var(--text-4)]">{EMPTY[tab].hint}</p>
          </div>
        ) : (
          items.map((n) => <NotificationItem key={n.id} notification={n} onActivate={activate} />)
        )}
      </div>
    </div>
  );
}
