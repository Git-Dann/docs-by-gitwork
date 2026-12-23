/**
 * Platform → Payments: what a platform admin can do to a business's billing (CLAUDE.md §421).
 *
 * Two kinds of action:
 *   - LOCAL ones work whether or not Stripe is connected: extend or end a trial, complimentary on
 *     or off, and (with no subscription to change) the plan and the seat count.
 *   - STRIPE ones change money and need Stripe: coupons, discounts, cancelling and resuming,
 *     refunds, retrying and resending invoices, and syncing. Without Stripe they are refused
 *     with a 409 that says so (StripeNotConnectedError).
 *
 * Gitwork is refused for every action: it is never billed (planWorkspaceBillingUpdate already says
 * so for the local ones, and `loadBusiness` says so for the rest). Every action writes one line on
 * the business's billing timeline (BillingEvent) and one platform audit entry,
 * `platform.billing.<action>`, with the amount when there is one.
 *
 * Every Stripe write carries an idempotency key built from the request id the console sends, so a
 * double click or a retried request never refunds twice.
 */

import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { recordAuditEntry, type AuditAction } from "@/server/audit-log";
import { HOME_WORKSPACE_SLUG, PlatformInputError } from "@/lib/platform-rules";
import {
  PaymentsInputError,
  StripeNotConnectedError,
  describeCoupon,
  extendedTrialEnd,
  formatMinor,
  planCoupon,
  planRefund,
  type CouponDraft,
} from "@/lib/payments-rules";
import {
  STRIPE_REFUND_REASONS,
  billingConfigured,
  cancelSubscriptionNow,
  createCoupon,
  createPromotionCode,
  createRefund,
  deactivatePromotionCode,
  listCustomerCharges,
  listCustomerInvoices,
  payInvoice,
  sendInvoice,
  updateSubscription,
} from "@/server/billing/stripe";
import { recordBillingEvent, upsertInvoice, upsertPayment, upsertRefund } from "@/server/billing/ledger";
import { updatePlatformWorkspaceBilling } from "@/server/platform/workspaces";
import { CANCEL_AT_END_SUMMARY, RESUME_SUMMARY, planSummary, seatsSummary } from "@/server/billing/workspace-billing";

// ─── The request body ────────────────────────────────────────────────────────

const requestId = z.string().min(8).max(80).regex(/^[A-Za-z0-9_-]+$/).optional();

export const billingActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("trial_extend"), days: z.number().int(), requestId }).strict(),
  z.object({ action: z.literal("trial_end"), requestId }).strict(),
  z.object({ action: z.literal("complimentary"), on: z.boolean(), requestId }).strict(),
  z.object({ action: z.literal("change_plan"), planId: z.string().min(1).max(64), requestId }).strict(),
  z.object({ action: z.literal("change_seats"), seats: z.number().int().min(1).max(10_000), requestId }).strict(),
  z.object({ action: z.literal("apply_coupon"), couponId: z.string().min(1).max(64), requestId }).strict(),
  z
    .object({
      action: z.literal("one_off_discount"),
      kind: z.enum(["percent", "amount"]),
      percentOff: z.number().optional(),
      amountOff: z.number().int().optional(),
      note: z.string().max(300).optional(),
      requestId,
    })
    .strict(),
  z.object({ action: z.literal("cancel_at_period_end"), requestId }).strict(),
  z.object({ action: z.literal("cancel_now"), requestId }).strict(),
  z.object({ action: z.literal("resume"), requestId }).strict(),
  z
    .object({
      action: z.literal("refund"),
      paymentId: z.string().min(1).max(64),
      amount: z.number().int().positive().optional(),
      reason: z.enum(STRIPE_REFUND_REASONS).optional(),
      note: z.string().max(500).optional(),
      requestId,
    })
    .strict(),
  z.object({ action: z.literal("retry_invoice"), invoiceId: z.string().min(1).max(64), requestId }).strict(),
  z.object({ action: z.literal("resend_invoice"), invoiceId: z.string().min(1).max(64), requestId }).strict(),
  z.object({ action: z.literal("sync"), requestId }).strict(),
]);

export type BillingAction = z.infer<typeof billingActionSchema>;

/** Actions that change money, so need Stripe. The rest are local. Exported for the console and tests. */
export const STRIPE_ACTIONS: readonly BillingAction["action"][] = [
  "apply_coupon",
  "one_off_discount",
  "cancel_at_period_end",
  "cancel_now",
  "resume",
  "refund",
  "retry_invoice",
  "resend_invoice",
  "sync",
];

