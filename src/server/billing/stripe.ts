/**
 * Stripe, over its REST API with fetch (CLAUDE.md §272, docs/setup/stripe.md). No SDK: the
 * handful of calls billing needs are form-encoded POSTs, and the webhook signature is an
 * HMAC we check ourselves.
 *
 * Billing is ON only when both STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET are set. While it
 * is off nothing here is called: trials are still tracked, but nobody is asked to pay.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

const STRIPE_API = "https://api.stripe.com/v1";

/** Stripe's own default tolerance for a webhook's timestamp. */
export const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

export { billingConfigured, signupEnabled } from "@/server/billing/config";

export class StripeError extends Error {
  status = 502;
  constructor(message: string, readonly stripeStatus?: number) {
    super(message);
    this.name = "StripeError";
  }
}

type FormValue = string | number | boolean | null | undefined | FormObject | FormValue[];
export interface FormObject {
  [key: string]: FormValue;
}

/** Pure: Stripe's form encoding, `a[b][0][c]=x`. Null and undefined are left out. Exported for tests. */
export function encodeStripeForm(data: FormObject): string {
  const out: string[] = [];
  const walk = (prefix: string, value: FormValue) => {
    if (value === null || value === undefined) return;
    if (Array.isArray(value)) {
      value.forEach((v, i) => walk(`${prefix}[${i}]`, v));
    } else if (typeof value === "object") {
      for (const [k, v] of Object.entries(value)) walk(prefix ? `${prefix}[${k}]` : k, v);
    } else {
      out.push(`${encodeURIComponent(prefix)}=${encodeURIComponent(String(value))}`);
    }
  };
  walk("", data);
  return out.join("&");
}

