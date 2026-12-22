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
vi.mock("@/lib/prisma", () => ({
  prisma: {
    stripeEvent: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (db.events.has(where.id) ? { id: where.id } : null)),
      create: vi.fn(async ({ data }: { data: { id: string } }) => {
        db.events.add(data.id);
        return data;
      }),
    },
    workspace: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => db.workspaces.find((w) => w.id === where.id) ?? null),
      findFirst: vi.fn(async ({ where }: { where: Partial<Ws> }) =>
        db.workspaces.find((w) =>
          (where.stripeSubscriptionId === undefined || w.stripeSubscriptionId === where.stripeSubscriptionId) &&
          (where.stripeCustomerId === undefined || w.stripeCustomerId === where.stripeCustomerId),
        ) ?? null,
      ),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        db.updates.push({ id: where.id, data });
        const w = db.workspaces.find((x) => x.id === where.id)!;
        Object.assign(w, data);
        return w;
      }),
    },
  },
}));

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
});

describe("planEventUpdate", () => {
  it("never changes a complimentary workspace, for any event", () => {
    const comp = ws({ billingStatus: "COMPLIMENTARY" });
    for (const type of ["checkout.session.completed", "invoice.paid", "invoice.payment_failed", "customer.subscription.deleted", "customer.subscription.updated"]) {
      expect(planEventUpdate(event("e", type, { customer: "cus_1", status: "canceled" }), comp, NOW)).toBeNull();
    }
  });

  it("checkout completed makes the business active and records the subscription", () => {
    expect(planEventUpdate(event("e", "checkout.session.completed", { client_reference_id: "w-biz", customer: "cus_1", subscription: "sub_1" }), ws(), NOW)).toEqual({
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
