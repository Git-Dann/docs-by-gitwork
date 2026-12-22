/**
 * Billing rules, pure (CLAUDE.md §272, docs/setup/stripe.md). The server, the banner, the
 * Platform console and the demo all read access from here, so they can never disagree.
 *
 * The hard rule: a COMPLIMENTARY workspace (Gitwork, and every workspace that existed before
 * billing) always has full access and never sees a billing prompt. Nothing here reads the
 * workspace's slug: complimentary is the column's default, so it is true of them already.
 */

export const BILLING_STATUSES = ["COMPLIMENTARY", "TRIALING", "ACTIVE", "PAST_DUE", "CANCELED", "LICENSED"] as const;
export type BillingStatus = (typeof BILLING_STATUSES)[number];

export const PLAN_PRICE_MODELS = ["PER_SEAT", "FLAT"] as const;
export type PlanPriceModel = (typeof PLAN_PRICE_MODELS)[number];

/** How long a business keeps full access after a payment fails. */
export const PAST_DUE_GRACE_DAYS = 7;
/** The trial banner shows for the last this-many days. */
export const TRIAL_BANNER_DAYS = 5;
export const DEFAULT_TRIAL_DAYS = 14;
export const MAX_TRIAL_DAYS = 90;
/** How long a lapsed licence keeps full access, with a banner, before read-only (§422). */
export const LICENCE_GRACE_DAYS = 14;
/** The licence banner shows for the last this-many days before it ends (§422). */
export const LICENCE_BANNER_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface BillingState {
  status: BillingStatus | string;
  trialEndsAt: Date | string | null | undefined;
  pastDueSince: Date | string | null | undefined;
  /** LICENSED only (§422): when the licence runs out. Null or absent: for good. */
  licensedUntil?: Date | string | null;
}

export type BillingReason =
  | "complimentary"
  | "active"
  | "trialing"
  | "trial_ended"
  | "past_due_grace"
  | "past_due_lapsed"
  | "canceled"
  | "licensed"
  | "licence_grace"
  | "licence_ended";

export interface BillingAccess {
  access: "full" | "read_only";
  reason: BillingReason;
  /** Whole days left in the trial or grace period (rounded up), when one applies. */
  daysLeft: number | null;
  /** One line for the app banner, or null when nothing should show. Never mentions a price. */
  banner: string | null;
  /** The banner reads as a warning (read-only, past due) rather than a notice. */
  urgent: boolean;
}

