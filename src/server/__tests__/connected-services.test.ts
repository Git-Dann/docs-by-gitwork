// @vitest-environment node
/**
 * Each business connects its own Slack, Google and GitHub (CLAUDE.md §273).
 *
 * Every path is run twice: as Gitwork, which must behave exactly as before, and as another
 * business ("acme"), which gets the new behaviour.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
type Query = { where?: Row; data?: Row };

const { db, GITWORK, ACME, OTHER } = vi.hoisted(() => {
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
  return {
    GITWORK: "ws_gitwork",
    ACME: "ws_acme",
    OTHER: "ws_other",
    db: {
      states: [] as Row[],
      workspaces: [] as Row[],
      connections: [] as Row[],
      users: [] as Row[],
      members: [] as Row[],
      audits: [] as Row[],
    },
  };
});

function match(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (v && typeof v === "object" && !(v instanceof Date)) {
      const c = v as { not?: unknown; lt?: Date; has?: unknown };
      if ("not" in c) return row[k] !== c.not;
      if ("lt" in c) return (row[k] as Date) < c.lt!;
      if ("has" in c) return ((row[k] ?? []) as unknown[]).includes(c.has);
      return true;
    }
    return row[k] === v;
  });
}

vi.mock("@/lib/prisma", () => {
  let n = 0;
  const table = (name: keyof typeof db) => ({
    findFirst: vi.fn(async ({ where }: Query = {}) => db[name].find((r) => match(r, where)) ?? null),
    findUnique: vi.fn(async ({ where }: Query = {}) => db[name].find((r) => match(r, where)) ?? null),
    findMany: vi.fn(async ({ where }: Query = {}) => db[name].filter((r) => match(r, where))),
    create: vi.fn(async ({ data }: Query) => {
      const row = { id: `${name}_${++n}`, createdAt: new Date(Date.now() + n), status: "CONNECTED", ...data };
      db[name].push(row);
      return row;
    }),
    update: vi.fn(async ({ where, data }: Query) => Object.assign(db[name].find((r) => match(r, where))!, data)),
    updateMany: vi.fn(async ({ where, data }: Query) => {
      db[name].filter((r) => match(r, where)).forEach((r) => Object.assign(r, data));
      return { count: 0 };
    }),
    delete: vi.fn(async ({ where }: Query) => {
      const i = db[name].findIndex((r) => match(r, where));
      return db[name].splice(i, 1)[0];
    }),
    deleteMany: vi.fn(async ({ where }: Query = {}) => {
      const keep = db[name].filter((r) => !match(r, where));
      db[name].splice(0, db[name].length, ...keep);
      return { count: 0 };
    }),
  });
  const known = {
    oAuthConnectState: table("states"),
    workspace: table("workspaces"),
    workspaceConnection: table("connections"),
    user: table("users"),
  };
  // Anything else (the GitHub response cache, for one) finds nothing.
  const prisma = new Proxy(known as Record<string, unknown>, {
    get: (t, k: string) =>
      t[k] ?? new Proxy({}, { get: () => vi.fn(async () => null) }),
  });
  return { prisma };
});
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: vi.fn(async (e: unknown) => void db.audits.push(e as never)) }));
vi.mock("@/server/auth/home-membership", () => ({
  findHomeMembership: vi.fn(async (userId: string) => db.members.find((m) => m.userId === userId) ?? null),
}));
vi.mock("@/server/workspaces/home", () => ({
  isGitworkWorkspace: vi.fn(async (id: string | null | undefined) => id === GITWORK),
  serverGithubFor: vi.fn(async (id: string | null | undefined) => id === GITWORK && Boolean(process.env.GITHUB_TOKEN)),
  gitworkWorkspaceId: vi.fn(async () => GITWORK),
}));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));

import { encrypt } from "@/lib/encryption";
import { readSecret } from "@/server/stored-secret";
import { OAuthStateError, consumeOAuthState, startOAuthState } from "@/server/connections/oauth-state";
import { SlackInstallError, assertSlackInstallAllowed, completeSlackInstall, handleSlackAppRemoved } from "@/server/slack/oauth";
import { slackSigningSecretFor } from "@/server/slack/signing";
import { googleAuthForUser } from "@/server/google-auth";
import { GOOGLE_TIER1_SCOPES, GOOGLE_TIER2_SCOPES, businessGoogleScopes } from "@/server/google-business-oauth";
import { GithubTokenError, githubAccessFor, saveGithubToken } from "@/server/github-connection";
import { githubRequest } from "@/lib/github";
import { viaFoundryFrom } from "@/server/email";

const slackWs = (row: Row) => row as { id: string; slackSigningSecretEncrypted: string | null };
const SLACK_ENV = { SLACK_CLIENT_ID: "cid", SLACK_CLIENT_SECRET: "csec", SLACK_SIGNING_SECRET: "shared-signing" };

beforeEach(() => {
  for (const k of Object.keys(db) as (keyof typeof db)[]) db[k].splice(0);
  db.workspaces.push(
    {
      id: GITWORK,
      slug: "gitwork",
      slackBotTokenEncrypted: encrypt("xoxb-gitwork-pasted"),
      slackBotToken: null,
      slackSigningSecretEncrypted: encrypt("gitwork-own-signing"),
      slackTeamId: "T_GITWORK",
    },
    { id: ACME, slug: "acme", slackBotTokenEncrypted: null, slackBotToken: null, slackSigningSecretEncrypted: null, slackTeamId: null },
    { id: OTHER, slug: "other", slackBotTokenEncrypted: null, slackBotToken: null, slackSigningSecretEncrypted: null, slackTeamId: "T_TAKEN" },
  );
  Object.assign(process.env, SLACK_ENV);
});

describe("OAuth state", () => {
  it("round-trips once, for the same person, in the same browser", async () => {
    const state = await startOAuthState({ provider: "slack", workspaceId: ACME, userId: "u1" });
    expect(db.states[0].stateHash).not.toBe(state); // stored hashed
    const out = await consumeOAuthState({ provider: "slack", state, cookie: state, userId: "u1" });
    expect(out.workspaceId).toBe(ACME);
    // Spent: a second use fails.
    await expect(consumeOAuthState({ provider: "slack", state, cookie: state, userId: "u1" })).rejects.toBeInstanceOf(OAuthStateError);
  });

  it("refuses a state without its cookie, another person's state, another provider's, and a lapsed one", async () => {
    const s1 = await startOAuthState({ provider: "slack", workspaceId: ACME, userId: "u1" });
    await expect(consumeOAuthState({ provider: "slack", state: s1, cookie: undefined, userId: "u1" })).rejects.toThrow(OAuthStateError);
    await expect(consumeOAuthState({ provider: "slack", state: s1, cookie: s1, userId: "u2" })).rejects.toThrow(OAuthStateError);
    await expect(consumeOAuthState({ provider: "google", state: s1, cookie: s1, userId: "u1" })).rejects.toThrow(OAuthStateError);
    const s2 = await startOAuthState({ provider: "google", workspaceId: ACME, userId: "u1", now: new Date(Date.now() - 16 * 60_000) });
    await expect(consumeOAuthState({ provider: "google", state: s2, cookie: s2, userId: "u1" })).rejects.toThrow(/too long/);
  });
});

describe("Add to Slack", () => {
  const install = { botToken: "xoxb-acme", teamId: "T_ACME", teamName: "Acme", botUserId: "B_ACME", appId: "A_SHARED" };

  it("stores another business's install on the same fields and records the shared-app connection", async () => {
    await completeSlackInstall({ workspaceId: ACME, actorId: "u1", install, replace: false });
    const ws = db.workspaces.find((w) => w.id === ACME)!;
    expect(ws.slackTeamId).toBe("T_ACME");
    expect(ws.slackBotTokenEncrypted).not.toContain("xoxb-acme");
    expect(db.connections).toMatchObject([{ workspaceId: ACME, provider: "SLACK", status: "CONNECTED", externalId: "T_ACME" }]);
  });

  it("refuses a Slack team that is already connected to another business", async () => {
    await expect(
      completeSlackInstall({ workspaceId: ACME, actorId: "u1", install: { ...install, teamId: "T_TAKEN" }, replace: false }),
    ).rejects.toMatchObject({ code: "taken" });
    expect(db.workspaces.find((w) => w.id === ACME)!.slackTeamId).toBeNull();
  });

  it("never overwrites a pasted-token setup (Gitwork's) without an explicit confirm", async () => {
    await expect(assertSlackInstallAllowed(GITWORK, false)).rejects.toMatchObject({ code: "confirm" });
    await expect(
      completeSlackInstall({ workspaceId: GITWORK, actorId: "u1", install: { ...install, teamId: "T_GITWORK" }, replace: false }),
    ).rejects.toBeInstanceOf(SlackInstallError);
    const gw = db.workspaces.find((w) => w.id === GITWORK)!;
    expect(gw.slackSigningSecretEncrypted).not.toBeNull();
    expect(db.connections).toHaveLength(0);
    // A business with nothing pasted may start straight away.
    await expect(assertSlackInstallAllowed(ACME, false)).resolves.toBeUndefined();
  });

  it("is greyed when the shared app isn't configured on the server", async () => {
    delete process.env.SLACK_CLIENT_SECRET;
    await expect(assertSlackInstallAllowed(ACME, false)).rejects.toMatchObject({ code: "config" });
  });
});

describe("Slack signing secret", () => {
  it("Gitwork is checked against its own pasted secret, never the shared one", async () => {
    const gw = db.workspaces.find((w) => w.id === GITWORK)!;
    expect(await slackSigningSecretFor(slackWs(gw))).toEqual({ secret: "gitwork-own-signing", source: "own" });
  });

  it("a business on the shared app is checked against env SLACK_SIGNING_SECRET", async () => {
    const acme = db.workspaces.find((w) => w.id === ACME)!;
    // Not installed yet: no secret, as before.
    expect(await slackSigningSecretFor(slackWs(acme))).toEqual({ secret: null, reason: "no-secret" });
    await completeSlackInstall({
      workspaceId: ACME, actorId: "u1", replace: false,
      install: { botToken: "xoxb-acme", teamId: "T_ACME", teamName: "Acme", botUserId: "B_ACME", appId: "A" },
    });
    expect(await slackSigningSecretFor(slackWs(acme))).toEqual({ secret: "shared-signing", source: "shared" });
  });

  it("app_uninstalled disconnects a shared-app business and leaves Gitwork alone", async () => {
    await completeSlackInstall({
      workspaceId: ACME, actorId: "u1", replace: false,
      install: { botToken: "xoxb-acme", teamId: "T_ACME", teamName: "Acme", botUserId: "B_ACME", appId: "A" },
    });
    expect(await handleSlackAppRemoved({ workspaceId: GITWORK, teamId: "T_GITWORK", eventType: "app_uninstalled" })).toBe(false);
    expect(db.workspaces.find((w) => w.id === GITWORK)!.slackBotTokenEncrypted).not.toBeNull();
    // A user's own token being revoked doesn't take the bot down.
    expect(await handleSlackAppRemoved({ workspaceId: ACME, teamId: "T_ACME", eventType: "tokens_revoked", revokedBotIds: [] })).toBe(false);
    expect(await handleSlackAppRemoved({ workspaceId: ACME, teamId: "T_ACME", eventType: "app_uninstalled" })).toBe(true);
    expect(db.workspaces.find((w) => w.id === ACME)!.slackTeamId).toBeNull();
    expect(db.connections[0].status).toBe("DISCONNECTED");
    expect(await slackSigningSecretFor(slackWs(db.workspaces.find((w) => w.id === ACME)!))).toMatchObject({ secret: null });
  });
});

describe("Google: which client a person's token goes to", () => {
  beforeEach(() => {
    Object.assign(process.env, {
      AUTH_GOOGLE_ID: "gitwork-client", AUTH_GOOGLE_SECRET: "gitwork-secret",
      AUTH_GOOGLE_BUSINESS_ID: "business-client", AUTH_GOOGLE_BUSINESS_SECRET: "business-secret",
    });
    db.members.push({ userId: "dan", workspaceId: GITWORK }, { userId: "amy", workspaceId: ACME });
  });

  it("Gitwork uses Gitwork's client and its stored token, unchanged, even holding a business token", async () => {
    db.users.push({ id: "dan", googleOAuthRefreshToken: "gw-refresh", googleOAuthEmail: "dan@gitwork.co.uk", googleBusinessRefreshToken: "x", googleBusinessScopes: [] });
    const r = await googleAuthForUser("dan", { needs: ["gmail"] });
    expect(r).toMatchObject({ ok: true, via: "gitwork", email: "dan@gitwork.co.uk" });
    if (r.ok) {
      expect((r.client as unknown as { _clientId: string })._clientId).toBe("gitwork-client");
      expect(r.client.credentials.refresh_token).toBe("gw-refresh");
    }
  });

  it("another business uses the business client, and is told a restricted scope is not available", async () => {
    const { storeSecret } = await import("@/server/stored-secret");
    db.users.push({
      id: "amy", googleOAuthRefreshToken: null, googleBusinessRefreshToken: storeSecret("biz-refresh"),
      googleBusinessEmail: "amy@acme.test", googleBusinessScopes: [...GOOGLE_TIER1_SCOPES],
    });
    const r = await googleAuthForUser("amy", { needs: ["calendar"] });
    expect(r).toMatchObject({ ok: true, via: "business", email: "amy@acme.test" });
    if (r.ok) {
      expect((r.client as unknown as { _clientId: string })._clientId).toBe("business-client");
      expect(r.client.credentials.refresh_token).toBe("biz-refresh");
    }
    expect(await googleAuthForUser("amy", { needs: ["gmail"] })).toEqual({ ok: false, reason: "not_available", business: true });
    expect(await googleAuthForUser("amy", { needs: ["driveRead"] })).toEqual({ ok: false, reason: "not_available", business: true });
  });

  it("asks for restricted scopes only once Google has approved them", () => {
    expect(businessGoogleScopes({})).toEqual([...GOOGLE_TIER1_SCOPES]);
    expect(businessGoogleScopes({ GOOGLE_RESTRICTED_SCOPES_APPROVED: "1" })).toEqual([...GOOGLE_TIER1_SCOPES, ...GOOGLE_TIER2_SCOPES]);
    expect(GOOGLE_TIER1_SCOPES.join(" ")).not.toMatch(/gmail|drive\.readonly/);
  });
});

describe("GitHub", () => {
  const TOKEN = "github_pat_" + "a".repeat(40);
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

  it("Gitwork keeps reading with the server's GITHUB_TOKEN; another business has none until it connects", async () => {
    process.env.GITHUB_TOKEN = "ghp_server";
    expect(await githubAccessFor(GITWORK)).toEqual({ token: undefined, source: "server" });
    expect(await githubAccessFor(ACME)).toBeNull();
    await expect(saveGithubToken({ workspaceId: GITWORK, actorId: "dan", token: TOKEN })).rejects.toBeInstanceOf(GithubTokenError);
  });

  it("Save & check stores a token GitHub accepts, encrypted, and the business reads with it", async () => {
    const fetchImpl = vi.fn(async (url: string) => (url.endsWith("/user") ? ok({ login: "acme-bot" }) : ok([{ full_name: "acme/app" }, { full_name: "acme/api" }])));
    const out = await saveGithubToken({ workspaceId: ACME, actorId: "amy", token: TOKEN }, fetchImpl as never);
    expect(out).toMatchObject({ login: "acme-bot", repoCount: 2 });
    expect(db.connections[0].credentials).not.toContain(TOKEN);
    expect(readSecret(db.connections[0].credentials as string)).toBe(TOKEN);
    expect(await githubAccessFor(ACME)).toEqual({ token: TOKEN, source: "workspace" });
  });

  it("refuses a token GitHub rejects, and stores nothing", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 401 }));
    await expect(saveGithubToken({ workspaceId: ACME, actorId: "amy", token: TOKEN }, fetchImpl as never)).rejects.toThrow(/didn't accept/);
    expect(db.connections).toHaveLength(0);
  });

  it("githubRequest sends the business's token, and the server's when given none", async () => {
    process.env.GITHUB_TOKEN = "ghp_server";
    const seen: string[] = [];
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_u, init) => {
      seen.push(String((init?.headers as Record<string, string>).Authorization));
      return ok({ ok: 1 });
    });
    try {
      await githubRequest("/repos/acme/app", { token: TOKEN });
      await githubRequest("/repos/gitwork/site");
    } finally {
      spy.mockRestore();
    }
    expect(seen).toEqual([`Bearer ${TOKEN}`, "Bearer ghp_server"]);
  });
});

describe("email sent from the server's account", () => {
  it("puts the business's name on it, at the server's address", () => {
    expect(viaFoundryFrom("Acme Ltd", '"Gitwork" <foundry@gitwork.co.uk>')).toBe('"Acme Ltd via Foundry" <foundry@gitwork.co.uk>');
    expect(viaFoundryFrom('Evil"\r\nBcc: x', "foundry@gitwork.co.uk")).toBe('"EvilBcc: x via Foundry" <foundry@gitwork.co.uk>');
  });
});
