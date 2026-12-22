import { describe, expect, it } from "vitest";
import { CheckoutInputError, checkoutSeats, planPriceText, signupRouteFor, sortPublicPlans } from "@/lib/pricing-rules";

/** Buying Foundry, pure (§422): how a price reads, which way a sign-up goes, and seat checks. */

describe("planPriceText", () => {
  it("reads the monthly price per person or flat, without pence that are always zero", () => {
    expect(planPriceText({ priceModel: "PER_SEAT", priceMonthly: 1200, currency: "gbp", displayPrice: null })).toEqual({ headline: "£12", unit: "per person a month" });
    expect(planPriceText({ priceModel: "FLAT", priceMonthly: 9950, currency: "gbp", displayPrice: null })).toEqual({ headline: "£99.50", unit: "a month" });
  });
  it("lets a written price take over, and has nothing to say with no price", () => {
    expect(planPriceText({ priceModel: "FLAT", priceMonthly: 9900, currency: "gbp", displayPrice: " From £99 " })).toEqual({ headline: "From £99", unit: null });
    expect(planPriceText({ priceModel: "FLAT", priceMonthly: null, currency: "gbp", displayPrice: null })).toBeNull();
  });
});

describe("signupRouteFor", () => {
  const card = { requiresCard: true, stripePriceId: "price_1", archivedAt: null };
  it("goes through Checkout only for a card plan with a price while billing is on", () => {
    expect(signupRouteFor(card, true)).toBe("checkout");
  });
  it("is the no-card trial otherwise", () => {
    expect(signupRouteFor(card, false)).toBe("trial");
    expect(signupRouteFor({ ...card, requiresCard: false }, true)).toBe("trial");
    expect(signupRouteFor({ ...card, stripePriceId: null }, true)).toBe("trial");
    expect(signupRouteFor({ ...card, archivedAt: new Date() }, true)).toBe("trial");
    expect(signupRouteFor(null, true)).toBe("trial");
  });
});

describe("checkoutSeats", () => {
  it("is always one on a flat plan", () => {
    expect(checkoutSeats(40, { priceModel: "FLAT", seatLimit: 5 })).toBe(1);
  });
  it("takes the seats asked for on a per-person plan, within its limit", () => {
    expect(checkoutSeats(undefined, { priceModel: "PER_SEAT", seatLimit: null })).toBe(1);
    expect(checkoutSeats(7, { priceModel: "PER_SEAT", seatLimit: 10 })).toBe(7);
    for (const n of [0, 1.5, 501]) expect(() => checkoutSeats(n, { priceModel: "PER_SEAT", seatLimit: null })).toThrow(CheckoutInputError);
    expect(() => checkoutSeats(11, { priceModel: "PER_SEAT", seatLimit: 10 })).toThrow(/up to 10 seats/);
  });
});

it("sortPublicPlans orders by sortOrder, then name", () => {
  const plans = [
    { name: "Studio", sortOrder: 1 },
    { name: "Team", sortOrder: 0 },
    { name: "Agency", sortOrder: 1 },
  ];
  expect(sortPublicPlans(plans).map((p) => p.name)).toEqual(["Team", "Agency", "Studio"]);
});