function time(v: Date | string | null | undefined): number | null {
  if (!v) return null;
  const t = v instanceof Date ? v.getTime() : Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

function daysUntil(end: number, now: number): number {
  return Math.max(0, Math.ceil((end - now) / DAY_MS));
}

/**
 * Whether a workspace may write, and what its banner says.
 *
 * - COMPLIMENTARY and ACTIVE: full, no banner.
 * - TRIALING: full until `trialEndsAt` (exclusive), then read-only. A trial with no end
 *   date is treated as running, so a half-made row never locks anyone out.
 * - PAST_DUE: full for PAST_DUE_GRACE_DAYS after `pastDueSince`, then read-only.
 * - CANCELED: read-only.
 * - LICENSED (§422): full until `licensedUntil` (for good when null), then full for
 *   LICENCE_GRACE_DAYS more with an urgent banner, then read-only.
 * - Anything unknown: full. Refusing writes is the one outcome that must be deliberate.
 */
export function billingAccess(state: BillingState, now: Date = new Date()): BillingAccess {
  const nowMs = now.getTime();
  switch (state.status) {
    case "TRIALING": {
      const end = time(state.trialEndsAt);
      if (end === null || nowMs < end) {
        const daysLeft = end === null ? null : daysUntil(end, nowMs);
        const show = daysLeft !== null && daysLeft <= TRIAL_BANNER_DAYS;
        return {
          access: "full",
          reason: "trialing",
          daysLeft,
          banner: show
            ? daysLeft <= 1
              ? "Your free trial ends today. Add a card to keep working."
              : `Your free trial ends in ${daysLeft} days. Add a card to keep working.`
            : null,
          urgent: false,
        };
      }
      return {
        access: "read_only",
        reason: "trial_ended",
        daysLeft: 0,
        banner: "Your free trial has ended, so this workspace is read-only. Add a card to carry on.",
        urgent: true,
      };
    }
    case "PAST_DUE": {
      const since = time(state.pastDueSince) ?? nowMs;
      const graceEnd = since + PAST_DUE_GRACE_DAYS * DAY_MS;
      if (nowMs < graceEnd) {
        const daysLeft = daysUntil(graceEnd, nowMs);
        return {
          access: "full",
          reason: "past_due_grace",
          daysLeft,
          banner: `Your last payment didn't go through. Update your card within ${daysLeft} ${daysLeft === 1 ? "day" : "days"} to avoid read-only mode.`,
          urgent: true,
        };
      }
      return {
        access: "read_only",
        reason: "past_due_lapsed",
        daysLeft: 0,
        banner: "Your payment is overdue, so this workspace is read-only. Update your card to carry on.",
        urgent: true,
      };
    }
    case "CANCELED":
      return {
        access: "read_only",
        reason: "canceled",
        daysLeft: null,
        banner: "Your subscription has ended, so this workspace is read-only. Add a card to start again.",
        urgent: true,
      };
    case "LICENSED": {
      const until = time(state.licensedUntil);
      if (until === null) return { access: "full", reason: "licensed", daysLeft: null, banner: null, urgent: false };
      if (nowMs < until) {
        const daysLeft = daysUntil(until, nowMs);
        return {
          access: "full",
          reason: "licensed",
          daysLeft,
          banner:
            daysLeft <= LICENCE_BANNER_DAYS
              ? `Your licence ends in ${daysLeft} ${daysLeft === 1 ? "day" : "days"}. Enter a new licence code or choose a plan to keep working.`
              : null,
          urgent: false,
        };
      }
      const graceEnd = until + LICENCE_GRACE_DAYS * DAY_MS;
      if (nowMs < graceEnd) {
        const daysLeft = daysUntil(graceEnd, nowMs);
        return {
          access: "full",
          reason: "licence_grace",
          daysLeft,
          banner: `Your licence has ended. Enter a new licence code or choose a plan within ${daysLeft} ${daysLeft === 1 ? "day" : "days"} to avoid read-only mode.`,
          urgent: true,
        };
      }
      return {
        access: "read_only",
        reason: "licence_ended",
        daysLeft: 0,
        banner: "Your licence has ended, so this workspace is read-only. Enter a new licence code or choose a plan to carry on.",
        urgent: true,
      };
    }
    case "ACTIVE":
      return { access: "full", reason: "active", daysLeft: null, banner: null, urgent: false };
    default:
      return { access: "full", reason: "complimentary", daysLeft: null, banner: null, urgent: false };
  }
}

/** The plain refusal a read-only workspace's writes get. `forApp` drops every billing link (App Store 3.1.1). */
export function readOnlyMessage(access: BillingAccess, forApp: boolean): string {
  if (forApp) return "This workspace is read-only at the moment. Ask the business owner.";
  if (access.reason === "trial_ended") {
    return "This workspace is read-only because its free trial has ended. An owner can add a card in Settings → Billing.";
  }
  if (access.reason === "licence_ended") {
    return "This workspace is read-only because its licence has ended. An owner can enter a new licence code or choose a plan in Settings → Billing.";
  }
  if (access.reason === "canceled") {
    return "This workspace is read-only because its subscription has ended. An owner can restart it in Settings → Billing.";
  }
  return "This workspace is read-only because a payment is overdue. An owner can update the card in Settings → Billing.";
}

/**
 * API paths a read-only workspace may still write to: what it needs to pay, sign in and
 * out, change its own account, and take people out of the team. Segment-anchored like the
 * middleware's public list, so "/api/billing" never matches "/api/billingx".
 */
export const READ_ONLY_ALLOWED_WRITE_PREFIXES = [
  "/api/billing",
  "/api/auth",
  "/api/webhooks",
  "/api/account",
  // §420: asking Foundry for help, giving support access, and asking for the business to be
  // deleted are exactly what a business that has stopped paying may need to do.
  "/api/help",
  "/api/workspace/deletion",
] as const;

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Pure: does this request count as a write a read-only workspace must be refused? */
export function isBlockedWrite(method: string, pathname: string): boolean {
  const m = method.toUpperCase();
  if (!WRITE_METHODS.has(m)) return false;
  if (!pathname.startsWith("/api/")) return false;
  if (READ_ONLY_ALLOWED_WRITE_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + "/"))) return false;
  // Taking someone out of the team (and so out of a per-seat bill) always works:
  // archiving a member, removing one, and withdrawing an invite.
  if (/^\/api\/team\/members\/[^/]+\/archive$/.test(pathname)) return false;
  if (m === "DELETE" && pathname.startsWith("/api/team/")) return false;
  return true;
}