export interface ActionResult {
  summary: string;
  amount: number | null;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const businessSelect = {
  id: true,
  slug: true,
  name: true,
  billingStatus: true,
  planId: true,
  trialEndsAt: true,
  stripeCustomerId: true,
  stripeSubscriptionId: true,
  billingSeats: true,
} as const satisfies Prisma.WorkspaceSelect;

type Business = NonNullable<Awaited<ReturnType<typeof loadBusiness>>>;

async function loadBusiness(workspaceId: string) {
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: businessSelect });
  if (!ws) throw Object.assign(new Error("Business not found"), { status: 404 });
  if (ws.slug === HOME_WORKSPACE_SLUG) throw new PlatformInputError("Gitwork is never billed.");
  return ws;
}

function requireStripe(): void {
  if (!billingConfigured()) throw new StripeNotConnectedError();
}

function requireSubscription(ws: Business): string {
  if (!ws.stripeSubscriptionId || ws.billingStatus === "CANCELED") {
    throw Object.assign(new Error("This business has no live Stripe subscription. It needs to add a card first."), { status: 409 });
  }
  return ws.stripeSubscriptionId;
}

const keyFor = (action: string, workspaceId: string, rid: string | undefined) => `foundry-${action}-${workspaceId}-${rid ?? randomUUID()}`;

async function finish(
  actorId: string,
  ws: Business,
  auditAction: AuditAction,
  kind: string,
  result: ActionResult,
  data: Record<string, unknown> = {},
  writeAudit = true,
): Promise<ActionResult> {
  await recordBillingEvent({ workspaceId: ws.id, kind, summary: result.summary, amount: result.amount, byUserId: actorId, data });
  if (writeAudit) {
    await recordAuditEntry({
      workspaceId: ws.id,
      actorId,
      action: auditAction,
      target: `workspace.${ws.slug}`,
      after: { summary: result.summary, amount: result.amount, ...data },
    });
  }
  return result;
}

/** The local billing rules (planWorkspaceBillingUpdate) and their own audit entry, plus the timeline line. */
async function localBillingChange(
  actorId: string,
  ws: Business,
  update: Parameters<typeof updatePlatformWorkspaceBilling>[2],
  auditAction: AuditAction,
  kind: string,
  summary: string,
): Promise<ActionResult> {
  await updatePlatformWorkspaceBilling(actorId, ws.id, update, { action: auditAction, after: { summary } });
  // The audit entry was written by the update, with before and after; only the timeline line is left.
  return finish(actorId, ws, auditAction, kind, { summary, amount: null }, {}, false);
}

const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// ─── The actions ─────────────────────────────────────────────────────────────

