import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Platform → Payments' admin actions (§421) against an in-memory database and a mocked Stripe:
 * Gitwork is refused for every one; the Stripe ones are a 409 while Stripe isn't connected and
 * the local ones still work; a refund can't exceed what is left and carries its idempotency key;
 * every action leaves a timeline line and an audit entry with the amount.
 */

const db = vi.hoisted(() => ({ tables: {} as Record<string, ReturnType<typeof import("./fake-db").makeTable>> }));
const stripe = vi.hoisted(() => ({
  configured: false,
  calls: [] as Array<{ fn: string; args: unknown[] }>,
}));
const audits = vi.hoisted(() => [] as Array<Record<string, unknown>>);
const localUpdates = vi.hoisted(() => [] as Array<{ workspaceId: string; input: Record<string, unknown>; audit: Record<string, unknown> }>);

vi.mock("@/server/proposals", () => ({ DEFAULT_WORKSPACE_SLUG: "gitwork" }));
vi.mock("@/server/auth/effective-user", () => ({ ForbiddenError: class extends Error {} }));
vi.mock("@/server/billing/notify", () => ({ emailTrialEnding: vi.fn() }));
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: vi.fn(async (e: Record<string, unknown>) => void audits.push(e)) }));
vi.mock("@/server/platform/workspaces", () => ({
  updatePlatformWorkspaceBilling: vi.fn(async (_actor: string, workspaceId: string, input: Record<string, unknown>, audit: Record<string, unknown>) => {
    localUpdates.push({ workspaceId, input, audit });
    return {};
  }),
}));
vi.mock("@/server/billing/stripe", () => {
  const rec = (fn: string, reply: unknown) =>
    vi.fn(async (...args: unknown[]) => {
      stripe.calls.push({ fn, args });
      return reply;
    });
  return {
    STRIPE_REFUND_REASONS: ["requested_by_customer", "duplicate", "fraudulent"],
    BILLING_PAGE_PATH: "/app/settings/billing",
    billingConfigured: () => stripe.configured,
    updateSubscription: rec("updateSubscription", { id: "sub_1" }),
    cancelSubscriptionNow: rec("cancelSubscriptionNow", { id: "sub_1" }),
    createRefund: rec("createRefund", { id: "re_new", amount: 0, charge: "ch_1", status: "succeeded", created: 1766000000 }),
    payInvoice: rec("payInvoice", { id: "in_1", status: "paid", total: 4800, currency: "gbp", created: 1766000000 }),
    sendInvoice: rec("sendInvoice", { id: "in_1" }),
    createCoupon: rec("createCoupon", { id: "co_new" }),
    createPromotionCode: rec("createPromotionCode", { id: "promo_new" }),
    deactivatePromotionCode: rec("deactivatePromotionCode", { id: "promo_1" }),
    listCustomerInvoices: rec("listCustomerInvoices", []),
    listCustomerCharges: rec("listCustomerCharges", []),
    retrieveSubscription: rec("retrieveSubscription", {}),
  };
});
vi.mock("@/lib/prisma", async () => {
  const { makeTable } = await import("./fake-db");
  db.tables = {
    workspace: makeTable("w"),
    plan: makeTable("plan"),
    billingInvoice: makeTable("inv", { amountRefunded: 0 }),
    billingPayment: makeTable("pay", { amountRefunded: 0 }),
    billingRefund: makeTable("ref"),
    billingEvent: makeTable("ev"),
    billingCoupon: makeTable("cp", { timesRedeemed: 0 }),
    stripeEvent: makeTable("se"),
  };
  const prisma: Record<string, unknown> = { ...db.tables };
  prisma.$transaction = async (fn: (tx: unknown) => unknown) => fn(prisma);
  // §430: the ledger takes an advisory lock per Stripe id inside each write.
  prisma.$executeRaw = async () => 1;
  return { prisma };
});

import { runBillingAction, STRIPE_ACTIONS, billingActionSchema, archiveBillingCoupon, createBillingCoupon, type BillingAction } from "../admin-actions";