/** Whether Settings → Billing and the banner apply to this workspace at all. Never for complimentary. */
export function showsBilling(status: BillingStatus | string | null | undefined): boolean {
  return !!status && status !== "COMPLIMENTARY";
}

// ─── Seats ───────────────────────────────────────────────────────────────────

/** Seats a business is charged for: its active members on a per-seat plan, one on a flat plan. */
export function billableSeats(priceModel: PlanPriceModel | string | null | undefined, activeMembers: number): number {
  if (priceModel !== "PER_SEAT") return 1;
  return Math.max(1, Math.floor(activeMembers));
}

/**
 * Pure (§422): the seat limit that applies. A LICENSED business with seats on its licence is held
 * to those; everyone else to their plan's. Null: no limit.
 */
export function effectiveSeatLimit(
  status: BillingStatus | string | null | undefined,
  licenceSeats: number | null | undefined,
  planSeatLimit: number | null | undefined,
): number | null {
  if (status === "LICENSED" && typeof licenceSeats === "number") return licenceSeats;
  return typeof planSeatLimit === "number" ? planSeatLimit : null;
}

/** A seat limit is exceeded when there are more active members than it allows. Null means no limit. */
export function overSeatLimit(seatLimit: number | null | undefined, activeMembers: number): boolean {
  return typeof seatLimit === "number" && activeMembers > seatLimit;
}

/**
 * Pure (§368): the refusal when `adding` more active members would take a business past its
 * plan's seat limit, or null when they fit. `activeMembers` is counted exactly as Settings →
 * Billing counts it (every active member, guests included), so the figure shown and the figure
 * enforced can't disagree. Null limit: no limit.
 */
export function seatLimitRefusal(seatLimit: number | null | undefined, activeMembers: number, adding = 1): string | null {
  if (typeof seatLimit !== "number") return null;
  if (activeMembers + adding <= seatLimit) return null;
  const seats = `${seatLimit} ${seatLimit === 1 ? "seat" : "seats"}`;
  return activeMembers >= seatLimit
    ? `Your plan has ${seats} and all of them are in use. Archive someone first, or ask Foundry support for more seats.`
    : `Your plan has ${seats}, and this would go past it. Archive someone first, or ask Foundry support for more seats.`;
}

// ─── Plans ───────────────────────────────────────────────────────────────────

export class BillingInputError extends Error {
  status = 400;
}

export interface PlanInput {
  name: string;
  priceModel: PlanPriceModel | string;
  stripePriceId?: string | null;
  seatLimit?: number | null;
  modules: string[];
  trialDays?: number;
  isDefault?: boolean;
  /** Monthly price in minor units, for Platform → Payments' MRR (§421). Null: not set. */
  priceMonthly?: number | null;
  currency?: string | null;
  /** /pricing and the in-app plan picker (§422). */
  public?: boolean;
  description?: string | null;
  features?: string[];
  displayPrice?: string | null;
  requiresCard?: boolean;
  sortOrder?: number;
  highlight?: boolean;
}

/** Currencies a plan's monthly price can be in. */
export const PLAN_CURRENCIES = ["gbp", "usd", "eur"] as const;

export interface CheckedPlan {
  name: string;
  priceModel: PlanPriceModel;
  stripePriceId: string | null;
  seatLimit: number | null;
  modules: string[];
  trialDays: number;
  isDefault: boolean;
  priceMonthly: number | null;
  currency: string;
  public: boolean;
  description: string | null;
  features: string[];
  displayPrice: string | null;
  requiresCard: boolean;
  sortOrder: number;
  highlight: boolean;
}

export const PLAN_FEATURES_MAX = 12;
export const PLAN_FEATURE_MAX_LENGTH = 120;
export const PLAN_DESCRIPTION_MAX_LENGTH = 300;
export const PLAN_DISPLAY_PRICE_MAX_LENGTH = 60;

/**
 * Pure: a checked plan, or a BillingInputError naming what to fix. Modules are kept in the
 * catalogue's order and de-duplicated, so the same choice always stores the same value.
 */
