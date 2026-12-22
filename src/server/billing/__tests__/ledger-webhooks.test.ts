import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Stripe's webhook events copied into the payments ledger (§421), driven by real Stripe payload
 * shapes from ./fixtures, against an in-memory database. Covers: invoices and payments land and
 * link; a replay changes nothing; refunds made in Stripe land once with one timeline line; our
 * own refunds don't get a second line; disputes; subscription changes in words, with an admin's
 * own change not repeated; the trial email; and Gitwork (complimentary) is never touched.
 */

const db = vi.hoisted(() => ({ tables: {} as Record<string, ReturnType<typeof import("./fake-db").makeTable>>, locks: [] as string[] }));
const sent = vi.hoisted(() => ({ trial: [] as Array<{ workspaceId: string; endsAt: Date }> }));

vi.mock("@/server/proposals", () => ({ DEFAULT_WORKSPACE_SLUG: "gitwork" }));
vi.mock("@/server/auth/effective-user", () => ({ ForbiddenError: class extends Error {} }));
vi.mock("@/server/billing/notify", () => ({
  emailTrialEnding: vi.fn(async (workspaceId: string, endsAt: Date) => {
    sent.trial.push({ workspaceId, endsAt });
  }),
}));
vi.mock("@/lib/prisma", async () => {
  const { makeTable } = await import("./fake-db");
  db.tables = {
    workspace: makeTable("w"),
    stripeEvent: makeTable("se"),
    billingInvoice: makeTable("inv", { amountRefunded: 0 }),
    billingPayment: makeTable("pay", { amountRefunded: 0 }),
    billingRefund: makeTable("ref"),
    billingEvent: makeTable("ev"),
    plan: makeTable("plan"),
  };
  const prisma: Record<string, unknown> = { ...db.tables };
  // §430: pg_advisory_xact_lock, faked: a lock per key, held until its transaction ends, so two
  // writes in flight at once really do queue (the fake tables await between find and create).
  const held = new Map<string, Promise<void>>();
  prisma.$transaction = async (fn: (tx: unknown) => unknown) => {
    const releases: Array<() => void> = [];
    const tx: Record<string, unknown> = {
      ...prisma,
      $executeRaw: async (_sql: TemplateStringsArray, ...values: unknown[]) => {
        const key = String(values[0]);
        db.locks.push(key);
        while (held.has(key)) await held.get(key);
        let release!: () => void;
        held.set(key, new Promise<void>((r) => (release = () => { held.delete(key); r(); })));
        releases.push(release);
        return 1;
      },
    };
    try {
      return await fn(tx);
    } finally {
      releases.forEach((r) => r());
    }
  };
  return { prisma };
});

import { handleStripeEvent, StripeEventNotReadyError, subscriptionChangeSummaries, type StripeEventLike } from "../workspace-billing";
import { invoiceFields, paymentFields, refundFields, upsertInvoice, upsertPayment, upsertRefund } from "../ledger";

const fixture = (name: string): StripeEventLike => JSON.parse(readFileSync(join(__dirname, "fixtures", `${name}.json`), "utf8"));
const NOW = new Date("2026-12-22T12:00:00Z");
const t = () => db.tables;

function seed() {
  for (const table of Object.values(db.tables)) table.reset();
  t().workspace.rows.push(
    { id: "w-acme", slug: "acme", billingStatus: "TRIALING", planId: "plan-team", pastDueSince: null, stripeCustomerId: "cus_AcmeLtd000001", stripeSubscriptionId: "sub_AcmeLtd000001" },
    { id: "w-gitwork", slug: "gitwork", billingStatus: "COMPLIMENTARY", pastDueSince: null, stripeCustomerId: "cus_Gitwork00001", stripeSubscriptionId: null },
  );
  t().plan.rows.push({ id: "plan-team", name: "Team", stripePriceId: "price_TeamMonthly01" });
}

beforeEach(() => {
  seed();
  sent.trial = [];
  db.locks = [];
});

