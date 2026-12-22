import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The billing write gate, run through the real requireAuthedUser against a mocked database
 * and session (§272). The hard rule it exists for: Gitwork and every workspace made before
 * billing (COMPLIMENTARY, the column's default) are never refused, and a lapsed trial is
 * read-only: reads work, writes get a 402.
 */

const state = vi.hoisted(() => ({
  workspace: {} as Record<string, unknown>,
  mobile: false,
}));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u1", email: "owner@acme.test" } })) }));
vi.mock("@/server/auth/request-user", () => ({
  getRequestUser: vi.fn(() => (state.mobile ? { id: "u1", email: "owner@acme.test", role: "SUPER_ADMIN", workspaceId: "w1" } : null)),
}));
vi.mock("@/server/bootstrap", () => ({ ensureBaseRecords: vi.fn() }));
vi.mock("@/server/proposals", () => ({ DEFAULT_WORKSPACE_SLUG: "gitwork" }));
vi.mock("@/lib/templates", () => ({ allowedDocTypes: vi.fn(() => []) }));
vi.mock("@/lib/prisma", () => {
  const membership = () => ({
    id: "m1",
    role: "SUPER_ADMIN",
    workspaceId: "w1",
    permissionOverrides: {},
    archivedAt: null,
    createdAt: new Date(0),
    workspace: { rolePermissions: null, ...state.workspace },
  });
  return {
    prisma: {
      user: {
        findFirst: vi.fn(async () => ({ id: "u1", email: "owner@acme.test", name: "Owner", avatarUrl: null, memberships: [membership()] })),
        findUnique: vi.fn(async () => ({ id: "u1", email: "owner@acme.test", name: "Owner", avatarUrl: null, memberships: [membership()] })),
      },
      workspaceMember: {
        findFirst: vi.fn(async () => membership()),
        findMany: vi.fn(async () => [membership()]),
      },
    },
  };
});

import { requireAuthedUser } from "@/server/auth/effective-user";
import { PaymentRequiredError, assertBillingAllowsRequest } from "../enforce";
import { WorkspaceSuspendedError } from "@/server/workspaces/gate";

const LAPSED = { billingStatus: "TRIALING", trialEndsAt: new Date(Date.now() - 86_400_000), pastDueSince: null };
const post = (path = "/api/tasks") => new Request(`https://foundry.test${path}`, { method: "POST" });
const get = (path = "/api/tasks") => new Request(`https://foundry.test${path}`);

beforeEach(() => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_x");
  state.mobile = false;
  state.workspace = { slug: "acme" };
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Gitwork and complimentary workspaces are never gated", () => {
  it("Gitwork's own workspace (no billing columns set, so the default) writes freely", async () => {
    state.workspace = { slug: "gitwork" };
    await expect(requireAuthedUser(post())).resolves.toMatchObject({ id: "u1" });
  });

  it("an explicitly COMPLIMENTARY workspace writes freely, even with a long-past trial end", async () => {
    state.workspace = { slug: "gitwork", billingStatus: "COMPLIMENTARY", trialEndsAt: new Date(0), pastDueSince: new Date(0) };
    await expect(requireAuthedUser(post())).resolves.toMatchObject({ id: "u1" });
    state.workspace = { slug: "older-client-biz", billingStatus: "COMPLIMENTARY", trialEndsAt: new Date(0) };
    await expect(requireAuthedUser(post("/api/documents/d1"))).resolves.toMatchObject({ id: "u1" });
  });
});

describe("a lapsed trial is read-only", () => {
  beforeEach(() => {
    state.workspace = { slug: "acme", ...LAPSED };
  });

  it("refuses a write with a 402", async () => {
    const err = await requireAuthedUser(post()).catch((e) => e);
    expect(err).toBeInstanceOf(PaymentRequiredError);
    expect(err.status).toBe(402);
    expect(err.message).toContain("Settings → Billing");
  });

  it("still allows reads", async () => {
    await expect(requireAuthedUser(get())).resolves.toMatchObject({ id: "u1" });
  });

  it("still allows paying, and taking someone out of the team", async () => {
    await expect(requireAuthedUser(post("/api/billing/checkout"))).resolves.toMatchObject({ id: "u1" });
    await expect(requireAuthedUser(post("/api/team/members/m2/archive"))).resolves.toMatchObject({ id: "u1" });
  });

  it("tells the iOS app plainly, with no billing link (App Store 3.1.1)", async () => {
    state.mobile = true;
    const err = await requireAuthedUser(post()).catch((e) => e);
    expect(err).toBeInstanceOf(PaymentRequiredError);
    expect(err.message).not.toMatch(/billing|card|settings/i);
  });

  it("is not gated while billing is off, because nobody could pay", async () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    await expect(requireAuthedUser(post())).resolves.toMatchObject({ id: "u1" });
  });
});

