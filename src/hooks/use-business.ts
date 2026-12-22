"use client";

/**
 * React Query hooks for a business's page in Platform, support access, the support view and
 * help requests (CLAUDE.md §420).
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import type { PlatformWorkspace } from "@/lib/platform-types";
import type {
  BusinessNote,
  BusinessOverview,
  HelpRequestSummary,
  HelpRequestThread,
  HelpStatus,
  SupportAccessState,
  SupportSessionState,
} from "@/lib/business-types";
import type { BusinessEditInput, RestoreBilling } from "@/lib/business-rules";
import type { GrantChoice } from "@/lib/support-access";

const PLATFORM = ["platform"] as const;
const HELP = ["help"] as const;

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

const base = (id: string) => `/api/platform/workspaces/${encodeURIComponent(id)}`;

// ─── Platform: one business ──────────────────────────────────────────────────

export function useBusinessOverview(id: string) {
  return useQuery({
    queryKey: [...PLATFORM, "business", id],
    queryFn: async () => (await apiFetch<{ overview: BusinessOverview }>(`${base(id)}/overview`)).overview,
  });
}

/** Any change on the page: refresh everything Platform reads. */
function usePlatformInvalidate() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: PLATFORM });
}

export function useUpdateBusinessDetails(id: string) {
  const done = usePlatformInvalidate();
  return useMutation({
    mutationFn: async (input: BusinessEditInput) =>
      (await apiFetch<{ workspace: PlatformWorkspace }>(`${base(id)}/details`, json("PATCH", input))).workspace,
    onSuccess: done,
  });
}

export function useTransferOwnership(id: string) {
  const done = usePlatformInvalidate();
  return useMutation({
    mutationFn: (userId: string) => apiFetch<{ changed: boolean }>(`${base(id)}/owner`, json("PUT", { userId })),
    onSuccess: done,
  });
}

export function useBusinessNotes(id: string) {
  return useQuery({
    queryKey: [...PLATFORM, "notes", id],
    queryFn: async () => (await apiFetch<{ notes: BusinessNote[] }>(`${base(id)}/notes`)).notes,
  });
}

export function useBusinessNoteActions(id: string) {
  const qc = useQueryClient();
  const done = () => void qc.invalidateQueries({ queryKey: [...PLATFORM, "notes", id] });
  const add = useMutation({ mutationFn: (body: string) => apiFetch(`${base(id)}/notes`, json("POST", { body })), onSuccess: done });
  const edit = useMutation({
    mutationFn: (input: { noteId: string; body?: string; pinned?: boolean }) => apiFetch(`${base(id)}/notes`, json("PATCH", input)),
    onSuccess: done,
  });
  const remove = useMutation({ mutationFn: (noteId: string) => apiFetch(`${base(id)}/notes`, json("DELETE", { noteId })), onSuccess: done });
  return { add, edit, remove };
}

export function useStartSupportView(id: string) {
  return useMutation({
    mutationFn: () => apiFetch<{ expiresAt: string; redirect: string }>(`${base(id)}/support-session`, json("POST")),
  });
}

export interface DeletionRequestResponse {
  scheduledFor: string;
  exportUrl: string;
  emailed: boolean;
  stripe: string;
}

export function useRequestBusinessDeletion(id: string) {
  const done = usePlatformInvalidate();
  return useMutation({
    mutationFn: (confirmSlug: string) => apiFetch<DeletionRequestResponse>(`${base(id)}/deletion`, json("POST", { confirmSlug })),
    onSuccess: done,
  });
}

export function useRestoreBusiness(id: string) {
  const done = usePlatformInvalidate();
  return useMutation({
    mutationFn: (billing: RestoreBilling) => apiFetch(`${base(id)}/deletion`, json("PUT", { billing })),
    onSuccess: done,
  });
}

// ─── Platform: help inbox ────────────────────────────────────────────────────

