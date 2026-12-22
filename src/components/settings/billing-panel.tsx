"use client";

/**
 * Settings → Billing (CLAUDE.md §272, §422): a billed business's plan, trial or licence, and card.
 * Owners only, and never shown to Gitwork or a complimentary workspace (the page 404s for them).
 *
 * - 01 // Billing: where the business stands, and the card. Adding a card or choosing a plan goes
 *   through Stripe Checkout; the card and invoices through Stripe's customer portal; cancelling
 *   is a button here, at the end of the paid period, as California's auto-renewal law wants.
 * - 02 // Plans: the public plans side by side, with seats, and "Choose plan" (Checkout). A
 *   business already paying by card changes plan in the portal, so it never has two subscriptions.
 * - 03 // Licence code: redeem one (§422). A business paying by card confirms its subscription
 *   ending first.
 *
 * Web only: the iOS app never links here (docs/setup/app-store.md §4).
 */

import { useEffect, useState } from "react";
import { useBilling, useBillingRedirect, useRedeemLicence, useSetCancellation, RedeemError, type BillingPlanOption } from "@/hooks/use-billing";
import { ConfirmAction } from "@/components/platform/payments/shared";
import { AUTO_RENEW_NOTE, SALES_EMAIL, planPriceText } from "@/lib/pricing-rules";
import { cn } from "@/lib/format";

const STATUS_LABEL: Record<string, string> = {
  TRIALING: "Free trial",
  ACTIVE: "Active",
  PAST_DUE: "Payment overdue",
  CANCELED: "Cancelled",
  LICENSED: "Licensed",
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

function Header({ n, label, status }: { n: string; label: string; status?: string | null }) {
  return (
    <div className="widget-header">
      <span className="widget-header__label min-w-0 truncate">
        <span className="widget-header__label--number">{n}</span>
        <span className="mx-1.5 text-[var(--text-4)]">{"//"}</span>
        {label}
      </span>
      {status ? <span className="widget-header__status">{status}</span> : null}
    </div>
  );
}

/** What came back from Stripe in the URL: ?upgraded=1 or ?checkout=cancelled. Read once, on the client. */
function useReturnFromStripe(): "upgraded" | "cancelled" | null {
  const [state, setState] = useState<"upgraded" | "cancelled" | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("upgraded") === "1" || q.get("checkout") === "done") setState("upgraded");
    else if (q.get("checkout") === "cancelled") setState("cancelled");
  }, []);
  return state;
}