async function stripePost<T>(path: string, data: FormObject, idempotencyKey?: string): Promise<T> {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) throw new StripeError("Billing isn't set up yet.");
  const res = await fetch(`${STRIPE_API}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/x-www-form-urlencoded",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: encodeStripeForm(data),
  });
  const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } } & T;
  if (!res.ok) {
    // Stripe's message, never the key or the request body.
    throw new StripeError(body.error?.message ?? `Stripe refused the request (${res.status}).`, res.status);
  }
  return body;
}

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? "https://foundry.gitwork.co.uk").replace(/\/+$/, "");
}

export const BILLING_PAGE_PATH = "/app/settings/billing";

export async function createCustomer(input: { workspaceId: string; name: string; email: string }): Promise<{ id: string }> {
  return stripePost<{ id: string }>(
    "/customers",
    { name: input.name, email: input.email, metadata: { workspaceId: input.workspaceId } },
    `customer-${input.workspaceId}`,
  );
}

/**
 * A Checkout session for a subscription. No Stripe trial of its own: the trial is ours. When our
 * trial still has more than two days to run (`trialEnd`, Stripe's minimum), the subscription starts
 * billing when it ends, so choosing a plan early never costs the days left (§422).
 */
export async function createCheckoutSession(input: {
  workspaceId: string;
  customerId: string;
  priceId: string;
  quantity: number;
  /** §422: the plan chosen in Settings → Billing, so the webhook can move the business onto it. */
  planId?: string | null;
  trialEnd?: Date | null;
}): Promise<{ id: string; url: string }> {
  return stripePost<{ id: string; url: string }>("/checkout/sessions", checkoutSessionBody(input, appUrl()));
}

/** The earliest trial end Stripe accepts is 48 hours away; we keep an hour's margin. */
const MIN_STRIPE_TRIAL_MS = 49 * 60 * 60 * 1000;

/** Pure: the body for an in-app Checkout session. Exported for tests. */
export function checkoutSessionBody(
  input: { workspaceId: string; customerId: string; priceId: string; quantity: number; planId?: string | null; trialEnd?: Date | null },
  origin: string,
  now: Date = new Date(),
): FormObject {
  const trialEnd = input.trialEnd && input.trialEnd.getTime() - now.getTime() > MIN_STRIPE_TRIAL_MS ? Math.floor(input.trialEnd.getTime() / 1000) : undefined;
  const metadata = { workspaceId: input.workspaceId, planId: input.planId ?? undefined };
  return {
    mode: "subscription",
    customer: input.customerId,
    client_reference_id: input.workspaceId,
    line_items: [{ price: input.priceId, quantity: Math.max(1, input.quantity) }],
    success_url: `${origin}${BILLING_PAGE_PATH}?upgraded=1`,
    cancel_url: `${origin}${BILLING_PAGE_PATH}?checkout=cancelled`,
    subscription_data: { metadata, trial_end: trialEnd },
    metadata,
  };
}

/** What marks a Checkout session as a new business buying Foundry (§422), in its metadata. */
export const SIGNUP_CHECKOUT_KIND = "signup";

/**
 * Pure: the body for a sign-up Checkout session (§422). No customer yet: Stripe makes one from
 * the email. `client_reference_id` is the pending sign-up's id, never a workspace's, and the
 * metadata says so, so the webhook can't mistake it for an existing business.
 */
export function signupCheckoutBody(
  input: { pendingId: string; priceId: string; quantity: number; trialDays: number; email: string },
  origin: string,
): FormObject {
  const metadata = { kind: SIGNUP_CHECKOUT_KIND, pendingId: input.pendingId };
  return {
    mode: "subscription",
    customer_email: input.email,
    client_reference_id: input.pendingId,
    line_items: [{ price: input.priceId, quantity: Math.max(1, input.quantity) }],
    success_url: `${origin}/signup/welcome?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/pricing`,
    subscription_data: { metadata, trial_period_days: input.trialDays > 0 ? input.trialDays : undefined },
    metadata,
  };
}

export async function createSignupCheckoutSession(input: {
  pendingId: string;
  priceId: string;
  quantity: number;
  trialDays: number;
  email: string;
}): Promise<{ id: string; url: string }> {
  return stripePost<{ id: string; url: string }>("/checkout/sessions", signupCheckoutBody(input, appUrl()), `signup-checkout-${input.pendingId}`);
}

export async function createPortalSession(input: { customerId: string }): Promise<{ url: string }> {
  return stripePost<{ url: string }>("/billing_portal/sessions", {
    customer: input.customerId,
    return_url: `${appUrl()}${BILLING_PAGE_PATH}`,
  });
}

/** Set a per-seat subscription's quantity on its one item. Prorated, Stripe's default. */
export async function updateSubscriptionQuantity(input: { subscriptionId: string; quantity: number }): Promise<void> {
  const sub = await retrieveSubscription(input.subscriptionId);
  const itemId = sub.items?.data?.[0]?.id;
  if (!itemId) throw new StripeError("The subscription has no item to update.");
  await stripePost(`/subscriptions/${encodeURIComponent(input.subscriptionId)}`, {
    items: [{ id: itemId, quantity: Math.max(1, input.quantity) }],
  });
}

/**
 * Cancel a subscription now (§420: a business asked to be deleted). Stripe's DELETE
 * /v1/subscriptions/{id}. An already-cancelled or missing subscription is not an error: the
 * business is leaving either way.
 */
export async function cancelSubscription(subscriptionId: string): Promise<"canceled" | "already_gone"> {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) throw new StripeError("Billing isn't set up yet.");
  const res = await fetch(`${STRIPE_API}/subscriptions/${encodeURIComponent(subscriptionId)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${key}` },
  });
  if (res.status === 404) return "already_gone";
  const body = (await res.json().catch(() => ({}))) as { status?: string; error?: { message?: string; code?: string } };
  if (!res.ok) {
    if (body.error?.code === "resource_missing") return "already_gone";
    throw new StripeError(body.error?.message ?? `Stripe refused the request (${res.status}).`, res.status);
  }
  return "canceled";
}

// ─── Reads and admin writes (Platform → Payments, §421) ─────────────────────

function secretKey(): string {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) throw new StripeError("Billing isn't set up yet.");
  return key;
}

async function stripeRequest<T>(method: "GET" | "DELETE", path: string, query?: FormObject, idempotencyKey?: string): Promise<T> {
  const qs = query ? encodeStripeForm(query) : "";
  const res = await fetch(`${STRIPE_API}${path}${qs ? `?${qs}` : ""}`, {
    method,
    headers: { Authorization: `Bearer ${secretKey()}`, ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}) },
  });
  const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } } & T;
  if (!res.ok) throw new StripeError(body.error?.message ?? `Stripe refused the request (${res.status}).`, res.status);
  return body;
}

export interface StripeList<T> {
  data: T[];
  has_more: boolean;
}

/** Stripe's objects as far as the ledger reads them. Every field optional: Stripe adds and moves fields between versions. */
export type StripeObject = Record<string, unknown> & { id: string };

export interface StripeSubscription {
  id: string;
  status?: string;
  cancel_at_period_end?: boolean;
  current_period_end?: number;
  customer?: string;
  items?: { data?: { id: string; quantity?: number; current_period_end?: number; price?: { id?: string; unit_amount?: number | null; currency?: string } }[] };
  discounts?: unknown[];
  default_payment_method?: { card?: { brand?: string; last4?: string } } | string | null;
}

/** Every page of a customer's invoices or charges, newest first. Capped, so a runaway list can't hang a sync. */
async function listAll(path: string, customerId: string, extra: FormObject = {}, maxPages = 20): Promise<StripeObject[]> {
  const out: StripeObject[] = [];
  let startingAfter: string | undefined;
  for (let page = 0; page < maxPages; page += 1) {
    const list = await stripeRequest<StripeList<StripeObject>>("GET", path, {
      customer: customerId,
      limit: 100,
      starting_after: startingAfter,
      ...extra,
    });
    out.push(...(list.data ?? []));
    if (!list.has_more || !list.data?.length) break;
    startingAfter = list.data[list.data.length - 1].id;
  }
  return out;
}

export function listCustomerInvoices(customerId: string): Promise<StripeObject[]> {
  return listAll("/invoices", customerId);
}

/**
 * §430: a customer's Checkout sessions still open (not completed, not expired). One page: a
 * business has at most a handful, since each new Checkout expires the ones before it.
 */
export async function listOpenCheckoutSessions(customerId: string): Promise<StripeObject[]> {
  const list = await stripeRequest<StripeList<StripeObject>>("GET", "/checkout/sessions", { customer: customerId, status: "open", limit: 100 });
  return list.data ?? [];
}

/** §430: close an open Checkout session, so it can no longer be paid. Stripe's POST /v1/checkout/sessions/{id}/expire. */
export async function expireCheckoutSession(sessionId: string): Promise<void> {
  await stripePost<unknown>(`/checkout/sessions/${encodeURIComponent(sessionId)}/expire`, {});
}

export function listCustomerCharges(customerId: string): Promise<StripeObject[]> {
  // A charge's refunds aren't included unless asked for.
  return listAll("/charges", customerId, { expand: ["data.refunds"] });
}

export function retrieveSubscription(subscriptionId: string): Promise<StripeSubscription> {
  return stripeRequest<StripeSubscription>("GET", `/subscriptions/${encodeURIComponent(subscriptionId)}`, {
    expand: ["default_payment_method"],
  });
}

/**
 * Pure: the body for a subscription change. A price or seat change names the subscription's one
 * item and is prorated; a coupon replaces any discount, unless `keepDiscountIds` names the
 * subscription's existing discounts to keep alongside it; cancel_at_period_end true or false.
 * Exported for tests.
 */
export function subscriptionUpdateBody(
  itemId: string | null,
  change: { priceId?: string; quantity?: number; cancelAtPeriodEnd?: boolean; couponId?: string },
  keepDiscountIds: string[] = [],
): FormObject {
  const body: FormObject = {};
  if (change.priceId !== undefined || change.quantity !== undefined) {
    if (!itemId) throw new StripeError("The subscription has no item to update.");
    body.items = [
      { id: itemId, price: change.priceId, quantity: change.quantity === undefined ? undefined : Math.max(1, change.quantity) },
    ];
    body.proration_behavior = "create_prorations";
  }
  if (change.cancelAtPeriodEnd !== undefined) body.cancel_at_period_end = change.cancelAtPeriodEnd;
  if (change.couponId) body.discounts = [...keepDiscountIds.map((discount) => ({ discount })), { coupon: change.couponId }];
  return body;
}

/** Pure: the ids of a subscription's discounts, whether Stripe sent ids or expanded objects. Exported for tests. */
export function discountIdsOf(sub: Pick<StripeSubscription, "discounts">): string[] {
  return (sub.discounts ?? [])
    .map((d) => (typeof d === "string" ? d : d && typeof d === "object" && typeof (d as { id?: unknown }).id === "string" ? (d as { id: string }).id : null))
    .filter((id): id is string => !!id);
}

export async function updateSubscription(
  subscriptionId: string,
  /**
   * `keepDiscounts` adds the coupon alongside the discounts the subscription already has. Without
   * it Stripe's `discounts` list replaces them, so a one-off discount would silently remove a
   * standing coupon.
   */
  change: { priceId?: string; quantity?: number; cancelAtPeriodEnd?: boolean; couponId?: string; keepDiscounts?: boolean },
  idempotencyKey: string,
): Promise<StripeSubscription> {
  const needsItem = change.priceId !== undefined || change.quantity !== undefined;
  const needsDiscounts = !!change.couponId && !!change.keepDiscounts;
  const current = needsItem || needsDiscounts ? await retrieveSubscription(subscriptionId) : null;
  const itemId = needsItem ? (current?.items?.data?.[0]?.id ?? null) : null;
  const { keepDiscounts: _keep, ...rest } = change;
  return stripePost<StripeSubscription>(
    `/subscriptions/${encodeURIComponent(subscriptionId)}`,
    subscriptionUpdateBody(itemId, rest, needsDiscounts && current ? discountIdsOf(current) : []),
    idempotencyKey,
  );
}

/** Cancel straight away. Stripe sends customer.subscription.deleted, which marks the business cancelled. */
export function cancelSubscriptionNow(subscriptionId: string, idempotencyKey: string): Promise<StripeSubscription> {
  return stripeRequest<StripeSubscription>("DELETE", `/subscriptions/${encodeURIComponent(subscriptionId)}`, undefined, idempotencyKey);
}

export const STRIPE_REFUND_REASONS = ["requested_by_customer", "duplicate", "fraudulent"] as const;
export type StripeRefundReason = (typeof STRIPE_REFUND_REASONS)[number];

export function createRefund(
  input: { chargeId: string; amount: number; reason?: StripeRefundReason | null; metadata?: Record<string, string> },
  idempotencyKey: string,
): Promise<StripeObject> {
  return stripePost<StripeObject>(
    "/refunds",
    { charge: input.chargeId, amount: input.amount, reason: input.reason ?? undefined, metadata: input.metadata },
    idempotencyKey,
  );
}

/** Try a failed or open invoice's payment again, now. */
export function payInvoice(invoiceId: string, idempotencyKey: string): Promise<StripeObject> {
  return stripePost<StripeObject>(`/invoices/${encodeURIComponent(invoiceId)}/pay`, {}, idempotencyKey);
}

/** Email the invoice to the customer again (Stripe sends it). */
export function sendInvoice(invoiceId: string, idempotencyKey: string): Promise<StripeObject> {
  return stripePost<StripeObject>(`/invoices/${encodeURIComponent(invoiceId)}/send`, {}, idempotencyKey);
}

export interface CouponInput {
  name: string;
  percentOff?: number | null;
  amountOff?: number | null;
  currency?: string | null;
  duration: "once" | "repeating" | "forever";
  durationInMonths?: number | null;
  maxRedemptions?: number | null;
  /** Unix seconds. */
  redeemBy?: number | null;
}

/** Pure: the body for a new coupon. Exported for tests. */
export function couponBody(input: CouponInput): FormObject {
  return {
    name: input.name,
    percent_off: input.percentOff ?? undefined,
    amount_off: input.percentOff ? undefined : (input.amountOff ?? undefined),
    currency: input.percentOff ? undefined : (input.currency ?? undefined),
    duration: input.duration,
    duration_in_months: input.duration === "repeating" ? (input.durationInMonths ?? undefined) : undefined,
    max_redemptions: input.maxRedemptions ?? undefined,
    redeem_by: input.redeemBy ?? undefined,
  };
}

export function createCoupon(input: CouponInput, idempotencyKey: string): Promise<StripeObject> {
  return stripePost<StripeObject>("/coupons", couponBody(input), idempotencyKey);
}

export function createPromotionCode(
  input: { couponId: string; code: string; maxRedemptions?: number | null; expiresAt?: number | null },
  idempotencyKey: string,
): Promise<StripeObject> {
  return stripePost<StripeObject>(
    "/promotion_codes",
    { coupon: input.couponId, code: input.code, max_redemptions: input.maxRedemptions ?? undefined, expires_at: input.expiresAt ?? undefined },
    idempotencyKey,
  );
}

export function deactivatePromotionCode(promotionCodeId: string, idempotencyKey: string): Promise<StripeObject> {
  return stripePost<StripeObject>(`/promotion_codes/${encodeURIComponent(promotionCodeId)}`, { active: false }, idempotencyKey);
}

// ─── Webhook signatures ──────────────────────────────────────────────────────

export type SignatureCheck = { ok: true } | { ok: false; reason: "missing" | "malformed" | "stale" | "mismatch" };

/**
 * Pure: check a `Stripe-Signature` header (`t=…,v1=…[,v1=…]`) against the RAW request body,
 * as Stripe documents it: HMAC-SHA256 of `${t}.${body}` with the endpoint's signing secret,
 * any v1 may match, and the timestamp must be within the tolerance either side of now.
 */
export function verifyStripeSignature(
  rawBody: string,
  header: string | null | undefined,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
  toleranceSeconds: number = WEBHOOK_TOLERANCE_SECONDS,
): SignatureCheck {
  if (!header || !secret) return { ok: false, reason: "missing" };
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const [k, v] = part.split("=", 2).map((s) => s?.trim());
    if (k === "t" && v && /^\d+$/.test(v)) timestamp = Number(v);
    if (k === "v1" && v) signatures.push(v);
  }
  if (timestamp === null || signatures.length === 0) return { ok: false, reason: "malformed" };
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) return { ok: false, reason: "stale" };
  const expected = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`, "utf8").digest();
  const matched = signatures.some((sig) => {
    if (!/^[0-9a-f]+$/i.test(sig)) return false;
    const given = Buffer.from(sig, "hex");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  return matched ? { ok: true } : { ok: false, reason: "mismatch" };
}

/** For tests and local replay: a valid header for `rawBody`. */
export function signStripePayload(rawBody: string, secret: string, timestamp: number): string {
  const sig = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`, "utf8").digest("hex");
  return `t=${timestamp},v1=${sig}`;
}
