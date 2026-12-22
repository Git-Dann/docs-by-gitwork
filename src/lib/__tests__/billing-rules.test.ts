import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BillingInputError,
  PAST_DUE_GRACE_DAYS,
  billableSeats,
  billingAccess,
  isBlockedWrite,
  overSeatLimit,
  planPlanInput,
  readOnlyMessage,
  showsBilling,
  statusFromSubscription,
  trialEndFrom,
} from "@/lib/billing-rules";
import { PlatformConflictError, PlatformInputError, planWorkspaceBillingUpdate } from "@/lib/platform-rules";

const DAY = 86_400_000;
const NOW = new Date("2026-12-10T12:00:00Z");
const at = (offsetDays: number) => new Date(NOW.getTime() + offsetDays * DAY);

describe("every existing workspace is complimentary", () => {
  it("the column defaults to COMPLIMENTARY, so Gitwork and every workspace made before billing never see it", () => {
    const schema = readFileSync(join(process.cwd(), "prisma", "schema.prisma"), "utf8");
    const model = /model Workspace \{[\s\S]*?\n\}/.exec(schema)?.[0] ?? "";
    expect(model).toMatch(/\bbillingStatus\s+WorkspaceBillingStatus\s+@default\(COMPLIMENTARY\)/);
  });
});

describe("billingAccess (§272)", () => {
  it("a complimentary workspace always has full access and no banner, whatever else it carries", () => {
    for (const extra of [{}, { trialEndsAt: at(-100) }, { pastDueSince: at(-100) }]) {
      const a = billingAccess({ status: "COMPLIMENTARY", trialEndsAt: null, pastDueSince: null, ...extra }, NOW);
      expect(a).toEqual({ access: "full", reason: "complimentary", daysLeft: null, banner: null, urgent: false });
    }
  });

  it("an unknown or missing status is treated as complimentary, never read-only", () => {
    expect(billingAccess({ status: "", trialEndsAt: null, pastDueSince: null }, NOW).access).toBe("full");
    expect(billingAccess({ status: "SOMETHING_NEW", trialEndsAt: at(-1), pastDueSince: null }, NOW).access).toBe("full");
  });

  it("active is full with no banner", () => {
    expect(billingAccess({ status: "ACTIVE", trialEndsAt: at(-30), pastDueSince: null }, NOW)).toMatchObject({ access: "full", banner: null });
  });

  it("a running trial is full; the banner shows only in its last five days", () => {
    expect(billingAccess({ status: "TRIALING", trialEndsAt: at(10), pastDueSince: null }, NOW)).toMatchObject({ access: "full", daysLeft: 10, banner: null });
    const near = billingAccess({ status: "TRIALING", trialEndsAt: at(5), pastDueSince: null }, NOW);
    expect(near.access).toBe("full");
    expect(near.banner).toContain("5 days");
    expect(billingAccess({ status: "TRIALING", trialEndsAt: at(0.2), pastDueSince: null }, NOW).banner).toContain("today");
  });

  it("a trial with no end date is running, so a half-made row never locks anyone out", () => {
    expect(billingAccess({ status: "TRIALING", trialEndsAt: null, pastDueSince: null }, NOW).access).toBe("full");
  });

  it("a lapsed trial is read-only, from the exact moment it ends", () => {
    expect(billingAccess({ status: "TRIALING", trialEndsAt: NOW, pastDueSince: null }, NOW)).toMatchObject({ access: "read_only", reason: "trial_ended", urgent: true });
    expect(billingAccess({ status: "TRIALING", trialEndsAt: new Date(NOW.getTime() + 1), pastDueSince: null }, NOW).access).toBe("full");
  });

  it("past due keeps full access for the grace period, then goes read-only", () => {
    const inGrace = billingAccess({ status: "PAST_DUE", trialEndsAt: null, pastDueSince: at(-(PAST_DUE_GRACE_DAYS - 1)) }, NOW);
    expect(inGrace).toMatchObject({ access: "full", reason: "past_due_grace", daysLeft: 1, urgent: true });
    expect(inGrace.banner).toContain("1 day ");
    expect(billingAccess({ status: "PAST_DUE", trialEndsAt: null, pastDueSince: at(-PAST_DUE_GRACE_DAYS) }, NOW)).toMatchObject({ access: "read_only", reason: "past_due_lapsed" });
  });

  it("cancelled is read-only", () => {
    expect(billingAccess({ status: "CANCELED", trialEndsAt: null, pastDueSince: null }, NOW).access).toBe("read_only");
  });

  it("no banner ever names a price", () => {
    for (const status of ["TRIALING", "PAST_DUE", "CANCELED"]) {
      const a = billingAccess({ status, trialEndsAt: at(-1), pastDueSince: at(-30) }, NOW);
      expect(a.banner ?? "").not.toMatch(/[£$€]\s?\d/);
    }
  });
});

