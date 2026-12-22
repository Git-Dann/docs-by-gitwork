"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import type { BillingAccess, BillingStatus } from "@/lib/billing-rules";

/** A plan in Settings → Billing's picker (§422). Mirrors BillingPlanOption on the server. */
export interface BillingPlanOption {
  id: string;
  name: string;
  description: string | null;
  features: string[];
  priceModel: "PER_SEAT" | "FLAT";
  priceMonthly: number | null;
  currency: string;
  displayPrice: string | null;
  seatLimit: number | null;
  highlight: boolean;
  purchasable: boolean;
}

/** Settings → Billing (§272, §422). Mirrors BillingOverview in src/server/billing/workspace-billing.ts. */
export interface BillingOverview {
  status: BillingStatus;
  access: BillingAccess;
  configured: boolean;
  planName: string | null;
  priceModel: "PER_SEAT" | "FLAT" | null;
  seatLimit: number | null;
  activeMembers: number;
  seats: number;
  trialEndsAt: string | null;
  subscribed: boolean;
  canCheckout: boolean;
  planId: string | null;
  plans: BillingPlanOption[];
  licensedUntil: string | null;
  cancelAtPeriodEnd: boolean | null;
  periodEnd: string | null;
}

const KEY = ["billing"] as const;

export function useBilling() {
  return useQuery({
    queryKey: KEY,
    queryFn: async () => (await apiFetch<{ billing: BillingOverview }>("/api/billing")).billing,
  });
}

/** Checkout or the portal: both answer with a Stripe URL to go to. Checkout may name a plan and seats (§422). */
export function useBillingRedirect(kind: "checkout" | "portal") {
  return useMutation({
    mutationFn: async (body?: { planId: string; seats: number }) =>
      apiFetch<{ url: string }>(`/api/billing/${kind}`, {
        method: "POST",
        ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      }),
    onSuccess: ({ url }) => {
      window.location.assign(url);
    },
  });
}

/** End the card subscription at the period end, or take that back (§422). */
export function useSetCancellation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (cancel: boolean) =>
      apiFetch<{ cancelAtPeriodEnd: boolean }>("/api/billing/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cancel }),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

/** A licence redemption's refusal; `needsConfirm` means the card subscription must be ended first. */
export class RedeemError extends Error {
  constructor(
    message: string,
    readonly needsConfirm: boolean,
  ) {
    super(message);
  }
}

export function useRedeemLicence() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { code: string; confirmCancel?: boolean }) => {
      const res = await fetch("/api/billing/licence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; needsConfirm?: boolean; licensedUntil?: string | null; planName?: string };
      if (!res.ok) throw new RedeemError(data.error ?? "Something went wrong. Try again.", !!data.needsConfirm);
      return data as { licensedUntil: string | null; planName: string; subscriptionCancelled: boolean };
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}