describe("a lapsed licence is read-only, with or without Stripe (§422)", () => {
  beforeEach(() => {
    state.workspace = { slug: "acme", billingStatus: "LICENSED", licensedUntil: new Date(Date.now() - 30 * 86_400_000) };
  });

  it("refuses a write with a 402, even while Stripe is off", async () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    const err = await requireAuthedUser(post()).catch((e) => e);
    expect(err).toBeInstanceOf(PaymentRequiredError);
    expect(err.message).toMatch(/licence has ended/);
  });

  it("still lets the owner enter a new code, and read", async () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    await expect(requireAuthedUser(post("/api/billing/licence"))).resolves.toMatchObject({ id: "u1" });
    await expect(requireAuthedUser(get())).resolves.toMatchObject({ id: "u1" });
  });

  it("lets a licence that never ends, or is still running, write", async () => {
    state.workspace = { slug: "acme", billingStatus: "LICENSED", licensedUntil: null };
    await expect(requireAuthedUser(post())).resolves.toMatchObject({ id: "u1" });
    state.workspace = { slug: "acme", billingStatus: "LICENSED", licensedUntil: new Date(Date.now() + 86_400_000) };
    await expect(requireAuthedUser(post())).resolves.toMatchObject({ id: "u1" });
  });

  it("never applies to Gitwork, whatever its columns say", async () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    state.workspace = { slug: "gitwork", billingStatus: "LICENSED", licensedUntil: new Date(0) };
    await expect(requireAuthedUser(post())).resolves.toMatchObject({ id: "u1" });
  });
});

describe("a suspended business is refused everywhere but signing in and out (§368)", () => {
  beforeEach(() => {
    state.workspace = { slug: "acme", billingStatus: "ACTIVE", suspendedAt: new Date() };
  });

  it("refuses reads and writes with a 403, and not as a billing problem", async () => {
    for (const req of [get(), post(), post("/api/billing/checkout"), get("/api/account/workspaces")]) {
      const err = await requireAuthedUser(req).catch((e) => e);
      expect(err).toBeInstanceOf(WorkspaceSuspendedError);
      expect(err.status).toBe(403);
      expect(err.message).toContain("This business is suspended");
    }
  });

  it("still lets them sign out", async () => {
    await expect(requireAuthedUser(post("/api/auth/signout"))).resolves.toMatchObject({ id: "u1" });
  });

  it("is refused even with billing off: a suspension is not a billing decision", async () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    await expect(requireAuthedUser(get())).rejects.toBeInstanceOf(WorkspaceSuspendedError);
  });

  it("never applies to Gitwork, even with the column set", async () => {
    state.workspace = { slug: "gitwork", suspendedAt: new Date() };
    await expect(requireAuthedUser(post())).resolves.toMatchObject({ id: "u1" });
  });
});

describe("assertBillingAllowsRequest", () => {
  it("lets an active, running-trial and in-grace business write", () => {
    const soon = new Date(Date.now() + 86_400_000);
    for (const w of [
      { billingStatus: "ACTIVE" },
      { billingStatus: "TRIALING", trialEndsAt: soon },
      { billingStatus: "PAST_DUE", pastDueSince: new Date() },
    ]) {
      expect(() => assertBillingAllowsRequest(post(), w, false)).not.toThrow();
    }
  });

  it("refuses a cancelled or long-overdue business's writes", () => {
    expect(() => assertBillingAllowsRequest(post(), { billingStatus: "CANCELED" }, false)).toThrow(PaymentRequiredError);
    expect(() => assertBillingAllowsRequest(post(), { billingStatus: "PAST_DUE", pastDueSince: new Date(0) }, false)).toThrow(PaymentRequiredError);
  });

  it("does nothing for a missing workspace (API keys, crons)", () => {
    expect(() => assertBillingAllowsRequest(post(), null, false)).not.toThrow();
  });
});
