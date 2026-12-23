import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelSubscriptionNow,
  couponBody,
  createCoupon,
  createPromotionCode,
  createRefund,
  deactivatePromotionCode,
  listCustomerCharges,
  payInvoice,
  retrieveSubscription,
  sendInvoice,
  subscriptionUpdateBody,
  updateSubscription,
} from "../stripe";

/**
 * The Stripe calls Platform → Payments makes (§421), against a fake fetch: the method, the path,
 * the form-encoded body exactly as Stripe reads it, and the idempotency key on every write.
 */

type Call = { url: string; method: string; body: string; headers: Record<string, string> };
let calls: Call[] = [];
let replies: unknown[] = [];

function decoded(body: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(body).entries());
}

beforeEach(() => {
  calls = [];
  replies = [];
  process.env.STRIPE_SECRET_KEY = "sk_test_fake";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, method: init.method ?? "GET", body: String(init.body ?? ""), headers: (init.headers ?? {}) as Record<string, string> });
      const reply = replies.length ? replies.shift() : { id: "obj_1" };
      return new Response(JSON.stringify(reply), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.STRIPE_SECRET_KEY;
});

describe("subscription changes", () => {
  it("a price change names the one item and prorates", async () => {
    replies = [{ id: "sub_1", items: { data: [{ id: "si_9" }] } }, { id: "sub_1" }];
    await updateSubscription("sub_1", { priceId: "price_new" }, "key-1");
    expect(calls[0]).toMatchObject({ method: "GET" });
    expect(calls[0].url).toContain("/v1/subscriptions/sub_1?expand");
    expect(calls[1]).toMatchObject({ method: "POST", url: "https://api.stripe.com/v1/subscriptions/sub_1" });
    expect(decoded(calls[1].body)).toEqual({ "items[0][id]": "si_9", "items[0][price]": "price_new", proration_behavior: "create_prorations" });
    expect(calls[1].headers["Idempotency-Key"]).toBe("key-1");
  });

  it("seats, cancel at period end, resume and a coupon", () => {
    expect(subscriptionUpdateBody("si_9", { quantity: 0 })).toEqual({ items: [{ id: "si_9", price: undefined, quantity: 1 }], proration_behavior: "create_prorations" });
    expect(subscriptionUpdateBody(null, { cancelAtPeriodEnd: true })).toEqual({ cancel_at_period_end: true });
    expect(subscriptionUpdateBody(null, { cancelAtPeriodEnd: false })).toEqual({ cancel_at_period_end: false });
    expect(subscriptionUpdateBody(null, { couponId: "co_1" })).toEqual({ discounts: [{ coupon: "co_1" }] });
    expect(() => subscriptionUpdateBody(null, { quantity: 3 })).toThrow(/no item/);
  });

  it("a coupon added with keepDiscounts keeps the subscription's standing discounts", async () => {
    replies = [{ id: "sub_1", discounts: ["di_standing", { id: "di_expanded" }] }, { id: "sub_1" }];
    await updateSubscription("sub_1", { couponId: "co_new", keepDiscounts: true }, "key-d");
    expect(calls[0]).toMatchObject({ method: "GET" });
    expect(decoded(calls[1].body)).toEqual({
      "discounts[0][discount]": "di_standing",
      "discounts[1][discount]": "di_expanded",
      "discounts[2][coupon]": "co_new",
    });
  });

  it("cancel at period end doesn't read the subscription first, and sends false as false", async () => {
    await updateSubscription("sub_1", { cancelAtPeriodEnd: false }, "key-2");
    expect(calls).toHaveLength(1);
    expect(decoded(calls[0].body)).toEqual({ cancel_at_period_end: "false" });
  });

  it("cancel now is a DELETE with its key", async () => {
    await cancelSubscriptionNow("sub_1", "key-3");
    expect(calls[0]).toMatchObject({ method: "DELETE", url: "https://api.stripe.com/v1/subscriptions/sub_1" });
    expect(calls[0].headers["Idempotency-Key"]).toBe("key-3");
  });

  it("reads a subscription with its card", async () => {
    await retrieveSubscription("sub_1");
    expect(decodeURIComponent(calls[0].url)).toContain("expand[0]=default_payment_method");
  });
});

