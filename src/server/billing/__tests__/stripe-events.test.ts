import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The Stripe webhook's effect on a workspace (§272). Runs the real handler against a
 * mocked database: idempotent by event id, and a complimentary workspace is never touched.
 */

type Ws = { id: string; billingStatus: string; pastDueSince: Date | null; stripeCustomerId: string | null; stripeSubscriptionId: string | null };

const db = vi.hoisted(() => ({
  workspaces: [] as Ws[],
  events: new Set<string>(),
  updates: [] as Array<{ id: string; data: Record<string, unknown> }>,
  alerts: [] as string[],
  failNextUpdate: false,
}));

vi.mock("@/server/proposals", () => ({ DEFAULT_WORKSPACE_SLUG: "gitwork" }));
vi.mock("@/server/auth/effective-user", () => ({ ForbiddenError: class extends Error {} }));
// The ledger (§421) has its own test (ledger-webhooks.test.ts); here it is a no-op, so these stay about status.
vi.mock("@/server/billing/ledger", () => ({
  recordBillingEvent: vi.fn(async () => {}),
  recordWebhookEvent: vi.fn(async () => true),
  upsertInvoice: vi.fn(async () => ({ id: "inv", created: true })),
  upsertPayment: vi.fn(async () => ({ id: "pay", created: true })),
  upsertRefund: vi.fn(async () => null),
}));
vi.mock("@/server/billing/notify", () => ({ emailTrialEnding: vi.fn(async () => {}) }));
vi.mock("@/server/ops-alert", () => ({
  sendOpsAlert: vi.fn(async (alert: { key: string }) => {
    db.alerts.push(alert.key);
  }),
}));
vi.mock("@/lib/prisma", async () => {
  const { Prisma } = await import("@prisma/client");
  return { prisma: {
    stripeEvent: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (db.events.has(where.id) ? { id: where.id } : null)),
      // The real table's primary key: a second claim of the same event id is refused (§430).
      create: vi.fn(async ({ data }: { data: { id: string } }) => {
        if (db.events.has(data.id)) throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "test" });
        db.events.add(data.id);
        return data;
      }),
      delete: vi.fn(async ({ where }: { where: { id: string } }) => {
        db.events.delete(where.id);
        return { id: where.id };
      }),
    },
    billingEvent: { findFirst: vi.fn(async () => null) },
    workspace: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => db.workspaces.find((w) => w.id === where.id) ?? null),
      findFirst: vi.fn(async ({ where }: { where: Partial<Ws> }) =>
        db.workspaces.find((w) =>
          (where.stripeSubscriptionId === undefined || w.stripeSubscriptionId === where.stripeSubscriptionId) &&
          (where.stripeCustomerId === undefined || w.stripeCustomerId === where.stripeCustomerId),
        ) ?? null,
      ),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        if (db.failNextUpdate) {
          db.failNextUpdate = false;
          throw new Error("database went away");
        }
        db.updates.push({ id: where.id, data });
        const w = db.workspaces.find((x) => x.id === where.id)!;
        Object.assign(w, data);
        return w;
      }),
    },
  } };
});

import { handleStripeEvent, planEventUpdate } from "../workspace-billing";

const NOW = new Date("2026-12-10T12:00:00Z");

function ws(over: Partial<Ws> = {}): Ws {
  return { id: "w-biz", billingStatus: "TRIALING", pastDueSince: null, stripeCustomerId: "cus_1", stripeSubscriptionId: null, ...over };
}

const event = (id: string, type: string, object: Record<string, unknown>) => ({ id, type, data: { object } });

beforeEach(() => {
  db.workspaces = [];
  db.events = new Set();
  db.updates = [];
  db.alerts = [];
  db.failNextUpdate = false;
});

