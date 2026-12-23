/**
 * A business's billing (CLAUDE.md §272, docs/setup/stripe.md): what Settings → Billing
 * shows, Checkout and the customer portal, Stripe's webhook events, and seat counts.
 *
 * ⚠️ Nothing here ever changes a COMPLIMENTARY workspace. That is Gitwork and every
 * workspace that existed before billing; a webhook that names one is ignored, and the
 * Settings page and banner never show for one.
 */

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { recordAuditEntry } from "@/server/audit-log";
import { listPublicPlans } from "@/server/billing/plans";
import { CheckoutInputError, checkoutSeats } from "@/lib/pricing-rules";
import { countActiveSeats } from "@/server/billing/seats";
import { ForbiddenError, type EffectiveUser } from "@/server/auth/effective-user";
import { HOME_WORKSPACE_SLUG } from "@/lib/platform-rules";
import { isSuperAdmin } from "@/types/auth";
import {
  billableSeats,
  billingAccess,
  effectiveSeatLimit,
  showsBilling,
  statusFromSubscription,
  type BillingAccess,
  type BillingStatus,
} from "@/lib/billing-rules";
import {
  billingConfigured,
  createCheckoutSession,
  createCustomer,
  createPortalSession,
  expireCheckoutSession,
  listOpenCheckoutSessions,
  retrieveSubscription,
  updateSubscription,
  updateSubscriptionQuantity,
  SIGNUP_CHECKOUT_KIND,
} from "@/server/billing/stripe";
import { recordBillingEvent, recordWebhookEvent, upsertInvoice, upsertPayment, upsertRefund } from "@/server/billing/ledger";
import { emailTrialEnding } from "@/server/billing/notify";
import { isSignupCheckoutEvent, provisionCheckoutSignup } from "@/server/billing/checkout-signup";
import { paymentStatusOf } from "@/lib/payments-rules";

/** A plan as Settings → Billing's picker shows it (§422). */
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
  /** Has a Stripe price, so it can be bought by card. */
  purchasable: boolean;
}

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
  /** A subscription exists, so the portal (not Checkout) is the way to change the card. */
  subscribed: boolean;
  /** A plan with a Stripe price is set, so Checkout can start. */
  canCheckout: boolean;
  /** §422: the business's plan, the plans it can choose from, and its licence. */
  planId: string | null;
  plans: BillingPlanOption[];
  licensedUntil: string | null;
  /** The subscription is set to end at its period end. Null when there's none or Stripe didn't say. */
  cancelAtPeriodEnd: boolean | null;
  periodEnd: string | null;
}

/** The web banner: one line and whether it is urgent, or null. Never for a complimentary workspace. */
export function billingBannerFor(
  ws:
    | { billingStatus?: string | null; trialEndsAt?: Date | string | null; pastDueSince?: Date | string | null; licensedUntil?: Date | string | null }
    | null
    | undefined,
  now: Date = new Date(),
): { text: string; urgent: boolean } | null {
  if (!ws || !showsBilling(ws.billingStatus)) return null;
  // A licence (§422) is renewed with a code, not Stripe, so its banner shows either way.
  if (!billingConfigured() && ws.billingStatus !== "LICENSED") return null;
  const access = billingAccess(
    { status: ws.billingStatus!, trialEndsAt: ws.trialEndsAt, pastDueSince: ws.pastDueSince, licensedUntil: ws.licensedUntil },
    now,
  );
  return access.banner ? { text: access.banner, urgent: access.urgent } : null;
}

async function loadWorkspace(workspaceId: string) {
  return prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      id: true,
      name: true,
      slug: true,
      billingStatus: true,
      planId: true,
      trialEndsAt: true,
      pastDueSince: true,
      stripeCustomerId: true,
      stripeSubscriptionId: true,
      billingSeats: true,
      licensedUntil: true,
    },
  });
}

/** Settings → Billing is for the business's owners (Super Admins), and never for a complimentary workspace. */
async function requireBillingManager(user: EffectiveUser) {
  if (!isSuperAdmin(user.role)) throw new ForbiddenError("Only the business's owners can manage billing.");
  const ws = await loadWorkspace(user.workspaceId);
  if (!ws || ws.slug === HOME_WORKSPACE_SLUG || !showsBilling(ws.billingStatus)) {
    throw Object.assign(new Error("This workspace isn't billed."), { status: 404 });
  }
  return ws;
}

/**
 * A subscription that is still billing: set, not cancelled, and not a LICENSED business's old one
 * (which is already set to end, §422).
 */
function hasLiveSubscription(ws: { stripeSubscriptionId: string | null; billingStatus: string }): boolean {
  return !!ws.stripeSubscriptionId && ws.billingStatus !== "CANCELED" && ws.billingStatus !== "LICENSED";
}

