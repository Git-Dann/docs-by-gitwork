import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Redeeming licence codes (§422), against an in-memory database: a code is refused when unknown,
 * archived, expired, used up or on an archived plan; two businesses racing for a single-use code
 * can't both get it; a business paying by card must confirm its subscription ending; a failure
 * gives the use back; and Gitwork can never redeem.
 */

const db = vi.hoisted(() => ({ tables: {} as Record<string, ReturnType<typeof import("./fake-db").makeTable>> }));
const audit = vi.hoisted(() => ({ entries: [] as Array<Record<string, unknown>> }));

vi.mock("@/server/audit-log", () => ({
  recordAuditEntry: vi.fn(async (e: Record<string, unknown>) => {
    audit.entries.push(e);
  }),
}));
vi.mock("@/server/billing/ledger", () => ({
  recordBillingEvent: vi.fn(async (e: Record<string, unknown>) => {
    db.tables.billingEvent.rows.push({ id: `ev${db.tables.billingEvent.rows.length + 1}`, ...e });
  }),
}));
vi.mock("@/lib/prisma", async () => {
  const { makeTable } = await import("./fake-db");
  db.tables = {
    workspace: makeTable("w"),
    plan: makeTable("plan"),
    licenceCode: makeTable("lc", { redemptions: 0, archivedAt: null, expiresAt: null }),
    licenceRedemption: makeTable("lr"),
    billingEvent: makeTable("ev"),
  };
  return { prisma: { ...db.tables } };
});

import { createLicenceBatch, hashLicenceCode, redeemForWorkspace, LicenceRedeemError } from "../licences";

const NOW = new Date("2026-12-22T12:00:00Z");
const CODE = "FNDY-ABCD-EFGH-JK23";
const t = () => db.tables;
const noStripe = { stripeOn: false, cancelAtPeriodEnd: vi.fn(async () => undefined) };

function addCode(over: Record<string, unknown> = {}) {
  return t().licenceCode.create({
    data: { codeHash: hashLicenceCode(CODE), codePrefix: "ABCD", planId: "plan-team", seats: 5, months: 12, maxRedemptions: 1, ...over },
  });
}
const redeem = (workspaceId: string, extra: Record<string, unknown> = {}, deps = noStripe) =>
  redeemForWorkspace({ workspaceId, userId: "u1", code: CODE.toLowerCase(), ...extra }, deps, NOW);

beforeEach(() => {
  for (const table of Object.values(db.tables)) table.reset();
  audit.entries = [];
  t().plan.rows.push({ id: "plan-team", name: "Team", modules: ["portal", "docs"], archivedAt: null, updatedAt: NOW });
  t().workspace.rows.push(
    { id: "w-acme", slug: "acme", billingStatus: "TRIALING", licensedUntil: null, stripeSubscriptionId: null, planId: null },
    { id: "w-beta", slug: "beta", billingStatus: "TRIALING", licensedUntil: null, stripeSubscriptionId: null, planId: null },
    { id: "w-gitwork", slug: "gitwork", billingStatus: "COMPLIMENTARY", licensedUntil: null, stripeSubscriptionId: null, planId: null },
    { id: "w-paid", slug: "paid", billingStatus: "ACTIVE", licensedUntil: null, stripeSubscriptionId: "sub_paid", planId: "plan-team" },
  );
});

