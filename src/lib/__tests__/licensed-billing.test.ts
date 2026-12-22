import { describe, expect, it } from "vitest";
import { LICENCE_GRACE_DAYS, billingAccess, effectiveSeatLimit, readOnlyMessage } from "@/lib/billing-rules";
import { workspaceUsability } from "@/lib/workspace-gate";

/**
 * A LICENSED business (§422): full access until its licence ends (for good with no date), a
 * banner for the last 14 days, 14 days' grace with an urgent banner, then read-only. Enforced
 * even while Stripe is off, because a licence doesn't need Stripe. Gitwork is never refused.
 */

const DAY = 86_400_000;
const NOW = new Date("2026-12-22T12:00:00Z");
const at = (days: number) => new Date(NOW.getTime() + days * DAY);
const licensed = (until: Date | null) => ({ status: "LICENSED" as const, trialEndsAt: null, pastDueSince: null, licensedUntil: until });

describe("billingAccess for a licence", () => {
  it("is full with no banner when it never ends", () => {
    expect(billingAccess(licensed(null), NOW)).toEqual({ access: "full", reason: "licensed", daysLeft: null, banner: null, urgent: false });
  });

  it("is full, and quiet, with more than 14 days left", () => {
    expect(billingAccess(licensed(at(30)), NOW)).toMatchObject({ access: "full", reason: "licensed", daysLeft: 30, banner: null });
  });

  it("says so for the last 14 days, without alarm", () => {
    const a = billingAccess(licensed(at(14)), NOW);
    expect(a).toMatchObject({ access: "full", reason: "licensed", daysLeft: 14, urgent: false });
    expect(a.banner).toMatch(/ends in 14 days/);
    expect(billingAccess(licensed(at(1)), NOW).banner).toMatch(/ends in 1 day\./);
  });

  it("keeps full access for 14 days after it ends, with an urgent banner", () => {
    const a = billingAccess(licensed(at(-1)), NOW);
    expect(a).toMatchObject({ access: "full", reason: "licence_grace", daysLeft: LICENCE_GRACE_DAYS - 1, urgent: true });
    expect(a.banner).toMatch(/has ended/);
    // The last moment of grace is still full.
    expect(billingAccess(licensed(new Date(NOW.getTime() - LICENCE_GRACE_DAYS * DAY + 1)), NOW).access).toBe("full");
  });

  it("is read-only once grace is over, and says why", () => {
    const a = billingAccess(licensed(at(-LICENCE_GRACE_DAYS)), NOW);
    expect(a).toMatchObject({ access: "read_only", reason: "licence_ended", urgent: true });
    expect(readOnlyMessage(a, false)).toMatch(/licence has ended/);
    expect(readOnlyMessage(a, true)).not.toMatch(/licence|billing|card/i);
  });
});

describe("the gate and a licence", () => {
  const lapsed = { slug: "acme", billingStatus: "LICENSED", licensedUntil: new Date(Date.now() - (LICENCE_GRACE_DAYS + 1) * DAY) };

  it("makes a lapsed licence read-only even while Stripe is off", () => {
    expect(workspaceUsability(lapsed, "read", { billingOn: false })).toEqual({ ok: true });
    expect(workspaceUsability(lapsed, "write", { billingOn: false })).toMatchObject({ ok: false, reason: "read_only", status: 402 });
    expect(workspaceUsability(lapsed, "write", { billingOn: true })).toMatchObject({ ok: false, reason: "read_only" });
  });

  it("lets a running licence write, Stripe or not", () => {
    for (const billingOn of [true, false]) {
      expect(workspaceUsability({ ...lapsed, licensedUntil: null }, "write", { billingOn })).toEqual({ ok: true });
      expect(workspaceUsability({ ...lapsed, licensedUntil: new Date(Date.now() + DAY) }, "write", { billingOn })).toEqual({ ok: true });
    }
  });

  it("still never refuses Gitwork, and still lets a lapsed trial write while Stripe is off", () => {
    expect(workspaceUsability({ ...lapsed, slug: "gitwork" }, "write", { billingOn: false })).toEqual({ ok: true });
    expect(workspaceUsability({ ...lapsed, slug: "gitwork" }, "write", { billingOn: true })).toEqual({ ok: true });
    const lapsedTrial = { slug: "acme", billingStatus: "TRIALING", trialEndsAt: new Date(0) };
    expect(workspaceUsability(lapsedTrial, "write", { billingOn: false })).toEqual({ ok: true });
  });
});

describe("effectiveSeatLimit", () => {
  it("holds a licensed business to its licence's seats, and everyone else to the plan's", () => {
    expect(effectiveSeatLimit("LICENSED", 5, 20)).toBe(5);
    expect(effectiveSeatLimit("LICENSED", null, 20)).toBe(20);
    expect(effectiveSeatLimit("ACTIVE", 5, 20)).toBe(20);
    expect(effectiveSeatLimit("ACTIVE", 5, null)).toBeNull();
  });
});