export async function getBillingOverview(user: EffectiveUser): Promise<BillingOverview> {
  const ws = await requireBillingManager(user);
  const plan = ws.planId ? await prisma.plan.findUnique({ where: { id: ws.planId } }) : null;
  // The same count the seat limit is enforced on (§368), so the two can't disagree.
  const activeMembers = await countActiveSeats(ws.id);
  const configured = billingConfigured();
  const subscribed = hasLiveSubscription(ws);
  let cancelAtPeriodEnd: boolean | null = null;
  let periodEnd: string | null = null;
  if (configured && subscribed) {
    try {
      const sub = await retrieveSubscription(ws.stripeSubscriptionId!);
      cancelAtPeriodEnd = !!sub.cancel_at_period_end;
      const end = sub.items?.data?.[0]?.current_period_end ?? sub.current_period_end ?? null;
      periodEnd = end ? new Date(end * 1000).toISOString() : null;
    } catch {
      // The page still works without it; the buttons fall back to the portal.
    }
  }
  const publicPlans = await listPublicPlans();
  return {
    status: ws.billingStatus,
    access: billingAccess({ status: ws.billingStatus, trialEndsAt: ws.trialEndsAt, pastDueSince: ws.pastDueSince, licensedUntil: ws.licensedUntil }),
    configured,
    planName: plan?.name ?? null,
    priceModel: plan?.priceModel ?? null,
    seatLimit: effectiveSeatLimit(ws.billingStatus, ws.billingSeats, plan?.seatLimit),
    activeMembers,
    seats: billableSeats(plan?.priceModel, activeMembers),
    trialEndsAt: ws.trialEndsAt?.toISOString() ?? null,
    subscribed,
    canCheckout: !!plan?.stripePriceId && !plan.archivedAt,
    planId: ws.planId,
    plans: publicPlans.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      features: p.features,
      priceModel: p.priceModel,
      priceMonthly: p.priceMonthly,
      currency: p.currency,
      displayPrice: p.displayPrice,
      seatLimit: p.seatLimit,
      highlight: p.highlight,
      purchasable: !!p.stripePriceId,
    })),
    licensedUntil: ws.licensedUntil?.toISOString() ?? null,
    cancelAtPeriodEnd,
    periodEnd,
  };
}

export const checkoutRequestSchema = z
  .object({ planId: z.string().min(1).max(64).optional(), seats: z.number().int().optional() })
  .strict();

/**
 * Start Checkout. With no body it is the business's own plan, at one seat per active member
 * (§272). With a plan and seats (§422), it is a plan chosen in Settings → Billing: a public plan
 * with a Stripe price. A business already paying by card changes plan in Stripe's portal instead,
 * so it never ends up with two subscriptions. Creates the Stripe customer the first time.
 */
export async function startCheckout(user: EffectiveUser, input: z.infer<typeof checkoutRequestSchema> = {}): Promise<{ url: string }> {
  const ws = await requireBillingManager(user);
  if (!billingConfigured()) throw Object.assign(new Error("Payments aren't switched on yet. Contact Foundry support."), { status: 409 });
  if (hasLiveSubscription(ws)) {
    throw Object.assign(new Error("You already pay by card. Change your plan or seats in Manage card and invoices."), { status: 409 });
  }
  const plan = input.planId
    ? await prisma.plan.findFirst({ where: { id: input.planId, archivedAt: null, public: true } })
    : ws.planId
      ? await prisma.plan.findUnique({ where: { id: ws.planId } })
      : null;
  if (!plan?.stripePriceId || plan.archivedAt) {
    throw Object.assign(
      new Error(input.planId ? "That plan can't be bought by card. Choose another, or contact Foundry support." : "This business has no plan to pay for yet. Contact Foundry support."),
      { status: 409 },
    );
  }
  const activeMembers = await countActiveSeats(ws.id);
  // Never fewer seats than the people already here: a per-seat plan bills every active member.
  const quantity =
    input.seats === undefined
      ? billableSeats(plan.priceModel, activeMembers)
      : Math.max(checkoutSeats(input.seats, plan), billableSeats(plan.priceModel, activeMembers));
  if (typeof plan.seatLimit === "number" && plan.priceModel === "PER_SEAT" && quantity > plan.seatLimit) {
    throw new CheckoutInputError(`${plan.name} has up to ${plan.seatLimit} seats and your business has ${activeMembers} people. Choose a bigger plan.`);
  }
  let customerId = ws.stripeCustomerId;
  if (!customerId) {
    customerId = (await createCustomer({ workspaceId: ws.id, name: ws.name, email: user.email })).id;
    await prisma.workspace.update({ where: { id: ws.id }, data: { stripeCustomerId: customerId } });
  } else {
    await expireOpenCheckouts(ws.id, customerId);
  }
  const session = await createCheckoutSession({
    workspaceId: ws.id,
    customerId,
    priceId: plan.stripePriceId,
    quantity,
    planId: plan.id,
    trialEnd: ws.billingStatus === "TRIALING" ? ws.trialEndsAt : null,
  });
  return { url: session.url };
}