function PlanCard({
  plan,
  current,
  activeMembers,
  disabledReason,
  pending,
  onChoose,
}: {
  plan: BillingPlanOption;
  current: boolean;
  activeMembers: number;
  disabledReason: string | null;
  pending: boolean;
  onChoose: (seats: number) => void;
}) {
  const perSeat = plan.priceModel === "PER_SEAT";
  const minSeats = Math.max(1, activeMembers);
  const [seats, setSeats] = useState(String(minSeats));
  const price = planPriceText(plan);
  const seatCount = Number(seats);
  const seatProblem = !perSeat
    ? null
    : !Number.isInteger(seatCount) || seatCount < minSeats
      ? `At least ${minSeats}: everyone in the team is a seat.`
      : plan.seatLimit !== null && seatCount > plan.seatLimit
        ? `Up to ${plan.seatLimit} on this plan.`
        : null;
  const tooSmall = plan.seatLimit !== null && activeMembers > plan.seatLimit;
  const usable = !disabledReason && !tooSmall && plan.purchasable;

  return (
    <li className={cn("flex min-w-0 flex-col rounded-[10px] border p-4", current ? "border-[var(--brand-600)]" : "border-[var(--border-2)]")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-[var(--text-1)]">{plan.name}</span>
        {current ? (
          <span className="rounded-[4px] bg-[var(--surface-brand)] px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.8px] text-[var(--brand-700)]">
            Your plan
          </span>
        ) : null}
      </div>
      {plan.description ? <p className="mt-1.5 text-[13px] leading-snug text-[var(--text-3)]">{plan.description}</p> : null}
      <p className="mt-3">
        {price ? (
          <>
            <span className="text-[28px] leading-none" style={{ fontFamily: "var(--font-display)" }}>
              {price.headline}
            </span>
            {price.unit ? <span className="ml-1.5 text-[13px] text-[var(--text-3)]">{price.unit}</span> : null}
          </>
        ) : (
          <span className="text-sm text-[var(--text-3)]">Ask us for a price</span>
        )}
      </p>
      {plan.features.length ? (
        <ul className="mt-3 list-disc space-y-1 pl-5 text-[13px] text-[var(--text-2)]">
          {plan.features.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      ) : null}
      <div className="mt-auto space-y-2 pt-4">
        {perSeat && usable ? (
          <label className="block space-y-1">
            <span className="font-mono text-[10px] uppercase tracking-[0.6px] text-[var(--text-4)]">Seats</span>
            <input
              type="number"
              inputMode="numeric"
              min={minSeats}
              max={plan.seatLimit ?? 500}
              value={seats}
              onChange={(e) => setSeats(e.target.value)}
              className="app-input w-full text-base sm:text-sm"
            />
          </label>
        ) : null}
        {seatProblem && usable ? <p className="text-[12px] text-[var(--danger-500)]">{seatProblem}</p> : null}
        <button
          type="button"
          className={cn("app-button app-button-sm w-full justify-center", current ? "app-button-secondary" : "app-button-primary")}
          disabled={!usable || !!seatProblem || pending}
          onClick={() => onChoose(perSeat ? seatCount : 1)}
        >
          {pending ? "Opening…" : current ? "Pay by card for this plan" : "Choose plan"}
        </button>
        {tooSmall ? (
          <p className="text-[12px] text-[var(--text-3)]">
            Your team has {activeMembers} people; this plan has up to {plan.seatLimit}.
          </p>
        ) : !plan.purchasable ? (
          <p className="text-[12px] text-[var(--text-3)]">Not sold online. Email {SALES_EMAIL}.</p>
        ) : null}
      </div>
    </li>
  );
}

function LicenceSection() {
  const redeem = useRedeemLicence();
  const [code, setCode] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const error = redeem.error instanceof Error ? redeem.error.message : null;

  const submit = (confirmCancel = false) =>
    redeem.mutate(
      { code: code.trim(), confirmCancel },
      {
        onSuccess: (r) => {
          setConfirming(false);
          setCode("");
          setDone(
            `${r.planName}, ${r.licensedUntil ? `until ${formatDay(r.licensedUntil)}` : "for good"}.${r.subscriptionCancelled ? " Your card subscription ends at the end of the period you've paid for." : ""}`,
          );
        },
        onError: (e) => {
          if (e instanceof RedeemError && e.needsConfirm) setConfirming(true);
        },
      },
    );

  return (
    <section className="widget-card">
      <Header n="03" label="Licence code" />
      <div className="widget-body space-y-3">
        {confirming ? (
          <ConfirmAction
            danger
            title="End your card subscription?"
            confirmLabel="Use the licence"
            pending={redeem.isPending}
            error={null}
            onClose={() => {
              setConfirming(false);
              redeem.reset();
            }}
            onConfirm={() => submit(true)}
            effect={
              <>
                Your card subscription ends at the end of the period you&rsquo;ve paid for, and you won&rsquo;t be charged again. Your
                business moves onto the licence now.
              </>
            }
          />
        ) : null}
        <p className="text-sm text-[var(--text-3)]">Bought Foundry with a licence code? Enter it here. No card is needed.</p>
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            setDone(null);
            if (code.trim()) submit(false);
          }}
        >
          <label className="sr-only" htmlFor="licence-code">
            Licence code
          </label>
          <input
            id="licence-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            maxLength={40}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="FNDY-XXXX-XXXX-XXXX"
            className="app-input min-w-0 flex-1 font-mono text-base sm:text-sm"
          />
          <button type="submit" className="app-button app-button-secondary app-button-sm shrink-0" disabled={!code.trim() || redeem.isPending}>
            {redeem.isPending && !confirming ? "Checking…" : "Redeem"}
          </button>
        </form>
        {done ? (
          <p role="status" className="rounded-[6px] bg-[var(--surface-brand)] px-3 py-2.5 text-sm text-[var(--text-2)]">
            Licence applied: {done}
          </p>
        ) : null}
        {error && !confirming ? (
          <p role="alert" className="text-sm text-[var(--danger-500)]">
            {error}
          </p>
        ) : null}
      </div>
    </section>
  );
}