describe("readOnlyMessage", () => {
  const lapsed = billingAccess({ status: "TRIALING", trialEndsAt: at(-1), pastDueSince: null }, NOW);
  it("points the web at Settings → Billing", () => {
    expect(readOnlyMessage(lapsed, false)).toContain("Settings → Billing");
  });
  it("gives the iOS app a plain message with nothing to follow (App Store 3.1.1)", () => {
    const m = readOnlyMessage(lapsed, true);
    expect(m).not.toMatch(/billing|card|pay|http|settings/i);
  });
});

describe("isBlockedWrite", () => {
  it("never blocks a read", () => {
    expect(isBlockedWrite("GET", "/api/tasks")).toBe(false);
    expect(isBlockedWrite("HEAD", "/api/tasks")).toBe(false);
  });
  it("blocks ordinary writes", () => {
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) expect(isBlockedWrite(m, "/api/tasks/t1")).toBe(true);
  });
  it("lets a read-only workspace pay, sign in, change its account and remove people", () => {
    expect(isBlockedWrite("POST", "/api/billing/checkout")).toBe(false);
    expect(isBlockedWrite("POST", "/api/billing/portal")).toBe(false);
    expect(isBlockedWrite("POST", "/api/auth/password")).toBe(false);
    expect(isBlockedWrite("POST", "/api/webhooks/stripe")).toBe(false);
    expect(isBlockedWrite("PATCH", "/api/account")).toBe(false);
    expect(isBlockedWrite("POST", "/api/team/members/m1/archive")).toBe(false);
    expect(isBlockedWrite("DELETE", "/api/team/invites/i1")).toBe(false);
  });
  it("is segment-anchored, so a lookalike path is still blocked", () => {
    expect(isBlockedWrite("POST", "/api/billingx")).toBe(true);
    expect(isBlockedWrite("POST", "/api/accounts")).toBe(true);
    expect(isBlockedWrite("POST", "/api/team/invites")).toBe(true);
  });
});

describe("showsBilling, seats and plans", () => {
  it("billing never shows for complimentary", () => {
    expect(showsBilling("COMPLIMENTARY")).toBe(false);
    expect(showsBilling(null)).toBe(false);
    expect(showsBilling("TRIALING")).toBe(true);
  });
  it("seats: per-seat counts active members (at least one), flat is one", () => {
    expect(billableSeats("PER_SEAT", 7)).toBe(7);
    expect(billableSeats("PER_SEAT", 0)).toBe(1);
    expect(billableSeats("FLAT", 7)).toBe(1);
    expect(overSeatLimit(5, 6)).toBe(true);
    expect(overSeatLimit(null, 600)).toBe(false);
  });
  it("planPlanInput checks every field and keeps modules in catalogue order", () => {
    const cat = ["portal", "docs", "care"];
    expect(planPlanInput({ name: "  Team  plan ", priceModel: "PER_SEAT", stripePriceId: "price_abc123", modules: ["care", "portal", "care"] }, cat)).toEqual({
      name: "Team plan",
      priceModel: "PER_SEAT",
      stripePriceId: "price_abc123",
      seatLimit: null,
      modules: ["portal", "care"],
      trialDays: 14,
      isDefault: false,
      priceMonthly: null,
      currency: "gbp",
      // §422: the pricing-page fields, off and empty unless set.
      public: false,
      description: null,
      features: [],
      displayPrice: null,
      requiresCard: true,
      sortOrder: 0,
      highlight: false,
    });
    const bad = [
      { name: "x", priceModel: "PER_SEAT", modules: ["docs"] },
      { name: "Team", priceModel: "MONTHLY", modules: ["docs"] },
      { name: "Team", priceModel: "FLAT", stripePriceId: "prod_123456", modules: ["docs"] },
      { name: "Team", priceModel: "FLAT", seatLimit: 0, modules: ["docs"] },
      { name: "Team", priceModel: "FLAT", modules: [] },
      { name: "Team", priceModel: "FLAT", modules: ["pulse"] },
      { name: "Team", priceModel: "FLAT", modules: ["docs"], trialDays: 91 },
      { name: "Team", priceModel: "FLAT", modules: ["docs"], priceMonthly: -1 },
      { name: "Team", priceModel: "FLAT", modules: ["docs"], priceMonthly: 12.5 },
      { name: "Team", priceModel: "FLAT", modules: ["docs"], priceMonthly: 1500, currency: "jpy" },
    ];
    for (const input of bad) expect(() => planPlanInput(input, cat)).toThrow(BillingInputError);
  });
  it("planPlanInput keeps a monthly price in pence and its currency, lower case (§421)", () => {
    const checked = planPlanInput({ name: "Team", priceModel: "PER_SEAT", modules: ["docs"], priceMonthly: 1500, currency: "USD" }, ["docs"]);
    expect(checked.priceMonthly).toBe(1500);
    expect(checked.currency).toBe("usd");
  });
  it("trialEndFrom adds whole days", () => {
    expect(trialEndFrom(NOW, 14).getTime()).toBe(NOW.getTime() + 14 * DAY);
  });
  it("maps Stripe's subscription statuses, and leaves incomplete alone", () => {
    expect(statusFromSubscription("active")).toBe("ACTIVE");
    expect(statusFromSubscription("past_due")).toBe("PAST_DUE");
    expect(statusFromSubscription("unpaid")).toBe("PAST_DUE");
    expect(statusFromSubscription("canceled")).toBe("CANCELED");
    expect(statusFromSubscription("incomplete")).toBeNull();
  });
});