/**
 * §430: close this business's Checkout sessions that are still open before starting another, so
 * two tabs (or two owners) can't each pay and leave two subscriptions billing. Best-effort: a
 * session that completes in the meantime is caught by the webhook (isSecondSubscription), which
 * keeps the first subscription and tells Gitwork; it never stops this Checkout from opening.
 */
async function expireOpenCheckouts(workspaceId: string, customerId: string): Promise<void> {
  try {
    const open = await listOpenCheckoutSessions(customerId);
    for (const session of open) {
      const metadata = (session.metadata ?? {}) as Record<string, unknown>;
      if (metadata.kind === SIGNUP_CHECKOUT_KIND) continue;
      if (metadata.workspaceId && metadata.workspaceId !== workspaceId) continue;
      try {
        await expireCheckoutSession(session.id);
      } catch (error) {
        console.error("[billing] could not expire an earlier Checkout", { workspaceId, session: session.id, error: error instanceof Error ? error.message : error });
      }
    }
  } catch (error) {
    console.error("[billing] could not list earlier Checkouts", { workspaceId, error: error instanceof Error ? error.message : error });
  }
}

/**
 * An owner cancels their own subscription, at the end of the period they've paid for, or takes
 * that back (§422). California's auto-renewal law wants cancelling online, where you signed up,
 * without having to ask anyone: this is that. The same Stripe call and the same timeline words as
 * Platform → Payments' cancel (§421), so the webhook's echo is recognised.
 */
export async function setOwnerCancellation(user: EffectiveUser, cancel: boolean): Promise<{ cancelAtPeriodEnd: boolean }> {
  const ws = await requireBillingManager(user);
  if (!billingConfigured()) throw Object.assign(new Error("Payments aren't switched on yet. Contact Foundry support."), { status: 409 });
  if (!hasLiveSubscription(ws)) throw Object.assign(new Error("There's no card subscription to cancel."), { status: 409 });
  await updateSubscription(ws.stripeSubscriptionId!, { cancelAtPeriodEnd: cancel }, `owner-${cancel ? "cancel" : "resume"}-${ws.id}-${randomUUID()}`);
  const summary = cancel ? CANCEL_AT_END_SUMMARY : RESUME_SUMMARY;
  await recordBillingEvent({ workspaceId: ws.id, kind: "subscription", summary, byUserId: user.id });
  await recordAuditEntry({
    workspaceId: ws.id,
    actorId: user.id,
    action: cancel ? "billing.cancel_scheduled" : "billing.resumed",
    target: `workspace.${ws.slug}`,
    after: { summary },
  });
  return { cancelAtPeriodEnd: cancel };
}

export async function openBillingPortal(user: EffectiveUser): Promise<{ url: string }> {
  const ws = await requireBillingManager(user);
  if (!billingConfigured()) throw Object.assign(new Error("Billing isn't set up yet."), { status: 409 });
  if (!ws.stripeCustomerId) throw Object.assign(new Error("Add a card first."), { status: 409 });
  return createPortalSession({ customerId: ws.stripeCustomerId });
}

/**
 * Keep a per-seat subscription's quantity equal to the business's active members. Called
 * after someone joins, is archived, restored or reinstated. Best-effort: it never throws, so
 * a Stripe hiccup can never block a team change; the next change corrects it.
 */
export async function syncBillingSeats(workspaceId: string): Promise<void> {
  try {
    if (!billingConfigured()) return;
    const ws = await loadWorkspace(workspaceId);
    // A LICENSED business's billingSeats are its licence's seats (§422): never overwritten from here.
    if (!ws || ws.billingStatus === "COMPLIMENTARY" || ws.billingStatus === "LICENSED" || !ws.stripeSubscriptionId || !ws.planId) return;
    const plan = await prisma.plan.findUnique({ where: { id: ws.planId }, select: { priceModel: true } });
    if (plan?.priceModel !== "PER_SEAT") return;
    const seats = billableSeats("PER_SEAT", await countActiveSeats(workspaceId));
    if (seats === ws.billingSeats) return;
    await updateSubscriptionQuantity({ subscriptionId: ws.stripeSubscriptionId, quantity: seats });
    await prisma.workspace.update({ where: { id: workspaceId }, data: { billingSeats: seats } });
  } catch (error) {
    console.error("[billing] seat sync failed", { workspaceId, error: error instanceof Error ? error.message : error });
  }
}

/** Fire-and-forget seat sync for the team paths. */
export function queueSeatSync(workspaceId: string | null | undefined): void {
  if (workspaceId) void syncBillingSeats(workspaceId);
}

