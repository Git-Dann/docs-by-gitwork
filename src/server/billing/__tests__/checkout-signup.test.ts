import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Buying Foundry by card (§422), against an in-memory database: the pending sign-up and its
 * Checkout session, then Stripe's `checkout.session.completed` making the business through the
 * shared sign-up path. Covers: refused before anyone pays when the email has an account or the
 * plan can't be bought; one business however often Stripe delivers; a Checkout that isn't a
 * sign-up never makes one; an unknown pending id makes nothing; the welcome page's poll; a
 * failure gives the claim back for Stripe's retry; and Gitwork is never touched.
 */

const db = vi.hoisted(() => ({ tables: {} as Record<string, ReturnType<typeof import("./fake-db").makeTable>> }));
const mail = vi.hoisted(() => ({ sent: [] as Array<{ to: string; subject: string; text: string }>, welcomed: [] as unknown[] }));
const made = vi.hoisted(() => ({ fail: false }));

vi.mock("@/server/proposals", () => ({ DEFAULT_WORKSPACE_SLUG: "gitwork" }));
vi.mock("@/server/auth/effective-user", () => ({ ForbiddenError: class extends Error {} }));
vi.mock("@/server/billing/notify", () => ({ emailTrialEnding: vi.fn(async () => undefined) }));
vi.mock("@/server/email", () => ({
  escapeHtml: (s: string) => s,
  sendWorkspaceEmail: vi.fn(async (m: { to: string; subject: string; text: string }) => {
    mail.sent.push(m);
    return { ok: true };
  }),
}));
vi.mock("@/server/welcome", () => ({ sendWelcomeEmail: vi.fn(async (m: unknown) => mail.welcomed.push(m)) }));
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: vi.fn(async () => undefined) }));
vi.mock("@/server/permissions", () => ({ recomputeMember: vi.fn(async () => undefined) }));
vi.mock("@/server/auth/password-reset", () => ({
  MIN_PASSWORD_LENGTH: 10,
  issueSetPasswordLink: vi.fn(async (userId: string) => `https://foundry.test/reset-password?token=for-${userId}`),
}));
vi.mock("@/server/billing/plans", () => ({
  getDefaultPlan: vi.fn(async () => null),
  getLivePlan: vi.fn(async (id: string) => db.tables.plan.rows.find((p) => p.id === id && !p.archivedAt) ?? null),
}));
vi.mock("@/server/platform/workspaces", () => ({
  seedNewBusinessTemplates: vi.fn(async () => undefined),
  createBusinessWorkspace: vi.fn(async (input: { name: string; baseSlug: string; modules: string[] | null; billing: Record<string, unknown> }) => {
    if (made.fail) throw new Error("database is down");
    const b = input.billing;
    const row = await db.tables.workspace.create({
      data: {
        name: input.name,
        slug: input.baseSlug,
        billingStatus: b.status ?? "TRIALING",
        planId: b.planId,
        stripeCustomerId: b.stripeCustomerId ?? null,
        stripeSubscriptionId: b.stripeSubscriptionId ?? null,
        billingSeats: b.billingSeats ?? null,
      },
    });
    return { id: row.id, slug: row.slug, modules: input.modules ?? [] };
  }),
}));
vi.mock("@/lib/prisma", async () => {
  const { makeTable } = await import("./fake-db");
  db.tables = {
    workspace: makeTable("w"),
    stripeEvent: makeTable("se"),
    billingEvent: makeTable("ev"),
    plan: makeTable("plan"),
    signupVerification: makeTable("sv", { usedAt: null }),
    user: makeTable("u"),
    workspaceMember: makeTable("m"),
    billingInvoice: makeTable("inv"),
    billingPayment: makeTable("pay"),
    billingRefund: makeTable("ref"),
  };
  // A user is made with its membership; the fake returns the shape signup reads.
  const user = db.tables.user;
  const create = user.create;
  user.create = async ({ data }: { data: Record<string, unknown> }) => {
    const { memberships, ...rest } = data as { memberships?: { create: Record<string, unknown> } };
    const row = await create({ data: rest });
    const m = await db.tables.workspaceMember.create({ data: { userId: row.id, ...(memberships?.create ?? {}) } });
    return { ...row, memberships: [{ id: m.id }] };
  };
  const prisma: Record<string, unknown> = { ...db.tables };
  prisma.$transaction = async (fn: (tx: unknown) => unknown) => fn(prisma);
  return { prisma };
});

