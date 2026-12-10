"use client";

/**
 * Settings → Billing (CLAUDE.md §272): a billed business's plan, trial and card. Owners only,
 * and never shown to Gitwork or a complimentary workspace (the page 404s for them). Adding a
 * card goes through Stripe Checkout; changing it, invoices and cancelling through Stripe's
 * customer portal. Web only: the iOS app never links here (docs/setup/app-store.md §4).
 */

import { useBilling, useBillingRedirect } from "@/hooks/use-billing";
import { cn } from "@/lib/format";

const STATUS_LABEL: Record<string, string> = {
  TRIALING: "Free trial",
  ACTIVE: "Active",
  PAST_DUE: "Payment overdue",
  CANCELED: "Cancelled",
};

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-[var(--text-4)]">{label}</dt>
      <dd className="text-sm text-[var(--text-1)]">{children}</dd>
    </div>
  );
}

function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

export function BillingPanel() {
  const billing = useBilling();
  const checkout = useBillingRedirect("checkout");
  const portal = useBillingRedirect("portal");
  const b = billing.data;
  const error = checkout.error ?? portal.error;

  return (
    <section className="widget-card">
      <div className="widget-header">
        <span className="widget-header__label min-w-0 truncate">
          <span className="widget-header__label--number">01</span>
          <span className="mx-1.5 text-[var(--text-4)]">{"//"}</span>
          Billing
        </span>
        {b ? <span className="widget-header__status">{STATUS_LABEL[b.status] ?? b.status}</span> : null}
      </div>
      <div className="widget-body space-y-5">
        {billing.isPending ? (
          <p className="text-sm text-[var(--text-3)]">Loading…</p>
        ) : billing.isError || !b ? (
          <p role="alert" className="text-sm text-[var(--danger-500)]">
            {billing.error instanceof Error ? billing.error.message : "Could not load billing."}
          </p>
        ) : (
          <>
            {b.access.banner ? (
              <p
                role={b.access.urgent ? "alert" : "status"}
                className={cn(
                  "rounded-[6px] px-3 py-2.5 text-sm",
                  b.access.urgent ? "bg-[var(--danger-50)] text-[var(--danger-500)]" : "bg-[var(--surface-brand)] text-[var(--text-2)]",
                )}
              >
                {b.access.banner}
              </p>
            ) : null}

            <dl className="grid gap-4 sm:grid-cols-2">
              <Fact label="Plan">{b.planName ?? "No plan chosen yet"}</Fact>
              <Fact label="Status">{STATUS_LABEL[b.status] ?? b.status}</Fact>
              {b.status === "TRIALING" && b.trialEndsAt ? (
                <Fact label="Trial ends">
                  {formatDay(b.trialEndsAt)}
                  {b.access.daysLeft !== null ? (
                    <span className="text-[var(--text-3)]">
                      {" "}
                      · {b.access.daysLeft} {b.access.daysLeft === 1 ? "day" : "days"} left
                    </span>
                  ) : null}
                </Fact>
              ) : null}
              <Fact label={b.priceModel === "PER_SEAT" ? "Seats" : "Members"}>
                {b.priceModel === "PER_SEAT" ? `${b.seats} (one per active member)` : b.activeMembers}
                {b.seatLimit !== null ? <span className="text-[var(--text-3)]"> · up to {b.seatLimit}</span> : null}
              </Fact>
            </dl>

            {!b.configured ? (
              <p className="text-sm text-[var(--text-3)]">
                Card payments aren&rsquo;t switched on yet. Your trial carries on as normal in the meantime.
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {b.subscribed ? (
                  <button
                    type="button"
                    className="app-button app-button-primary app-button-sm"
                    disabled={portal.isPending}
                    onClick={() => portal.mutate()}
                  >
                    {portal.isPending ? "Opening…" : "Manage billing"}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="app-button app-button-primary app-button-sm"
                    disabled={!b.canCheckout || checkout.isPending}
                    onClick={() => checkout.mutate()}
                  >
                    {checkout.isPending ? "Opening…" : "Add card"}
                  </button>
                )}
                {!b.subscribed && !b.canCheckout ? (
                  <span className="text-[12px] text-[var(--text-3)]">Your business isn&rsquo;t on a paid plan yet. Contact Foundry support.</span>
                ) : (
                  <span className="text-[12px] text-[var(--text-3)]">Payments are handled by Stripe.</span>
                )}
              </div>
            )}
            {error ? (
              <p role="alert" className="text-sm text-[var(--danger-500)]">
                {error instanceof Error ? error.message : "Something went wrong."}
              </p>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
