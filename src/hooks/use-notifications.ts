"use client";

// In-app notification feed hooks. The badge is driven by a lightweight, always-on count
// poll; the full list is fetched only when the panel opens. Marking read updates BOTH the
// badge cache and every feed cache optimistically, then reconciles against server truth.
//
// Query keys are namespaced under ["notifications","feed"|"unread-count"] to avoid colliding
// with use-notification-preferences' ["notifications","preferences"].

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  getUnreadNotificationCount,
  listNotifications,
  markNotificationsRead,
} from "@/lib/api";
import type { NotificationDTO } from "@/types/notifications";
import type { NotificationTab } from "@/lib/notifications/tabs";

type UnreadState = { unread: number; byTab?: Record<NotificationTab, number> };

const QK = {
  feed: (unreadOnly: boolean, tab: NotificationTab | "all") => ["notifications", "feed", unreadOnly, tab] as const,
  unread: ["notifications", "unread-count"] as const,
};

const FEED_FILTER = { queryKey: ["notifications", "feed"] as const };

/** One tab of the bell (§285), or everything when `tab` is left out. */
export function useNotifications(opts: { unreadOnly?: boolean; enabled?: boolean; tab?: NotificationTab } = {}) {
  const unreadOnly = opts.unreadOnly ?? false;
  return useQuery({
    queryKey: QK.feed(unreadOnly, opts.tab ?? "all"),
    queryFn: () => listNotifications({ limit: 30, unreadOnly, tab: opts.tab }),
    enabled: opts.enabled ?? true,
    staleTime: 30_000,
  });
}

function useUnreadState<T>(select: (s: UnreadState) => T) {
  return useQuery({
    queryKey: QK.unread,
    queryFn: () => getUnreadNotificationCount(),
    select,
    staleTime: 30_000,
    refetchInterval: 45_000, // quiet poll — not a burden
    refetchIntervalInBackground: false, // don't poll hidden tabs
    refetchOnWindowFocus: true, // global default is false → opt back in
  });
}

/** Always-on poll that drives the bell badge: For you only (§285). */
export function useUnreadCount() {
  return useUnreadState((s) => s.unread);
}

/** Each tab's unread, from the same poll. */
export function useUnreadByTab() {
  return useUnreadState((s) => s.byTab ?? null);
}

function setUnread(qc: QueryClient, fn: (prev: number) => number) {
  qc.setQueryData<UnreadState>(QK.unread, (prev) => ({ ...(prev ?? { unread: 0 }), unread: Math.max(0, fn(prev?.unread ?? 0)) }));
}

function patchFeeds(qc: QueryClient, updater: (n: NotificationDTO) => NotificationDTO) {
  qc.setQueriesData<NotificationDTO[]>(FEED_FILTER, (old) => old?.map(updater));
}

type FeedSnapshot = ReturnType<QueryClient["getQueriesData"]>;

export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => markNotificationsRead({ ids }),
    onMutate: async (ids) => {
      await qc.cancelQueries({ queryKey: ["notifications"] });
      const prevUnread = qc.getQueryData<UnreadState>(QK.unread);
      const prevFeeds = qc.getQueriesData<NotificationDTO[]>(FEED_FILTER);
      const idSet = new Set(ids);
      // The badge counts For you only; the same row can be in more than one cached feed.
      const nowReadForYou = new Set<string>();
      patchFeeds(qc, (n) => {
        if (idSet.has(n.id) && !n.read) {
          if (n.tab === "for-you") nowReadForYou.add(n.id);
          return { ...n, read: true };
        }
        return n;
      });
      setUnread(qc, (c) => c - nowReadForYou.size);
      return { prevUnread, prevFeeds };
    },
    onError: (_e, _ids, ctx) => {
      if (!ctx) return;
      if (ctx.prevUnread !== undefined) qc.setQueryData(QK.unread, ctx.prevUnread);
      for (const [key, data] of ctx.prevFeeds as FeedSnapshot) qc.setQueryData(key, data);
    },
    onSuccess: (res) => setUnread(qc, () => res.unread),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["notifications", "feed"] });
      void qc.invalidateQueries({ queryKey: QK.unread });
    },
  });
}

/** Mark everything read, or just one tab's (§285). */
export function useMarkAllRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (tab?: NotificationTab) => markNotificationsRead(tab ? { all: true, tab } : { all: true }),
    onMutate: async (tab) => {
      await qc.cancelQueries({ queryKey: ["notifications"] });
      const prevUnread = qc.getQueryData<UnreadState>(QK.unread);
      const prevFeeds = qc.getQueriesData<NotificationDTO[]>(FEED_FILTER);
      patchFeeds(qc, (n) => (n.read || (tab && n.tab !== tab) ? n : { ...n, read: true }));
      if (!tab || tab === "for-you") setUnread(qc, () => 0);
      return { prevUnread, prevFeeds };
    },
    onError: (_e, _v, ctx) => {
      if (!ctx) return;
      if (ctx.prevUnread !== undefined) qc.setQueryData(QK.unread, ctx.prevUnread);
      for (const [key, data] of ctx.prevFeeds as FeedSnapshot) qc.setQueryData(key, data);
    },
    onSuccess: (res) => setUnread(qc, () => res.unread),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["notifications"] }),
  });
}