export function BillingPanel() {
  const billing = useBilling();
  const checkout = useBillingRedirect("checkout");
  const portal = useBillingRedirect("portal");
  const cancellation = useSetCancellation();
  const returned = useReturnFromStripe();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [choosingId, setChoosingId] = useState<string | null>(null);
  const b = billing.data;
  const error = checkout.error ?? portal.error;

  const planDisabledReason = !b
    ? null
    : !b.configured
      ? "Payments aren't switched on yet. Contact support."
      : b.subscribed
        ? "You pay by card already. Change plan or seats in Manage card and invoices."
        : null;

  return (
    <div className="space-y-4">
      <section className="widget-card">
        <Header n="01" label="Billing" status={b ? (STATUS_LABEL[b.status] ?? b.status) : null} />
        <div className="widget-body space-y-5">
          {billing.isPending ? (
            <p className="text-sm text-[var(--text-3)]">Loading…</p>
          ) : billing.isError || !b ? (
            <p role="alert" className="text-sm text-[var(--danger-500)]">
              {billing.error instanceof Error ? billing.error.message : "Could not load billing."}
            </p>
          ) : (
            <>
              {returned === "upgraded" ? (
                <p role="status" className="rounded-[6px] bg-[var(--surface-brand)] px-3 py-2.5 text-sm text-[var(--text-2)]">
                  Thanks. Your payment details are saved. Your plan updates here as soon as Stripe confirms, usually within a minute.
                </p>
              ) : returned === "cancelled" ? (
                <p role="status" className="rounded-[6px] bg-[var(--surface-1)] px-3 py-2.5 text-sm text-[var(--text-3)]">
                  Checkout was closed before paying. Nothing has changed.
                </p>
              ) : null}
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
                {b.status === "LICENSED" ? <Fact label="Licence">{b.licensedUntil ? `Until ${formatDay(b.licensedUntil)}` : "For good"}</Fact> : null}
                {b.subscribed && b.periodEnd ? <Fact label={b.cancelAtPeriodEnd ? "Ends on" : "Renews on"}>{formatDay(b.periodEnd)}</Fact> : null}
                <Fact label={b.priceModel === "PER_SEAT" && b.status !== "LICENSED" ? "Seats" : "Members"}>
                  {b.priceModel === "PER_SEAT" && b.status !== "LICENSED" ? `${b.seats} (one per active member)` : b.activeMembers}
                  {b.seatLimit !== null ? <span className="text-[var(--text-3)]"> · up to {b.seatLimit}</span> : null}
                </Fact>
              </dl>

              {!b.configured ? (
                <p className="text-sm text-[var(--text-3)]">
                  Card payments aren&rsquo;t switched on yet.{" "}
                  {b.status === "TRIALING" ? "Your trial carries on as normal in the meantime." : `Questions? Email ${SALES_EMAIL}.`}
                </p>
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {b.subscribed ? (
                      <>
                        <button
                          type="button"
                          className="app-button app-button-primary app-button-sm"
                          disabled={portal.isPending}
                          onClick={() => portal.mutate(undefined)}
                        >
                          {portal.isPending ? "Opening…" : "Manage card and invoices"}
                        </button>
                        {b.cancelAtPeriodEnd ? (
                          <button
                            type="button"
                            className="app-button app-button-secondary app-button-sm"
                            disabled={cancellation.isPending}
                            onClick={() => cancellation.mutate(false)}
                          >
                            {cancellation.isPending ? "Working…" : "Keep my subscription"}
                          </button>
                        ) : (
                          <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => setConfirmCancel(true)}>
                            Cancel subscription
                          </button>
                        )}
                      </>
                    ) : b.status !== "LICENSED" ? (
                      <button
                        type="button"
                        className="app-button app-button-primary app-button-sm"
                        disabled={!b.canCheckout || checkout.isPending}
                        onClick={() => checkout.mutate(undefined)}
                      >
                        {checkout.isPending && !choosingId ? "Opening…" : "Add card"}
                      </button>
                    ) : null}
                    {!b.subscribed && !b.canCheckout && b.status !== "LICENSED" ? (
                      <span className="text-[12px] text-[var(--text-3)]">Choose a plan below to pay by card.</span>
                    ) : (
                      <span className="text-[12px] text-[var(--text-3)]">Payments are handled by Stripe.</span>
                    )}
                  </div>
                  {b.subscribed && !b.cancelAtPeriodEnd ? <p className="text-[12px] text-[var(--text-3)]">{AUTO_RENEW_NOTE}</p> : null}
                  {b.cancelAtPeriodEnd && b.periodEnd ? (
                    <p className="text-[12px] text-[var(--text-3)]">
                      Your subscription is cancelled and ends on {formatDay(b.periodEnd)}. You won&rsquo;t be charged again.
                    </p>
                  ) : null}
                </div>
              )}
              {confirmCancel ? (
                <ConfirmAction
                  danger
                  title="Cancel subscription"
                  confirmLabel="Cancel subscription"
                  pending={cancellation.isPending}
                  error={cancellation.error instanceof Error ? cancellation.error.message : null}
                  onClose={() => setConfirmCancel(false)}
                  onConfirm={() => cancellation.mutate(true, { onSuccess: () => setConfirmCancel(false) })}
                  effect={
                    <>
                      Your plan carries on until the end of the period you&rsquo;ve paid for{b.periodEnd ? `, ${formatDay(b.periodEnd)}` : ""}, then
                      stops and you won&rsquo;t be charged again. After that the workspace is read-only, and your work stays where it is. You can
                      change your mind until then.
                    </>
                  }
                />
              ) : null}
              {error ? (
                <p role="alert" className="text-sm text-[var(--danger-500)]">
                  {error instanceof Error ? error.message : "Something went wrong."}
                </p>
              ) : null}
            </>
          )}
        </div>
      </section>

      {b && b.plans.length ? (
        <section className="widget-card">
          <Header n="02" label="Plans" />
          <div className="widget-body space-y-3">
            {planDisabledReason ? <p className="text-sm text-[var(--text-3)]">{planDisabledReason}</p> : null}
            <ul className={cn("grid grid-cols-1 gap-3", b.plans.length >= 3 ? "lg:grid-cols-3" : "sm:grid-cols-2")} aria-label="Plans">
              {b.plans.map((p) => (
                <PlanCard
                  key={p.id}
                  plan={p}
                  current={p.id === b.planId}
                  activeMembers={b.activeMembers}
                  disabledReason={planDisabledReason}
                  pending={checkout.isPending && choosingId === p.id}
                  onChoose={(seats) => {
                    setChoosingId(p.id);
                    checkout.mutate({ planId: p.id, seats });
                  }}
                />
              ))}
            </ul>
            {!planDisabledReason ? <p className="text-[12px] text-[var(--text-3)]">{AUTO_RENEW_NOTE}</p> : null}
          </div>
        </section>
      ) : null}

      {b ? <LicenceSection /> : null}
    </div>
  );
}