// ─── Webhook events ──────────────────────────────────────────────────────────

export interface StripeEventLike {
  id: string;
  type: string;
  /** When Stripe made the event (seconds since the epoch). Every real event has it. */
  created?: number;
  data: { object: Record<string, unknown>; previous_attributes?: Record<string, unknown> };
}

/** Events that change a business's status (§272). */
export const STATUS_STRIPE_EVENTS = [
  "checkout.session.completed",
  // §430: a Checkout paid by a delayed method (Bacs, SEPA) completes unpaid and is paid later.
  "checkout.session.async_payment_succeeded",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
] as const;

/** Events copied into the payments ledger (§421). Subscribe the webhook to all of these. */
export const LEDGER_STRIPE_EVENTS = [
  "invoice.created",
  "invoice.finalized",
  "invoice.updated",
  "invoice.paid",
  "invoice.payment_failed",
  "invoice.voided",
  "invoice.marked_uncollectible",
  "charge.succeeded",
  "charge.failed",
  "charge.refunded",
  "charge.updated",
  "charge.dispute.created",
  "charge.dispute.closed",
  "refund.created",
  "refund.updated",
  "customer.subscription.trial_will_end",
  "customer.subscription.updated",
] as const;

export const HANDLED_STRIPE_EVENTS = [...new Set<string>([...STATUS_STRIPE_EVENTS, ...LEDGER_STRIPE_EVENTS])];

interface WorkspaceBillingRow {
  billingStatus: string;
  pastDueSince: Date | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
}

export interface EventRefs {
  workspaceId: string | null;
  customerId: string | null;
  subscriptionId: string | null;
}