describe("redeeming in Settings → Billing", () => {
  it("makes the business LICENSED on the code's plan, seats and length, and records it", async () => {
    await addCode();
    const r = await redeem("w-acme");
    expect(r).toEqual({ licensedUntil: "2027-12-22T12:00:00.000Z", planName: "Team", subscriptionCancelled: false });
    expect(t().workspace.rows.find((w) => w.id === "w-acme")).toMatchObject({
      billingStatus: "LICENSED",
      planId: "plan-team",
      billingSeats: 5,
      enabledModules: ["portal", "docs"],
    });
    expect(t().licenceCode.rows[0].redemptions).toBe(1);
    expect(t().licenceRedemption.rows).toHaveLength(1);
    expect(t().billingEvent.rows[0].summary).toMatch(/^Licence code FNDY-ABCD-… redeemed: Team, until/);
    expect(audit.entries.map((e) => e.action)).toEqual(["billing.licence.redeemed"]);
  });

  it("refuses an unknown, archived, expired or used-up code, or one on an archived plan, and changes nothing", async () => {
    await expect(redeem("w-acme")).rejects.toThrow(/isn't valid/);
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ archivedAt: NOW }, /no longer valid/],
      [{ expiresAt: new Date(NOW.getTime() - 1) }, /expired/],
      [{ redemptions: 1 }, /already been used/],
    ];
    for (const [over, message] of cases) {
      t().licenceCode.reset();
      await addCode(over);
      await expect(redeem("w-acme")).rejects.toThrow(message);
    }
    t().licenceCode.reset();
    await addCode();
    t().plan.rows[0].archivedAt = NOW;
    await expect(redeem("w-acme")).rejects.toThrow(/no longer offered/);
    expect(t().workspace.rows.find((w) => w.id === "w-acme")!.billingStatus).toBe("TRIALING");
    expect(t().licenceRedemption.rows).toHaveLength(0);
  });

  it("lets exactly one of two businesses racing for a single-use code have it", async () => {
    await addCode();
    // Hold both redeemers at the read until each has read the code, so both see 0 uses: the worst
    // interleaving. Only the conditional update can then stop the second.
    const table = t().licenceCode;
    const realFind = table.findUnique;
    let waiting: Array<() => void> = [];
    table.findUnique = async (args) => {
      const row = await realFind(args);
      const snapshot = row ? { ...row } : null;
      if (waiting !== null) {
        await new Promise<void>((resolve) => {
          waiting.push(resolve);
          if (waiting.length === 2) {
            waiting.forEach((r) => r());
            waiting = null as unknown as Array<() => void>;
          }
        });
      }
      return snapshot;
    };
    try {
      const results = await Promise.allSettled([redeem("w-acme"), redeem("w-beta")]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(refused.reason).toBeInstanceOf(LicenceRedeemError);
      expect(t().licenceCode.rows[0].redemptions).toBe(1);
      expect(t().workspace.rows.filter((w) => w.billingStatus === "LICENSED")).toHaveLength(1);
    } finally {
      table.findUnique = realFind;
    }
  });

  it("lets a code with two uses be used twice, and no more", async () => {
    await addCode({ maxRedemptions: 2 });
    await redeem("w-acme");
    await redeem("w-beta");
    t().workspace.rows.push({ id: "w-third", slug: "third", billingStatus: "TRIALING", licensedUntil: null, stripeSubscriptionId: null });
    await expect(redeem("w-third")).rejects.toThrow(/already been used/);
    expect(t().licenceCode.rows[0].redemptions).toBe(2);
  });

  it("never lets Gitwork, or a complimentary business, redeem", async () => {
    await addCode();
    await expect(redeem("w-gitwork")).rejects.toMatchObject({ status: 404 });
    t().workspace.rows.find((w) => w.id === "w-acme")!.billingStatus = "COMPLIMENTARY";
    await expect(redeem("w-acme")).rejects.toMatchObject({ status: 404 });
    expect(t().licenceCode.rows[0].redemptions).toBe(0);
    expect(t().workspace.rows.find((w) => w.id === "w-gitwork")!.billingStatus).toBe("COMPLIMENTARY");
  });

  it("asks a business paying by card to confirm, then ends the subscription at the period end", async () => {
    await addCode();
    const stripe = { stripeOn: true, cancelAtPeriodEnd: vi.fn(async () => undefined) };
    await expect(redeem("w-paid", {}, stripe)).rejects.toMatchObject({ status: 409, needsConfirm: true });
    expect(stripe.cancelAtPeriodEnd).not.toHaveBeenCalled();
    expect(t().licenceCode.rows[0].redemptions).toBe(0);
    const r = await redeem("w-paid", { confirmCancel: true }, stripe);
    expect(r.subscriptionCancelled).toBe(true);
    expect(stripe.cancelAtPeriodEnd).toHaveBeenCalledWith("sub_paid", expect.stringContaining("licence-cancel-w-paid"));
    expect(t().workspace.rows.find((w) => w.id === "w-paid")!.billingStatus).toBe("LICENSED");
  });

  it("gives the use back when Stripe refuses, and changes nothing", async () => {
    await addCode();
    const stripe = { stripeOn: true, cancelAtPeriodEnd: vi.fn(async () => Promise.reject(new Error("Stripe is down"))) };
    await expect(redeem("w-paid", { confirmCancel: true }, stripe)).rejects.toThrow(/Stripe is down/);
    expect(t().licenceCode.rows[0].redemptions).toBe(0);
    expect(t().workspace.rows.find((w) => w.id === "w-paid")!.billingStatus).toBe("ACTIVE");
  });

  it("adds a renewal on top of a licence that is still running", async () => {
    await addCode({ maxRedemptions: 2 });
    await redeem("w-acme");
    const second = await redeem("w-acme");
    expect(second.licensedUntil).toBe("2028-12-22T12:00:00.000Z");
  });

  it("refuses another code once the licence never ends", async () => {
    await addCode({ months: null, maxRedemptions: 2 });
    await redeem("w-acme");
    await expect(redeem("w-acme")).rejects.toThrow(/never ends/);
  });
});

describe("making codes", () => {
  it("shows the codes once, keeps only their hashes, and audits the prefixes, not the codes", async () => {
    const made = await createLicenceBatch("u-admin", { planId: "plan-team", count: 3, months: 12 });
    expect(made.codes).toHaveLength(3);
    for (const code of made.codes) expect(code).toMatch(/^FNDY-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const stored = JSON.stringify(t().licenceCode.rows);
    for (const code of made.codes) expect(stored).not.toContain(code);
    expect(t().licenceCode.rows.map((r) => r.codeHash)).toEqual(made.codes.map((c) => hashLicenceCode(c)));
    expect(made.csv).toContain(made.codes[0]);
    expect(JSON.stringify(audit.entries)).not.toContain(made.codes[0]);
    expect(audit.entries[0]).toMatchObject({ action: "platform.licence.created" });
  });

  it("refuses an archived plan", async () => {
    t().plan.rows[0].archivedAt = NOW;
    await expect(createLicenceBatch("u-admin", { planId: "plan-team" })).rejects.toThrow();
    expect(t().licenceCode.rows).toHaveLength(0);
  });
});