export async function runBillingAction(actorId: string, workspaceId: string, input: BillingAction, now: Date = new Date()): Promise<ActionResult> {
  const ws = await loadBusiness(workspaceId);
  if (STRIPE_ACTIONS.includes(input.action)) requireStripe();
  const key = (suffix = "") => keyFor(`${input.action}${suffix}`, ws.id, input.requestId);

  switch (input.action) {
    case "trial_extend": {
      if (ws.billingStatus !== "TRIALING") throw new PaymentsInputError("Only a business on a free trial can have its trial extended.");
      const end = extendedTrialEnd(ws.trialEndsAt, input.days, now);
      return localBillingChange(actorId, ws, { trialEndsAt: end.toISOString() }, "platform.billing.trial_extended", "trial", `Trial extended by ${input.days} day${input.days === 1 ? "" : "s"}, to ${day(end)}`);
    }
    case "trial_end": {
      if (ws.billingStatus !== "TRIALING") throw new PaymentsInputError("This business isn't on a free trial.");
      return localBillingChange(actorId, ws, { trialEndsAt: now.toISOString() }, "platform.billing.trial_ended", "trial", "Trial ended now");
    }
    case "complimentary": {
      if (input.on === (ws.billingStatus === "COMPLIMENTARY")) {
        throw new PaymentsInputError(input.on ? "This business is already complimentary." : "This business isn't complimentary.");
      }
      if (input.on && ws.stripeSubscriptionId && ws.billingStatus !== "CANCELED") {
        throw new PaymentsInputError("Cancel its Stripe subscription first, or it will carry on being charged.");
      }
      return localBillingChange(
        actorId,
        ws,
        { complimentary: input.on },
        "platform.billing.complimentary_changed",
        "status",
        input.on ? "Made complimentary: never billed" : "Complimentary taken off: a free trial starts",
      );
    }
    case "change_plan": {
      const plan = await prisma.plan.findFirst({ where: { id: input.planId, archivedAt: null } });
      if (!plan) throw new PaymentsInputError("That plan doesn't exist, or is archived.");
      if (plan.id === ws.planId) throw new PaymentsInputError(`This business is already on ${plan.name}.`);
      const live = billingConfigured() && ws.stripeSubscriptionId && ws.billingStatus !== "CANCELED";
      if (live) {
        if (!plan.stripePriceId) throw new PaymentsInputError(`${plan.name} has no Stripe price yet, so a paying business can't move to it.`);
        await updateSubscription(ws.stripeSubscriptionId!, { priceId: plan.stripePriceId }, key());
      }
      return localBillingChange(actorId, ws, { planId: plan.id }, "platform.billing.plan_changed", "subscription", planSummary(plan.name));
    }
    case "change_seats": {
      const live = billingConfigured() && ws.stripeSubscriptionId && ws.billingStatus !== "CANCELED";
      if (input.seats === ws.billingSeats) throw new PaymentsInputError(`It already has ${input.seats} seat${input.seats === 1 ? "" : "s"}.`);
      const from = ws.billingSeats;
      if (live) await updateSubscription(ws.stripeSubscriptionId!, { quantity: input.seats }, key());
      await prisma.workspace.update({ where: { id: ws.id }, data: { billingSeats: input.seats } });
      return finish(actorId, ws, "platform.billing.seats_changed", "subscription", { summary: seatsSummary(from, input.seats), amount: null }, { seats: input.seats, from, stripe: Boolean(live) });
    }
    case "apply_coupon": {
      const sub = requireSubscription(ws);
      const coupon = await prisma.billingCoupon.findUnique({ where: { id: input.couponId } });
      if (!coupon || coupon.archivedAt) throw new PaymentsInputError("That coupon doesn't exist, or is archived.");
      if (coupon.expiresAt && coupon.expiresAt <= now) throw new PaymentsInputError("That coupon has expired.");
      await updateSubscription(sub, { couponId: coupon.stripeCouponId }, key());
      await prisma.billingCoupon.update({ where: { id: coupon.id }, data: { timesRedeemed: { increment: 1 } } });
      return finish(actorId, ws, "platform.billing.coupon_applied", "discount", { summary: `Coupon ${coupon.code} applied: ${describeCoupon(coupon)}`, amount: coupon.amountOff }, { coupon: coupon.code });
    }
    case "one_off_discount": {
      const sub = requireSubscription(ws);
      const checked = planCoupon(
        {
          name: `One-off for ${ws.name}`.slice(0, 40),
          code: `ONEOFF-${now.getTime().toString(36).toUpperCase()}`,
          kind: input.kind,
          percentOff: input.percentOff ?? null,
          amountOff: input.amountOff ?? null,
          currency: "gbp",
          duration: "once",
          maxRedemptions: 1,
        },
        now,
      );
      const stripeCoupon = await createCoupon(
        { name: checked.name, percentOff: checked.percentOff, amountOff: checked.amountOff, currency: checked.currency, duration: "once", maxRedemptions: 1 },
        key("-coupon"),
      );
      // On top of any standing coupon, not instead of it: Stripe's discount list replaces.
      await updateSubscription(sub, { couponId: stripeCoupon.id, keepDiscounts: true }, key("-apply"));
      await prisma.billingCoupon.create({
        data: { ...checked, stripeCouponId: stripeCoupon.id, timesRedeemed: 1, archivedAt: now, createdById: actorId },
      });
      const what = describeCoupon(checked).replace(", once", "");
      return finish(
        actorId,
        ws,
        "platform.billing.discount_given",
        "discount",
        { summary: `One-off discount on the next invoice: ${what}${input.note ? `. ${input.note.trim()}` : ""}`, amount: checked.amountOff },
        { note: input.note ?? null },
      );
    }
    case "cancel_at_period_end": {
      await updateSubscription(requireSubscription(ws), { cancelAtPeriodEnd: true }, key());
      return finish(actorId, ws, "platform.billing.cancel_scheduled", "subscription", { summary: CANCEL_AT_END_SUMMARY, amount: null });
    }
    case "resume": {
      await updateSubscription(requireSubscription(ws), { cancelAtPeriodEnd: false }, key());
      return finish(actorId, ws, "platform.billing.resumed", "subscription", { summary: RESUME_SUMMARY, amount: null });
    }
    case "cancel_now": {
      await cancelSubscriptionNow(requireSubscription(ws), key());
      // Stripe's customer.subscription.deleted marks it cancelled too; doing it here means the console agrees straight away.
      await prisma.workspace.update({ where: { id: ws.id }, data: { billingStatus: "CANCELED" } });
      return finish(actorId, ws, "platform.billing.canceled", "subscription", { summary: "Subscription cancelled now", amount: null });
    }
    case "refund": {
      const payment = await prisma.billingPayment.findFirst({ where: { id: input.paymentId, workspaceId: ws.id } });
      if (!payment) throw Object.assign(new Error("Payment not found"), { status: 404 });
      const amount = planRefund(payment, input.amount);
      const note = input.note?.trim() || null;
      const refund = await createRefund(
        {
          chargeId: payment.stripeChargeId,
          amount,
          reason: input.reason ?? null,
          metadata: { workspaceId: ws.id, byUserId: actorId, ...(note ? { note: note.slice(0, 450) } : {}) },
        },
        key(`-${payment.id}-${amount}`),
      );
      await upsertRefund(ws.id, payment.id, refund, undefined, { note, byUserId: actorId });
      const full = amount === payment.amount - payment.amountRefunded;
      return finish(
        actorId,
        ws,
        "platform.billing.refunded",
        "refund",
        { summary: `${full ? "Refunded" : "Part refunded"} ${formatMinor(amount, payment.currency)}${note ? `: ${note}` : ""}`, amount },
        { payment: payment.stripeChargeId, reason: input.reason ?? null },
      );
    }
    case "retry_invoice":
    case "resend_invoice": {
      const invoice = await prisma.billingInvoice.findFirst({ where: { id: input.invoiceId, workspaceId: ws.id } });
      if (!invoice) throw Object.assign(new Error("Invoice not found"), { status: 404 });
      if (invoice.status !== "open") throw new PaymentsInputError("Only an open (unpaid) invoice can be retried or sent again.");
      const label = invoice.number ?? invoice.stripeInvoiceId;
      if (input.action === "retry_invoice") {
        const updated = await payInvoice(invoice.stripeInvoiceId, key());
        await upsertInvoice(ws.id, updated);
        return finish(actorId, ws, "platform.billing.invoice_retried", "invoice", { summary: `Payment retried on invoice ${label}`, amount: invoice.amountDue }, { invoice: invoice.stripeInvoiceId, status: updated.status ?? null });
      }
      await sendInvoice(invoice.stripeInvoiceId, key());
      return finish(actorId, ws, "platform.billing.invoice_resent", "invoice", { summary: `Invoice ${label} sent again`, amount: invoice.amountDue }, { invoice: invoice.stripeInvoiceId });
    }
    case "sync": {
      const counts = await syncBusinessFromStripe(ws);
      return finish(actorId, ws, "platform.billing.synced", "sync", { summary: `Synced from Stripe: ${counts.invoices} invoices, ${counts.payments} payments`, amount: null }, counts);
    }
  }
}