export function planPlanInput(input: PlanInput, moduleCatalogue: readonly string[]): CheckedPlan {
  const name = (input.name ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 60) throw new BillingInputError("Give the plan a name of 2 to 60 characters.");
  if (!(PLAN_PRICE_MODELS as readonly string[]).includes(input.priceModel)) {
    throw new BillingInputError("Choose Per seat or Flat.");
  }
  const priceId = (input.stripePriceId ?? "").trim() || null;
  if (priceId && !/^price_[A-Za-z0-9]{6,}$/.test(priceId)) {
    throw new BillingInputError("A Stripe price ID starts with price_ (copy it from the price in Stripe).");
  }
  const seatLimit = input.seatLimit ?? null;
  if (seatLimit !== null && (!Number.isInteger(seatLimit) || seatLimit < 1 || seatLimit > 10_000)) {
    throw new BillingInputError("The seat limit is a whole number from 1, or blank for none.");
  }
  const unknown = (input.modules ?? []).filter((id) => !moduleCatalogue.includes(id));
  if (unknown.length) throw new BillingInputError(`Unknown module: ${unknown.join(", ")}`);
  const modules = moduleCatalogue.filter((id) => input.modules.includes(id));
  if (modules.length === 0) throw new BillingInputError("Tick at least one module.");
  const trialDays = input.trialDays ?? DEFAULT_TRIAL_DAYS;
  if (!Number.isInteger(trialDays) || trialDays < 0 || trialDays > MAX_TRIAL_DAYS) {
    throw new BillingInputError(`The trial is 0 to ${MAX_TRIAL_DAYS} days.`);
  }
  const priceMonthly = input.priceMonthly ?? null;
  if (priceMonthly !== null && (!Number.isInteger(priceMonthly) || priceMonthly < 0 || priceMonthly > 100_000_000)) {
    throw new BillingInputError("The monthly price is an amount from 0, or blank for none.");
  }
  const currency = (input.currency || "gbp").toLowerCase();
  if (!(PLAN_CURRENCIES as readonly string[]).includes(currency)) throw new BillingInputError("Choose GBP, USD or EUR.");
  const description = (input.description ?? "").trim().replace(/\s+/g, " ") || null;
  if (description && description.length > PLAN_DESCRIPTION_MAX_LENGTH) {
    throw new BillingInputError(`Keep the description under ${PLAN_DESCRIPTION_MAX_LENGTH} characters.`);
  }
  const features = (input.features ?? []).map((f) => f.trim().replace(/\s+/g, " ")).filter(Boolean);
  if (features.length > PLAN_FEATURES_MAX) throw new BillingInputError(`List at most ${PLAN_FEATURES_MAX} features.`);
  if (features.some((f) => f.length > PLAN_FEATURE_MAX_LENGTH)) {
    throw new BillingInputError(`Keep each feature under ${PLAN_FEATURE_MAX_LENGTH} characters.`);
  }
  const displayPrice = (input.displayPrice ?? "").trim().replace(/\s+/g, " ") || null;
  if (displayPrice && displayPrice.length > PLAN_DISPLAY_PRICE_MAX_LENGTH) {
    throw new BillingInputError(`Keep the price text under ${PLAN_DISPLAY_PRICE_MAX_LENGTH} characters.`);
  }
  const sortOrder = input.sortOrder ?? 0;
  if (!Number.isInteger(sortOrder) || sortOrder < -1000 || sortOrder > 1000) throw new BillingInputError("The order is a whole number from -1000 to 1000.");
  return {
    name,
    priceModel: input.priceModel as PlanPriceModel,
    stripePriceId: priceId,
    seatLimit,
    modules,
    trialDays,
    isDefault: !!input.isDefault,
    priceMonthly,
    currency,
    public: !!input.public,
    description,
    features,
    displayPrice,
    requiresCard: input.requiresCard ?? true,
    sortOrder,
    highlight: !!input.highlight,
  };
}

/** When a trial that starts now ends. */
export function trialEndFrom(now: Date, trialDays: number): Date {
  return new Date(now.getTime() + Math.max(0, trialDays) * DAY_MS);
}

// ─── Stripe → our status ─────────────────────────────────────────────────────

/**
 * Pure: what a Stripe subscription status means for us. `incomplete` (the first payment is
 * still being taken) changes nothing, so a business mid-checkout keeps its trial.
 */
export function statusFromSubscription(stripeStatus: string): BillingStatus | null {
  switch (stripeStatus) {
    case "active":
    case "trialing":
      return "ACTIVE";
    case "past_due":
    case "unpaid":
      return "PAST_DUE";
    case "canceled":
    case "incomplete_expired":
      return "CANCELED";
    default:
      return null;
  }
}
