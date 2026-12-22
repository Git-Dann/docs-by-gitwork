/**
 * Buying Foundry, pure (CLAUDE.md §422): what /pricing and Settings → Billing's plan picker show
 * for a plan, which sign-up route a plan takes, and the checks on a checkout sign-up. The server
 * and both pages read these, so a price can't read one way on /pricing and another in the app.
 */

import { formatMinor } from "@/lib/payments-rules";

export interface PricedPlan {
  priceModel: "PER_SEAT" | "FLAT" | string;
  priceMonthly: number | null;
  currency: string;
  displayPrice: string | null;
}

/** Pure: a plan's price as a headline and its unit, or null when no price is set. */
export function planPriceText(plan: PricedPlan): { headline: string; unit: string | null } | null {
  if (plan.displayPrice?.trim()) return { headline: plan.displayPrice.trim(), unit: null };
  if (plan.priceMonthly === null || plan.priceMonthly === undefined) return null;
  // "£12" rather than "£12.00": a price list reads cleaner without pence that are always zero.
  const headline = formatMinor(plan.priceMonthly, plan.currency).replace(/\.00$/, "");
  return { headline, unit: plan.priceModel === "PER_SEAT" ? "per person a month" : "a month" };
}

/** The line under every buy button: California's auto-renewal law wants it next to the button. */
export const AUTO_RENEW_NOTE = "Renews monthly until cancelled. Cancel any time in Settings → Billing.";

/** The sign-up routes a plan can take. */
export type SignupRoute = "checkout" | "trial";

/**
 * Pure: how a sign-up for this plan goes. Card first (Stripe Checkout) when the plan asks for a
 * card, has a Stripe price and billing is on; otherwise the no-card trial of §272.
 */
export function signupRouteFor(
  plan: { requiresCard: boolean; stripePriceId: string | null; archivedAt?: Date | string | null } | null,
  billingOn: boolean,
): SignupRoute {
  if (!plan || plan.archivedAt || !billingOn) return "trial";
  return plan.requiresCard && plan.stripePriceId ? "checkout" : "trial";
}

export const MAX_CHECKOUT_SEATS = 500;

export class CheckoutInputError extends Error {
  status = 400;
}

/** Pure: the seats a buyer asked for, checked against the plan. Flat plans are always one. */
export function checkoutSeats(requested: number | null | undefined, plan: { priceModel: string; seatLimit: number | null }): number {
  if (plan.priceModel !== "PER_SEAT") return 1;
  const seats = requested ?? 1;
  if (!Number.isInteger(seats) || seats < 1 || seats > MAX_CHECKOUT_SEATS) {
    throw new CheckoutInputError(`Choose 1 to ${MAX_CHECKOUT_SEATS} seats.`);
  }
  if (typeof plan.seatLimit === "number" && seats > plan.seatLimit) {
    throw new CheckoutInputError(`This plan has up to ${plan.seatLimit} ${plan.seatLimit === 1 ? "seat" : "seats"}.`);
  }
  return seats;
}

/** Plans in the order /pricing shows them: sortOrder, then name. */
export function sortPublicPlans<T extends { sortOrder: number; name: string }>(plans: T[]): T[] {
  return [...plans].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

/** Where /pricing and Settings → Billing send someone with no plan to buy, or a question. */
export const SALES_EMAIL = "hello@gitwork.co.uk";

/** /pricing's questions. Plain, and nothing promised that the product doesn't do. */
export const PRICING_FAQ: { q: string; a: string }[] = [
  {
    q: "How am I billed?",
    a: "Monthly, by card, through Stripe. A per-person plan charges for each active member of your team. When someone joins or leaves, the next bill changes to match, pro rata.",
  },
  {
    q: "Can I cancel?",
    a: "Yes, any time, online, in Settings → Billing. Your plan runs to the end of the month you've paid for and then stops. You don't need to call or email anyone.",
  },
  {
    q: "Is VAT included?",
    a: "Prices are shown without VAT. Where VAT applies, it's added at checkout and shown on your invoice.",
  },
  {
    q: "What happens to my data if I leave?",
    a: "It's yours. Ask for an export of everything your business holds in Foundry at any time. If you ask us to delete your business, you get a link to download it all first.",
  },
  {
    q: "I have a licence code",
    a: "Enter it when you sign up, or in Settings → Billing if you already use Foundry. No card is needed.",
  },
];