function str(v: unknown): string | null {
  if (typeof v === "string" && v) return v;
  if (v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string") return (v as { id: string }).id;
  return null;
}

/** Pure: the ids an event names, so the workspace can be found. Exported for tests. */
export function eventRefs(event: StripeEventLike): EventRefs {
  const o = event.data.object;
  const metadata = (o.metadata ?? {}) as Record<string, unknown>;
  const subDetails = ((o.parent as { subscription_details?: { subscription?: unknown; metadata?: Record<string, unknown> } } | undefined)
    ?.subscription_details ?? {}) as { subscription?: unknown; metadata?: Record<string, unknown> };
  const isSubscription = event.type.startsWith("customer.subscription.");
  return {
    workspaceId: str(o.client_reference_id) ?? str(metadata.workspaceId) ?? str(subDetails.metadata?.workspaceId),
    customerId: str(o.customer),
    subscriptionId: isSubscription ? str(o.id) : (str(o.subscription) ?? str(subDetails.subscription)),
  };
}

/** Pure: the charge a refund or dispute event is about (they name no customer). Exported for tests. */
export function eventChargeId(event: StripeEventLike): string | null {
  if (event.type.startsWith("refund.") || event.type.startsWith("charge.dispute.")) return str(event.data.object.charge);
  return null;
}

const STATUS_WORDS: Record<string, string> = {
  COMPLIMENTARY: "Complimentary",
  TRIALING: "Free trial",
  ACTIVE: "Active",
  PAST_DUE: "Payment overdue",
  CANCELED: "Cancelled",
  LICENSED: "Licensed",
};

/** Pure: "Status: Free trial → Active". Exported for tests. */
export function statusChangeSummary(from: string, to: string): string {
  return `Status: ${STATUS_WORDS[from] ?? from} → ${STATUS_WORDS[to] ?? to}`;
}

/**
 * Pure: the timeline lines a subscription update means, from Stripe's previous_attributes: seats,
 * price, and cancelling at the period end or withdrawing it. The words match what an admin
 * action writes, so the webhook's echo of an admin's own change is recognised and skipped.
 */
export function subscriptionChangeSummaries(
  object: Record<string, unknown>,
  previous: Record<string, unknown> | undefined,
  planNameForPrice: (priceId: string) => string | null = () => null,
): string[] {
  if (!previous) return [];
  const out: string[] = [];
  type Items = { data?: { quantity?: number; price?: { id?: string } }[] };
  const now = ((object.items as Items | undefined)?.data ?? [])[0];
  const was = ((previous.items as Items | undefined)?.data ?? [])[0];
  if (was && now) {
    if (typeof was.quantity === "number" && typeof now.quantity === "number" && was.quantity !== now.quantity) {
      out.push(seatsSummary(was.quantity, now.quantity));
    }
    const priceNow = now.price?.id;
    if (was.price?.id && priceNow && was.price.id !== priceNow) {
      out.push(planSummary(planNameForPrice(priceNow) ?? priceNow));
    }
  }
  if ("cancel_at_period_end" in previous && previous.cancel_at_period_end !== object.cancel_at_period_end) {
    out.push(object.cancel_at_period_end ? CANCEL_AT_END_SUMMARY : RESUME_SUMMARY);
  }
  return out;
}

export const CANCEL_AT_END_SUMMARY = "Set to cancel at the end of the billing period";
export const RESUME_SUMMARY = "Cancellation withdrawn: the subscription carries on";
export const seatsSummary = (from: number | null, to: number) => (from === null ? `Seats set to ${to}` : `Seats changed from ${from} to ${to}`);
export const planSummary = (name: string) => `Plan changed to ${name}`;

/** A Checkout finishing: completed, or (§430) its delayed payment arriving afterwards. */
function isCheckoutCompletion(type: string): boolean {
  return type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded";
}

/**
 * Pure: has the Checkout behind this event been paid for (or needs no payment yet, a trial)?
 * §430: a session paid by a delayed method completes with payment_status "unpaid"; the business
 * becomes ACTIVE when `checkout.session.async_payment_succeeded` (or invoice.paid) says so, as
 * the card-first sign-up already does (checkout-signup.ts). Exported for tests.
 */
export function isPaidCheckout(event: StripeEventLike): boolean {
  if (event.type === "checkout.session.async_payment_succeeded") return true;
  const status = event.data.object.payment_status;
  return status === "paid" || status === "no_payment_required";
}

/**
 * Pure: is this event a second subscription for a business that already has a live one? §430:
 * two Checkout sessions opened at once can both be paid. The second must not overwrite the first's
 * id (the first would go on billing with nothing in Foundry pointing at it); it is left for a
 * person to sort out in Stripe, never cancelled automatically. Exported for tests.
 */
export function isSecondSubscription(event: StripeEventLike, ws: { stripeSubscriptionId: string | null; billingStatus: string }): boolean {
  if (!isCheckoutCompletion(event.type) && event.type !== "customer.subscription.created") return false;
  const { subscriptionId } = eventRefs(event);
  return !!subscriptionId && hasLiveSubscription(ws) && subscriptionId !== ws.stripeSubscriptionId;
}

/** Tell Gitwork, once per subscription, that a business is paying twice. Never throws. */
async function flagSecondSubscription(event: StripeEventLike, ws: { id: string; stripeSubscriptionId: string | null }): Promise<void> {
  const extra = eventRefs(event).subscriptionId;
  const summary = `A second subscription (${extra}) was paid for while ${ws.stripeSubscriptionId} is live: refund or cancel one in Stripe`;
  console.error("[billing] a second subscription for one business; the first was kept", { event: event.id, workspaceId: ws.id, kept: ws.stripeSubscriptionId, extra });
  try {
    if (await prisma.billingEvent.findFirst({ where: { workspaceId: ws.id, summary }, select: { id: true } })) return;
    await recordBillingEvent({ workspaceId: ws.id, kind: "subscription", summary, data: { event: event.type, kept: ws.stripeSubscriptionId, extra } });
    const { sendOpsAlert } = await import("@/server/ops-alert");
    await sendOpsAlert({ key: `billing.second-subscription:${extra}`, title: "A business is paying for two subscriptions", body: `Workspace ${ws.id}: ${summary}.` });
  } catch (error) {
    console.error("[billing] could not flag the second subscription", { workspaceId: ws.id, error: error instanceof Error ? error.message : error });
  }
}

/**
 * Pure: the update an event makes to a workspace's billing, or null for none. A complimentary
 * workspace is never changed. Exported for tests.
 */
export function planEventUpdate(
  event: StripeEventLike,
  ws: WorkspaceBillingRow,
  now: Date,
): Prisma.WorkspaceUpdateInput | null {
  if (ws.billingStatus === "COMPLIMENTARY") return null;
  // A LICENSED business (§422) is paid for by its licence. The subscription it had before is
  // ending at its period end, and its last invoices and its deletion must not take the licence
  // away. Only a new Checkout (the owner chose to pay by card after all) moves it off.
  if (ws.billingStatus === "LICENSED" && !isCheckoutCompletion(event.type)) return null;
  const refs = eventRefs(event);
  if (isStaleSubscriptionEvent(event, ws)) return null;
  const ids = {
    ...(refs.customerId && refs.customerId !== ws.stripeCustomerId ? { stripeCustomerId: refs.customerId } : {}),
    ...(refs.subscriptionId && refs.subscriptionId !== ws.stripeSubscriptionId ? { stripeSubscriptionId: refs.subscriptionId } : {}),
  };
  const active = { billingStatus: "ACTIVE" as const, pastDueSince: null };
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      // §430: not paid yet (a delayed method): note the ids, leave the status (and a licence) as
      // they are until the payment arrives.
      if (!isPaidCheckout(event)) return ws.billingStatus === "LICENSED" || !Object.keys(ids).length ? null : ids;
      // A LICENSED business that chose to pay by card after all leaves its licence behind.
      return { ...ids, ...active, ...(ws.billingStatus === "LICENSED" ? { licensedUntil: null, billingSeats: null } : {}) };
    case "invoice.paid":
      // Paying an old invoice after the subscription has ended settles it and starts nothing
      // (§467). Coming back is a new Checkout or subscription, which sets ACTIVE itself.
      if (ws.billingStatus === "CANCELED") return Object.keys(ids).length ? ids : null;
      return { ...ids, ...active };
    case "invoice.payment_failed":
      return { ...ids, billingStatus: "PAST_DUE", pastDueSince: ws.pastDueSince ?? now };
    case "customer.subscription.deleted":
      return { ...ids, billingStatus: "CANCELED" };
    case "customer.subscription.created":
    case "customer.subscription.updated": {
      const quantity = ((event.data.object.items as { data?: { quantity?: number }[] } | undefined)?.data ?? [])[0]?.quantity;
      const seats = typeof quantity === "number" ? { billingSeats: quantity } : {};
      const mapped = statusFromSubscription(String(event.data.object.status ?? ""));
      if (mapped === "ACTIVE") return { ...ids, ...seats, ...active };
      if (mapped === "PAST_DUE") return { ...ids, ...seats, billingStatus: "PAST_DUE", pastDueSince: ws.pastDueSince ?? now };
      if (mapped === "CANCELED") return { ...ids, ...seats, billingStatus: "CANCELED" };
      return Object.keys(ids).length || Object.keys(seats).length ? { ...ids, ...seats } : null;
    }
    default:
      return null;
  }
}

