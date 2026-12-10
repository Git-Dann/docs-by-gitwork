import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Public sign-up (§272): nothing is made until the emailed link is used with the password
 * chosen at the start, and what is made is a TRIALING business, never a complimentary one.
 */

type Row = { id: string; email: string; tokenHash: string; payload: unknown; expiresAt: Date; usedAt: Date | null };

const db = vi.hoisted(() => ({
  rows: [] as Row[],
  users: [] as Array<{ id: string; email: string }>,
  emails: [] as Array<{ to: string; subject: string; text: string }>,
  created: [] as Array<Record<string, unknown>>,
  welcomed: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/server/email", () => ({
  escapeHtml: (s: string) => s,
  sendWorkspaceEmail: vi.fn(async (m: { to: string; subject: string; text: string }) => {
    db.emails.push(m);
    return { ok: true };
  }),
}));
vi.mock("@/server/welcome", () => ({
  sendWelcomeEmail: vi.fn(async (input: Record<string, unknown>) => {
    db.welcomed.push(input);
    return true;
  }),
}));
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: vi.fn(async () => undefined) }));
vi.mock("@/server/permissions", () => ({ recomputeMember: vi.fn(async () => undefined) }));
vi.mock("@/server/billing/plans", () => ({
  getDefaultPlan: vi.fn(async () => ({ id: "plan-team", modules: ["portal", "docs"], trialDays: 21 })),
}));
vi.mock("@/server/platform/workspaces", () => ({
  createBusinessWorkspace: vi.fn(async (input: Record<string, unknown>) => {
    db.created.push(input);
    return { id: "w-new", slug: "acme", modules: input.modules };
  }),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findUnique: vi.fn(async ({ where }: { where: { email: string } }) => db.users.find((u) => u.email === where.email) ?? null),
      create: vi.fn(async ({ data }: { data: { email: string } }) => {
        const u = { id: `u${db.users.length + 1}`, email: data.email, memberships: [{ id: "m-new" }] };
        db.users.push(u);
        return u;
      }),
    },
    signupVerification: {
      create: vi.fn(async ({ data }: { data: Omit<Row, "id" | "usedAt"> }) => {
        db.rows.push({ id: `s${db.rows.length + 1}`, usedAt: null, ...data });
      }),
      updateMany: vi.fn(async ({ where, data }: { where: { id?: string; email?: string }; data: { usedAt: Date } }) => {
        const hit = db.rows.filter((r) => r.usedAt === null && (where.id ? r.id === where.id : r.email === where.email));
        hit.forEach((r) => (r.usedAt = data.usedAt));
        return { count: hit.length };
      }),
      findFirst: vi.fn(async ({ where }: { where: { tokenHash: string } }) =>
        db.rows.find((r) => r.tokenHash === where.tokenHash && r.usedAt === null && r.expiresAt > new Date()) ?? null,
      ),
    },
  },
}));

import { SignupError, checkSignup, completeSignup, requestSignup } from "../signup";

const FORM = { businessName: "Acme Studio", name: "Ada Owner", email: "Ada@Acme.test", password: "correct horse battery" };
const tokenFromEmail = () => {
  const m = /token=([A-Za-z0-9_-]+)/.exec(db.emails.at(-1)?.text ?? "");
  return m ? decodeURIComponent(m[1]) : "";
};

beforeEach(() => {
  db.rows = [];
  db.users = [];
  db.emails = [];
  db.created = [];
  db.welcomed = [];
});

describe("checkSignup", () => {
  it("normalises the email and refuses what can't be a new business", () => {
    expect(checkSignup(FORM).email).toBe("ada@acme.test");
    expect(() => checkSignup({ ...FORM, email: "dan@gitwork.co.uk" })).toThrow(SignupError);
    expect(() => checkSignup({ ...FORM, businessName: "Gitwork" })).toThrow(SignupError);
    expect(() => checkSignup({ ...FORM, password: "short" })).toThrow(SignupError);
    expect(() => checkSignup({ ...FORM, name: "" })).toThrow(SignupError);
    expect(() => checkSignup({ ...FORM, email: "not-an-email" })).toThrow(SignupError);
  });
});

describe("the sign-up flow", () => {
  it("creates nothing at step 1, and a TRIALING business on the default plan at step 2", async () => {
    await requestSignup(FORM);
    expect(db.created).toEqual([]);
    expect(db.users).toEqual([]);
    expect(db.rows).toHaveLength(1);
    expect(JSON.stringify(db.rows[0].payload)).not.toContain(FORM.password);

    const now = new Date("2026-12-10T12:00:00Z");
    const result = await completeSignup(tokenFromEmail(), FORM.password, now);
    expect(result).toEqual({ ok: true, email: "ada@acme.test", workspaceId: "w-new" });
    expect(db.created).toHaveLength(1);
    expect(db.created[0]).toMatchObject({
      name: "Acme Studio",
      modules: ["portal", "docs"],
      billing: { planId: "plan-team", trialEndsAt: new Date(now.getTime() + 21 * 86_400_000) },
    });
    // The welcome email (§274) goes to the owner of the business just made, with its trial.
    expect(db.welcomed).toEqual([
      { workspaceId: "w-new", to: "ada@acme.test", ownerName: "Ada Owner", trialEndsAt: new Date(now.getTime() + 21 * 86_400_000) },
    ]);
  });

  it("refuses the wrong password, then still accepts the right one", async () => {
    await requestSignup(FORM);
    const token = tokenFromEmail();
    expect(await completeSignup(token, "not the password")).toMatchObject({ ok: false, status: 400 });
    expect(db.created).toEqual([]);
    expect(db.welcomed).toEqual([]);
    expect(await completeSignup(token, FORM.password)).toMatchObject({ ok: true });
  });

  it("a link works once", async () => {
    await requestSignup(FORM);
    const token = tokenFromEmail();
    expect(await completeSignup(token, FORM.password)).toMatchObject({ ok: true });
    expect(await completeSignup(token, FORM.password)).toMatchObject({ ok: false });
    expect(db.created).toHaveLength(1);
  });

  it("an address that already has an account gets a notice, not a link, and nothing is stored", async () => {
    db.users.push({ id: "u-old", email: "ada@acme.test" });
    await requestSignup(FORM);
    expect(db.rows).toEqual([]);
    expect(db.emails.at(-1)?.subject).toBe("You already have a Foundry account");
    expect(db.emails.at(-1)?.text).not.toContain("token=");
  });
});