import { createHash } from "node:crypto";
import { handleStripeEvent, type StripeEventLike } from "../workspace-billing";
import { checkoutSignupStatus, createSignupBusiness, startSignupCheckout, SignupError } from "../signup";
import { isSignupCheckoutEvent } from "../checkout-signup";
import { TERMS_VERSION } from "@/lib/legal";

const NOW = new Date("2026-12-22T12:00:00Z");
const t = () => db.tables;
const FORM = { planId: "plan-team", businessName: "Acme Studio", name: "Ada Owner", email: "ada@acme.test", seats: 4, acceptTerms: true };
const session = { id: "cs_test_Acme000001", url: "https://checkout.stripe.com/c/pay/cs_test_Acme000001" };
const createSession = vi.fn(async () => session);

function completed(pendingId: string, over: { id?: string; metadata?: Record<string, unknown> } = {}): StripeEventLike {
  return {
    id: over.id ?? "evt_checkout_1",
    type: "checkout.session.completed",
    data: {
      object: {
        id: session.id,
        object: "checkout.session",
        client_reference_id: pendingId,
        customer: "cus_NewAcme00001",
        subscription: "sub_NewAcme00001",
        payment_status: "paid",
        amount_total: 6000,
        metadata: over.metadata ?? { kind: "signup", pendingId },
      },
    },
  } as unknown as StripeEventLike;
}

const gitwork = () => t().workspace.rows.find((w) => w.slug === "gitwork");

beforeEach(() => {
  for (const table of Object.values(db.tables)) table.reset();
  mail.sent = [];
  mail.welcomed = [];
  made.fail = false;
  createSession.mockClear();
  t().plan.rows.push(
    { id: "plan-team", name: "Team", modules: ["portal", "docs"], priceModel: "PER_SEAT", seatLimit: null, trialDays: 14, stripePriceId: "price_Team01", public: true, requiresCard: true, archivedAt: null },
    { id: "plan-hidden", name: "Hidden", modules: [], priceModel: "FLAT", seatLimit: null, trialDays: 0, stripePriceId: "price_Hidden1", public: false, requiresCard: true, archivedAt: null },
    { id: "plan-free", name: "Free", modules: [], priceModel: "FLAT", seatLimit: null, trialDays: 30, stripePriceId: null, public: true, requiresCard: false, archivedAt: null },
  );
  t().workspace.rows.push({ id: "w-gitwork", slug: "gitwork", billingStatus: "COMPLIMENTARY", planId: null, stripeCustomerId: "cus_Gitwork00001", stripeSubscriptionId: null });
});

async function start() {
  await startSignupCheckout(FORM, createSession, NOW);
  return t().signupVerification.rows[0];
}

describe("starting a card-first sign-up", () => {
  it("holds the details and opens Checkout for the plan's price, seats and trial", async () => {
    const out = await startSignupCheckout(FORM, createSession, NOW);
    expect(out).toEqual({ url: session.url });
    const row = t().signupVerification.rows[0];
    expect(row).toMatchObject({ email: "ada@acme.test", usedAt: null, payload: { kind: "checkout", businessName: "Acme Studio", ownerName: "Ada Owner", planId: "plan-team", seats: 4 } });
    expect(createSession).toHaveBeenCalledWith({ pendingId: row.id, priceId: "price_Team01", quantity: 4, trialDays: 14, email: "ada@acme.test" });
    // The welcome page finds it by the session id's hash, and nothing else can.
    expect(row.tokenHash).toBe(createHash("sha256").update(session.id).digest("hex"));
    expect(t().workspace.rows).toHaveLength(1);
  });

  it("refuses an email that already has an account, before anyone pays", async () => {
    t().user.rows.push({ id: "u-ada", email: "ada@acme.test" });
    await expect(startSignupCheckout(FORM, createSession, NOW)).rejects.toMatchObject({ status: 409 });
  });

  it("refuses to open Checkout until the Terms box is ticked, and holds nothing (§425)", async () => {
    await expect(startSignupCheckout({ ...FORM, acceptTerms: false }, createSession, NOW)).rejects.toThrow(/agree to the Terms/);
    expect(t().signupVerification.rows).toHaveLength(0);
    expect(createSession).not.toHaveBeenCalled();
    expect(t().signupVerification.rows).toHaveLength(0);
  });

  it("refuses a plan that isn't public, has no card or no price, or doesn't exist", async () => {
    for (const planId of ["plan-hidden", "plan-free", "plan-nope"]) {
      await expect(startSignupCheckout({ ...FORM, planId }, createSession, NOW)).rejects.toThrow(SignupError);
    }
    expect(createSession).not.toHaveBeenCalled();
  });
});

