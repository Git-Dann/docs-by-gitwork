"use client";

/** A client's integrations (CLAUDE.md §193). */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createJiraConnectLink, disconnectClientIntegration, getClientIntegrations, syncClientIntegration } from "@/lib/api";

export const integrationKeys = {
  list: (slug: string) => ["client-integrations", slug] as const,
};

export function useClientIntegrations(slug: string, enabled = true) {
  return useQuery({
    queryKey: integrationKeys.list(slug),
    queryFn: () => getClientIntegrations(slug),
    enabled: Boolean(slug) && enabled,
    staleTime: 15_000,
    // While a sync is running (e.g. the first import after a client connects), keep checking.
    refetchInterval: (q) => (q.state.data?.connections.some((c) => c.syncing) ? 5_000 : false),
  });
}

export function useCreateJiraConnectLink(slug: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => createJiraConnectLink(slug),
    onSuccess: () => qc.invalidateQueries({ queryKey: integrationKeys.list(slug) }),
  });
}

export function useSyncIntegration(slug: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => syncClientIntegration(slug, id),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: integrationKeys.list(slug) });
      // Synced issues land on the board.
      void qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
}

export function useDisconnectIntegration(slug: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => disconnectClientIntegration(slug, id),
    onSuccess: () => qc.invalidateQueries({ queryKey: integrationKeys.list(slug) }),
  });
}
