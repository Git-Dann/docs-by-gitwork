import { describe, expect, it } from "vitest";
import { checkoutSessionBody, encodeStripeForm, signupCheckoutBody } from "../stripe";

/** What Stripe Checkout is asked for (§272, §422), checked as the encoded form Stripe receives. */

const ORIGIN = "https://foundry.test";
const NOW = new Date("2026-12-22T12:00:00Z");

describe("signupCheckoutBody (a new business buying)", () => {
  const body = (trialDays: number) => new URLSearchParams(encodeStripeForm(signupCheckoutBody({ pendingId: "sv1", priceId: "price_Team01", quantity: 4, trialDays, email: "ada@acme.test" }, ORIGIN)));

  it("is a subscription for the plan's price and seats, marked as a sign-up, never naming a workspace", () => {
    const f = body(14);
    expect(f.get("mode")).toBe("subscription");
    expect(f.get("customer_email")).toBe("ada@acme.test");
    expect(f.get("customer")).toBeNull();
    expect(f.get("client_reference_id")).toBe("sv1");
    expect(f.get("line_items[0][price]")).toBe("price_Team01");
    expect(f.get("line_items[0][quantity]")).toBe("4");
    expect(f.get("metadata[kind]")).toBe("signup");
    expect(f.get("metadata[pendingId]")).toBe("sv1");
    expect(f.get("metadata[workspaceId]")).toBeNull();
    expect(f.get("subscription_data[trial_period_days]")).toBe("14");
  });

  it("comes back to the welcome page with the session id, and goes back to /pricing if cancelled", () => {
    const f = body(0);
    expect(f.get("success_url")).toBe(`${ORIGIN}/signup/welcome?session_id={CHECKOUT_SESSION_ID}`);
    expect(f.get("cancel_url")).toBe(`${ORIGIN}/pricing`);
    expect(f.get("subscription_data[trial_period_days]")).toBeNull();
  });
});

describe("checkoutSessionBody (a business choosing a plan in Settings → Billing)", () => {
  const input = { workspaceId: "w-acme", customerId: "cus_Acme", priceId: "price_Studio1", quantity: 3, planId: "plan-studio" };

  it("names the plan in the metadata and returns to Settings → Billing?upgraded=1", () => {
    const f = new URLSearchParams(encodeStripeForm(checkoutSessionBody(input, ORIGIN, NOW)));
    expect(f.get("metadata[planId]")).toBe("plan-studio");
    expect(f.get("metadata[workspaceId]")).toBe("w-acme");
    expect(f.get("metadata[kind]")).toBeNull();
    expect(f.get("success_url")).toBe(`${ORIGIN}/app/settings/billing?upgraded=1`);
  });

  it("carries the rest of a trial over, but not one too short for Stripe to accept", () => {
    const long = new URLSearchParams(encodeStripeForm(checkoutSessionBody({ ...input, trialEnd: new Date(NOW.getTime() + 5 * 86_400_000) }, ORIGIN, NOW)));
    expect(long.get("subscription_data[trial_end]")).toBe(String(Math.floor(NOW.getTime() / 1000) + 5 * 86_400));
    const short = new URLSearchParams(encodeStripeForm(checkoutSessionBody({ ...input, trialEnd: new Date(NOW.getTime() + 3_600_000) }, ORIGIN, NOW)));
    expect(short.get("subscription_data[trial_end]")).toBeNull();
  });

  it("is what it always was without a plan (§272)", () => {
    const f = new URLSearchParams(encodeStripeForm(checkoutSessionBody({ workspaceId: "w-acme", customerId: "cus_Acme", priceId: "price_Team01", quantity: 2 }, ORIGIN, NOW)));
    expect(f.get("metadata[planId]")).toBeNull();
    expect(f.get("line_items[0][quantity]")).toBe("2");
  });
});
