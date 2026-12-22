import { describe, expect, it } from "vitest";
import {
  PaymentsInputError,
  computeMrr,
  csvCell,
  describeCoupon,
  extendedTrialEnd,
  formatByCurrency,
  formatMinor,
  minorToDecimal,
  parseMajor,
  paymentStatusOf,
  planCoupon,
  planRefund,
  refundableAmount,
  toCsv,
} from "@/lib/payments-rules";

/** Platform → Payments' pure rules (§421): money, MRR, refunds, coupons, trials and the CSV. */

const NOW = new Date("2026-12-22T12:00:00Z");

describe("money", () => {
  it("formats minor units in en-GB with the currency, and whole-unit currencies whole", () => {
    expect(formatMinor(123456, "gbp")).toBe("£1,234.56");
    expect(formatMinor(1500, "usd")).toBe("US$15.00");
    expect(formatMinor(500, "jpy")).toBe("JP¥500");
    expect(formatMinor(null, "gbp")).toBe("£0.00");
  });

  it("reads a typed amount as minor units, and refuses anything that isn't one", () => {
    expect(parseMajor("12.5")).toBe(1250);
    expect(parseMajor("£1,200")).toBe(120000);
    expect(parseMajor("0")).toBeNull();
    expect(parseMajor("12.345")).toBeNull();
    expect(parseMajor("ten")).toBeNull();
    expect(minorToDecimal(1250, "gbp")).toBe("12.50");
  });

  it("adds currencies separately, pounds first", () => {
    expect(formatByCurrency({ usd: 1000, gbp: 2000 })).toBe("£20.00 + US$10.00");
    expect(formatByCurrency({})).toBe("£0.00");
  });
});

describe("MRR", () => {
  const plans = [
    { id: "team", priceModel: "PER_SEAT", priceMonthly: 1500, currency: "gbp" },
    { id: "studio", priceModel: "FLAT", priceMonthly: 9900, currency: "gbp" },
    { id: "free", priceModel: "FLAT", priceMonthly: null, currency: "gbp" },
  ];

  it("counts only ACTIVE businesses: per seat × seats, flat once", () => {
    const r = computeMrr(
      [
        { billingStatus: "ACTIVE", planId: "team", billingSeats: 4 },
        { billingStatus: "ACTIVE", planId: "studio", billingSeats: 12 },
        { billingStatus: "TRIALING", planId: "team", billingSeats: 50 },
        { billingStatus: "PAST_DUE", planId: "studio", billingSeats: 1 },
        { billingStatus: "COMPLIMENTARY", planId: "studio", billingSeats: null },
      ],
      plans,
    );
    expect(r.byCurrency).toEqual({ gbp: 4 * 1500 + 9900 });
    expect(r.unpriced).toBe(0);
  });

  it("a per-seat business with no seats recorded counts one; a plan with no price is counted as unpriced", () => {
    const r = computeMrr(
      [
        { billingStatus: "ACTIVE", planId: "team", billingSeats: null },
        { billingStatus: "ACTIVE", planId: "free", billingSeats: 3 },
        { billingStatus: "ACTIVE", planId: null, billingSeats: 3 },
      ],
      plans,
    );
    expect(r.byCurrency).toEqual({ gbp: 1500 });
    expect(r.unpriced).toBe(2);
  });
});