describe("the mappers read Stripe's payloads", () => {
  it("an invoice: totals, discount, tax from either field, the line's period and links", () => {
    const paid = invoiceFields(fixture("invoice.paid").data.object);
    expect(paid).toMatchObject({ stripeInvoiceId: "in_1QinvAcme0000001", number: "ACME-0001", status: "paid", subtotal: 4500, discount: 500, tax: 800, total: 4800, amountPaid: 4800 });
    expect(paid.periodEnd?.toISOString()).toBe(new Date(1768478400 * 1000).toISOString());
    expect(paid.hostedUrl).toContain("invoice.stripe.com");
    // Newer API versions drop `tax` for `total_taxes`.
    expect(invoiceFields(fixture("invoice.payment_failed").data.object).tax).toBe(900);
  });

  it("a charge: status, card, and its invoice and payment intent ids", () => {
    expect(paymentFields(fixture("charge.succeeded").data.object)).toMatchObject({
      stripeChargeId: "ch_3QacmeCharge0001",
      stripeInvoiceId: "in_1QinvAcme0000001",
      stripePaymentIntentId: "pi_3QacmePI000001",
      status: "succeeded",
      cardBrand: "visa",
      cardLast4: "4242",
    });
    expect(paymentFields(fixture("charge.refunded").data.object).status).toBe("partially_refunded");
  });

  it("a refund: our metadata gives who asked and the note", () => {
    expect(refundFields(fixture("refund.created.ours").data.object)).toMatchObject({ amount: 800, byUserId: "u-dan", note: "Charged twice in December", reason: "duplicate" });
    expect(refundFields(fixture("refund.created").data.object)).toMatchObject({ byUserId: null, note: null });
  });
});

