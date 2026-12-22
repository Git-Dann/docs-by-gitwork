/**
 * A new business bought Foundry through Stripe Checkout (CLAUDE.md §422): the webhook half of the
 * card-first sign-up. `startSignupCheckout` (src/server/billing/signup.ts) held the details in a
 * pending SignupVerification row of kind "checkout" and opened a Checkout session whose
 * `client_reference_id` is that row's id and whose metadata says `kind: "signup"`.
 *
 * When Stripe says the session is complete, the business is made through the same path as every
 * sign-up (`createSignupBusiness`): ACTIVE, with the Stripe customer and subscription it paid
 * with, its plan's modules and the seats it bought. A Stripe trial counts as ACTIVE here, exactly
 * as statusFromSubscription already maps it: there is a card on file, so nobody should be told
 * to add one.
 *
 * Idempotent three ways: the event id (StripeEvent, in handleStripeEvent), the pending row's
 * `usedAt` (claimed with a conditional update, so a second delivery can't make a second business),
 * and the row's `workspaceId`. If making the business fails, the claim is given back and the
 * error rethrown, so Stripe retries the delivery rather than the payment being lost. Once the
 * business exists the claim is kept whatever fails after, so a retry can never make a second one.
 *
 * Never touches an existing workspace: the only workspace it writes is the one it has just made.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { SIGNUP_CHECKOUT_KIND } from "@/server/billing/stripe";
import type { StripeEventLike, WebhookOutcome } from "@/server/billing/workspace-billing";
import type { CheckoutPayload } from "@/server/billing/signup";

function str(v: unknown): string | null {
  if (typeof v === "string" && v) return v;
  if (v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string") return (v as { id: string }).id;
  return null;
}

/** Pure: is this the event that finishes a card-first sign-up? Exported for tests. */
export function isSignupCheckoutEvent(event: StripeEventLike): boolean {
  // §430: a card-first sign-up paid by a delayed method completes unpaid (provisionCheckoutSignup
  // waits) and is made when its payment arrives.
  if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded") return false;
  const metadata = (event.data.object.metadata ?? {}) as Record<string, unknown>;
  return metadata.kind === SIGNUP_CHECKOUT_KIND;
}

export async function provisionCheckoutSignup(event: StripeEventLike, now: Date = new Date()): Promise<WebhookOutcome> {
  const o = event.data.object;
  const metadata = (o.metadata ?? {}) as Record<string, unknown>;
  const pendingId = str(o.client_reference_id) ?? str(metadata.pendingId);
  if (!pendingId) return "no_workspace";
  const row = await prisma.signupVerification.findUnique({ where: { id: pendingId }, select: { id: true, email: true, payload: true, usedAt: true } });
  const payload = row?.payload as unknown as CheckoutPayload | undefined;
  if (!row || payload?.kind !== "checkout") {
    console.error("[signup] a paid Checkout session has no pending sign-up", { event: event.id, pendingId });
    return "no_workspace";
  }
  if (row.usedAt || payload.workspaceId) return "unchanged";
  // Only a session that was actually paid for (or needs no payment yet, a trial) makes a business.
  const paid = event.type === "checkout.session.async_payment_succeeded" || o.payment_status === "paid" || o.payment_status === "no_payment_required";
  if (!paid) return "unchanged";

  const claimed = await prisma.signupVerification.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } });
  if (claimed.count !== 1) return "unchanged";

  const { createSignupBusiness, termsFromPayload } = await import("@/server/billing/signup");
  let plan: { id: string; name: string; modules: string[] } | null;
  let made: Awaited<ReturnType<typeof createSignupBusiness>>;
  try {
    plan = await prisma.plan.findUnique({ where: { id: payload.planId }, select: { id: true, name: true, modules: true } });
    made = await createSignupBusiness(
      {
        businessName: payload.businessName,
        ownerName: payload.ownerName,
        email: row.email,
        passwordHash: null,
        plan: plan ? { id: plan.id, modules: plan.modules } : null,
        billing: { status: "ACTIVE", stripeCustomerId: str(o.customer), stripeSubscriptionId: str(o.subscription), seats: payload.seats },
        via: "checkout",
        terms: termsFromPayload(payload, now),
      },
      now,
    );
  } catch (error) {
    // No business was made: createSignupBusiness makes the workspace and its owner in one
    // transaction (§430), so a throw means neither exists. Give the claim back for Stripe's retry.
    await prisma.signupVerification.updateMany({ where: { id: row.id }, data: { usedAt: null } });
    throw error;
  }

  // The business exists from here on, so the claim is NEVER given back: a retry that found it
  // free would make a second business for the same payment. Record the business on the pending
  // row first, then add its timeline line and audit entry; if those fail they are logged, not
  // retried, because a retry can only see "already made" and do nothing.
  try {
    await prisma.signupVerification.update({
      where: { id: row.id },
      data: { payload: { ...payload, workspaceId: made.workspaceId } as unknown as Prisma.InputJsonValue },
    });
    const { recordBillingEvent } = await import("@/server/billing/ledger");
    const { recordAuditEntry } = await import("@/server/audit-log");
    await recordBillingEvent({
      workspaceId: made.workspaceId,
      kind: "status",
      summary: `Bought online: ${plan?.name ?? "a plan"}, ${payload.seats} ${payload.seats === 1 ? "seat" : "seats"}`,
      amount: typeof o.amount_total === "number" ? o.amount_total : null,
      data: { event: event.type, session: o.id ?? null },
    });
    await recordAuditEntry({
      workspaceId: made.workspaceId,
      actorId: made.userId,
      action: "billing.checkout.signup",
      target: `workspace.${made.slug}`,
      after: { planId: plan?.id ?? null, seats: payload.seats, session: o.id ?? null },
    });
  } catch (error) {
    console.error("[signup] the business was made, but recording it failed", { event: event.id, workspaceId: made.workspaceId, error });
  }
  return "updated";
}