describe("refunds", () => {
  const paid = { amount: 4800, amountRefunded: 1000, status: "partially_refunded", currency: "gbp" };

  it("refunds what is left by default, or a part of it", () => {
    expect(refundableAmount(paid)).toBe(3800);
    expect(planRefund(paid)).toBe(3800);
    expect(planRefund(paid, 500)).toBe(500);
    expect(planRefund(paid, 3800)).toBe(3800);
  });

  it("never more than is left, never nothing, and never on a failed payment", () => {
    expect(() => planRefund(paid, 3801)).toThrow("You can refund at most £38.00 on this payment.");
    expect(() => planRefund(paid, 0)).toThrow(PaymentsInputError);
    expect(() => planRefund({ ...paid, amountRefunded: 4800, status: "refunded" })).toThrow(/nothing left/);
    expect(() => planRefund({ ...paid, amountRefunded: 0, status: "failed" })).toThrow(/nothing left/);
  });

  it("a charge's status: disputed over refunded over part refunded over Stripe's", () => {
    expect(paymentStatusOf({ status: "succeeded", amount: 100, amount_refunded: 0 })).toBe("succeeded");
    expect(paymentStatusOf({ status: "succeeded", amount: 100, amount_refunded: 40 })).toBe("partially_refunded");
    expect(paymentStatusOf({ status: "succeeded", amount: 100, amount_refunded: 100 })).toBe("refunded");
    expect(paymentStatusOf({ status: "succeeded", amount: 100, amount_refunded: 100, disputed: true })).toBe("disputed");
    expect(paymentStatusOf({ status: "failed", amount: 100 })).toBe("failed");
    expect(paymentStatusOf({ status: "requires_action" })).toBe("pending");
  });
});

describe("coupons", () => {
  const base = { name: "Launch offer", code: "launch20", kind: "percent" as const, percentOff: 20, duration: "once" as const };

  it("checks and normalises a good coupon", () => {
    expect(planCoupon(base, NOW)).toMatchObject({ name: "Launch offer", code: "LAUNCH20", percentOff: 20, amountOff: null, currency: null, duration: "once", durationInMonths: null });
    const amount = planCoupon({ ...base, kind: "amount", amountOff: 1000, duration: "repeating", durationInMonths: 3, maxRedemptions: 5, expiresAt: "2027-01-31" }, NOW);
    expect(amount).toMatchObject({ percentOff: null, amountOff: 1000, currency: "gbp", durationInMonths: 3, maxRedemptions: 5 });
    expect(amount.expiresAt?.toISOString()).toBe("2027-01-31T23:59:59.000Z");
    expect(describeCoupon(amount)).toBe("£10.00 off, for 3 months");
  });

  it("refuses a bad name, code, value, length, limit or expiry", () => {
    const bad = [
      { ...base, name: "x" },
      { ...base, code: "no spaces" },
      { ...base, percentOff: 0 },
      { ...base, percentOff: 101 },
      { ...base, kind: "amount" as const, amountOff: 10.5 },
      { ...base, duration: "repeating" as const, durationInMonths: 0 },
      { ...base, maxRedemptions: 0 },
      { ...base, expiresAt: "2026-12-01" },
      { ...base, expiresAt: "soon" },
    ];
    for (const d of bad) expect(() => planCoupon(d, NOW), JSON.stringify(d)).toThrow(PaymentsInputError);
  });
});

describe("trial extension", () => {
  it("adds to the later of now and the current end", () => {
    expect(extendedTrialEnd("2026-12-25T00:00:00Z", 7, NOW).toISOString()).toBe("2027-01-01T00:00:00.000Z");
    // An already-lapsed trial is extended from today, not from its old end.
    expect(extendedTrialEnd("2026-12-01T00:00:00Z", 7, NOW).toISOString()).toBe("2026-12-29T12:00:00.000Z");
    expect(() => extendedTrialEnd(null, 0, NOW)).toThrow(PaymentsInputError);
    expect(() => extendedTrialEnd(null, 91, NOW)).toThrow(PaymentsInputError);
  });
});

describe("CSV", () => {
  it("quotes what needs quoting and stops a spreadsheet running a formula", () => {
    expect(csvCell('Acme, "Ltd"')).toBe('"Acme, ""Ltd"""');
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvCell("-12.50")).toBe("-12.50");
    expect(csvCell("@evil")).toBe("'@evil");
    expect(csvCell(null)).toBe("");
    expect(toCsv(["a", "b"], [[1, "x"]])).toBe("a,b\r\n1,x\r\n");
  });
});