describe("planEventUpdate", () => {
  it("never changes a complimentary workspace, for any event", () => {
    const comp = ws({ billingStatus: "COMPLIMENTARY" });
    for (const type of ["checkout.session.completed", "invoice.paid", "invoice.payment_failed", "customer.subscription.deleted", "customer.subscription.updated"]) {
      expect(planEventUpdate(event("e", type, { customer: "cus_1", status: "canceled" }), comp, NOW)).toBeNull();
    }
  });

  it("checkout completed makes the business active and records the subscription", () => {
    expect(planEventUpdate(event("e", "checkout.session.completed", { client_reference_id: "w-biz", customer: "cus_1", subscription: "sub_1", payment_status: "paid" }), ws(), NOW)).toEqual({
      stripeSubscriptionId: "sub_1",
      billingStatus: "ACTIVE",
      pastDueSince: null,
    });
  });

  it("a failed payment starts the grace clock once, and does not restart it", () => {
    expect(planEventUpdate(event("e", "invoice.payment_failed", { customer: "cus_1" }), ws({ billingStatus: "ACTIVE" }), NOW)).toMatchObject({ billingStatus: "PAST_DUE", pastDueSince: NOW });
    const earlier = new Date("2026-12-01T00:00:00Z");
    expect(planEventUpdate(event("e", "invoice.payment_failed", { customer: "cus_1" }), ws({ billingStatus: "PAST_DUE", pastDueSince: earlier }), NOW)).toMatchObject({ pastDueSince: earlier });
  });

  it("subscription updates map Stripe's status and carry the seat count", () => {
    expect(planEventUpdate(event("e", "customer.subscription.updated", { id: "sub_1", customer: "cus_1", status: "active", items: { data: [{ quantity: 4 }] } }), ws({ stripeSubscriptionId: "sub_1" }), NOW)).toEqual({
      billingSeats: 4,
      billingStatus: "ACTIVE",
      pastDueSince: null,
    });
    expect(planEventUpdate(event("e", "customer.subscription.deleted", { id: "sub_1", customer: "cus_1" }), ws({ stripeSubscriptionId: "sub_1" }), NOW)).toEqual({ billingStatus: "CANCELED" });
    // Settling an old invoice after that doesn't start it again (§467); while past due it does.
    const settled = event("e", "invoice.paid", { customer: "cus_1", subscription: "sub_1" });
    const known = { stripeSubscriptionId: "sub_1", stripeCustomerId: "cus_1" };
    expect(planEventUpdate(settled, ws({ ...known, billingStatus: "CANCELED" }), NOW)).toBeNull();
    expect(planEventUpdate(settled, ws({ ...known, billingStatus: "PAST_DUE" }), NOW)).toMatchObject({ billingStatus: "ACTIVE" });
  });
});

describe("handleStripeEvent", () => {
  it("applies an event once, and skips a second delivery of the same id", async () => {
    db.workspaces = [ws()];
    const e = event("evt_1", "invoice.paid", { customer: "cus_1", subscription: "sub_1" });
    expect(await handleStripeEvent(e, NOW)).toBe("updated");
    expect(db.workspaces[0].billingStatus).toBe("ACTIVE");
    db.workspaces[0].billingStatus = "CANCELED";
    expect(await handleStripeEvent(e, NOW)).toBe("duplicate");
    expect(db.workspaces[0].billingStatus).toBe("CANCELED");
    expect(db.updates).toHaveLength(1);
  });

  it("leaves a complimentary workspace exactly as it was, even when the customer id matches", async () => {
    db.workspaces = [ws({ id: "w-gitwork", billingStatus: "COMPLIMENTARY" })];
    expect(await handleStripeEvent(event("evt_2", "customer.subscription.deleted", { id: "sub_x", customer: "cus_1" }), NOW)).toBe("unchanged");
    expect(await handleStripeEvent(event("evt_3", "checkout.session.completed", { client_reference_id: "w-gitwork", customer: "cus_1" }), NOW)).toBe("unchanged");
    expect(db.updates).toEqual([]);
    expect(db.workspaces[0].billingStatus).toBe("COMPLIMENTARY");
  });

  it("records but ignores events it doesn't handle, and says when no workspace matches", async () => {
    expect(await handleStripeEvent(event("evt_4", "product.created", { customer: "cus_1" }), NOW)).toBe("ignored");
    expect(await handleStripeEvent(event("evt_5", "invoice.paid", { customer: "cus_unknown" }), NOW)).toBe("no_workspace");
    expect(db.events.has("evt_4")).toBe(true);
  });
});