export function usePlatformHelpRequests(status: HelpStatus | null, workspaceId: string | null = null) {
  const qs = new URLSearchParams();
  if (status) qs.set("status", status);
  if (workspaceId) qs.set("workspaceId", workspaceId);
  const s = qs.toString();
  return useQuery({
    queryKey: [...PLATFORM, "help", s],
    queryFn: async () => (await apiFetch<{ requests: HelpRequestSummary[] }>(`/api/platform/help-requests${s ? `?${s}` : ""}`)).requests,
  });
}

export function usePlatformHelpThread(id: string | null) {
  return useQuery({
    queryKey: [...PLATFORM, "help-thread", id],
    enabled: Boolean(id),
    queryFn: async () => (await apiFetch<{ request: HelpRequestThread }>(`/api/platform/help-requests?id=${encodeURIComponent(id!)}`)).request,
  });
}

export function usePlatformHelpActions() {
  const done = usePlatformInvalidate();
  const reply = useMutation({
    mutationFn: (input: { requestId: string; body: string; status?: HelpStatus }) =>
      apiFetch<{ request: HelpRequestThread & { emailed: boolean } }>("/api/platform/help-requests", json("POST", input)),
    onSuccess: done,
  });
  const setStatus = useMutation({
    mutationFn: (input: { requestId: string; status: HelpStatus }) => apiFetch("/api/platform/help-requests", json("PATCH", input)),
    onSuccess: done,
  });
  return { reply, setStatus };
}

// ─── The business's side ─────────────────────────────────────────────────────

export function useMyHelpRequests(enabled = true) {
  return useQuery({
    queryKey: [...HELP, "requests"],
    enabled,
    queryFn: async () => (await apiFetch<{ requests: HelpRequestSummary[] }>("/api/help/requests")).requests,
  });
}

export function useMyHelpThread(id: string | null) {
  return useQuery({
    queryKey: [...HELP, "thread", id],
    enabled: Boolean(id),
    queryFn: async () => (await apiFetch<{ request: HelpRequestThread }>(`/api/help/requests?id=${encodeURIComponent(id!)}`)).request,
  });
}

export function useHelpActions() {
  const qc = useQueryClient();
  const done = () => void qc.invalidateQueries({ queryKey: HELP });
  const ask = useMutation({
    mutationFn: (input: { subject: string; body: string }) => apiFetch<{ request: HelpRequestThread }>("/api/help/requests", json("POST", input)),
    onSuccess: done,
  });
  const reply = useMutation({
    mutationFn: (input: { requestId: string; body: string }) => apiFetch<{ request: HelpRequestThread }>("/api/help/requests", json("POST", input)),
    onSuccess: done,
  });
  return { ask, reply };
}

export function useSupportAccess(enabled = true) {
  return useQuery({
    queryKey: [...HELP, "access"],
    enabled,
    queryFn: () => apiFetch<SupportAccessState>("/api/help/access"),
  });
}

export function useSupportAccessActions() {
  const qc = useQueryClient();
  const done = (state: SupportAccessState) => qc.setQueryData([...HELP, "access"], state);
  const grant = useMutation({
    mutationFn: (input: { choice: GrantChoice; customUntil?: string | null; reason?: string | null }) =>
      apiFetch<SupportAccessState>("/api/help/access", json("POST", input)),
    onSuccess: done,
  });
  const revoke = useMutation({
    mutationFn: () => apiFetch<SupportAccessState>("/api/help/access", json("DELETE")),
    onSuccess: done,
  });
  return { grant, revoke };
}

export function useSupportSession() {
  return useQuery({
    queryKey: [...HELP, "session"],
    queryFn: () => apiFetch<SupportSessionState>("/api/help/session"),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

export function useRequestOwnDeletion() {
  return useMutation({
    mutationFn: (confirmSlug: string) => apiFetch<DeletionRequestResponse>("/api/workspace/deletion", json("POST", { confirmSlug })),
  });
}