describe("handleStripeEvent → the ledger", () => {
  it("a paid invoice lands once, the status change is on the timeline, and a replay changes nothing", async () => {
    expect(await handleStripeEvent(fixture("invoice.paid"), NOW)).toBe("updated");
    expect(t().billingInvoice.rows).toHaveLength(1);
    expect(t().billingInvoice.rows[0]).toMatchObject({ workspaceId: "w-acme", status: "paid", total: 4800 });
    expect(t().billingEvent.rows.map((e) => e.summary)).toEqual(["Status: Free trial → Active"]);

    expect(await handleStripeEvent(fixture("invoice.paid"), NOW)).toBe("duplicate");
    expect(t().billingInvoice.rows).toHaveLength(1);
    expect(t().billingEvent.rows).toHaveLength(1);
  });

  it("the same invoice sent again by a later event is updated, not copied", async () => {
    await handleStripeEvent(fixture("invoice.payment_failed"), NOW);
    await handleStripeEvent(fixture("invoice.voided"), NOW);
    expect(t().billingInvoice.rows).toHaveLength(1);
    expect(t().billingInvoice.rows[0].status).toBe("void");
    expect(t().billingEvent.rows.map((e) => e.summary)).toContain("Invoice ACME-0002 voided");
  });

  it("a payment links to its invoice", async () => {
    await handleStripeEvent(fixture("invoice.paid"), NOW);
    await handleStripeEvent(fixture("charge.succeeded"), NOW);
    const [inv] = t().billingInvoice.rows;
    expect(t().billingPayment.rows).toHaveLength(1);
    expect(t().billingPayment.rows[0]).toMatchObject({ invoiceId: inv.id, amount: 4800, status: "succeeded", cardLast4: "4242" });
  });

  it("a refund made in Stripe lands once with one timeline line, whichever event comes first", async () => {
    await handleStripeEvent(fixture("invoice.paid"), NOW);
    await handleStripeEvent(fixture("charge.succeeded"), NOW);
    await handleStripeEvent(fixture("charge.refunded"), NOW);
    await handleStripeEvent(fixture("refund.created"), NOW);
    expect(t().billingRefund.rows).toHaveLength(1);
    expect(t().billingRefund.rows[0]).toMatchObject({ amount: 1000, workspaceId: "w-acme" });
    expect(t().billingPayment.rows[0]).toMatchObject({ amountRefunded: 1000, status: "partially_refunded" });
    expect(t().billingInvoice.rows[0].amountRefunded).toBe(1000);
    expect(t().billingEvent.rows.filter((e) => e.kind === "refund")).toHaveLength(1);
  });

  it("finds the business for a refund through its payment (a refund names no customer)", async () => {
    await handleStripeEvent(fixture("charge.succeeded"), NOW);
    expect(await handleStripeEvent(fixture("refund.created"), NOW)).toBe("updated");
    expect(t().billingRefund.rows[0].workspaceId).toBe("w-acme");
  });

  it("a refund for a charge we don't hold has no business", async () => {
    expect(await handleStripeEvent(fixture("refund.created"), NOW)).toBe("no_workspace");
    expect(t().billingRefund.rows).toHaveLength(0);
  });

  it("our own refund (already recorded by the admin action) gets no second timeline line", async () => {
    await handleStripeEvent(fixture("charge.succeeded"), NOW);
    const payment = t().billingPayment.rows[0];
    t().billingRefund.rows.push({ id: "ref-ours", workspaceId: "w-acme", paymentId: payment.id, stripeRefundId: "re_3QacmeRefund002", amount: 800, byUserId: "u-dan" });
    await handleStripeEvent(fixture("refund.created.ours"), NOW);
    expect(t().billingRefund.rows).toHaveLength(1);
    expect(t().billingEvent.rows.filter((e) => e.kind === "refund")).toHaveLength(0);
  });

  it("a dispute marks the payment disputed and says so", async () => {
    await handleStripeEvent(fixture("charge.succeeded"), NOW);
    await handleStripeEvent(fixture("charge.dispute.created"), NOW);
    expect(t().billingPayment.rows[0].status).toBe("disputed");
    expect(t().billingEvent.rows.at(-1)).toMatchObject({ kind: "dispute", amount: 4800 });
  });

  it("a subscription change is written in words", async () => {
    await handleStripeEvent(fixture("customer.subscription.updated.seats"), NOW);
    await handleStripeEvent(fixture("customer.subscription.updated.cancel"), NOW);
    const lines = t().billingEvent.rows.filter((e) => e.kind === "subscription").map((e) => e.summary);
    expect(lines).toEqual(["Seats changed from 3 to 5", "Set to cancel at the end of the billing period"]);
  });

  it("an admin's own change is not repeated when Stripe echoes it, but an old one doesn't block a new line", async () => {
    t().billingEvent.rows.push({ id: "ev-admin", workspaceId: "w-acme", kind: "subscription", summary: "Seats changed from 3 to 5", byUserId: "u-dan", createdAt: new Date(NOW.getTime() - 60_000) });
    await handleStripeEvent(fixture("customer.subscription.updated.seats"), NOW);
    expect(t().billingEvent.rows.filter((e) => e.summary === "Seats changed from 3 to 5")).toHaveLength(1);

    t().billingEvent.rows[0].createdAt = new Date(NOW.getTime() - 60 * 60_000);
    const replay = { ...fixture("customer.subscription.updated.seats"), id: "evt_other" };
    await handleStripeEvent(replay, NOW);
    expect(t().billingEvent.rows.filter((e) => e.summary === "Seats changed from 3 to 5")).toHaveLength(2);
  });

  it("trial_will_end emails the owners and adds a line", async () => {
    await handleStripeEvent(fixture("customer.subscription.trial_will_end"), NOW);
    expect(sent.trial).toEqual([{ workspaceId: "w-acme", endsAt: new Date(1766759200 * 1000) }]);
    expect(t().billingEvent.rows[0]).toMatchObject({ kind: "trial" });
  });

  it("Gitwork is never touched: no ledger rows, no lines, no emails, for any event naming it", async () => {
    const asGitwork = (name: string, i: number): StripeEventLike => {
      const e = fixture(name);
      const o = e.data.object as Record<string, unknown>;
      if ("customer" in o) o.customer = "cus_Gitwork00001";
      o.metadata = { workspaceId: "w-gitwork" };
      delete o.subscription;
      delete o.parent;
      return { ...e, id: `evt_gw_${i}` };
    };
    const names = ["invoice.paid", "invoice.payment_failed", "charge.succeeded", "charge.refunded", "customer.subscription.updated.seats", "customer.subscription.trial_will_end"];
    for (const [i, name] of names.entries()) expect(await handleStripeEvent(asGitwork(name, i), NOW), name).toBe("unchanged");
    expect(t().billingInvoice.rows).toHaveLength(0);
    expect(t().billingPayment.rows).toHaveLength(0);
    expect(t().billingEvent.rows).toHaveLength(0);
    expect(sent.trial).toEqual([]);
    expect(t().workspace.rows.find((w) => w.id === "w-gitwork")).toMatchObject({ billingStatus: "COMPLIMENTARY", stripeSubscriptionId: null });
  });
});