describe("Checkout that isn't paid yet (§430)", () => {
  const completed = (payment_status: string) =>
    event("e", "checkout.session.completed", { client_reference_id: "w-biz", customer: "cus_1", subscription: "sub_1", payment_status });

  it("an unpaid completion notes the subscription but doesn't make the business ACTIVE", () => {
    expect(planEventUpdate(completed("unpaid"), ws(), NOW)).toEqual({ stripeSubscriptionId: "sub_1" });
    expect(planEventUpdate(completed("no_payment_required"), ws(), NOW)).toMatchObject({ billingStatus: "ACTIVE" });
    // A licence stays until the card payment really arrives.
    expect(planEventUpdate(completed("unpaid"), ws({ billingStatus: "LICENSED" }), NOW)).toBeNull();
  });

  it("the delayed payment arriving makes it ACTIVE", async () => {
    db.workspaces = [ws()];
    expect(await handleStripeEvent({ ...completed("unpaid"), id: "evt_unpaid" }, NOW)).toBe("updated");
    expect(db.workspaces[0]).toMatchObject({ billingStatus: "TRIALING", stripeSubscriptionId: "sub_1" });
    const later = event("evt_async", "checkout.session.async_payment_succeeded", { client_reference_id: "w-biz", customer: "cus_1", subscription: "sub_1", payment_status: "paid" });
    expect(await handleStripeEvent(later, NOW)).toBe("updated");
    expect(db.workspaces[0].billingStatus).toBe("ACTIVE");
  });
});

describe("a second subscription for one business (§430)", () => {
  it("keeps the live subscription and tells Gitwork, for the Checkout and the subscription alike", async () => {
    db.workspaces = [ws({ billingStatus: "ACTIVE", stripeSubscriptionId: "sub_1" })];
    const created = event("evt_c", "customer.subscription.created", { id: "sub_2", customer: "cus_1", status: "active", metadata: { workspaceId: "w-biz" } });
    const done = event("evt_d", "checkout.session.completed", { client_reference_id: "w-biz", customer: "cus_1", subscription: "sub_2", payment_status: "paid" });
    expect(await handleStripeEvent(created, NOW)).toBe("unchanged");
    expect(await handleStripeEvent(done, NOW)).toBe("unchanged");
    expect(db.workspaces[0].stripeSubscriptionId).toBe("sub_1");
    expect(db.updates).toEqual([]);
    expect(db.alerts).toContain("billing.second-subscription:sub_2");
  });

  it("a cancelled business subscribing again takes the new subscription", async () => {
    db.workspaces = [ws({ billingStatus: "CANCELED", stripeSubscriptionId: "sub_1" })];
    const done = event("evt_e", "checkout.session.completed", { client_reference_id: "w-biz", customer: "cus_1", subscription: "sub_2", payment_status: "paid" });
    expect(await handleStripeEvent(done, NOW)).toBe("updated");
    expect(db.workspaces[0]).toMatchObject({ billingStatus: "ACTIVE", stripeSubscriptionId: "sub_2" });
    expect(db.alerts).toEqual([]);
  });
});

describe("the event id is claimed before it is applied (§430)", () => {
  it("two deliveries at once apply it once", async () => {
    db.workspaces = [ws()];
    const e = event("evt_race", "invoice.paid", { customer: "cus_1", subscription: "sub_1" });
    const outcomes = await Promise.all([handleStripeEvent(e, NOW), handleStripeEvent(e, NOW)]);
    expect(outcomes.sort()).toEqual(["duplicate", "updated"]);
    expect(db.updates).toHaveLength(1);
  });

  it("a delivery that fails gives the claim back, so Stripe's retry runs", async () => {
    db.workspaces = [ws()];
    const e = event("evt_fail", "invoice.paid", { customer: "cus_1", subscription: "sub_1" });
    db.failNextUpdate = true;
    await expect(handleStripeEvent(e, NOW)).rejects.toThrow(/went away/);
    expect(db.events.has("evt_fail")).toBe(false);
    expect(await handleStripeEvent(e, NOW)).toBe("updated");
    expect(db.workspaces[0].billingStatus).toBe("ACTIVE");
  });
});
