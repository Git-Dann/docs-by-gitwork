import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The support view (CLAUDE.md §420), run through the real requireAuthedUser and the real cookie
 * check against a mocked database. The rules it exists for:
 *   - no grant, an expired one or a revoked one: no view, the person is back in Gitwork;
 *   - a live grant: reads are served as the business, as an Admin, and every write is a 403;
 *   - Gitwork's own workspace can never be viewed this way;
 *   - with no cookie, nothing changes for anyone (Gitwork included).
 */

const state = vi.hoisted(() => ({
  grant: null as null | { id: string; workspaceId: string; expiresAt: Date; revokedAt: Date | null; createdAt: Date },
  target: { id: "w-acme", slug: "acme", name: "Acme", suspendedAt: null as Date | null },
  platformAdmin: true,
  homeMember: true,
  audits: [] as { action: string; workspaceId: string }[],
  cookie: null as string | null,
}));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u-dan", email: "dan@gitwork.co.uk" } })) }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: () => (state.cookie ? { value: state.cookie } : undefined) })),
}));
vi.mock("@/server/auth/request-user", () => ({ getRequestUser: vi.fn(() => null) }));
vi.mock("@/server/bootstrap", () => ({ ensureBaseRecords: vi.fn() }));
vi.mock("@/server/proposals", () => ({ DEFAULT_WORKSPACE_SLUG: "gitwork" }));
vi.mock("@/lib/templates", () => ({ allowedDocTypes: vi.fn(() => []) }));
vi.mock("@/server/audit-log", () => ({
  recordAuditEntry: vi.fn(async (e: { action: string; workspaceId: string }) => {
    state.audits.push({ action: e.action, workspaceId: e.workspaceId });
  }),
}));
vi.mock("@/lib/prisma", () => {
  const gitworkMembership = () => ({
    id: "m-dan",
    role: "SUPER_ADMIN",
    workspaceId: "w-gitwork",
    permissions: [],
    permissionOverrides: {},
    customRole: null,
    archivedAt: null,
    createdAt: new Date(0),
    workspace: { slug: "gitwork", name: "Gitwork", rolePermissions: null, roleSettings: null, modulesRestricted: false, enabledModules: [], disabledModules: [] },
  });
  const user = () => ({
    id: "u-dan",
    email: "dan@gitwork.co.uk",
    name: "Dan",
    avatarUrl: null,
    isPlatformAdmin: state.platformAdmin,
    memberships: [gitworkMembership()],
  });
  return {
    prisma: {
      user: {
        findFirst: vi.fn(async () => user()),
        findUnique: vi.fn(async (args: { select?: { email?: boolean; isPlatformAdmin?: boolean } }) =>
          // stillPlatformAdmin reads email + isPlatformAdmin; the env list is only dan@ and harry@,
          // so a non-admin is tested with another email.
          args?.select?.isPlatformAdmin && !state.platformAdmin ? { email: "someone@gitwork.co.uk", isPlatformAdmin: false } : user(),
        ),
      },
      workspaceMember: {
        findFirst: vi.fn(async (args: { where?: { workspace?: { slug?: string } } }) => {
          if (args?.where?.workspace?.slug === "gitwork") return state.homeMember ? { id: "m-dan" } : null;
          return gitworkMembership();
        }),
        findMany: vi.fn(async () => [gitworkMembership()]),
      },
      supportGrant: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (state.grant && state.grant.id === where.id ? state.grant : null)),
        findFirst: vi.fn(async () =>
          state.grant && !state.grant.revokedAt && state.grant.expiresAt.getTime() > Date.now() ? { id: state.grant.id, expiresAt: state.grant.expiresAt } : null,
        ),
      },
      workspace: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
          where.id === state.target.id
            ? {
                ...state.target,
                rolePermissions: null,
                roleSettings: null,
                modulesRestricted: true,
                enabledModules: ["clients", "proposals"],
                disabledModules: [],
                billingStatus: "COMPLIMENTARY",
                trialEndsAt: null,
                pastDueSince: null,
                deletionScheduledFor: null,
              }
            : null,
        ),
      },
      auditLog: { findFirst: vi.fn(async () => null) },
    },
  };
});