const t = () => db.tables;
const NOW = new Date("2026-12-22T12:00:00Z");

beforeEach(() => {
  for (const table of Object.values(db.tables)) table.reset();
  stripe.configured = false;
  stripe.calls = [];
  audits.length = 0;
  localUpdates.length = 0;
  t().workspace.rows.push(
    { id: "w-acme", slug: "acme", name: "Acme", billingStatus: "ACTIVE", planId: "plan-team", trialEndsAt: null, stripeCustomerId: "cus_1", stripeSubscriptionId: "sub_1", billingSeats: 3 },
    { id: "w-trial", slug: "trial-co", name: "Trial Co", billingStatus: "TRIALING", planId: "plan-team", trialEndsAt: new Date("2026-12-25T00:00:00Z"), stripeCustomerId: null, stripeSubscriptionId: null, billingSeats: null },
    { id: "w-gitwork", slug: "gitwork", name: "Gitwork", billingStatus: "COMPLIMENTARY", planId: null, trialEndsAt: null, stripeCustomerId: null, stripeSubscriptionId: null, billingSeats: null },
  );
  t().plan.rows.push(
    { id: "plan-team", name: "Team", stripePriceId: "price_team", archivedAt: null },
    { id: "plan-studio", name: "Studio", stripePriceId: "price_studio", archivedAt: null },
    { id: "plan-draft", name: "Draft", stripePriceId: null, archivedAt: null },
  );
  t().billingPayment.rows.push({ id: "pay-1", workspaceId: "w-acme", stripeChargeId: "ch_1", amount: 4800, amountRefunded: 1000, currency: "gbp", status: "partially_refunded", invoiceId: null });
  t().billingInvoice.rows.push({ id: "inv-1", workspaceId: "w-acme", stripeInvoiceId: "in_1", number: "ACME-0002", status: "open", amountDue: 5400, currency: "gbp" });
});

const EVERY_ACTION: BillingAction[] = [
  { action: "trial_extend", days: 7 },
  { action: "trial_end" },
  { action: "complimentary", on: false },
  { action: "change_plan", planId: "plan-studio" },
  { action: "change_seats", seats: 5 },
  { action: "apply_coupon", couponId: "cp-x" },
  { action: "one_off_discount", kind: "percent", percentOff: 10 },
  { action: "cancel_at_period_end" },
  { action: "cancel_now" },
  { action: "resume" },
  { action: "refund", paymentId: "pay-1" },
  { action: "retry_invoice", invoiceId: "inv-1" },
  { action: "resend_invoice", invoiceId: "inv-1" },
  { action: "sync" },
];

