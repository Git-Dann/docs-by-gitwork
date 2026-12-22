"use client";

/**
 * One business's billing, for platform admins (CLAUDE.md §421): its plan, status, seats, trial,
 * next invoice and card, every action on it, its payments and invoices, and a timeline of what
 * happened. Self-contained on a workspaceId, so it sits in the console's business popup today and
 * on a business's own page later.
 *
 * Each action opens a confirm dialog that says exactly what it will do, with the amount. An
 * action that moves money is disabled, with the reason shown, while Stripe isn't connected or the
 * business has no subscription; the local ones (trial, complimentary, plan, seats) always work.
 * Gitwork gets a sentence, no actions: it is never billed.
 */

import { useState } from "react";
import { cn } from "@/lib/format";
import { describeCoupon, extendedTrialEnd, formatMinor, minorToDecimal, parseMajor, refundableAmount } from "@/lib/payments-rules";
import type { BusinessBillingDetail } from "@/lib/payments-types";
import { usePlatformPlans } from "@/hooks/use-platform";
import { useBillingAction, useBusinessBilling, useCoupons, type BillingActionInput } from "@/hooks/use-payments";
import {
  ConfirmAction,
  FIELD_LABEL,
  Money,
  Pill,
  StatusPill,
  StripeNotConnected,
  formatDay,
  newRequestId,
} from "@/components/platform/payments/shared";

type Detail = BusinessBillingDetail;
type Payment = Detail["payments"][number];
type Invoice = Detail["invoices"][number];

type Dialog =
  | { kind: "trial_extend" }
  | { kind: "trial_end" }
  | { kind: "complimentary"; on: boolean }
  | { kind: "change_plan" }
  | { kind: "change_seats" }
  | { kind: "apply_coupon" }
  | { kind: "one_off_discount" }
  | { kind: "cancel_at_period_end" }
  | { kind: "cancel_now" }
  | { kind: "resume" }
  | { kind: "sync" }
  | { kind: "refund"; payment: Payment }
  | { kind: "retry_invoice"; invoice: Invoice }
  | { kind: "resend_invoice"; invoice: Invoice };

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <dt className="font-mono text-[10px] uppercase tracking-[0.6px] text-[var(--text-4)]">{label}</dt>
      <dd className="min-w-0 text-sm text-[var(--text-1)]">{children}</dd>
    </div>
  );
}

interface ActionRow {
  key: Dialog["kind"];
  label: string;
  hint: string;
  /** Why it can't be used now, or null. */
  blocked: string | null;
  open: () => void;
  danger?: boolean;
}

