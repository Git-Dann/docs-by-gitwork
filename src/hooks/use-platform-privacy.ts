"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import type { PrivacyRequestKind, PrivacyRequestRow, PrivacyRequestStatus } from "@/lib/privacy-requests";

const ROOT = ["platform", "privacy"] as const;

/** The privacy request queue (§425). "open" lists what still needs doing; "all" includes closed ones. */
export function usePlatformPrivacyRequests(status: "open" | "all") {
  return useQuery({
    queryKey: [...ROOT, status],
    queryFn: async () => (await apiFetch<{ requests: PrivacyRequestRow[] }>(`/api/platform/privacy?status=${status}`)).requests,
  });
}

export function useUpdatePrivacyRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...update }: { id: string; status?: PrivacyRequestStatus; resolution?: string | null }) =>
      apiFetch<{ ok: true }>(`/api/platform/privacy/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(update),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ROOT }),
  });
}

export function useErasePerson() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, confirmEmail }: { id: string; confirmEmail: string }) =>
      apiFetch<{ userId: string; membershipsRemoved: number; rowsRemoved: number }>(`/api/platform/privacy/${encodeURIComponent(id)}/erase`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmEmail }),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ROOT }),
  });
}

export function useLogPrivacyRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { email: string; kind: PrivacyRequestKind; details?: string; receivedAt?: string }) =>
      apiFetch<{ id: string; dueAt: string }>("/api/platform/privacy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ROOT }),
  });
}