describe("money", () => {
  it("a refund: charge, amount, reason, metadata and its key", async () => {
    await createRefund({ chargeId: "ch_1", amount: 1250, reason: "duplicate", metadata: { note: "Twice", byUserId: "u1" } }, "key-r");
    expect(calls[0]).toMatchObject({ method: "POST", url: "https://api.stripe.com/v1/refunds" });
    expect(decoded(calls[0].body)).toEqual({ charge: "ch_1", amount: "1250", reason: "duplicate", "metadata[note]": "Twice", "metadata[byUserId]": "u1" });
    expect(calls[0].headers["Idempotency-Key"]).toBe("key-r");
  });

  it("a refund with no reason sends none", async () => {
    await createRefund({ chargeId: "ch_1", amount: 100 }, "key-r2");
    expect(decoded(calls[0].body)).toEqual({ charge: "ch_1", amount: "100" });
  });

  it("retry and resend an invoice", async () => {
    await payInvoice("in_1", "key-p");
    await sendInvoice("in_1", "key-s");
    expect(calls.map((c) => [c.method, c.url, c.headers["Idempotency-Key"]])).toEqual([
      ["POST", "https://api.stripe.com/v1/invoices/in_1/pay", "key-p"],
      ["POST", "https://api.stripe.com/v1/invoices/in_1/send", "key-s"],
    ]);
  });
});

describe("coupons", () => {
  it("percent off: no amount or currency; repeating carries its months", () => {
    expect(couponBody({ name: "Launch", percentOff: 20, amountOff: 500, currency: "gbp", duration: "repeating", durationInMonths: 3 })).toEqual({
      name: "Launch",
      percent_off: 20,
      amount_off: undefined,
      currency: undefined,
      duration: "repeating",
      duration_in_months: 3,
      max_redemptions: undefined,
      redeem_by: undefined,
    });
  });

  it("amount off with a currency, a limit and an expiry; months only when repeating", async () => {
    await createCoupon({ name: "Tenner", amountOff: 1000, currency: "gbp", duration: "once", durationInMonths: 6, maxRedemptions: 50, redeemBy: 1800000000 }, "key-c");
    expect(decoded(calls[0].body)).toEqual({ name: "Tenner", amount_off: "1000", currency: "gbp", duration: "once", max_redemptions: "50", redeem_by: "1800000000" });
    expect(calls[0].headers["Idempotency-Key"]).toBe("key-c");
  });

  it("a promotion code, and switching one off", async () => {
    await createPromotionCode({ couponId: "co_1", code: "LAUNCH20", maxRedemptions: 10 }, "key-pc");
    await deactivatePromotionCode("promo_1", "key-off");
    expect(decoded(calls[0].body)).toEqual({ coupon: "co_1", code: "LAUNCH20", max_redemptions: "10" });
    expect(calls[1].url).toBe("https://api.stripe.com/v1/promotion_codes/promo_1");
    expect(decoded(calls[1].body)).toEqual({ active: "false" });
  });
});

describe("listing for a sync", () => {
  it("pages with starting_after until has_more is false, and asks for refunds", async () => {
    replies = [
      { data: [{ id: "ch_a" }, { id: "ch_b" }], has_more: true },
      { data: [{ id: "ch_c" }], has_more: false },
    ];
    const all = await listCustomerCharges("cus_1");
    expect(all.map((c) => c.id)).toEqual(["ch_a", "ch_b", "ch_c"]);
    const second = decodeURIComponent(calls[1].url);
    expect(second).toContain("customer=cus_1");
    expect(second).toContain("starting_after=ch_b");
    expect(second).toContain("expand[0]=data.refunds");
    expect(decodeURIComponent(calls[0].url)).not.toContain("starting_after");
  });

  it("refuses without a key, and says Stripe's own message on an error", async () => {
    delete process.env.STRIPE_SECRET_KEY;
    await expect(payInvoice("in_1", "k")).rejects.toThrow(/isn't set up/);
    process.env.STRIPE_SECRET_KEY = "sk_test_fake";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "No such charge" } }), { status: 404 })));
    await expect(createRefund({ chargeId: "ch_x", amount: 1 }, "k")).rejects.toThrow("No such charge");
  });
});