/**
 * Pure: is this event about a subscription the business has since replaced? A business that
 * re-subscribes (a LICENSED business going back to card, or a new Checkout after a cancellation)
 * still gets the old subscription's last events, such as its `customer.subscription.deleted` at
 * the period end. Those must not overwrite the live subscription's id or mark it CANCELED. Only
 * a new Checkout or a newly created subscription may replace the id. Exported for tests.
 */
export function isStaleSubscriptionEvent(event: StripeEventLike, ws: { stripeSubscriptionId: string | null }): boolean {
  if (isCheckoutCompletion(event.type) || event.type === "customer.subscription.created") return false;
  const { subscriptionId } = eventRefs(event);
  return !!subscriptionId && !!ws.stripeSubscriptionId && subscriptionId !== ws.stripeSubscriptionId;
}

/**
 * Thrown for a ledger event that names no business we hold YET, so the webhook answers 500 and
 * Stripe sends it again. On a card-first sign-up (§422) the invoice and charge events can arrive
 * before `checkout.session.completed` has made the business; recording them as done would lose
 * them from the ledger for good. Only for a fresh event (see LEDGER_RETRY_WINDOW_MS), so an
 * event that will never match anything (another product on the same Stripe account) stops
 * being retried after a day and is recorded as before.
 */
export class StripeEventNotReadyError extends Error {
  status = 500;
}

/** How long a ledger event with no business is sent back to Stripe for a retry. */
export const LEDGER_RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Pure: should this unmatched event be retried rather than recorded? Exported for tests. */
export function shouldRetryUnmatched(event: StripeEventLike, now: Date): boolean {
  if (!(LEDGER_STRIPE_EVENTS as readonly string[]).includes(event.type)) return false;
  if (typeof event.created !== "number") return false;
  return now.getTime() - event.created * 1000 < LEDGER_RETRY_WINDOW_MS;
}

async function findWorkspaceFor(refs: EventRefs) {
  const select = { id: true, billingStatus: true, pastDueSince: true, stripeCustomerId: true, stripeSubscriptionId: true, planId: true } as const;
  if (refs.workspaceId) {
    const byId = await prisma.workspace.findUnique({ where: { id: refs.workspaceId }, select });
    if (byId) return byId;
  }
  if (refs.subscriptionId) {
    const bySub = await prisma.workspace.findFirst({ where: { stripeSubscriptionId: refs.subscriptionId }, select });
    if (bySub) return bySub;
  }
  if (refs.customerId) return prisma.workspace.findFirst({ where: { stripeCustomerId: refs.customerId }, select });
  return null;
}

export type WebhookOutcome = "duplicate" | "ignored" | "no_workspace" | "updated" | "unchanged";

/**
 * §422: the plan a Checkout or subscription event says the business is now on: the plan chosen in
 * Settings → Billing (Checkout's metadata), or the plan whose Stripe price the subscription bills.
 * When it differs, the business moves onto it with its modules, as Platform's plan change does.
 * Never for a complimentary or LICENSED business (a licence's plan is the licence's).
 */