// ─── Sync ────────────────────────────────────────────────────────────────────

/** Copy a business's invoices, charges and their refunds from Stripe into the ledger. Invoices first, so payments link. */
export async function syncBusinessFromStripe(ws: { id: string; stripeCustomerId: string | null }): Promise<{ invoices: number; payments: number; refunds: number }> {
  if (!ws.stripeCustomerId) return { invoices: 0, payments: 0, refunds: 0 };
  const invoices = await listCustomerInvoices(ws.stripeCustomerId);
  for (const inv of invoices) await upsertInvoice(ws.id, inv);
  const charges = await listCustomerCharges(ws.stripeCustomerId);
  let refunds = 0;
  for (const ch of charges) {
    const payment = await upsertPayment(ws.id, ch);
    for (const r of ((ch.refunds as { data?: Record<string, unknown>[] } | undefined)?.data ?? [])) {
      if (await upsertRefund(ws.id, payment.id, r)) refunds += 1;
    }
  }
  return { invoices: invoices.length, payments: charges.length, refunds };
}

/** Sync every business that has a Stripe customer and isn't complimentary. One failure doesn't stop the rest. */
export async function syncAllFromStripe(actorId: string): Promise<{ businesses: number; failed: { name: string; error: string }[] }> {
  requireStripe();
  const rows = await prisma.workspace.findMany({
    where: { stripeCustomerId: { not: null }, billingStatus: { not: "COMPLIMENTARY" }, slug: { not: HOME_WORKSPACE_SLUG } },
    select: businessSelect,
  });
  const failed: { name: string; error: string }[] = [];
  for (const ws of rows) {
    try {
      const counts = await syncBusinessFromStripe(ws);
      await finish(actorId, ws, "platform.billing.synced", "sync", { summary: `Synced from Stripe: ${counts.invoices} invoices, ${counts.payments} payments`, amount: null }, counts);
    } catch (error) {
      failed.push({ name: ws.name, error: error instanceof Error ? error.message : "Sync failed" });
    }
  }
  return { businesses: rows.length, failed };
}

