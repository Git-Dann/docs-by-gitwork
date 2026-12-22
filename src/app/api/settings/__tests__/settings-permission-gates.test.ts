/**
 * The Settings routes require the page's own permission as well as Admin+ (§430): an Admin
 * the matrix has taken settings.developer / settings.integrations from can't reach the route
 * the page hides. Super Admins always pass. Also: integrations' maskKey never shows more than
 * the last four characters of a short key and never throws, and Portal's bank reveal needs
 * money access and a named person.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type User = { id: string; role: string; permissions: string[]; workspaceId: string };

const h = vi.hoisted(() => ({
  user: null as User | null,
  emailKey: null as string | null,
  revealed: 0,
}));

vi.mock("@/server/auth/effective-user", () => {
  class ForbiddenError extends Error {
    status = 403;
  }
  const rank: Record<string, number> = { GUEST: 0, DEVELOPER: 1, STAFF: 2, ADMIN: 3, SUPER_ADMIN: 4 };
  return {
    ForbiddenError,
    requireAuthedUser: vi.fn(async () => {
      if (!h.user) throw Object.assign(new Error("Unauthorized"), { status: 401 });
      return h.user;
    }),
    getEffectiveUserOrNull: vi.fn(async () => h.user),
    assertAtLeastAdmin: (u: User | null) => {
      if (u && rank[u.role] < 3) throw new ForbiddenError("Admin access required.");
    },
    assertCan: (u: User | null, check: (x: User) => boolean, label: string) => {
      if (u && !check(u)) throw new ForbiddenError(`You don't have permission to ${label}.`);
    },
    canManageClients: (u: User) => u.role === "SUPER_ADMIN" || u.permissions.includes("clients.manage"),
    canViewClientFinancials: (u: User) => u.role === "SUPER_ADMIN" || u.permissions.includes("clients.viewFinancials"),
  };
});
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: {
      findFirst: vi.fn(async () => ({ emailApiKey: h.emailKey })),
      findUnique: vi.fn(async () => null),
      update: vi.fn(async () => ({})),
    },
    user: { findUnique: vi.fn(async () => null) },
    slackWebhookSubscription: { findMany: vi.fn(async () => []) },
  },
}));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/server/workspaces/scope", () => ({
  workspaceIdForRequest: vi.fn(async () => "w1"),
  requestWorkspaceId: vi.fn(async () => "w1"),
}));
vi.mock("@/server/workspaces/home", () => ({ isGitworkWorkspace: vi.fn(async () => false) }));
vi.mock("@/server/api-keys", () => ({ listApiKeys: vi.fn(async () => []), createApiKey: vi.fn(), revokeApiKey: vi.fn(async () => true) }));
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: vi.fn(async () => undefined) }));
vi.mock("@/server/custom-hostname", () => ({ dnsInstructions: vi.fn(), isValidHostname: vi.fn(() => true), mintVerificationToken: vi.fn() }));
vi.mock("@/server/outbound-url", () => ({ assertOutboundHost: vi.fn(), assertOutboundUrl: vi.fn(), safeLocalLlmUrl: vi.fn() }));
vi.mock("@/lib/encryption", () => ({ encryptNullable: vi.fn() }));
vi.mock("@/server/smtp-password", () => ({ storeSmtpPassword: vi.fn() }));
vi.mock("@/server/slack/client", () => ({ authTest: vi.fn(), getSlackBotToken: vi.fn(() => null) }));
vi.mock("@/server/ai-provider", () => ({ DEFAULT_MODELS: { ANTHROPIC: "a", OPENAI: "o", GEMINI: "g", LOCAL: "l" } }));
vi.mock("@/server/ai-keys", () => ({ aiKeyFor: vi.fn(() => null), aiKeySource: vi.fn(() => null) }));
vi.mock("@/server/stored-secret", () => ({ readSecret: (v: string | null | undefined) => v ?? null, storeSecret: vi.fn() }));
vi.mock("@/server/clients", () => ({
  revealClientBank: vi.fn(async () => {
    h.revealed += 1;
    return { accountName: "x" };
  }),
}));
vi.mock("@/server/client-assignments", () => ({ assertClientAccessBySlug: vi.fn(async () => undefined) }));

import { GET as listKeys, POST as createKey } from "../api-keys/route";
import { DELETE as revokeKey } from "../api-keys/[id]/route";
import { GET as listHooks } from "../slack-webhooks/route";
import { GET as getHostname, DELETE as deleteHostname } from "../custom-hostname/route";
import { GET as getIntegrations, PUT as putIntegrations } from "../integrations/route";
import { GET as listModels } from "../models/route";
import { POST as revealBank } from "../../clients/[slug]/bank/route";

const ADMIN_PERMS = ["settings.developer", "settings.integrations", "settings.agents", "clients.manage"];
const as = (role: string, permissions: string[]) => {
  h.user = { id: "u1", role, permissions, workspaceId: "w1" };
};
const req = (url: string, method = "GET", body?: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, body: body ? JSON.stringify(body) : undefined });

beforeEach(() => {
  h.user = null;
  h.emailKey = null;
  h.revealed = 0;
});

describe("Settings → API keys need settings.developer", () => {
  it("refuses an Admin without it", async () => {
    as("ADMIN", ["settings.integrations"]);
    expect((await listKeys(req("/api/settings/api-keys"))).status).toBe(403);
    expect((await createKey(req("/api/settings/api-keys", "POST", { name: "k" }))).status).toBe(403);
    expect((await revokeKey(req("/api/settings/api-keys/k1", "DELETE"), { params: Promise.resolve({ id: "k1" }) })).status).toBe(403);
  });

  it("lets an Admin holding it, and a Super Admin, through", async () => {
    as("ADMIN", ADMIN_PERMS);
    expect((await listKeys(req("/api/settings/api-keys"))).status).toBe(200);
    as("SUPER_ADMIN", []);
    expect((await listKeys(req("/api/settings/api-keys"))).status).toBe(200);
  });

  it("still refuses Staff holding the permission (Admin+ stays)", async () => {
    as("STAFF", ["settings.developer"]);
    expect((await listKeys(req("/api/settings/api-keys"))).status).toBe(403);
  });
});

describe("Integrations routes need settings.integrations", () => {
  it("refuses an Admin without it on every route", async () => {
    as("ADMIN", ["settings.developer"]);
    expect((await listHooks(req("/api/settings/slack-webhooks"))).status).toBe(403);
    expect((await getHostname(req("/api/settings/custom-hostname"))).status).toBe(403);
    expect((await deleteHostname(req("/api/settings/custom-hostname", "DELETE"))).status).toBe(403);
    expect((await putIntegrations(req("/api/settings/integrations", "PUT", {}))).status).toBe(403);
    expect((await listModels(req("/api/settings/models?provider=ANTHROPIC"))).status).toBe(403);
  });

  it("lets an Admin holding it through", async () => {
    as("ADMIN", ADMIN_PERMS);
    expect((await listHooks(req("/api/settings/slack-webhooks"))).status).toBe(200);
    expect((await getHostname(req("/api/settings/custom-hostname"))).status).toBe(200);
  });

  it("models also opens to settings.agents (the Agents page lists models)", async () => {
    as("ADMIN", ["settings.agents"]);
    expect((await listModels(req("/api/settings/models"))).status).toBe(400); // past the gate: no provider
  });

  it("hides the masked keys from an Admin without it", async () => {
    h.emailKey = "re_abcdefghijklmnopqrstuvwxyz";
    as("ADMIN", ["settings.developer"]);
    const body = (await (await getIntegrations(req("/api/settings/integrations"))).json()) as { data?: Record<string, unknown> } & Record<string, unknown>;
    const data = (body.data ?? body) as Record<string, unknown>;
    expect(data.emailApiKeyMasked).toBeNull();
  });
});

describe("maskKey", () => {
  async function masked(key: string): Promise<string> {
    h.emailKey = key;
    as("SUPER_ADMIN", []);
    const res = await getIntegrations(req("/api/settings/integrations"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data?: Record<string, unknown> } & Record<string, unknown>;
    return ((body.data ?? body) as Record<string, unknown>).emailApiKeyMasked as string;
  }

  it("is all bullets under eight characters", async () => {
    expect(await masked("abc1234")).toBe("••••••••");
  });

  it("never throws, and shows at most the last four, for 9–23 characters", async () => {
    for (const len of [8, 9, 10, 11, 12, 15, 16, 23]) {
      const key = "k".repeat(len - 4) + "WXYZ";
      const out = await masked(key);
      const shown = out.replace(/•/g, "");
      expect(shown.length).toBeLessThanOrEqual(4);
      expect(key.endsWith(shown)).toBe(true);
    }
  });
});

describe("Portal bank details", () => {
  const call = () => revealBank(req("/api/clients/acme/bank", "POST"), { params: Promise.resolve({ slug: "acme" }) });

  it("refuses Staff with clients.manage but no money access, before decrypting", async () => {
    as("STAFF", ["clients.manage"]);
    expect((await call()).status).toBe(403);
    expect(h.revealed).toBe(0);
  });

  it("refuses a caller with no identity before decrypting (no 500)", async () => {
    h.user = null;
    expect((await call()).status).toBe(401);
    expect(h.revealed).toBe(0);
  });

  it("reveals to someone with both", async () => {
    as("STAFF", ["clients.manage", "clients.viewFinancials"]);
    expect((await call()).status).toBe(200);
    expect(h.revealed).toBe(1);
  });
});