describe("who and when", () => {
  it("refuses Gitwork for every action, with Stripe connected or not, and changes nothing", async () => {
    for (const configured of [false, true]) {
      stripe.configured = configured;
      for (const a of EVERY_ACTION) await expect(runBillingAction("u-dan", "w-gitwork", a, NOW), a.action).rejects.toThrow("Gitwork is never billed.");
    }
    expect(stripe.calls).toEqual([]);
    expect(localUpdates).toEqual([]);
    expect(t().billingEvent.rows).toEqual([]);
  });

  it("every Stripe action is a 409 without Stripe, before touching anything", async () => {
    for (const a of EVERY_ACTION.filter((x) => STRIPE_ACTIONS.includes(x.action))) {
      await expect(runBillingAction("u-dan", "w-acme", a, NOW), a.action).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/Stripe isn't connected/) });
    }
    expect(stripe.calls).toEqual([]);
    expect(t().billingEvent.rows).toEqual([]);
  });

  it("the local actions work without Stripe and never call it", async () => {
    await runBillingAction("u-dan", "w-trial", { action: "trial_extend", days: 7 }, NOW);
    await runBillingAction("u-dan", "w-trial", { action: "change_plan", planId: "plan-draft" }, NOW);
    await runBillingAction("u-dan", "w-trial", { action: "change_seats", seats: 4 }, NOW);
    await runBillingAction("u-dan", "w-trial", { action: "trial_end" }, NOW);
    expect(stripe.calls).toEqual([]);
    expect(localUpdates.map((u) => u.audit.action)).toEqual(["platform.billing.trial_extended", "platform.billing.plan_changed", "platform.billing.trial_ended"]);
    expect(localUpdates[0].input).toEqual({ trialEndsAt: "2027-01-01T00:00:00.000Z" });
    expect(t().workspace.rows.find((w) => w.id === "w-trial")!.billingSeats).toBe(4);
    expect(t().billingEvent.rows.map((e) => e.summary)).toEqual([
      "Trial extended by 7 days, to 1 Jan 2027",
      "Plan changed to Draft",
      "Seats set to 4",
      "Trial ended now",
    ]);
    expect(t().billingEvent.rows.every((e) => e.byUserId === "u-dan")).toBe(true);
  });

  it("the trial actions are only for a business on a trial", async () => {
    await expect(runBillingAction("u-dan", "w-acme", { action: "trial_extend", days: 7 }, NOW)).rejects.toThrow(/free trial/);
  });

  it("won't make a paying business complimentary while its subscription is live", async () => {
    await expect(runBillingAction("u-dan", "w-acme", { action: "complimentary", on: true }, NOW)).rejects.toThrow(/Cancel its Stripe subscription first/);
  });

  it("the schema refuses unknown actions and stray fields", () => {
    expect(billingActionSchema.safeParse({ action: "delete_everything" }).success).toBe(false);
    expect(billingActionSchema.safeParse({ action: "refund", paymentId: "p", amount: -1 }).success).toBe(false);
    expect(billingActionSchema.safeParse({ action: "sync", workspaceId: "w-other" }).success).toBe(false);
  });
});

