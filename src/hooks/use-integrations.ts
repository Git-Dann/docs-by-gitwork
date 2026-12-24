"use client";

/** A client's integrations (CLAUDE.md §193, §445). */

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addCardToTool,
  addClientIntegration,
  decideIntegrationReviews,
  disconnectClientIntegration,
  getCardIntegration,
  getClientIntegrations,
  getIntegrationColumns,
  getIntegrationPeople,
  getIntegrationReviews,
  removeClientIntegration,
  setIntegrationColumns,
  setIntegrationPeople,
  setIntegrationSending,
  setIntegrationStatuses,
  syncClientIntegration,
  type AddIntegrationBody,
} from "@/lib/api";
import type { Choices } from "@/lib/integrations/columns";
import type { SeenStatus } from "@/lib/integrations/status-map";
import type { ReviewDecision } from "@/types/integrations";

export const integrationKeys = {
  list: (slug: string) => ["client-integrations", slug] as const,
  reviews: (slug: string, id: string) => ["client-integrations", slug, "reviews", id] as const,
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

/** The key is a prefix of the reviews', so this refreshes both. */
function useRefresh(slug: string, board: boolean) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: integrationKeys.list(slug) });
    // Synced and accepted items land on the board.
    if (board) void qc.invalidateQueries({ queryKey: ["tasks"] });
  };
}

export function useAddIntegration(slug: string) {
  // Never by itself: the app retries a failed save once, and here that could be a second address.
  return useMutation({ mutationFn: (body: AddIntegrationBody) => addClientIntegration(slug, body), retry: false, onSuccess: useRefresh(slug, false) });
}

export function useSyncIntegration(slug: string) {
  return useMutation({ mutationFn: (id: string) => syncClientIntegration(slug, id), onSettled: useRefresh(slug, true) });
}

export function useIntegrationSending(slug: string) {
  return useMutation({ mutationFn: (v: { id: string; sendChanges: boolean }) => setIntegrationSending(slug, v.id, v.sendChanges), onSuccess: useRefresh(slug, false) });
}

export function useIntegrationStatuses(slug: string) {
  return useMutation({ mutationFn: (v: { id: string; statusNames: SeenStatus[] }) => setIntegrationStatuses(slug, v.id, v.statusNames), onSuccess: useRefresh(slug, false) });
}

/** Read from the client's tool each time the dialog opens: they may have just added the column. */
export function useIntegrationColumns(slug: string, id: string) {
  return useQuery({ queryKey: ["integration-columns", slug, id], queryFn: () => getIntegrationColumns(slug, id), staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });
}

export function useSetIntegrationColumns(slug: string) {
  return useMutation({ mutationFn: (v: { id: string; columns: Choices }) => setIntegrationColumns(slug, v.id, v.columns), onSuccess: useRefresh(slug, false) });
}

/** Read from the tool each time too: somebody may have just joined it (§484). */
export function useIntegrationPeople(slug: string, id: string) {
  return useQuery({ queryKey: ["integration-people", slug, id], queryFn: () => getIntegrationPeople(slug, id), staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });
}

export function useSetIntegrationPeople(slug: string) {
  return useMutation({ mutationFn: (v: { id: string; people: { userId: string; id: string | null }[] }) => setIntegrationPeople(slug, v.id, v.people), onSuccess: useRefresh(slug, false) });
}

/** What a card is linked to in the client's own tool (§447). */
export function useCardIntegration(taskId: string) {
  return useQuery({ queryKey: ["tasks", "integration", taskId], queryFn: () => getCardIntegration(taskId), staleTime: 30_000 });
}

export function useAddCardToTool(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (connectionId: string) => addCardToTool(taskId, connectionId),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["tasks"] }),
  });
}

export function useDisconnectIntegration(slug: string) {
  return useMutation({ mutationFn: (id: string) => disconnectClientIntegration(slug, id), onSuccess: useRefresh(slug, false) });
}

export function useRemoveIntegration(slug: string) {
  return useMutation({ mutationFn: (id: string) => removeClientIntegration(slug, id), onSuccess: useRefresh(slug, false) });
}

export function useIntegrationReviews(slug: string, id: string, page: number) {
  return useQuery({
    queryKey: [...integrationKeys.reviews(slug, id), page],
    queryFn: () => getIntegrationReviews(slug, id, page),
    placeholderData: keepPreviousData,
  });
}

export function useDecideReviews(slug: string, id: string) {
  return useMutation({ mutationFn: (decisions: ReviewDecision[]) => decideIntegrationReviews(slug, id, decisions), onSettled: useRefresh(slug, true) });
}
