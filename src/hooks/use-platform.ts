"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { platformQueryString, type PlatformWorkspaceQuery } from "@/lib/platform-rules";
import type {
  PlatformAuditPage,
  PlatformBillingUpdate,
  PlatformPlan,
  PlatformSuspensionUpdate,
  PlatformWorkspace,
  PlatformWorkspacePage,
  PlatformWorkspaceUpdate,
} from "@/lib/platform-types";

const ROOT = ["platform"] as const;

/** One page of businesses. The previous page stays on screen while the next loads. */
export function usePlatformWorkspaces(query: PlatformWorkspaceQuery) {
  const qs = platformQueryString(query);
  return useQuery({
    queryKey: [...ROOT, "workspaces", qs],
    queryFn: () => apiFetch<PlatformWorkspacePage>(`/api/platform/workspaces${qs ? `?${qs}` : ""}`),
    placeholderData: keepPreviousData,
  });
}

/** One business, for its popup. Reads it directly, so a link opens it whatever page the list is on. */
export function usePlatformWorkspace(id: string | null) {
  return useQuery({
    queryKey: [...ROOT, "workspace", id],
    enabled: Boolean(id),
    queryFn: async () =>
      (await apiFetch<{ workspace: PlatformWorkspace }>(`/api/platform/workspaces/${encodeURIComponent(id!)}`)).workspace,
  });
}

/** Platform activity, newest first. With a workspaceId, just that business. */
export function usePlatformAudit(page: number, workspaceId: string | null = null) {
  const qs = new URLSearchParams();
  if (page) qs.set("page", String(page));
  if (workspaceId) qs.set("workspaceId", workspaceId);
  const s = qs.toString();
  return useQuery({
    queryKey: [...ROOT, "audit", s],
    queryFn: () => apiFetch<PlatformAuditPage>(`/api/platform/audit${s ? `?${s}` : ""}`),
    placeholderData: keepPreviousData,
  });
}

export function useUpdatePlatformWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, update }: { id: string; update: PlatformWorkspaceUpdate }) =>
      (
        await apiFetch<{ workspace: PlatformWorkspace }>(`/api/platform/workspaces/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(update),
        })
      ).workspace,
    onSuccess: () => {
      // Every list page, the open business and the activity feed all read what changed.
      void qc.invalidateQueries({ queryKey: ROOT });
      // The sidebar reads the module list from /api/account, so a change to one's own
      // workspace shows there straight away.
      void qc.invalidateQueries({ queryKey: ["account", "me"] });
    },
  });
}

export interface NewBusinessResponse {
  workspace: PlatformWorkspace;
  inviteUrl: string;
  emailed: boolean;
  emailError: string | null;
}

/** Create a business and email its owner an invite (Platform admins only). */
export function useCreatePlatformBusiness() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { name: string; ownerName: string; ownerEmail: string }) =>
      apiFetch<NewBusinessResponse>("/api/platform/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ROOT }),
  });
}

// ─── Billing (§272) ──────────────────────────────────────────────────────────

/** Every plan, archived last, and whether Stripe is set up (Platform admins only). */
export function usePlatformPlans() {
  return useQuery({
    queryKey: [...ROOT, "plans"],
    queryFn: () => apiFetch<{ plans: PlatformPlan[]; billingConfigured: boolean }>("/api/platform/plans"),
  });
}

export type PlanDraft = Pick<
  PlatformPlan,
  | "name"
  | "priceModel"
  | "stripePriceId"
  | "seatLimit"
  | "modules"
  | "trialDays"
  | "isDefault"
  | "priceMonthly"
  | "currency"
  | "public"
  | "description"
  | "features"
  | "displayPrice"
  | "requiresCard"
  | "sortOrder"
  | "highlight"
>;

/** Create a plan (no id) or edit one (with its updatedAt, so a stale edit is refused). */
export function useSavePlatformPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id?: string; draft: Partial<PlanDraft> & { archived?: boolean }; expectedUpdatedAt?: string }) =>
      (
        await apiFetch<{ plan: PlatformPlan }>(input.id ? `/api/platform/plans/${encodeURIComponent(input.id)}` : "/api/platform/plans", {
          method: input.id ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input.id ? { ...input.draft, expectedUpdatedAt: input.expectedUpdatedAt } : input.draft),
        })
      ).plan,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ROOT }),
  });
}

/** A business's plan, trial and complimentary flag (Platform admins only). */
export function useSetPlatformBilling() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, update }: { id: string; update: PlatformBillingUpdate }) =>
      (
        await apiFetch<{ workspace: PlatformWorkspace }>(`/api/platform/workspaces/${encodeURIComponent(id)}/billing`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(update),
        })
      ).workspace,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ROOT });
      void qc.invalidateQueries({ queryKey: ["account", "me"] });
    },
  });
}

/** Set a business's Google sign-in domains (Platform admins only). */
export function useSetPlatformDomains() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, domains }: { id: string; domains: string[] }) =>
      (
        await apiFetch<{ workspace: PlatformWorkspace }>(`/api/platform/workspaces/${encodeURIComponent(id)}/domains`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ domains }),
        })
      ).workspace,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ROOT }),
  });
}

// ─── Suspension (§368) ───────────────────────────────────────────────────────

/** Suspend a business, or lift its suspension (Platform admins only). */
export function useSetPlatformSuspension() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, update }: { id: string; update: PlatformSuspensionUpdate }) =>
      (
        await apiFetch<{ workspace: PlatformWorkspace }>(`/api/platform/workspaces/${encodeURIComponent(id)}/suspension`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(update),
        })
      ).workspace,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ROOT }),
  });
}