describe("planWorkspaceBillingUpdate (Platform console)", () => {
  const ctx = { now: NOW, defaultTrialDays: 14, planExists: (id: string) => id === "plan-1" };
  const biz = { slug: "acme", updatedAt: "2026-12-01T00:00:00.000Z", billingStatus: "COMPLIMENTARY", planId: null, trialEndsAt: null };

  it("refuses Gitwork outright, whatever is asked", () => {
    expect(() => planWorkspaceBillingUpdate({ ...biz, slug: "gitwork" }, { complimentary: false }, ctx)).toThrow(PlatformInputError);
    expect(() => planWorkspaceBillingUpdate({ ...biz, slug: "gitwork" }, { planId: "plan-1" }, ctx)).toThrow("Gitwork is never billed.");
  });

  it("refuses a stale edit", () => {
    expect(() => planWorkspaceBillingUpdate(biz, { complimentary: false, expectedUpdatedAt: "2026-11-01T00:00:00.000Z" }, ctx)).toThrow(PlatformConflictError);
  });

  it("a plan change alone leaves a complimentary business complimentary", () => {
    const r = planWorkspaceBillingUpdate(biz, { planId: "plan-1" }, ctx);
    expect(r.next).toEqual({ billingStatus: "COMPLIMENTARY", planId: "plan-1", trialEndsAt: null });
  });

  it("taking a business off complimentary starts a trial, default length unless a date is given", () => {
    expect(planWorkspaceBillingUpdate(biz, { complimentary: false }, ctx).next).toMatchObject({
      billingStatus: "TRIALING",
      trialEndsAt: new Date(NOW.getTime() + 14 * DAY).toISOString(),
    });
    expect(planWorkspaceBillingUpdate(biz, { complimentary: false, trialEndsAt: "2027-01-31" }, ctx).next.trialEndsAt).toBe("2027-01-31T23:59:59.999Z");
  });

  it("only a trialing business can have its trial end moved", () => {
    expect(() => planWorkspaceBillingUpdate(biz, { trialEndsAt: "2027-01-31" }, ctx)).toThrow(PlatformInputError);
    const trialing = { ...biz, billingStatus: "TRIALING", trialEndsAt: "2026-12-20T00:00:00.000Z" };
    expect(planWorkspaceBillingUpdate(trialing, { trialEndsAt: "2027-01-31" }, ctx).changed).toBe(true);
  });

  it("refuses a plan that doesn't exist", () => {
    expect(() => planWorkspaceBillingUpdate(biz, { planId: "nope" }, ctx)).toThrow(PlatformInputError);
  });
});