import { requireAuthedUser } from "@/server/auth/effective-user";
import { findSessionMembership } from "@/server/auth/home-membership";
import { resolveSupportView, startSupportView, recordSupportPageView, loggablePath } from "@/server/support-access/session";
import { signToken } from "@/server/signed-token";
import { SUPPORT_COOKIE } from "@/lib/support-access";

const HOUR = 60 * 60 * 1000;
const tokenFor = (grantId = "g1", userId = "u-dan", workspaceId = "w-acme") =>
  signToken("support-view", { g: grantId, u: userId, w: workspaceId, s: Date.now() });
const req = (method: string, path: string, cookie: string | null) =>
  new Request(`https://foundry.test${path}`, { method, headers: cookie ? { cookie: `${SUPPORT_COOKIE}=${encodeURIComponent(cookie)}` } : {} });

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "test-secret-for-support-view");
  state.grant = { id: "g1", workspaceId: "w-acme", expiresAt: new Date(Date.now() + 4 * HOUR), revokedAt: null, createdAt: new Date() };
  state.target = { id: "w-acme", slug: "acme", name: "Acme", suspendedAt: null };
  state.platformAdmin = true;
  state.homeMember = true;
  state.audits = [];
  state.cookie = null;
});

afterEach(() => vi.unstubAllEnvs());

describe("with no support cookie, nothing changes", () => {
  it("a Gitwork platform admin is served Gitwork, and can write", async () => {
    await expect(requireAuthedUser(req("GET", "/api/tasks", null))).resolves.toMatchObject({ workspaceId: "w-gitwork", role: "SUPER_ADMIN" });
    const u = await requireAuthedUser(req("POST", "/api/tasks", null));
    expect(u.workspaceId).toBe("w-gitwork");
    expect(u.supportGrantId).toBeUndefined();
  });

  it("a server page resolves the person's own membership", async () => {
    const m = await findSessionMembership({ id: "u-dan" });
    expect(m?.workspaceId).toBe("w-gitwork");
  });
});

describe("a live grant", () => {
  it("serves reads as the business, as an Admin, never a Super Admin", async () => {
    const u = await requireAuthedUser(req("GET", "/api/clients", tokenFor()));
    expect(u.workspaceId).toBe("w-acme");
    expect(u.role).toBe("ADMIN");
    expect(u.supportGrantId).toBe("g1");
    expect(u.membershipId).toBe("support:g1");
  });

  it("refuses every write with 403 Read-only support view", async () => {
    for (const [method, path] of [
      ["POST", "/api/clients"],
      ["PATCH", "/api/tasks/t1"],
      ["DELETE", "/api/documents/d1"],
      ["PUT", "/api/settings/branding"],
      ["POST", "/api/billing/checkout"],
    ] as const) {
      const err = await requireAuthedUser(req(method, path, tokenFor())).catch((e) => e);
      expect(err.status, `${method} ${path}`).toBe(403);
      expect(err.message).toBe("Read-only support view");
    }
  });

  it("lets the view's own controls through", async () => {
    await expect(requireAuthedUser(req("DELETE", "/api/help/session", tokenFor()))).resolves.toMatchObject({ workspaceId: "w-acme" });
  });

  it("applies the business's own modules, not Gitwork's", async () => {
    const err = await requireAuthedUser(req("GET", "/api/pulse/scans", tokenFor())).catch((e) => e);
    expect(err.status).toBe(403);
  });

  it("server pages see the business too", async () => {
    state.cookie = tokenFor();
    const m = await findSessionMembership({ id: "u-dan" });
    expect(m?.workspaceId).toBe("w-acme");
    expect(m?.role).toBe("ADMIN");
  });
});

