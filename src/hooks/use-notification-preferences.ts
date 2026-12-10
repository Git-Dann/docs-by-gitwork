"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { useToast } from "@/components/ui/toast";

// Single source of truth — imported from the server registry so this client hook
// can never drift out of sync with the real event list (it did before: only 8 of
// the registered events were listed here).
import type { NotificationChannel, NotificationEvent } from "@/server/notification-events";
export type { NotificationChannel, NotificationEvent };

export interface NotificationPreferences {
  emailEnabled: boolean;
  pushEnabled: boolean;
  slackEnabled: boolean;
  inAppEnabled: boolean;
  events: Partial<Record<NotificationEvent, NotificationChannel[]>>;
  digestCadence: "OFF" | "DAILY" | "WEEKLY";
  quietHoursStart: string | null;
  quietHoursEnd: string | null;
  timezone: string | null;
}

const PREFS_KEY = ["notifications", "preferences"] as const;

export function useNotificationPreferences() {
  return useQuery({
    queryKey: PREFS_KEY,
    queryFn: async (): Promise<NotificationPreferences> => {
      const res = await apiFetch<{ preferences: NotificationPreferences }>(
        "/api/notifications/preferences",
      );
      return res.preferences;
    },
    staleTime: 30_000,
  });
}

const PREFS_MUTATION_KEY = ["notifications", "preferences", "update"] as const;

/**
 * Save a change to your notification preferences, optimistically.
 *
 * The page applies each click to the cache at once, so the next click builds on it rather than on
 * a stale copy (rapid clicks used to lose changes: every PATCH carried the whole `events` map from
 * before the previous save landed). Saves run one at a time in click order (`scope`), a failure
 * rolls its change back and says so in a toast, and only the last save in flight writes the
 * server's answer into the cache, so an early reply can't undo a later click.
 *
 * Call it once per section: each call has its own mutation state for that section's
 * SavedIndicator, and they share the cache and the queue.
 */
export function useUpdateNotificationPreferences() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const lastInFlight = () => queryClient.isMutating({ mutationKey: PREFS_MUTATION_KEY }) <= 1;
  return useMutation({
    mutationKey: PREFS_MUTATION_KEY,
    scope: { id: "notification-preferences" },
    mutationFn: async (
      patch: Partial<NotificationPreferences>,
    ): Promise<NotificationPreferences> => {
      const res = await apiFetch<{ preferences: NotificationPreferences }>(
        "/api/notifications/preferences",
        {
          method: "PATCH",
          body: JSON.stringify(patch),
          headers: { "Content-Type": "application/json" },
        },
      );
      return res.preferences;
    },
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: PREFS_KEY });
      const previous = queryClient.getQueryData<NotificationPreferences>(PREFS_KEY);
      if (previous) queryClient.setQueryData<NotificationPreferences>(PREFS_KEY, { ...previous, ...patch });
      return { previous };
    },
    onError: (error, _patch, context) => {
      if (context?.previous) queryClient.setQueryData(PREFS_KEY, context.previous);
      toast.error("Couldn't save that change", error instanceof Error ? error.message : "Try again.");
    },
    onSuccess: (preferences) => {
      if (lastInFlight()) queryClient.setQueryData(PREFS_KEY, preferences);
    },
    onSettled: (_data, error) => {
      // After a failure, re-read what the server actually holds once the queue is empty.
      if (error && lastInFlight()) void queryClient.invalidateQueries({ queryKey: PREFS_KEY });
    },
  });
}