export function BusinessBillingTab({ workspaceId }: { workspaceId: string }) {
  const q = useBusinessBilling(workspaceId);
  const [dialog, setDialog] = useState<Dialog | null>(null);

  if (q.isPending) return <p className="text-sm text-[var(--text-3)]">Loading billing…</p>;
  if (q.isError || !q.data) {
    return (
      <p role="alert" className="text-sm text-[var(--danger-500)]">
        Could not load billing: {q.error instanceof Error ? q.error.message : "unknown error"}
      </p>
    );
  }
  const d = q.data;
  const w = d.workspace;
  if (w.isHome) return <p className="text-[13px] text-[var(--text-3)]">Gitwork is never billed. Its workspace stays complimentary.</p>;

  const live = d.configured && !!w.stripeSubscriptionId && w.billingStatus !== "CANCELED";
  const needsStripe = !d.configured ? "Needs Stripe to be connected." : null;
  const needsSub = needsStripe ?? (!live ? "Needs a Stripe subscription: the business hasn't added a card." : null);
  const trialing = w.billingStatus === "TRIALING";
  const comp = w.billingStatus === "COMPLIMENTARY";
  const cancelling = !!d.subscription?.cancelAtPeriodEnd;

  const actions: ActionRow[] = [
    { key: "trial_extend", label: "Extend trial", hint: "Add days to the free trial.", blocked: trialing ? null : "Only for a business on a free trial.", open: () => setDialog({ kind: "trial_extend" }) },
    { key: "trial_end", label: "End trial now", hint: "The business becomes read-only until it adds a card.", blocked: trialing ? null : "Only for a business on a free trial.", open: () => setDialog({ kind: "trial_end" }), danger: true },
    comp
      ? { key: "complimentary", label: "Take off complimentary", hint: "Starts a free trial on its plan.", blocked: null, open: () => setDialog({ kind: "complimentary", on: false }) }
      : { key: "complimentary", label: "Make complimentary", hint: "Never billed, never read-only.", blocked: live ? "Cancel its subscription first, or it carries on being charged." : null, open: () => setDialog({ kind: "complimentary", on: true }) },
    { key: "change_plan", label: "Change plan", hint: live ? "Stripe prorates the change." : "Changes the plan here; Stripe isn't charging it yet.", blocked: null, open: () => setDialog({ kind: "change_plan" }) },
    { key: "change_seats", label: "Change seats", hint: live ? "Stripe prorates the change." : "Changes the seats recorded here.", blocked: null, open: () => setDialog({ kind: "change_seats" }) },
    { key: "apply_coupon", label: "Apply coupon", hint: "Replaces any discount on the subscription.", blocked: needsSub, open: () => setDialog({ kind: "apply_coupon" }) },
    { key: "one_off_discount", label: "One-off discount", hint: "Off the next invoice only.", blocked: needsSub, open: () => setDialog({ kind: "one_off_discount" }) },
    cancelling
      ? { key: "resume", label: "Resume subscription", hint: "Withdraws the cancellation.", blocked: needsSub, open: () => setDialog({ kind: "resume" }) }
      : { key: "cancel_at_period_end", label: "Cancel at period end", hint: "Runs to the end of what it has paid for.", blocked: needsSub, open: () => setDialog({ kind: "cancel_at_period_end" }), danger: true },
    { key: "cancel_now", label: "Cancel now", hint: "Stops the subscription today. No refund is made.", blocked: needsSub, open: () => setDialog({ kind: "cancel_now" }), danger: true },
    { key: "sync", label: "Sync from Stripe", hint: "Copies its invoices, payments and refunds again.", blocked: needsStripe ?? (w.stripeCustomerId ? null : "It has no Stripe customer yet."), open: () => setDialog({ kind: "sync" }) },
  ];

  const card = d.subscription?.card ?? d.lastCard;
  const nextInvoice = d.subscription?.nextInvoiceAt;

  return (
    <section aria-labelledby="business-billing-heading" className="space-y-6">
      <div className="space-y-1">
        <h3 id="business-billing-heading" className="text-sm font-semibold text-[var(--text-1)]">
          Billing
        </h3>
        <p className="text-[13px] text-[var(--text-3)]">Every change here is on the timeline below and in the platform activity.</p>
      </div>
      {!d.configured ? <StripeNotConnected compact /> : null}
      {d.subscription?.error ? (
        <p role="alert" className="text-[13px] text-[var(--danger-500)]">Stripe didn&rsquo;t answer for the subscription: {d.subscription.error}</p>
      ) : null}

      <dl className="grid gap-4 sm:grid-cols-3">
        <Fact label="Status">
          <span className="flex flex-wrap items-center gap-1.5">
            <StatusPill status={w.billingStatus} />
            {cancelling ? <Pill tone="amber">Cancels at period end</Pill> : null}
          </span>
        </Fact>
        <Fact label="Plan">{w.planName ?? "No plan"}</Fact>
        <Fact label="Seats billed">{w.priceModel === "FLAT" ? "Flat price" : (w.billingSeats ?? "—")}</Fact>
        <Fact label="Trial ends">{trialing ? formatDay(w.trialEndsAt) : "—"}</Fact>
        <Fact label="Next invoice">
          {nextInvoice ? (
            <>
              {formatDay(nextInvoice)}
              {d.estimate ? (
                <span className="text-[var(--text-3)]">
                  {" "}
                  · about <Money amount={d.estimate.amount} currency={d.estimate.currency} />
                </span>
              ) : null}
            </>
          ) : d.estimate ? (
            <span className="text-[var(--text-3)]">
              <Money amount={d.estimate.amount} currency={d.estimate.currency} /> a month on its plan
            </span>
          ) : (
            "—"
          )}
        </Fact>
        <Fact label="Card">
          {card ? (
            <span className="font-mono text-[13px] capitalize">
              {card.brand} ····{card.last4}
            </span>
          ) : (
            "None on file"
          )}
        </Fact>
      </dl>

      <section aria-labelledby="billing-actions-heading" className="space-y-2">
        <h4 id="billing-actions-heading" className="font-mono text-[10px] uppercase tracking-[0.6px] text-[var(--text-4)]">
          Actions
        </h4>
        <ul className="grid gap-2 sm:grid-cols-2">
          {actions.map((a) => (
            <li key={a.key} className="flex min-w-0 items-start justify-between gap-3 rounded-[6px] border border-[var(--border-1)] px-3 py-2.5">
              <span className="min-w-0">
                <span className="block text-sm font-medium text-[var(--text-1)]">{a.label}</span>
                <span className={cn("block text-[12px] leading-snug", a.blocked ? "text-amber-700" : "text-[var(--text-3)]")}>{a.blocked ?? a.hint}</span>
              </span>
              <button
                type="button"
                className={cn("app-button app-button-sm shrink-0", a.danger ? "app-button-secondary text-[var(--danger-500)]" : "app-button-secondary")}
                disabled={Boolean(a.blocked)}
                onClick={a.open}
                aria-label={a.label}
              >
                Open
              </button>
            </li>
          ))}
        </ul>
      </section>

      <PaymentsList d={d} onRefund={(payment) => setDialog({ kind: "refund", payment })} />
      <InvoicesList d={d} onRetry={(invoice) => setDialog({ kind: "retry_invoice", invoice })} onResend={(invoice) => setDialog({ kind: "resend_invoice", invoice })} />
      <Timeline d={d} />

      {dialog ? <ActionDialog key={dialog.kind} d={d} dialog={dialog} onClose={() => setDialog(null)} /> : null}
    </section>
  );
}