describe("no view without a live grant", () => {
  const servedGitwork = async (cookie: string) => {
    const u = await requireAuthedUser(req("GET", "/api/clients", cookie));
    expect(u.workspaceId).toBe("w-gitwork");
    expect(u.supportGrantId).toBeUndefined();
  };

  it("no grant", async () => {
    state.grant = null;
    await servedGitwork(tokenFor());
    expect(await resolveSupportView("u-dan", tokenFor())).toMatchObject({ status: "ended", reason: "invalid" });
  });

  it("an expired grant", async () => {
    state.grant!.expiresAt = new Date(Date.now() - 1000);
    await servedGitwork(tokenFor());
    expect(await resolveSupportView("u-dan", tokenFor())).toMatchObject({ status: "ended", reason: "expired" });
  });

  it("a revoked grant", async () => {
    state.grant!.revokedAt = new Date();
    await servedGitwork(tokenFor());
    expect(await resolveSupportView("u-dan", tokenFor())).toMatchObject({ status: "ended", reason: "revoked" });
  });

  it("a suspended business", async () => {
    state.target.suspendedAt = new Date();
    await servedGitwork(tokenFor());
  });

  it("a cookie that is tampered with, signed for someone else, or for another business", async () => {
    const good = tokenFor();
    await servedGitwork(good.slice(0, -2) + (good.endsWith("AA") ? "BB" : "AA"));
    await servedGitwork(tokenFor("g1", "u-someone-else"));
    await servedGitwork(tokenFor("g1", "u-dan", "w-other"));
    // An export link's token is not a support cookie.
    await servedGitwork(signToken("deletion-export", { g: "g1", u: "u-dan", w: "w-acme", s: 1 }));
  });

  it("someone who is no longer a platform admin, or no longer at Gitwork", async () => {
    state.platformAdmin = false;
    expect(await resolveSupportView("u-dan", tokenFor())).toMatchObject({ status: "ended" });
    state.platformAdmin = true;
    state.homeMember = false;
    expect(await resolveSupportView("u-dan", tokenFor())).toMatchObject({ status: "ended" });
  });
});

describe("Gitwork can never be viewed", () => {
  it("a grant on Gitwork's workspace opens nothing", async () => {
    state.target = { id: "w-gitwork-target", slug: "gitwork", name: "Gitwork", suspendedAt: null };
    state.grant = { id: "g2", workspaceId: "w-gitwork-target", expiresAt: new Date(Date.now() + HOUR), revokedAt: null, createdAt: new Date() };
    expect(await resolveSupportView("u-dan", tokenFor("g2", "u-dan", "w-gitwork-target"))).toMatchObject({ status: "ended", reason: "invalid" });
    await expect(startSupportView({ id: "u-dan" }, "w-gitwork-target")).rejects.toMatchObject({ status: 403 });
  });
});

describe("starting a view", () => {
  it("is refused with no live grant, and for a suspended business", async () => {
    state.grant = null;
    await expect(startSupportView({ id: "u-dan" }, "w-acme")).rejects.toMatchObject({ status: 403 });
    state.grant = { id: "g1", workspaceId: "w-acme", expiresAt: new Date(Date.now() + HOUR), revokedAt: null, createdAt: new Date() };
    state.target.suspendedAt = new Date();
    await expect(startSupportView({ id: "u-dan" }, "w-acme")).rejects.toMatchObject({ status: 409 });
  });

  it("with a live grant, signs a cookie that opens the business, and logs it in the business's log", async () => {
    const view = await startSupportView({ id: "u-dan" }, "w-acme");
    expect(view.cookie.httpOnly).toBe(true);
    expect(await resolveSupportView("u-dan", view.token)).toMatchObject({ status: "live" });
    expect(state.audits).toContainEqual({ action: "support.access.started", workspaceId: "w-acme" });
  });
});

describe("page views", () => {
  it("logs /app pages only, and only while the view is live", async () => {
    expect(loggablePath("/app/portal?x=1")).toBe("/app/portal");
    expect(loggablePath("/api/clients")).toBeNull();
    expect(await recordSupportPageView("u-dan", tokenFor(), "/app/portal")).toBe(true);
    expect(state.audits).toContainEqual({ action: "support.access.viewed", workspaceId: "w-acme" });
    state.grant!.revokedAt = new Date();
    expect(await recordSupportPageView("u-dan", tokenFor(), "/app/portal")).toBe(false);
  });
});
