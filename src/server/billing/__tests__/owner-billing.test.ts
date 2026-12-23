import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Settings → Billing for an owner (§422): choosing a public plan through Checkout, and cancelling
 * a card subscription at the period end, online. A business already paying by card is sent to
 * the portal rather than given a second subscription; Gitwork and complimentary workspaces are
 * never billed; only owners can do either.
 */

const db = vi.hoisted(() => ({ tables: {} as Record<string, ReturnType<typeof import("./fake-db").makeTable>> }));
const stripe = vi.hoisted(() => ({
  on: true,
  sessions: [] as Array<Record<string, unknown>>,
  updates: [] as Array<{ id: string; patch: Record<string, unknown> }>,
  open: [] as Array<{ id: string; metadata?: Record<string, unknown> }>,
  expired: [] as string[],
}));

vi.mock("@/server/proposals", () => ({ DEFAULT_WORKSPACE_SLUG: "gitwork" }));
vi.mock("@/server/auth/effective-user", () => ({ ForbiddenError: class extends Error {} }));
vi.mock("@/server/billing/notify", () => ({ emailTrialEnding: vi.fn(async () => undefined) }));
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: vi.fn(async () => undefined) }));
vi.mock("@/server/billing/seats", () => ({ countActiveSeats: vi.fn(async () => 3) }));
vi.mock("@/server/billing/plans", () => ({ listPublicPlans: vi.fn(async () => []) }));
vi.mock("@/server/billing/stripe", () => ({
  billingConfigured: () => stripe.on,
  createCustomer: vi.fn(async () => ({ id: "cus_New000001" })),
  createCheckoutSession: vi.fn(async (input: Record<string, unknown>) => {
    stripe.sessions.push(input);
    return { url: "https://checkout.stripe.com/c/pay/cs_1" };
  }),
  createPortalSession: vi.fn(async () => ({ url: "https://billing.stripe.com/p/1" })),
  retrieveSubscription: vi.fn(async () => ({})),
  updateSubscription: vi.fn(async (id: string, patch: Record<string, unknown>) => {
    stripe.updates.push({ id, patch });
  }),
  updateSubscriptionQuantity: vi.fn(async () => undefined),
  SIGNUP_CHECKOUT_KIND: "signup",
  listOpenCheckoutSessions: vi.fn(async () => stripe.open),
  expireCheckoutSession: vi.fn(async (id: string) => {
    stripe.expired.push(id);
  }),
}));
vi.mock("@/lib/prisma", async () => {
  const { makeTable } = await import("./fake-db");
  db.tables = { workspace: makeTable("w"), plan: makeTable("plan"), billingEvent: makeTable("ev") };
  return { prisma: { ...db.tables } };
});

import type { EffectiveUser } from "@/server/auth/effective-user";
import { setOwnerCancellation, startCheckout } from "../workspace-billing";

const t = () => db.tables;
const owner = (workspaceId = "w-acme") => ({ id: "u1", email: "ada@acme.test", role: "SUPER_ADMIN", workspaceId }) as unknown as EffectiveUser;
const ws = (id: string) => t().workspace.rows.find((w) => w.id === id)!;

beforeEach(() => {
  for (const table of Object.values(db.tables)) table.reset();
  stripe.on = true;
  stripe.sessions = [];
  stripe.updates = [];
  stripe.open = [];
  stripe.expired = [];
  t().plan.rows.push(
    { id: "plan-team", name: "Team", priceModel: "PER_SEAT", seatLimit: null, stripePriceId: "price_Team01", public: true, archivedAt: null, modules: [] },
    { id: "plan-small", name: "Small", priceModel: "PER_SEAT", seatLimit: 2, stripePriceId: "price_Small1", public: true, archivedAt: null, modules: [] },
    { id: "plan-private", name: "Private", priceModel: "FLAT", seatLimit: null, stripePriceId: "price_Priv01", public: false, archivedAt: null, modules: [] },
  );
  t().workspace.rows.push(
    { id: "w-acme", slug: "acme", name: "Acme", billingStatus: "TRIALING", planId: "plan-team", trialEndsAt: new Date(Date.now() + 10 * 86_400_000), stripeCustomerId: null, stripeSubscriptionId: null },
    { id: "w-paid", slug: "paid", name: "Paid", billingStatus: "ACTIVE", planId: "plan-team", trialEndsAt: null, stripeCustomerId: "cus_Paid", stripeSubscriptionId: "sub_Paid" },
    { id: "w-gitwork", slug: "gitwork", name: "Gitwork", billingStatus: "COMPLIMENTARY", planId: null, trialEndsAt: null, stripeCustomerId: null, stripeSubscriptionId: null },
  );
});