describe("with Stripe connected", () => {
  beforeEach(() => {
    stripe.configured = true;
  });

  it("refunds what was asked, with an idempotency key from the request id, and records it", async () => {
    const result = await runBillingAction("u-dan", "w-acme", { action: "refund", paymentId: "pay-1", amount: 800, reason: "duplicate", note: "Charged twice", requestId: "req12345678" }, NOW);
    const call = stripe.calls.find((c) => c.fn === "createRefund")!;
    expect(call.args[0]).toEqual({ chargeId: "ch_1", amount: 800, reason: "duplicate", metadata: { workspaceId: "w-acme", byUserId: "u-dan", note: "Charged twice" } });
    expect(call.args[1]).toBe("foundry-refund-pay-1-800-w-acme-req12345678");
    expect(result).toEqual({ summary: "Part refunded £8.00: Charged twice", amount: 800 });
    expect(t().billingRefund.rows).toHaveLength(1);
    expect(t().billingRefund.rows[0]).toMatchObject({ paymentId: "pay-1", note: "Charged twice", byUserId: "u-dan" });
    expect(audits.at(-1)).toMatchObject({ action: "platform.billing.refunded", workspaceId: "w-acme", after: { amount: 800 } });
  });

  it("a refund can't exceed what is left, or name another business's payment", async () => {
    await expect(runBillingAction("u-dan", "w-acme", { action: "refund", paymentId: "pay-1", amount: 3801 }, NOW)).rejects.toThrow("You can refund at most £38.00 on this payment.");
    await expect(runBillingAction("u-dan", "w-trial", { action: "refund", paymentId: "pay-1" }, NOW)).rejects.toMatchObject({ status: 404 });
    expect(stripe.calls.filter((c) => c.fn === "createRefund")).toEqual([]);
  });

  it("changing plan moves the Stripe price, and refuses a plan with no price for a paying business", async () => {
    await runBillingAction("u-dan", "w-acme", { action: "change_plan", planId: "plan-studio", requestId: "abcdefgh1" }, NOW);
    expect(stripe.calls[0]).toEqual({ fn: "updateSubscription", args: ["sub_1", { priceId: "price_studio" }, "foundry-change_plan-w-acme-abcdefgh1"] });
    await expect(runBillingAction("u-dan", "w-acme", { action: "change_plan", planId: "plan-draft" }, NOW)).rejects.toThrow(/no Stripe price/);
  });

  it("seats go to Stripe and are recorded, with the words the webhook echo will match", async () => {
    await runBillingAction("u-dan", "w-acme", { action: "change_seats", seats: 5 }, NOW);
    expect(stripe.calls[0].args.slice(0, 2)).toEqual(["sub_1", { quantity: 5 }]);
    expect(t().billingEvent.rows[0].summary).toBe("Seats changed from 3 to 5");
  });

  it("cancel now cancels in Stripe and marks the business cancelled", async () => {
    await runBillingAction("u-dan", "w-acme", { action: "cancel_now" }, NOW);
    expect(stripe.calls[0].fn).toBe("cancelSubscriptionNow");
    expect(t().workspace.rows.find((w) => w.id === "w-acme")!.billingStatus).toBe("CANCELED");
    expect(audits.at(-1)).toMatchObject({ action: "platform.billing.canceled" });
  });

  it("a business with no subscription can't be cancelled or discounted", async () => {
    await expect(runBillingAction("u-dan", "w-trial", { action: "cancel_at_period_end" }, NOW)).rejects.toMatchObject({ status: 409 });
    await expect(runBillingAction("u-dan", "w-trial", { action: "one_off_discount", kind: "amount", amountOff: 500 }, NOW)).rejects.toMatchObject({ status: 409 });
  });

  it("a one-off discount makes a single-use coupon and applies it", async () => {
    await runBillingAction("u-dan", "w-acme", { action: "one_off_discount", kind: "amount", amountOff: 500, note: "Sorry for the outage" }, NOW);
    expect(stripe.calls.map((c) => c.fn)).toEqual(["createCoupon", "updateSubscription"]);
    expect(stripe.calls[0].args[0]).toMatchObject({ amountOff: 500, currency: "gbp", duration: "once", maxRedemptions: 1 });
    // Kept alongside any standing coupon, not in place of it.
    expect(stripe.calls[1].args[1]).toEqual({ couponId: "co_new", keepDiscounts: true });
    expect(t().billingEvent.rows[0]).toMatchObject({ summary: "One-off discount on the next invoice: £5.00 off. Sorry for the outage", amount: 500 });
  });

  it("retry and resend only an open invoice", async () => {
    await runBillingAction("u-dan", "w-acme", { action: "retry_invoice", invoiceId: "inv-1" }, NOW);
    expect(stripe.calls[0]).toMatchObject({ fn: "payInvoice", args: ["in_1", expect.stringContaining("foundry-retry_invoice-w-acme-")] });
    t().billingInvoice.rows[0].status = "paid";
    await expect(runBillingAction("u-dan", "w-acme", { action: "resend_invoice", invoiceId: "inv-1" }, NOW)).rejects.toThrow(/open/);
  });

  it("coupons: a live code can't be made twice; archiving switches its code off in Stripe", async () => {
    const row = await createBillingCoupon("u-dan", { name: "Launch", code: "launch20", kind: "percent", percentOff: 20, duration: "once" }, NOW);
    expect(row).toMatchObject({ code: "LAUNCH20", stripeCouponId: "co_new", stripePromotionCodeId: "promo_new" });
    await expect(createBillingCoupon("u-dan", { name: "Again", code: "LAUNCH20", kind: "percent", percentOff: 5, duration: "once" }, NOW)).rejects.toThrow(/already a live code/);
    await archiveBillingCoupon("u-dan", row.id);
    expect(stripe.calls.at(-1)).toMatchObject({ fn: "deactivatePromotionCode", args: ["promo_new", expect.any(String)] });
    expect(t().billingCoupon.rows[0].archivedAt).toBeInstanceOf(Date);
  });
});