async function syncPlanFromEvent(
  event: StripeEventLike,
  ws: { id: string; planId: string | null; billingStatus: string; stripeSubscriptionId: string | null },
): Promise<boolean> {
  const fresh = await prisma.workspace.findUnique({ where: { id: ws.id }, select: { billingStatus: true, planId: true } });
  if (!fresh || fresh.billingStatus === "COMPLIMENTARY" || fresh.billingStatus === "LICENSED") return false;
  // The old subscription's last update must not move the business back onto its old plan.
  if (isStaleSubscriptionEvent(event, ws)) return false;
  const o = event.data.object;
  let planId: string | null = null;
  // Sign-up Checkouts never reach here (handleStripeEvent sends them to provisionCheckoutSignup),
  // so this is the in-app Checkout from Settings → Billing, whose metadata names the plan chosen.
  if (isCheckoutCompletion(event.type)) {
    // §430: the plan moves when the Checkout is paid for, not when an unpaid one completes.
    if (!isPaidCheckout(event)) return false;
    planId = str(((o.metadata ?? {}) as Record<string, unknown>).planId);
  } else if (event.type === "customer.subscription.created" || event.type === "customer.subscription.updated") {
    const priceId = (((o.items as { data?: { price?: { id?: string } }[] } | undefined)?.data ?? [])[0]?.price?.id) ?? null;
    if (priceId) planId = (await prisma.plan.findFirst({ where: { stripePriceId: priceId }, select: { id: true } }))?.id ?? null;
  }
  if (!planId || planId === fresh.planId) return false;
  const plan = await prisma.plan.findUnique({ where: { id: planId }, select: { id: true, name: true, modules: true } });
  if (!plan) return false;
  await prisma.workspace.update({
    where: { id: ws.id },
    data: { planId: plan.id, ...(plan.modules?.length ? { modulesRestricted: true, enabledModules: plan.modules } : {}) },
  });
  await recordWebhookEvent({ workspaceId: ws.id, kind: "subscription", summary: planSummary(plan.name) });
  return true;
}

/** For a refund or dispute: the business, through the payment we already hold for the charge. */
async function findWorkspaceByCharge(chargeId: string | null) {
  if (!chargeId) return null;
  const payment = await prisma.billingPayment.findFirst({ where: { stripeChargeId: chargeId }, select: { workspaceId: true } });
  if (!payment) return null;
  return findWorkspaceFor({ workspaceId: payment.workspaceId, customerId: null, subscriptionId: null });
}

/**
 * Copy what the event says into the ledger, and add its timeline lines. Returns whether anything
 * was written. Never called for a complimentary workspace.
 */
async function applyLedgerEvent(event: StripeEventLike, workspaceId: string, now: Date): Promise<boolean> {
  const o = event.data.object;
  const type = event.type;
  if (type.startsWith("invoice.")) {
    await upsertInvoice(workspaceId, o);
    if (type === "invoice.voided" || type === "invoice.marked_uncollectible") {
      const what = type === "invoice.voided" ? "voided" : "marked uncollectible";
      await recordWebhookEvent({ workspaceId, kind: "invoice", summary: `Invoice ${String(o.number ?? o.id)} ${what}`, amount: Number(o.total ?? 0) || null }, now);
    }
    return true;
  }
  if (type === "charge.dispute.created" || type === "charge.dispute.closed") {
    const chargeId = str(o.charge);
    const payment = chargeId ? await prisma.billingPayment.findFirst({ where: { stripeChargeId: chargeId } }) : null;
    const amount = Number(o.amount ?? 0) || null;
    if (type === "charge.dispute.created") {
      if (payment) await prisma.billingPayment.update({ where: { id: payment.id }, data: { status: "disputed" } });
      await recordBillingEvent({ workspaceId, kind: "dispute", summary: "A payment was disputed by the card holder", amount, data: { dispute: o.id, reason: o.reason ?? null } });
    } else {
      const won = o.status === "won";
      if (payment && won) {
        await prisma.billingPayment.update({
          where: { id: payment.id },
          data: { status: paymentStatusOf({ status: "succeeded", amount: payment.amount, amount_refunded: payment.amountRefunded }) },
        });
      }
      await recordBillingEvent({ workspaceId, kind: "dispute", summary: won ? "Dispute closed: won" : `Dispute closed: ${String(o.status ?? "lost")}`, amount, data: { dispute: o.id } });
    }
    return true;
  }
  if (type.startsWith("charge.")) {
    const payment = await upsertPayment(workspaceId, o);
    // charge.refunded carries its refunds; record each, so a refund made in Stripe's dashboard lands too.
    const refunds = ((o.refunds as { data?: Record<string, unknown>[] } | undefined)?.data ?? []);
    for (const r of refunds) await recordRefundFromStripe(workspaceId, payment.id, r, now);
    return true;
  }
  if (type.startsWith("refund.")) {
    const payment = await prisma.billingPayment.findFirst({ where: { stripeChargeId: str(o.charge) ?? "" }, select: { id: true } });
    if (!payment) return false;
    await recordRefundFromStripe(workspaceId, payment.id, o, now);
    return true;
  }
  if (type === "customer.subscription.trial_will_end") {
    const endsAt = typeof o.trial_end === "number" ? new Date(o.trial_end * 1000) : null;
    if (!endsAt) return false;
    await recordBillingEvent({ workspaceId, kind: "trial", summary: `Trial ends on ${endsAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}: the owners were emailed` });
    await emailTrialEnding(workspaceId, endsAt);
    return true;
  }
  if (type === "customer.subscription.updated") {
    const plans = await prisma.plan.findMany({ where: { stripePriceId: { not: null } }, select: { name: true, stripePriceId: true } });
    const lines = subscriptionChangeSummaries(o, event.data.previous_attributes, (id) => plans.find((p) => p.stripePriceId === id)?.name ?? null);
    let wrote = false;
    for (const summary of lines) wrote = (await recordWebhookEvent({ workspaceId, kind: "subscription", summary }, now)) || wrote;
    return wrote;
  }
  return false;
}

