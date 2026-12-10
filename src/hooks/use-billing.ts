"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import type { BillingAccess, BillingStatus } from "@/lib/billing-rules";

/** Settings → Billing (§272). Mirrors BillingOverview in src/server/billing/workspace-billing.ts. */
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
}

export function useBilling() {
  return useQuery({
    queryKey: ["billing"],
    queryFn: async () => (await apiFetch<{ billing: BillingOverview }>("/api/billing")).billing,
  });
}

/** Checkout or the portal: both answer with a Stripe URL to go to. */
export function useBillingRedirect(kind: "checkout" | "portal") {
  return useMutation({
    mutationFn: async () => apiFetch<{ url: string }>(`/api/billing/${kind}`, { method: "POST" }),
    onSuccess: ({ url }) => {
      window.location.assign(url);
    },
  });
}