describe("subscriptionChangeSummaries", () => {
  it("names the new plan by its price, and says nothing with no previous attributes", () => {
    const now = { items: { data: [{ quantity: 2, price: { id: "price_new" } }] }, cancel_at_period_end: false };
    const was = { items: { data: [{ quantity: 2, price: { id: "price_old" } }] } };
    expect(subscriptionChangeSummaries(now, was, (id) => (id === "price_new" ? "Studio" : null))).toEqual(["Plan changed to Studio"]);
    expect(subscriptionChangeSummaries(now, undefined)).toEqual([]);
    expect(subscriptionChangeSummaries({ cancel_at_period_end: false }, { cancel_at_period_end: true })).toEqual(["Cancellation withdrawn: the subscription carries on"]);
  });
});

describe("events that arrive out of turn", () => {
  const nowSecs = Math.floor(NOW.getTime() / 1000);

  it("an old subscription's last events don't overwrite the live one", async () => {
    // Acme re-subscribed: sub_AcmeLtd000001 is live, sub_Old0000001 is ending at its period end.
    const ended: StripeEventLike = {
      id: "evt_old_deleted",
      type: "customer.subscription.deleted",
      created: nowSecs,
      data: { object: { id: "sub_Old0000001", object: "subscription", customer: "cus_AcmeLtd000001", status: "canceled" } },
    };
    const acme = t().workspace.rows.find((w) => w.id === "w-acme")!;
    acme.billingStatus = "ACTIVE";
    await handleStripeEvent(ended, NOW);
    expect(acme).toMatchObject({ billingStatus: "ACTIVE", stripeSubscriptionId: "sub_AcmeLtd000001" });
    // The live subscription's own deletion still cancels it.
    await handleStripeEvent({ ...ended, id: "evt_live_deleted", data: { object: { ...ended.data.object, id: "sub_AcmeLtd000001" } } }, NOW);
    expect(acme.billingStatus).toBe("CANCELED");
  });

  it("an in-app Checkout moves the business onto the plan it chose", async () => {
    t().plan.rows.push({ id: "plan-studio", name: "Studio", stripePriceId: "price_Studio01", modules: ["portal"] });
    const checkout: StripeEventLike = {
      id: "evt_inapp_checkout",
      type: "checkout.session.completed",
      created: nowSecs,
      data: { object: { id: "cs_1", object: "checkout.session", client_reference_id: "w-acme", customer: "cus_AcmeLtd000001", subscription: "sub_AcmeLtd000001", payment_status: "paid", metadata: { workspaceId: "w-acme", planId: "plan-studio" } } },
    };
    expect(await handleStripeEvent(checkout, NOW)).toBe("updated");
    expect(t().workspace.rows.find((w) => w.id === "w-acme")).toMatchObject({ planId: "plan-studio", billingStatus: "ACTIVE" });
  });

  it("a fresh ledger event for a business not made yet is sent back to Stripe, not recorded", async () => {
    const early: StripeEventLike = { ...fixture("invoice.paid"), id: "evt_early_invoice", created: nowSecs };
    const o = early.data.object as Record<string, unknown>;
    o.customer = "cus_NotYetMade01";
    o.metadata = {};
    delete o.subscription;
    delete o.parent;
    await expect(handleStripeEvent(early, NOW)).rejects.toBeInstanceOf(StripeEventNotReadyError);
    expect(t().stripeEvent.rows).toHaveLength(0);
    // Once the business exists, Stripe's retry lands in the ledger.
    t().workspace.rows.push({ id: "w-new", slug: "new", billingStatus: "ACTIVE", planId: null, pastDueSince: null, stripeCustomerId: "cus_NotYetMade01", stripeSubscriptionId: null });
    expect(await handleStripeEvent(early, NOW)).toBe("updated");
    expect(t().billingInvoice.rows[0]).toMatchObject({ workspaceId: "w-new" });
    // A day later it is given up on and recorded, as before.
    const stale = { ...early, id: "evt_stale", data: { object: { ...o, customer: "cus_Nobody000001" } } };
    expect(await handleStripeEvent(stale, new Date(NOW.getTime() + 25 * 60 * 60 * 1000))).toBe("no_workspace");
  });

  it("a late open copy of a paid invoice doesn't undo the payment", async () => {
    await handleStripeEvent(fixture("invoice.paid"), NOW);
    const late = fixture("invoice.paid");
    late.id = "evt_late_finalized";
    late.type = "invoice.finalized";
    Object.assign(late.data.object, { status: "open", amount_paid: 0 });
    await handleStripeEvent(late, NOW);
    expect(t().billingInvoice.rows).toHaveLength(1);
    expect(t().billingInvoice.rows[0].status).toBe("paid");
  });

  it("a refund stored while pending that then fails stops counting as money back", async () => {
    await handleStripeEvent(fixture("invoice.paid"), NOW);
    await handleStripeEvent(fixture("charge.succeeded"), NOW);
    const pending = fixture("refund.created");
    Object.assign(pending.data.object, { status: "pending" });
    await handleStripeEvent(pending, NOW);
    expect(t().billingPayment.rows[0].amountRefunded).toBe(1000);
    const failed = fixture("refund.created");
    failed.id = "evt_refund_failed";
    failed.type = "refund.updated";
    Object.assign(failed.data.object, { status: "failed" });
    await handleStripeEvent(failed, NOW);
    expect(t().billingRefund.rows).toHaveLength(0);
    expect(t().billingPayment.rows[0]).toMatchObject({ amountRefunded: 0, status: "succeeded" });
    expect(t().billingInvoice.rows[0].amountRefunded).toBe(0);
  });
});

describe("two deliveries of one Stripe object at once (§430)", () => {
  it("make one invoice, one payment and one refund, counted once", async () => {
    const invoice = fixture("invoice.paid").data.object;
    const charge = fixture("charge.succeeded").data.object;
    const refund = fixture("refund.created").data.object;
    await Promise.all([upsertInvoice("w-acme", invoice), upsertInvoice("w-acme", invoice)]);
    const [a, b] = await Promise.all([upsertPayment("w-acme", charge), upsertPayment("w-acme", charge)]);
    expect(a.id).toBe(b.id);
    await Promise.all([upsertRefund("w-acme", a.id, refund), upsertRefund("w-acme", a.id, refund)]);
    expect(t().billingInvoice.rows).toHaveLength(1);
    expect(t().billingPayment.rows).toHaveLength(1);
    expect(t().billingRefund.rows).toHaveLength(1);
    expect(t().billingPayment.rows[0].amountRefunded).toBe(Number(refund.amount));
    expect(db.locks).toContain(`billing:invoice:${String(invoice.id)}`);
    expect(db.locks).toContain(`billing:charge:${String(charge.id)}`);
    expect(db.locks).toContain(`billing:refund:${String(refund.id)}`);
  });
});