describe("Stripe says it was paid for", () => {
  it("makes the business ACTIVE on the plan, with its customer, subscription and seats, and emails a set-password link", async () => {
    const row = await start();
    expect(await handleStripeEvent(completed(row.id), NOW)).toBe("updated");
    const ws = t().workspace.rows.find((w) => w.slug !== "gitwork")!;
    expect(ws).toMatchObject({
      name: "Acme Studio",
      billingStatus: "ACTIVE",
      planId: "plan-team",
      stripeCustomerId: "cus_NewAcme00001",
      stripeSubscriptionId: "sub_NewAcme00001",
      billingSeats: 4,
    });
    const owner = t().user.rows.find((u) => u.email === "ada@acme.test")!;
    expect(owner.passwordHash).toBeNull();
    // The Terms ticked on the form are stored on the owner and the business (§425).
    expect(owner).toMatchObject({ termsAcceptedVersion: TERMS_VERSION });
    expect(ws).toMatchObject({ termsAcceptedVersion: TERMS_VERSION, termsAcceptedById: owner.id });
    expect(t().workspaceMember.rows[0]).toMatchObject({ userId: owner.id, workspaceId: ws.id, role: "SUPER_ADMIN" });
    expect(mail.sent.at(-1)!.text).toContain(`reset-password?token=for-${owner.id}`);
    expect(mail.welcomed).toHaveLength(0);
    expect(t().signupVerification.rows[0].usedAt).toEqual(NOW);
    expect(t().billingEvent.rows.at(-1)).toMatchObject({ workspaceId: ws.id, summary: "Bought online: Team, 4 seats", amount: 6000 });
    expect(await checkoutSignupStatus(session.id)).toEqual({ status: "ready" });
  });

  it("makes one business however often Stripe delivers", async () => {
    const row = await start();
    await handleStripeEvent(completed(row.id), NOW);
    expect(await handleStripeEvent(completed(row.id), NOW)).toBe("duplicate");
    // The same session under a new event id (a resend) is still one business.
    expect(await handleStripeEvent(completed(row.id, { id: "evt_checkout_2" }), NOW)).toBe("unchanged");
    expect(t().workspace.rows.filter((w) => w.slug !== "gitwork")).toHaveLength(1);
    expect(t().user.rows).toHaveLength(1);
  });

  it("ignores a Checkout that isn't a sign-up's, and never makes a business from one", async () => {
    const row = await start();
    const notSignup = completed(row.id, { metadata: { workspaceId: "w-gitwork" } });
    expect(isSignupCheckoutEvent(notSignup)).toBe(false);
    await handleStripeEvent(notSignup, NOW);
    expect(t().workspace.rows).toHaveLength(1);
    expect(t().signupVerification.rows[0].usedAt).toBeNull();
    expect(isSignupCheckoutEvent({ ...completed(row.id), type: "invoice.paid" } as StripeEventLike)).toBe(false);
  });

  it("a delayed payment: nothing when it completes unpaid, the business when the payment arrives (§430)", async () => {
    const row = await start();
    const unpaid = completed(row.id, { id: "evt_unpaid" });
    (unpaid.data.object as Record<string, unknown>).payment_status = "unpaid";
    expect(await handleStripeEvent(unpaid, NOW)).toBe("unchanged");
    expect(t().workspace.rows).toHaveLength(1);
    const paid = { ...completed(row.id, { id: "evt_async" }), type: "checkout.session.async_payment_succeeded" } as StripeEventLike;
    expect(isSignupCheckoutEvent(paid)).toBe(true);
    expect(await handleStripeEvent(paid, NOW)).toBe("updated");
    expect(t().workspace.rows.filter((w) => w.slug !== "gitwork")).toHaveLength(1);
  });

  it("makes nothing for a pending sign-up it can't find, or one that isn't a checkout", async () => {
    expect(await handleStripeEvent(completed("sv-missing"), NOW)).toBe("no_workspace");
    await t().signupVerification.create({ data: { email: "x@y.test", tokenHash: "h", payload: { businessName: "X", ownerName: "X", passwordHash: "p" }, expiresAt: NOW } });
    const trialRow = t().signupVerification.rows[0];
    expect(await handleStripeEvent(completed(trialRow.id, { id: "evt_trial" }), NOW)).toBe("no_workspace");
    expect(t().workspace.rows).toHaveLength(1);
  });

  it("gives the claim back when making the business fails, so Stripe's retry can", async () => {
    const row = await start();
    made.fail = true;
    await expect(handleStripeEvent(completed(row.id), NOW)).rejects.toThrow(/database is down/);
    expect(t().signupVerification.rows[0].usedAt).toBeNull();
    expect(await checkoutSignupStatus(session.id)).toEqual({ status: "pending" });
    made.fail = false;
    expect(await handleStripeEvent(completed(row.id), NOW)).toBe("updated");
    expect(t().workspace.rows.filter((w) => w.slug !== "gitwork")).toHaveLength(1);
  });

  it("makes the workspace and its owner together, so an owner that fails leaves no business for the retry to double (§430)", async () => {
    const row = await start();
    // A transaction that rolls back like Postgres: every table as it was when it began.
    const { prisma } = await import("@/lib/prisma");
    const p = prisma as unknown as { $transaction: (fn: (tx: unknown) => unknown) => Promise<unknown> };
    const plain = p.$transaction;
    p.$transaction = async (fn) => {
      const snap = Object.values(t()).map((table) => [table.rows, [...table.rows]] as const);
      try {
        return await fn(prisma);
      } catch (error) {
        for (const [rows, copy] of snap) rows.splice(0, rows.length, ...copy);
        throw error;
      }
    };
    const create = t().user.create;
    t().user.create = async () => {
      throw new Error("owner insert failed");
    };
    try {
      await expect(handleStripeEvent(completed(row.id), NOW)).rejects.toThrow(/owner insert failed/);
      expect(t().workspace.rows.filter((w) => w.slug !== "gitwork")).toHaveLength(0);
      expect(t().signupVerification.rows[0].usedAt).toBeNull();
      t().user.create = create;
      expect(await handleStripeEvent(completed(row.id, { id: "evt_checkout_retry" }), NOW)).toBe("updated");
      expect(t().workspace.rows.filter((w) => w.slug !== "gitwork")).toHaveLength(1);
    } finally {
      t().user.create = create;
      p.$transaction = plain;
    }
  });

  it("keeps the claim once the business exists, so a failure after it can't make a second one", async () => {
    const row = await start();
    // The business is made, then writing its timeline line fails.
    const create = t().billingEvent.create;
    const spy = vi.spyOn(t().billingEvent, "create").mockImplementation(async (args: { data: Record<string, unknown> }) => {
      if (String(args.data.summary).startsWith("Bought online")) throw new Error("database blip");
      return create(args);
    });
    try {
      expect(await handleStripeEvent(completed(row.id), NOW)).toBe("updated");
    } finally {
      spy.mockRestore();
    }
    expect(t().signupVerification.rows[0].usedAt).toEqual(NOW);
    const made = t().workspace.rows.filter((w) => w.slug !== "gitwork");
    expect(made).toHaveLength(1);
    expect(t().signupVerification.rows[0].payload).toMatchObject({ workspaceId: made[0].id });
    // A resend of the same session under a new event id does nothing.
    expect(await handleStripeEvent(completed(row.id, { id: "evt_checkout_2" }), NOW)).toBe("unchanged");
    expect(t().workspace.rows.filter((w) => w.slug !== "gitwork")).toHaveLength(1);
  });

  it("never touches Gitwork, even when the session names Gitwork's Stripe customer", async () => {
    const before = JSON.stringify(gitwork());
    const row = await start();
    await handleStripeEvent({ ...completed(row.id), data: { object: { ...completed(row.id).data.object, customer: "cus_Gitwork00001" } } } as StripeEventLike, NOW);
    expect(JSON.stringify(gitwork())).toBe(before);
    expect(t().billingEvent.rows.filter((e) => e.workspaceId === "w-gitwork")).toHaveLength(0);
  });

  it("tells the welcome page nothing about a session it doesn't know", async () => {
    expect(await checkoutSignupStatus("cs_test_Unknown0001")).toEqual({ status: "unknown" });
    expect(await checkoutSignupStatus("not-a-session")).toEqual({ status: "unknown" });
  });
});

describe("an owner with no password who didn't pay by card (§424, §422)", () => {
  it("Sign up with Google gets the welcome email, not a set-password link", async () => {
    const made = await createSignupBusiness(
      {
        businessName: "Acme Studio",
        ownerName: "Sam Smith",
        email: "sam@acme.test",
        passwordHash: null,
        plan: null,
        billing: { status: "TRIALING", trialEndsAt: new Date(NOW.getTime() + 14 * 86_400_000) },
        via: "signup-google",
        terms: { version: TERMS_VERSION, acceptedAt: NOW },
      },
      NOW,
    );
    expect(mail.welcomed).toHaveLength(1);
    expect(mail.sent.some((m) => m.text.includes("reset-password"))).toBe(false);
    expect(t().user.rows.find((u) => u.id === made.userId)).toMatchObject({ email: "sam@acme.test", termsAcceptedVersion: TERMS_VERSION });
  });
});
