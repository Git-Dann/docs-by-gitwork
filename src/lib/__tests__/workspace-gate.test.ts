import { describe, expect, it } from "vitest";
import {
  SUSPENDED_MESSAGE,
  SUSPENDED_MESSAGE_APP,
  SuspensionInputError,
  isSuspended,
  planSuspension,
  workspaceUsability,
} from "@/lib/workspace-gate";
import { seatLimitRefusal } from "@/lib/billing-rules";

/**
 * The workspace gate's rule (§368): Gitwork is never refused, a suspended business is refused
 * for everything, and a lapsed one is read-only while billing is on.
 */

const ON = { billingOn: true };
const LAPSED = { slug: "acme", billingStatus: "TRIALING", trialEndsAt: new Date(Date.now() - 86_400_000) };
const SUSPENDED = { slug: "acme", billingStatus: "ACTIVE", suspendedAt: new Date() };

describe("workspaceUsability", () => {
  it("never refuses Gitwork, whatever its columns say", () => {
    const gitwork = { slug: "gitwork", billingStatus: "CANCELED", suspendedAt: new Date(), pastDueSince: new Date(0) };
    for (const use of ["read", "write"] as const) {
      expect(workspaceUsability(gitwork, use, ON)).toEqual({ ok: true });
    }
    expect(isSuspended(gitwork)).toBe(false);
  });

  it("refuses a suspended business for reads and writes, with a 403", () => {
    for (const use of ["read", "write"] as const) {
      expect(workspaceUsability(SUSPENDED, use, ON)).toMatchObject({ ok: false, reason: "suspended", status: 403, message: SUSPENDED_MESSAGE });
    }
    // Billing being off doesn't lift a suspension: it isn't a billing decision.
    expect(workspaceUsability(SUSPENDED, "read", { billingOn: false })).toMatchObject({ ok: false, reason: "suspended" });
    expect(isSuspended(SUSPENDED)).toBe(true);
  });

  it("tells the iOS app without a support pointer", () => {
    const v = workspaceUsability(SUSPENDED, "read", { ...ON, forApp: true });
    expect(v).toMatchObject({ ok: false, message: SUSPENDED_MESSAGE_APP });
  });

  it("lets a lapsed business read but not write, with a 402", () => {
    expect(workspaceUsability(LAPSED, "read", ON)).toEqual({ ok: true });
    expect(workspaceUsability(LAPSED, "write", ON)).toMatchObject({ ok: false, reason: "read_only", status: 402 });
  });

  it("does not refuse for billing while billing is off", () => {
    expect(workspaceUsability(LAPSED, "write", { billingOn: false })).toEqual({ ok: true });
  });

  it("lets complimentary, active and pre-billing businesses write", () => {
    for (const billingStatus of [null, "COMPLIMENTARY", "ACTIVE"]) {
      expect(workspaceUsability({ slug: "acme", billingStatus, trialEndsAt: new Date(0) }, "write", ON)).toEqual({ ok: true });
    }
  });

  it("refuses a business that doesn't exist", () => {
    expect(workspaceUsability(null, "read", ON)).toMatchObject({ ok: false, status: 403 });
  });
});

describe("planSuspension", () => {
  const acme = { slug: "acme", isDemo: false, suspendedAt: null };

  it("refuses to suspend Gitwork, or lift a suspension on it", () => {
    expect(() => planSuspension({ slug: "gitwork", suspendedAt: null }, { suspend: true, reason: "testing" })).toThrow(SuspensionInputError);
    expect(() => planSuspension({ slug: "gitwork", suspendedAt: null }, { suspend: false })).toThrow(/can't be suspended/);
  });

  it("needs a reason, of a sensible length", () => {
    expect(() => planSuspension(acme, { suspend: true })).toThrow(/Say why/);
    expect(() => planSuspension(acme, { suspend: true, reason: "  x " })).toThrow(/Say why/);
    expect(() => planSuspension(acme, { suspend: true, reason: "x".repeat(501) })).toThrow(SuspensionInputError);
    expect(planSuspension(acme, { suspend: true, reason: "  unpaid since October " })).toEqual({ changed: true, suspendedReason: "unpaid since October" });
  });

  it("won't suspend Demo Co by accident", () => {
    const demo = { slug: "demo-co", isDemo: true, suspendedAt: null };
    expect(() => planSuspension(demo, { suspend: true, reason: "a test run" })).toThrow(/Demo Co/);
    expect(planSuspension(demo, { suspend: true, reason: "a test run", confirmDemo: true })).toMatchObject({ changed: true });
  });

  it("is idempotent both ways", () => {
    const suspended = { ...acme, suspendedAt: new Date() };
    expect(planSuspension(suspended, { suspend: true, reason: "again" })).toMatchObject({ changed: false });
    expect(planSuspension(acme, { suspend: false })).toEqual({ changed: false, suspendedReason: null });
    expect(planSuspension(suspended, { suspend: false })).toEqual({ changed: true, suspendedReason: null });
  });
});

describe("seatLimitRefusal", () => {
  it("has no limit when the plan has none", () => {
    expect(seatLimitRefusal(null, 500)).toBeNull();
  });

  it("allows up to the limit and refuses past it", () => {
    expect(seatLimitRefusal(5, 4)).toBeNull();
    expect(seatLimitRefusal(5, 5)).toMatch(/5 seats and all of them are in use/);
    expect(seatLimitRefusal(5, 4, 2)).toMatch(/would go past it/);
    // Already over (a race, or a plan moved down): still refused, never negative arithmetic.
    expect(seatLimitRefusal(5, 7)).not.toBeNull();
  });
});
