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
interface FormObject {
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
 * A Checkout session for a subscription. No Stripe trial: the trial is ours and has already
 * run (or is running) by the time someone adds a card, so the subscription bills from today.
 */
export async function createCheckoutSession(input: {
  workspaceId: string;
  customerId: string;
  priceId: string;
  quantity: number;
}): Promise<{ id: string; url: string }> {
  return stripePost<{ id: string; url: string }>("/checkout/sessions", {
    mode: "subscription",
    customer: input.customerId,
    client_reference_id: input.workspaceId,
    line_items: [{ price: input.priceId, quantity: Math.max(1, input.quantity) }],
    success_url: `${appUrl()}${BILLING_PAGE_PATH}?checkout=done`,
    cancel_url: `${appUrl()}${BILLING_PAGE_PATH}?checkout=cancelled`,
    subscription_data: { metadata: { workspaceId: input.workspaceId } },
    metadata: { workspaceId: input.workspaceId },
  });
}

export async function createPortalSession(input: { customerId: string }): Promise<{ url: string }> {
  return stripePost<{ url: string }>("/billing_portal/sessions", {
    customer: input.customerId,
    return_url: `${appUrl()}${BILLING_PAGE_PATH}`,
  });
}

/** Set a per-seat subscription's quantity on its one item. Prorated, Stripe's default. */
export async function updateSubscriptionQuantity(input: { subscriptionId: string; quantity: number }): Promise<void> {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) throw new StripeError("Billing isn't set up yet.");
  const res = await fetch(`${STRIPE_API}/subscriptions/${encodeURIComponent(input.subscriptionId)}`, {
    headers: { Authorization: `Bearer ${key}` },
  });
  const sub = (await res.json().catch(() => ({}))) as { items?: { data?: { id: string }[] }; error?: { message?: string } };
  if (!res.ok) throw new StripeError(sub.error?.message ?? `Stripe refused the request (${res.status}).`, res.status);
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