function PaymentsList({ d, onRefund }: { d: Detail; onRefund: (p: Payment) => void }) {
  const canRefund = d.configured;
  return (
    <section aria-labelledby="billing-payments-heading" className="space-y-2">
      <h4 id="billing-payments-heading" className="font-mono text-[10px] uppercase tracking-[0.6px] text-[var(--text-4)]">
        Payments
      </h4>
      {!d.payments.length ? (
        <p className="text-[13px] text-[var(--text-3)]">No payments yet.</p>
      ) : (
        <ul className="divide-y divide-[var(--border-2)] rounded-[6px] border border-[var(--border-1)]">
          {d.payments.map((p) => {
            const left = refundableAmount(p);
            return (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2">
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2 text-sm">
                    <Money amount={p.amount} currency={p.currency} className="text-[var(--text-1)]" />
                    <StatusPill status={p.status} />
                  </span>
                  <span className="block truncate font-mono text-[11px] text-[var(--text-4)]" title={p.stripeChargeId}>
                    {formatDay(p.at)}
                    {p.card ? ` · ${p.card}` : ""}
                    {p.amountRefunded ? ` · ${formatMinor(p.amountRefunded, p.currency)} refunded` : ""}
                    {p.failureReason ? ` · ${p.failureReason}` : ""}
                  </span>
                </span>
                {left > 0 ? (
                  <button
                    type="button"
                    className="app-button app-button-secondary app-button-sm"
                    disabled={!canRefund}
                    title={canRefund ? undefined : "Needs Stripe to be connected."}
                    onClick={() => onRefund(p)}
                  >
                    Refund
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function InvoicesList({ d, onRetry, onResend }: { d: Detail; onRetry: (i: Invoice) => void; onResend: (i: Invoice) => void }) {
  return (
    <section aria-labelledby="billing-invoices-heading" className="space-y-2">
      <h4 id="billing-invoices-heading" className="font-mono text-[10px] uppercase tracking-[0.6px] text-[var(--text-4)]">
        Invoices
      </h4>
      {!d.invoices.length ? (
        <p className="text-[13px] text-[var(--text-3)]">No invoices yet.</p>
      ) : (
        <ul className="divide-y divide-[var(--border-2)] rounded-[6px] border border-[var(--border-1)]">
          {d.invoices.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2">
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium text-[var(--text-1)]">{i.number ?? "Draft"}</span>
                  <Money amount={i.total} currency={i.currency} className="text-[var(--text-2)]" />
                  <StatusPill status={i.status} />
                </span>
                <span className="block font-mono text-[11px] text-[var(--text-4)]">
                  {formatDay(i.at)}
                  {i.status === "open" ? ` · ${formatMinor(i.amountDue, i.currency)} due` : ""}
                  {i.amountRefunded ? ` · ${formatMinor(i.amountRefunded, i.currency)} refunded` : ""}
                </span>
              </span>
              <span className="flex flex-wrap gap-1.5">
                {i.hostedUrl ? (
                  <a className="app-button app-button-tertiary app-button-sm" href={i.hostedUrl} target="_blank" rel="noreferrer">
                    View
                  </a>
                ) : null}
                {i.status === "open" ? (
                  <>
                    <button type="button" className="app-button app-button-secondary app-button-sm" disabled={!d.configured} onClick={() => onRetry(i)}>
                      Retry
                    </button>
                    <button type="button" className="app-button app-button-secondary app-button-sm" disabled={!d.configured} onClick={() => onResend(i)}>
                      Resend
                    </button>
                  </>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Timeline({ d }: { d: Detail }) {
  return (
    <section aria-labelledby="billing-timeline-heading" className="space-y-2">
      <h4 id="billing-timeline-heading" className="font-mono text-[10px] uppercase tracking-[0.6px] text-[var(--text-4)]">
        Timeline
      </h4>
      {!d.timeline.length ? (
        <p className="text-[13px] text-[var(--text-3)]">Nothing yet. Changes, invoices, payments and refunds are listed here as they happen.</p>
      ) : (
        <ol className="divide-y divide-[var(--border-2)]">
          {d.timeline.map((t) => (
            <li key={t.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
              <p className="min-w-0 text-sm text-[var(--text-2)]">
                {t.summary}
                {t.amount !== null && t.kind !== "invoice" && t.kind !== "payment" ? (
                  <>
                    {" "}
                    <Money amount={t.amount} currency={t.currency} className="text-[var(--text-3)]" />
                  </>
                ) : null}
                {t.amount !== null && (t.kind === "invoice" || t.kind === "payment") ? (
                  <>
                    {" · "}
                    <Money amount={t.amount} currency={t.currency} className="text-[var(--text-3)]" />
                  </>
                ) : null}
                <span className="block text-[11px] text-[var(--text-4)]">{t.by ? `By ${t.by}` : "Stripe"}</span>
              </p>
              <time dateTime={t.at} className="shrink-0 font-mono text-[11px] text-[var(--text-4)]">
                {formatDay(t.at)}
              </time>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

const REFUND_REASONS = [
  { value: "requested_by_customer", label: "Asked for by the customer" },
  { value: "duplicate", label: "Charged twice" },
  { value: "fraudulent", label: "Fraudulent" },
] as const;

function ActionDialog({ d, dialog, onClose }: { d: Detail; dialog: Dialog; onClose: () => void }) {
  const w = d.workspace;
  const run = useBillingAction(w.id);
  const plans = usePlatformPlans();
  const coupons = useCoupons();
  const [requestId] = useState(newRequestId);
  const [days, setDays] = useState("7");
  const [planId, setPlanId] = useState("");
  const [seats, setSeats] = useState(String(w.billingSeats ?? 1));
  const [couponId, setCouponId] = useState("");
  const [discountKind, setDiscountKind] = useState<"percent" | "amount">("percent");
  const [discountValue, setDiscountValue] = useState("");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState<string>("requested_by_customer");
  const payment = dialog.kind === "refund" ? dialog.payment : null;
  const [refundText, setRefundText] = useState(payment ? minorToDecimal(refundableAmount(payment), payment.currency) : "");

  const live = d.configured && !!w.stripeSubscriptionId && w.billingStatus !== "CANCELED";
  const label = FIELD_LABEL;
  const field = "app-input w-full text-base sm:text-sm";
  const submit = (input: Omit<BillingActionInput, "requestId">) =>
    run.mutate({ ...input, requestId } as BillingActionInput, { onSuccess: onClose });
  const common = { pending: run.isPending, error: run.error instanceof Error ? run.error.message : null, onClose };

  switch (dialog.kind) {
    case "trial_extend": {
      const n = Number(days);
      const ok = Number.isInteger(n) && n >= 1 && n <= 90;
      const end = ok ? extendedTrialEnd(w.trialEndsAt, n) : null;
      return (
        <ConfirmAction {...common} title="Extend trial" confirmLabel="Extend trial" disabled={!ok} onConfirm={() => submit({ action: "trial_extend", days: n })}
          effect={end ? <>The trial will end on <strong>{formatDay(end.toISOString())}</strong> instead of {formatDay(w.trialEndsAt)}.</> : "Extend by 1 to 90 days."}>
          <label className="block space-y-1.5">
            <span className={label}>Days to add</span>
            <input className={field} type="number" min={1} max={90} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
          </label>
        </ConfirmAction>
      );
    }
    case "trial_end":
      return (
        <ConfirmAction {...common} danger title="End trial now" confirmLabel="End trial" onConfirm={() => submit({ action: "trial_end" })}
          effect={<>The trial ends now. {w.name} becomes read-only until its owner adds a card{d.configured ? "" : " (and nobody is asked to pay while Stripe isn't connected)"}.</>} />
      );
    case "complimentary":
      return (
        <ConfirmAction {...common} title={dialog.on ? "Make complimentary" : "Take off complimentary"} confirmLabel={dialog.on ? "Make complimentary" : "Start a trial"}
          onConfirm={() => submit({ action: "complimentary", on: dialog.on })}
          effect={dialog.on ? <>{w.name} will never be billed, and never made read-only.</> : <>{w.name} starts a free trial for its plan&rsquo;s trial length. After that it needs a card.</>} />
      );
    case "change_plan": {
      const options = (plans.data?.plans ?? []).filter((p) => !p.archivedAt && p.id !== w.planId);
      const chosen = options.find((p) => p.id === planId);
      const price = chosen?.priceMonthly != null ? `${formatMinor(chosen.priceMonthly, chosen.currency)} a month${chosen.priceModel === "PER_SEAT" ? " a seat" : ""}` : "no monthly price set";
      const noPrice = live && chosen && !chosen.stripePriceId;
      return (
        <ConfirmAction {...common} title="Change plan" confirmLabel="Change plan" disabled={!chosen || Boolean(noPrice)} onConfirm={() => submit({ action: "change_plan", planId })}
          effect={!chosen ? "Choose a plan." : noPrice ? `${chosen.name} has no Stripe price yet, so a paying business can't move to it.` : <>Moves {w.name} from {w.planName ?? "no plan"} to <strong>{chosen.name}</strong> ({price}) and gives it that plan&rsquo;s modules. {live ? "Stripe prorates the difference on the next invoice." : "Nothing is charged here: Stripe isn't billing it yet."}</>}>
          <label className="block space-y-1.5">
            <span className={label}>New plan</span>
            <select className="app-select w-full" value={planId} onChange={(e) => setPlanId(e.target.value)}>
              <option value="">Choose a plan</option>
              {options.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
        </ConfirmAction>
      );
    }
    case "change_seats": {
      const n = Number(seats);
      const ok = Number.isInteger(n) && n >= 1 && n <= 10_000 && n !== w.billingSeats;
      return (
        <ConfirmAction {...common} title="Change seats" confirmLabel="Change seats" disabled={!ok} onConfirm={() => submit({ action: "change_seats", seats: n })}
          effect={ok ? <>Seats go from {w.billingSeats ?? "none"} to <strong>{n}</strong>. {live ? "Stripe prorates the difference on the next invoice." : "Recorded here only: Stripe isn't billing it yet."} Foundry sets the seats again when someone joins or leaves.</> : "Give a different whole number of seats."}>
          <label className="block space-y-1.5">
            <span className={label}>Seats</span>
            <input className={field} type="number" min={1} inputMode="numeric" value={seats} onChange={(e) => setSeats(e.target.value)} />
          </label>
        </ConfirmAction>
      );
    }
    case "apply_coupon": {
      const live = (coupons.data?.coupons ?? []).filter((c) => !c.archivedAt);
      const chosen = live.find((c) => c.id === couponId);
      return (
        <ConfirmAction {...common} title="Apply coupon" confirmLabel="Apply coupon" disabled={!chosen} onConfirm={() => submit({ action: "apply_coupon", couponId })}
          effect={chosen ? <>{w.name}&rsquo;s subscription gets <strong>{describeCoupon(chosen)}</strong>, replacing any discount it has now.</> : live.length ? "Choose a coupon." : "There are no live coupons. Make one on Payments → Coupons."}>
          <label className="block space-y-1.5">
            <span className={label}>Coupon</span>
            <select className="app-select w-full" value={couponId} onChange={(e) => setCouponId(e.target.value)}>
              <option value="">Choose a coupon</option>
              {live.map((c) => (
                <option key={c.id} value={c.id}>{c.code}: {describeCoupon(c)}</option>
              ))}
            </select>
          </label>
        </ConfirmAction>
      );
    }
    case "one_off_discount": {
      const pct = Number(discountValue);
      const minor = parseMajor(discountValue, "gbp");
      const ok = discountKind === "percent" ? pct > 0 && pct <= 100 : minor !== null;
      const what = discountKind === "percent" ? `${pct}% off` : `${formatMinor(minor ?? 0, "gbp")} off`;
      return (
        <ConfirmAction {...common} title="One-off discount" confirmLabel="Give discount" disabled={!ok}
          onConfirm={() => submit({ action: "one_off_discount", kind: discountKind, ...(discountKind === "percent" ? { percentOff: pct } : { amountOff: minor! }), ...(note.trim() ? { note: note.trim() } : {}) })}
          effect={ok ? <><strong>{what}</strong> {w.name}&rsquo;s next invoice only. Any other discount on the subscription is replaced for that invoice.</> : "Give a percentage (1 to 100) or an amount."}>
          <div className="grid grid-cols-[120px_minmax(0,1fr)] gap-3">
            <label className="block space-y-1.5">
              <span className={label}>Type</span>
              <select className="app-select w-full" value={discountKind} onChange={(e) => setDiscountKind(e.target.value as "percent" | "amount")}>
                <option value="percent">Percent</option>
                <option value="amount">Amount (£)</option>
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className={label}>{discountKind === "percent" ? "Percent off" : "Amount off"}</span>
              <input className={field} inputMode="decimal" value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} placeholder={discountKind === "percent" ? "20" : "10.00"} />
            </label>
          </div>
          <label className="block space-y-1.5">
            <span className={label}>Note (on the timeline)</span>
            <input className={field} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Why, in a few words" />
          </label>
        </ConfirmAction>
      );
    }
    case "cancel_at_period_end":
      return (
        <ConfirmAction {...common} danger title="Cancel at period end" confirmLabel="Cancel at period end" onConfirm={() => submit({ action: "cancel_at_period_end" })}
          effect={<>{w.name} keeps everything until {formatDay(d.subscription?.periodEnd)}, then its subscription ends and it is not charged again. You can resume it before then.</>} />
      );
    case "resume":
      return (
        <ConfirmAction {...common} title="Resume subscription" confirmLabel="Resume" onConfirm={() => submit({ action: "resume" })}
          effect={<>The cancellation is withdrawn. {w.name} is charged as normal from {formatDay(d.subscription?.periodEnd)}.</>} />
      );
    case "cancel_now":
      return (
        <ConfirmAction {...common} danger title="Cancel now" confirmLabel="Cancel subscription now" onConfirm={() => submit({ action: "cancel_now" })}
          effect={<>{w.name}&rsquo;s subscription stops today and it becomes read-only. <strong>No refund is made</strong>; refund a payment separately if one is owed.</>} />
      );
    case "sync":
      return (
        <ConfirmAction {...common} title="Sync from Stripe" confirmLabel="Sync" onConfirm={() => submit({ action: "sync" })}
          effect={<>Copies {w.name}&rsquo;s invoices, payments and refunds from Stripe again. Nothing in Stripe changes.</>} />
      );
    case "refund": {
      const p = dialog.payment;
      const left = refundableAmount(p);
      const minor = parseMajor(refundText, p.currency);
      const ok = minor !== null && minor <= left;
      return (
        <ConfirmAction {...common} danger title="Refund payment" confirmLabel={ok ? `Refund ${formatMinor(minor!, p.currency)}` : "Refund"} disabled={!ok}
          onConfirm={() => submit({ action: "refund", paymentId: p.id, amount: minor!, reason, ...(note.trim() ? { note: note.trim() } : {}) })}
          effect={ok ? <><strong>{formatMinor(minor!, p.currency)}</strong> goes back to {p.card ?? "the card"} from the {formatMinor(p.amount, p.currency)} paid on {formatDay(p.at)}. {minor === left ? "That is everything left on this payment." : `${formatMinor(left - minor!, p.currency)} will be left to refund.`} It takes 5 to 10 days to reach them.</> : `Refund up to ${formatMinor(left, p.currency)}.`}>
          <label className="block space-y-1.5">
            <span className={label}>Amount ({p.currency.toUpperCase()})</span>
            <input className={field} inputMode="decimal" value={refundText} onChange={(e) => setRefundText(e.target.value)} />
          </label>
          <label className="block space-y-1.5">
            <span className={label}>Reason</span>
            <select className="app-select w-full" value={reason} onChange={(e) => setReason(e.target.value)}>
              {REFUND_REASONS.map((r) => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className={label}>Note (on the timeline)</span>
            <input className={field} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="Why, in a few words" />
          </label>
        </ConfirmAction>
      );
    }
    case "retry_invoice":
    case "resend_invoice": {
      const i = dialog.invoice;
      const retry = dialog.kind === "retry_invoice";
      return (
        <ConfirmAction {...common} title={retry ? "Retry payment" : "Resend invoice"} confirmLabel={retry ? "Retry payment" : "Resend"}
          onConfirm={() => submit({ action: dialog.kind, invoiceId: i.id })}
          effect={retry ? <>Stripe tries the card on file again for <strong>{formatMinor(i.amountDue, i.currency)}</strong> on invoice {i.number ?? i.stripeInvoiceId}.</> : <>Stripe emails invoice {i.number ?? i.stripeInvoiceId} ({formatMinor(i.amountDue, i.currency)} due) to the business again.</>} />
      );
    }
  }
}