// ─── Coupons (Foundry-wide) ──────────────────────────────────────────────────

async function homeWorkspaceId(): Promise<string | null> {
  return (await prisma.workspace.findUnique({ where: { slug: HOME_WORKSPACE_SLUG }, select: { id: true } }))?.id ?? null;
}

export const couponDraftSchema = z
  .object({
    name: z.string().max(100),
    code: z.string().max(60),
    kind: z.enum(["percent", "amount"]),
    percentOff: z.number().nullable().optional(),
    amountOff: z.number().int().nullable().optional(),
    currency: z.string().max(3).nullable().optional(),
    duration: z.enum(["once", "repeating", "forever"]),
    durationInMonths: z.number().int().nullable().optional(),
    maxRedemptions: z.number().int().nullable().optional(),
    expiresAt: z.string().max(40).nullable().optional(),
    requestId,
  })
  .strict();

/** A coupon and its customer-facing code, in Stripe and here. Needs Stripe. */
export async function createBillingCoupon(actorId: string, draft: CouponDraft & { requestId?: string }, now: Date = new Date()) {
  requireStripe();
  const c = planCoupon(draft, now);
  const clash = await prisma.billingCoupon.findFirst({ where: { code: c.code, archivedAt: null }, select: { id: true } });
  if (clash) throw new PaymentsInputError(`${c.code} is already a live code.`);
  const rid = draft.requestId ?? randomUUID();
  const redeemBy = c.expiresAt ? Math.floor(c.expiresAt.getTime() / 1000) : null;
  const coupon = await createCoupon(
    { name: c.name, percentOff: c.percentOff, amountOff: c.amountOff, currency: c.currency, duration: c.duration, durationInMonths: c.durationInMonths, maxRedemptions: c.maxRedemptions, redeemBy },
    `foundry-coupon-${rid}`,
  );
  const promo = await createPromotionCode({ couponId: coupon.id, code: c.code, maxRedemptions: c.maxRedemptions, expiresAt: redeemBy }, `foundry-promo-${rid}`);
  const row = await prisma.billingCoupon.create({ data: { ...c, stripeCouponId: coupon.id, stripePromotionCodeId: promo.id, createdById: actorId } });
  const home = await homeWorkspaceId();
  if (home) {
    await recordAuditEntry({ workspaceId: home, actorId, action: "platform.billing.coupon_created", target: `coupon.${row.id}`, after: { summary: `created the coupon ${c.code} (${describeCoupon(c)})`, amount: c.amountOff } });
  }
  return row;
}

/** Stop a code being used. Stripe keeps the coupon, so a business already on it keeps its discount. */
export async function archiveBillingCoupon(actorId: string, id: string) {
  const row = await prisma.billingCoupon.findUnique({ where: { id } });
  if (!row) throw Object.assign(new Error("Coupon not found"), { status: 404 });
  if (row.archivedAt) return row;
  if (row.stripePromotionCodeId) {
    requireStripe();
    await deactivatePromotionCode(row.stripePromotionCodeId, `foundry-promo-off-${row.id}`);
  }
  const updated = await prisma.billingCoupon.update({ where: { id }, data: { archivedAt: new Date() } });
  const home = await homeWorkspaceId();
  if (home) {
    await recordAuditEntry({ workspaceId: home, actorId, action: "platform.billing.coupon_archived", target: `coupon.${row.id}`, after: { summary: `archived the coupon ${row.code}`, amount: null } });
  }
  return updated;
}