describe("choosing a plan", () => {
  it("closes the business's earlier open Checkout first, so two can't both be paid (§430)", async () => {
    Object.assign(ws("w-acme"), { stripeCustomerId: "cus_Acme" });
    stripe.open = [
      { id: "cs_old", metadata: { workspaceId: "w-acme" } },
      { id: "cs_signup", metadata: { kind: "signup" } },
      { id: "cs_other", metadata: { workspaceId: "w-other" } },
    ];
    await startCheckout(owner(), { planId: "plan-team", seats: 3 });
    expect(stripe.expired).toEqual(["cs_old"]);
    expect(stripe.sessions).toHaveLength(1);
  });


  it("opens Checkout for a public plan, never with fewer seats than the team", async () => {
    await startCheckout(owner(), { planId: "plan-team", seats: 1 });
    expect(stripe.sessions[0]).toMatchObject({ workspaceId: "w-acme", customerId: "cus_New000001", priceId: "price_Team01", quantity: 3, planId: "plan-team" });
    await startCheckout(owner(), { planId: "plan-team", seats: 7 });
    expect(stripe.sessions[1]).toMatchObject({ quantity: 7 });
    // The rest of the trial carries over.
    expect(stripe.sessions[0].trialEnd).toEqual(ws("w-acme").trialEndsAt);
  });

  it("refuses a plan that isn't public, or too small for the team", async () => {
    await expect(startCheckout(owner(), { planId: "plan-private" })).rejects.toMatchObject({ status: 409 });
    await expect(startCheckout(owner(), { planId: "plan-small", seats: 2 })).rejects.toThrow(/up to 2 seats/);
    expect(stripe.sessions).toHaveLength(0);
  });

  it("sends a business already paying by card to the portal, not a second subscription", async () => {
    await expect(startCheckout(owner("w-paid"), { planId: "plan-team" })).rejects.toThrow(/Manage card and invoices/);
    expect(stripe.sessions).toHaveLength(0);
  });

  it("says payments aren't on yet while Stripe is off", async () => {
    stripe.on = false;
    await expect(startCheckout(owner(), { planId: "plan-team" })).rejects.toThrow(/aren't switched on/);
  });
});

describe("cancelling online", () => {
  it("ends the subscription at the period end, or takes that back, and records both", async () => {
    await setOwnerCancellation(owner("w-paid"), true);
    await setOwnerCancellation(owner("w-paid"), false);
    expect(stripe.updates).toEqual([
      { id: "sub_Paid", patch: { cancelAtPeriodEnd: true } },
      { id: "sub_Paid", patch: { cancelAtPeriodEnd: false } },
    ]);
    expect(t().billingEvent.rows.map((e) => e.byUserId)).toEqual(["u1", "u1"]);
  });

  it("has nothing to cancel without a card subscription", async () => {
    await expect(setOwnerCancellation(owner(), true)).rejects.toMatchObject({ status: 409 });
  });

  it("is for owners only", async () => {
    const admin = { ...owner("w-paid"), role: "ADMIN" } as unknown as EffectiveUser;
    await expect(setOwnerCancellation(admin, true)).rejects.toThrow(/owners/);
    await expect(startCheckout(admin, { planId: "plan-team" })).rejects.toThrow(/owners/);
  });
});

describe("Gitwork", () => {
  it("can neither choose a plan nor cancel, and is left exactly as it was", async () => {
    const before = JSON.stringify(ws("w-gitwork"));
    await expect(startCheckout(owner("w-gitwork"), { planId: "plan-team" })).rejects.toMatchObject({ status: 404 });
    await expect(setOwnerCancellation(owner("w-gitwork"), true)).rejects.toMatchObject({ status: 404 });
    expect(JSON.stringify(ws("w-gitwork"))).toBe(before);
    expect(stripe.sessions).toHaveLength(0);
    expect(stripe.updates).toHaveLength(0);
  });
});