/** A refund Stripe told us about. A timeline line only the first time, and only if we didn't make it. */
async function recordRefundFromStripe(workspaceId: string, paymentId: string, refund: Record<string, unknown>, now: Date) {
  const row = await upsertRefund(workspaceId, paymentId, refund);
  if (row?.created) {
    await recordWebhookEvent({ workspaceId, kind: "refund", summary: "Refund made in Stripe", amount: Number(refund.amount ?? 0) || null, data: { refund: refund.id } }, now);
  }
}

/**
 * Apply one verified Stripe event. Idempotent: the event id is claimed in StripeEvent before it
 * is applied (§430), so two deliveries at once can't both apply it; the second is a duplicate.
 * If applying fails the claim is given back, so Stripe's retry runs it rather than it being
 * lost. A complimentary workspace is never changed and gets no ledger rows.
 */
export async function handleStripeEvent(event: StripeEventLike, now: Date = new Date()): Promise<WebhookOutcome> {
  if (await prisma.stripeEvent.findUnique({ where: { id: event.id }, select: { id: true } })) return "duplicate";
  try {
    await prisma.stripeEvent.create({ data: { id: event.id, type: event.type } });
  } catch (error) {
    // A concurrent delivery of the same event claimed it first: it applies it, this one doesn't.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return "duplicate";
    throw error;
  }
  try {
    return await applyStripeEvent(event, now);
  } catch (error) {
    await prisma.stripeEvent.delete({ where: { id: event.id } }).catch((e: unknown) => {
      console.error("[billing] could not release a failed event's claim; Stripe's retry will be skipped", { event: event.id, error: e });
    });
    throw error;
  }
}

async function applyStripeEvent(event: StripeEventLike, now: Date): Promise<WebhookOutcome> {
  let outcome: WebhookOutcome = "ignored";
  if (isSignupCheckoutEvent(event)) {
    // A new business bought Foundry (§422). Its client_reference_id is a pending sign-up, never a
    // workspace, so it must not reach findWorkspaceFor below.
    outcome = await provisionCheckoutSignup(event, now);
  } else if (HANDLED_STRIPE_EVENTS.includes(event.type)) {
    const ws = (await findWorkspaceFor(eventRefs(event))) ?? (await findWorkspaceByCharge(eventChargeId(event)));
    if (!ws) {
      // Not recorded as done: Stripe retries it until the business exists (or the window ends).
      if (shouldRetryUnmatched(event, now)) {
        throw new StripeEventNotReadyError(`No business holds this ${event.type} yet; Stripe will send it again.`);
      }
      outcome = "no_workspace";
    } else if (ws.billingStatus === "COMPLIMENTARY") {
      outcome = "unchanged";
    } else {
      outcome = "unchanged";
      if (isSecondSubscription(event, ws)) {
        // §430: keep the live subscription; a person decides what happens to the extra one.
        await flagSecondSubscription(event, ws);
      } else if ((STATUS_STRIPE_EVENTS as readonly string[]).includes(event.type)) {
        const data = planEventUpdate(event, ws, now);
        if (data) {
          const was = ws.billingStatus;
          await prisma.workspace.update({ where: { id: ws.id }, data });
          outcome = "updated";
          const next = typeof data.billingStatus === "string" ? data.billingStatus : null;
          if (next && next !== was) {
            await recordBillingEvent({ workspaceId: ws.id, kind: "status", summary: statusChangeSummary(was, next), data: { event: event.type } });
          }
        }
        if (await syncPlanFromEvent(event, ws)) outcome = "updated";
      }
      if ((LEDGER_STRIPE_EVENTS as readonly string[]).includes(event.type) && (await applyLedgerEvent(event, ws.id, now))) outcome = "updated";
    }
  }
  return outcome;
}
