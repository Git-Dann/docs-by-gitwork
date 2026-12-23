import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A licence code at sign-up (§422): checked before the email goes, a use taken only when the
 * emailed link is followed, and the business made LICENSED on the code's plan with no card. A
 * code that has run out by then makes nothing and leaves the use where it was; one already taken
 * by someone else can't be taken twice. Gitwork is never touched.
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
    licenceCode: makeTable("lc", { redemptions: 0, archivedAt: null, expiresAt: null }),
    licenceRedemption: makeTable("lr"),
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

import { hashLicenceCode } from "../licences";
import { completeSignup, requestSignup, SignupError } from "../signup";

const NOW = new Date("2026-12-22T12:00:00Z");
const t = () => db.tables;
const CODE = "FNDY-ABCD-EFGH-JK23";
const FORM = { businessName: "Acme Studio", name: "Ada Owner", email: "ada@acme.test", password: "correct horse battery", licenceCode: "abcd efgh jk23", acceptTerms: true };
const tokenFromEmail = () => {
  const m = /token=([A-Za-z0-9_-]+)/.exec(mail.sent.at(-1)?.text ?? "");
  return m ? decodeURIComponent(m[1]) : "";
};

beforeEach(() => {
  for (const table of Object.values(db.tables)) table.reset();
  mail.sent = [];
  mail.welcomed = [];
  made.fail = false;
  t().plan.rows.push({ id: "plan-team", name: "Team", modules: ["portal", "docs"], archivedAt: null });
  t().workspace.rows.push({ id: "w-gitwork", slug: "gitwork", billingStatus: "COMPLIMENTARY", planId: null });
  t().licenceCode.rows.push({ id: "lc1", codeHash: hashLicenceCode(CODE), codePrefix: "ABCD", planId: "plan-team", seats: 3, months: 12, maxRedemptions: 1, redemptions: 0, archivedAt: null, expiresAt: null });
});

describe("a licence code at sign-up", () => {
  it("makes the business LICENSED on the code's plan, with no card, once the link is followed", async () => {
    await requestSignup(FORM);
    // Nothing is taken until the link is used.
    expect(t().licenceCode.rows[0].redemptions).toBe(0);
    const out = await completeSignup(tokenFromEmail(), FORM.password, NOW);
    expect(out).toMatchObject({ ok: true, email: "ada@acme.test" });
    const ws = t().workspace.rows.find((w) => w.slug !== "gitwork")!;
    expect(ws).toMatchObject({ billingStatus: "LICENSED", planId: "plan-team", billingSeats: 3, stripeCustomerId: null });
    expect(t().licenceCode.rows[0].redemptions).toBe(1);
    expect(t().licenceRedemption.rows[0]).toMatchObject({ codeId: "lc1", workspaceId: ws.id });
    expect(mail.welcomed).toHaveLength(1);
    expect(t().workspace.rows.find((w) => w.slug === "gitwork")).toMatchObject({ billingStatus: "COMPLIMENTARY", planId: null });
  });

  it("says straight away when the code can't be used, and sends nothing", async () => {
    await expect(requestSignup({ ...FORM, licenceCode: "FNDY-ZZZZ-ZZZZ-ZZZZ" })).rejects.toThrow(SignupError);
    t().licenceCode.rows[0].redemptions = 1;
    await expect(requestSignup(FORM)).rejects.toThrow(/already been used/);
    expect(mail.sent).toHaveLength(0);
    expect(t().signupVerification.rows).toHaveLength(0);
  });

  it("makes nothing when the code was used by someone else after the email went", async () => {
    await requestSignup(FORM);
    t().licenceCode.rows[0].redemptions = 1;
    const out = await completeSignup(tokenFromEmail(), FORM.password, NOW);
    expect(out).toMatchObject({ ok: false, status: 400 });
    expect(t().workspace.rows).toHaveLength(1);
    expect(t().licenceCode.rows[0].redemptions).toBe(1);
  });

  it("gives the use back when the business can't be made", async () => {
    await requestSignup(FORM);
    made.fail = true;
    await expect(completeSignup(tokenFromEmail(), FORM.password, NOW)).rejects.toThrow(/database is down/);
    expect(t().licenceCode.rows[0].redemptions).toBe(0);
  });
});
