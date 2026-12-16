/**
 * Current-user profile hook — fetches and updates `/api/account`.
 *
 * Profile lives on the `User` row; email is read-only (sourced from OAuth). Use this hook
 * everywhere we previously read `settings.account.*` from localStorage.
 */

"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import type { HqLayout, HqPersonalLayout } from "@/lib/hq-layout";

export interface AccountProfile {
  id: string;
  email: string;
  name: string;
  avatarUrl: string;
  /** CSS object-position for the avatar crop (e.g. "50% 30%"). "" → centred. */
  avatarPosition: string;
  role: string;
  /** What the role is called in this business (§379). Optional for older caches. */
  roleLabel?: string;
  /** Who HR looks after (§380): false = employees and directors, true = everyone. */
  hrCoversEveryone?: boolean;
  /** Their role's HQ dashboard (§381); null = Foundry's default for their kind of role. */
  dashboard?: HqLayout | null;
  /** Their own arrangement of it (§382); null = the role's as it is. */
  myDashboard?: HqPersonalLayout | null;
  permissions: string[];
  showDevRates: boolean;
  /** Workspace master switch for backing up Docs + client archives to Google Drive. */
  docsBackupEnabled: boolean;
  /**
   * The modules this user's business has; null = every module. Optional because a
   * cached profile from before the field existed lacks it, which reads as null.
   * See src/lib/workspace-modules.ts.
   */
  workspaceModules?: string[] | null;
  /** The workspace slug; decides whether a password applies (isPasswordLoginAllowed). */
  workspaceSlug?: string | null;
  /** Gitwork's platform operators — shows the Platform console. Optional for older caches. */
  isPlatformAdmin?: boolean;
  /**
   * The billing banner (§272): null for a complimentary workspace (Gitwork, and every one made
   * before billing) and while billing is off. Web only.
   */
  billing?: { text: string; urgent: boolean } | null;
  /** This person owns a billed business, so Settings → Billing is theirs. */
  canManageBilling?: boolean;
  /** Show HQ's one-time "What you can see" panel: a member of a new business (§274). */
  memberTour?: boolean;
}

const ACCOUNT_KEY = ["account", "me"] as const;

export function useAccount() {
  return useQuery({
    queryKey: ACCOUNT_KEY,
    queryFn: async (): Promise<AccountProfile> => {
      const res = await apiFetch<{ account: AccountProfile }>("/api/account");
      return res.account;
    },
    // 5 min cache — most pages share the QueryClient, so navigation reuses this aggressively
    // and we never re-fetch unless the user pauses for ages or explicitly invalidates.
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
}

export function useToggleDevRates() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (showDevRates: boolean): Promise<void> => {
      await apiFetch("/api/settings/dev-rates", {
        method: "PATCH",
        body: JSON.stringify({ showDevRates }),
        headers: { "Content-Type": "application/json" },
      });
    },
    onSuccess: (_data, showDevRates) => {
      queryClient.setQueryData<AccountProfile>(ACCOUNT_KEY, (prev) =>
        prev ? { ...prev, showDevRates } : prev,
      );
    },
  });
}

export function useToggleDocsBackup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (docsBackupEnabled: boolean): Promise<void> => {
      await apiFetch("/api/settings/docs-backup", {
        method: "PATCH",
        body: JSON.stringify({ docsBackupEnabled }),
        headers: { "Content-Type": "application/json" },
      });
    },
    onSuccess: (_data, docsBackupEnabled) => {
      queryClient.setQueryData<AccountProfile>(ACCOUNT_KEY, (prev) =>
        prev ? { ...prev, docsBackupEnabled } : prev,
      );
    },
  });
}

export function useUpdateAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      patch: Partial<Pick<AccountProfile, "name" | "avatarUrl" | "avatarPosition">>,
    ): Promise<AccountProfile> => {
      const res = await apiFetch<{ account: Omit<AccountProfile, "role" | "permissions"> }>(
        "/api/account",
        {
          method: "PATCH",
          body: JSON.stringify(patch),
          headers: { "Content-Type": "application/json" },
        },
      );
      // Merge over the cached profile — PATCH only echoes the identity fields, so we keep
      // everything else (role, permissions, showDevRates) from the existing cache entry.
      const existing = queryClient.getQueryData<AccountProfile>(ACCOUNT_KEY);
      return {
        ...existing,
        ...res.account,
        role: existing?.role ?? "STAFF",
        permissions: existing?.permissions ?? [],
      };
    },
    onSuccess: (account) => {
      queryClient.setQueryData(ACCOUNT_KEY, account);
    },
  });
}
