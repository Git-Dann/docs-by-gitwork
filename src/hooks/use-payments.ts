"use client";

/** Platform → Payments (CLAUDE.md §421): the ledger, one business's billing, its actions, and coupons. */

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import type {
  BusinessBillingDetail,
  LedgerFilters,
  LedgerPage,
  LedgerTab,
  PaymentsOverview,
  PlatformCoupon,
  PlatformLicence,
} from "@/lib/payments-types";

const ROOT = ["platform", "payments"] as const;

/** The query string for a ledger tab and its filters; the CSV export takes the same one. */
export function ledgerQueryString(tab: LedgerTab, f: LedgerFilters, page = 0): string {
  const qs = new URLSearchParams({ tab });
  for (const [k, v] of Object.entries(f)) if (v) qs.set(k, String(v));
  if (page) qs.set("page", String(page));
  return qs.toString();
}

export function usePaymentsOverview() {
  return useQuery({
    queryKey: [...ROOT, "overview"],
    queryFn: async () => (await apiFetch<{ overview: PaymentsOverview }>("/api/platform/billing/overview")).overview,
  });
}

export function useLedger(tab: LedgerTab, filters: LedgerFilters, page: number, enabled = true) {
  const qs = ledgerQueryString(tab, filters, page);
  return useQuery({
    queryKey: [...ROOT, "ledger", qs],
    queryFn: () => apiFetch<LedgerPage>(`/api/platform/billing/ledger?${qs}`),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useBusinessBilling(workspaceId: string | null) {
  return useQuery({
    queryKey: [...ROOT, "business", workspaceId],
    enabled: Boolean(workspaceId),
    queryFn: async () =>
      (await apiFetch<{ billing: BusinessBillingDetail }>(`/api/platform/billing/workspaces/${encodeURIComponent(workspaceId!)}`)).billing,
  });
}

export type BillingActionInput = { action: string; requestId?: string } & Record<string, unknown>;

/** Run one action on a business's billing. Everything platform-wide is refreshed after. */
export function useBillingAction(workspaceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: BillingActionInput) =>
      (
        await apiFetch<{ result: { summary: string; amount: number | null } }>(
          `/api/platform/billing/workspaces/${encodeURIComponent(workspaceId)}/actions`,
          { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) },
        )
      ).result,
    // The console's business list and popup read billing too.
    onSettled: () => void qc.invalidateQueries({ queryKey: ["platform"] }),
  });
}

export function useSyncAll() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<{ businesses: number; failed: { name: string; error: string }[] }>("/api/platform/billing/sync", { method: "POST" }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ROOT }),
  });
}

export function useCoupons() {
  return useQuery({
    queryKey: [...ROOT, "coupons"],
    queryFn: () => apiFetch<{ coupons: PlatformCoupon[]; configured: boolean }>("/api/platform/billing/coupons"),
  });
}

export function useCreateCoupon() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (draft: Record<string, unknown>) =>
      (
        await apiFetch<{ coupon: PlatformCoupon }>("/api/platform/billing/coupons", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(draft),
        })
      ).coupon,
    onSettled: () => void qc.invalidateQueries({ queryKey: ROOT }),
  });
}

export function useArchiveCoupon() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ archived: boolean }>(`/api/platform/billing/coupons/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived: true }),
      }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ROOT }),
  });
}

/** Licence codes (§422). */
export function useLicences() {
  return useQuery({
    queryKey: [...ROOT, "licences"],
    queryFn: () => apiFetch<{ licences: PlatformLicence[] }>("/api/platform/billing/licences"),
  });
}

/** Make a batch of codes. The answer is the only time the codes are ever shown. */
export function useCreateLicences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (draft: Record<string, unknown>) =>
      apiFetch<{ codes: string[]; csv: string }>("/api/platform/billing/licences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      }),
    onSettled: () => void qc.invalidateQueries({ queryKey: [...ROOT, "licences"] }),
  });
}

export function useArchiveLicence() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ archived: boolean }>(`/api/platform/billing/licences/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived: true }),
      }),
    onSettled: () => void qc.invalidateQueries({ queryKey: [...ROOT, "licences"] }),
  });
}
