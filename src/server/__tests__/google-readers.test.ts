// @vitest-environment node
/**
 * Every Google reader follows the person's own connection (CLAUDE.md §273).
 *
 * Each reader is run three ways:
 *   - as Gitwork: Gitwork's client and `User.googleOAuthRefreshToken`, exactly as before, even
 *     for someone who somehow also holds a business token;
 *   - as another business ("acme") that has clicked Connect Google: the business client and the
 *     business token;
 *   - as that business without the scope the reader needs (Gmail or reading Drive before Google's
 *     restricted-scope approval): the reader's own empty / "not connected" state, never a throw.
 *
 * `googleapis` is faked so each API records which OAuth client (id) and refresh token it was
 * handed; that is what every assertion checks.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
type Handler = (args: Row) => unknown;

const h = vi.hoisted(() => {
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  process.env.AUTH_GOOGLE_ID = "gitwork-client";
  process.env.AUTH_GOOGLE_SECRET = "gitwork-secret";
  process.env.AUTH_GOOGLE_BUSINESS_ID = "business-client";
  process.env.AUTH_GOOGLE_BUSINESS_SECRET = "business-secret";
  return {
    GITWORK: "ws_gitwork",
    ACME: "ws_acme",
    used: [] as { api: string; clientId: string; token: string }[],
    handlers: {} as Record<string, Record<string, Handler>>,
    homes: {} as Record<string, string>,
    current: { id: "", workspaceId: "" },
  };
});

vi.mock("googleapis", () => {
  class OAuth2 {
    clientId: string;
    creds: { refresh_token?: string } = {};
    constructor(id: string) {
      this.clientId = id;
    }
    setCredentials(c: { refresh_token?: string }) {
      this.creds = c;
    }
    async getAccessToken() {
      return { token: "access" };
    }
  }
  const record = (api: string, auth: OAuth2) => h.used.push({ api, clientId: auth.clientId, token: auth.creds.refresh_token ?? "" });
  const calendar = ({ auth }: { auth: OAuth2 }) => {
    record("calendar", auth);
    return { events: { list: async () => ({ data: { items: [] } }) } };
  };
  const gmail = ({ auth }: { auth: OAuth2 }) => {
    record("gmail", auth);
    return { users: { messages: { list: async () => ({ data: { messages: [] } }), get: async () => ({ data: {} }) } } };
  };
  const drive = ({ auth }: { auth: OAuth2 }) => {
    record("drive", auth);
    return { files: { list: async () => ({ data: { files: [] } }), get: async () => ({ data: {} }) } };
  };
  return { google: { auth: { OAuth2 }, calendar, gmail, drive } };
});

vi.mock("@/lib/prisma", () => {
  const fallback = (method: string, args: Row) => {
    if (method === "findMany" || method === "groupBy") return [];
    if (method === "count") return 0;
    if (method === "updateMany" || method === "deleteMany" || method === "createMany") return { count: 1 };
    if (method === "create" || method === "update" || method === "upsert") return { id: "row", ...((args?.data ?? args?.create ?? {}) as Row) };
    return null;
  };
  const model = (name: string) =>
    new Proxy(
      {},
      { get: (_t, method: string) => async (args: Row = {}) => (h.handlers[name]?.[method] ?? ((a: Row) => fallback(method, a)))(args) },
    );
  const prisma: Record<string, unknown> = new Proxy(
    {},
    {
      get: (_t, name: string) => {
        if (name === "$transaction") return async (x: unknown) => (typeof x === "function" ? (x as (p: unknown) => unknown)(prisma) : Promise.all(x as Promise<unknown>[]));
        if (name === "then") return undefined;
        return model(name);
      },
    },
  );
  return { prisma };
});

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/server/auth/home-membership", () => ({
  findHomeMembership: vi.fn(async (userId: string) => (h.homes[userId] ? { workspaceId: h.homes[userId] } : null)),
}));
vi.mock("@/server/workspaces/home", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/workspaces/home")>()),
  isGitworkWorkspace: vi.fn(async (id: string | null | undefined) => id === h.GITWORK),
  gitworkWorkspaceId: vi.fn(async () => h.GITWORK),
  ownEmailDomains: vi.fn(async () => []),
}));
vi.mock("@/server/auth/effective-user", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/effective-user")>()),
  requireAuthedUser: vi.fn(async () => h.current),
}));
vi.mock("@/server/client-drive", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/client-drive")>()),
  readRoot: vi.fn(async (_drive: unknown, id: string) => ({ id, name: "Client folder", driveId: null })),
  walkFolders: vi.fn(async () => ({ folders: new Map(), truncated: false })),
}));

import { encrypt } from "@/lib/encryption";
import { GOOGLE_SCOPES, GOOGLE_TIER1_SCOPES, GOOGLE_TIER2_SCOPES } from "@/server/google-business-oauth";
import { googleAuthFromRow, googleConnectedWhere, googleConnectionUsable } from "@/server/google-auth";
import { GET as mailInbox } from "@/app/api/backstage/mail/inbox/route";
import { GET as calendarEvents } from "@/app/api/backstage/calendar/events/route";
import { getTeamCalendarEvents, listCalendarConnections } from "@/server/backstage-gcal";
import { loadWikiDrive, readerDrive, setWikiDriveEnabled, WikiDriveSetupError } from "@/server/wiki-drive";
import { resolveWorkspaceGoogleAccount } from "@/server/google-drive-backup";
import { WIDE_TOOLS } from "@/server/dispatch/assistant/tools-wide";
import { DISPATCH_TOOLS } from "@/server/dispatch/assistant/tools";
import { syncCommitments } from "@/server/commitments";
import { syncLeadCrm } from "@/server/crm/sync";
import type { EffectiveUser } from "@/server/auth/effective-user";
import type { DispatchScope } from "@/server/dispatch/assistant/scope";

const GITWORK_CLIENT = { clientId: "gitwork-client", token: "gw-refresh" };
const BUSINESS_CLIENT = { clientId: "business-client", token: "biz-refresh" };

/** People, keyed by id. `dan` is Gitwork's and ALSO holds a business token, which he must never use. */
const PEOPLE: Record<string, Row> = {
  dan: {
    id: "dan",
    name: "Dan",
    email: "dan@gitwork.co.uk",
    googleOAuthRefreshToken: "gw-refresh",
    googleOAuthEmail: "dan@gitwork.co.uk",
    googleBusinessRefreshToken: encrypt("biz-refresh"),
    googleBusinessEmail: "dan@acme.test",
    googleBusinessScopes: [...GOOGLE_TIER1_SCOPES, ...GOOGLE_TIER2_SCOPES],
  },
  // A business user on tier 1 (Calendar + drive.file): no Gmail, no Drive reading yet.
  amy: {
    id: "amy",
    name: "Amy",
    email: "amy@acme.test",
    googleOAuthRefreshToken: null,
    googleOAuthEmail: null,
    googleBusinessRefreshToken: encrypt("biz-refresh"),
    googleBusinessEmail: "amy@acme.test",
    googleBusinessScopes: [...GOOGLE_TIER1_SCOPES],
  },
  // The same business once Google approved the restricted scopes.
  bea: {
    id: "bea",
    name: "Bea",
    email: "bea@acme.test",
    googleOAuthRefreshToken: null,
    googleOAuthEmail: null,
    googleBusinessRefreshToken: encrypt("biz-refresh"),
    googleBusinessEmail: "bea@acme.test",
    googleBusinessScopes: [...GOOGLE_TIER1_SCOPES, ...GOOGLE_TIER2_SCOPES],
  },
};
const WS: Record<string, string> = { dan: h.GITWORK, amy: h.ACME, bea: h.ACME };

function on(model: string, method: string, fn: Handler) {
  (h.handlers[model] ??= {})[method] = fn;
}
function as(id: string) {
  h.current = { id, workspaceId: WS[id] };
  return h.current as unknown as EffectiveUser;
}
const lastUse = () => {
  const u = h.used.at(-1);
  return u ? { clientId: u.clientId, token: u.token } : null;
};
const byId = (args: Row) => PEOPLE[(args.where as Row)?.id as string] ?? null;

beforeEach(() => {
  h.used.splice(0);
  for (const k of Object.keys(h.handlers)) delete h.handlers[k];
  Object.assign(h.homes, WS);
  on("user", "findUnique", byId);
});

describe("the rule itself", () => {
  it("Gitwork always takes Gitwork's token, even holding a business one", () => {
    const g = googleAuthFromRow(PEOPLE.dan as never, { gitwork: true, needs: ["gmail"] });
    expect(g.ok && g.via).toBe("gitwork");
    expect(googleConnectedWhere(true)).toEqual({ googleOAuthRefreshToken: { not: null } });
  });
  it("a business takes its own token, and says not_available for a scope it wasn't granted", () => {
    const g = googleAuthFromRow(PEOPLE.amy as never, { gitwork: false, needs: ["calendar"] });
    expect(g.ok && g.via).toBe("business");
    expect(googleAuthFromRow(PEOPLE.amy as never, { gitwork: false, needs: ["gmail"] })).toEqual({ ok: false, reason: "not_available", business: true });
    expect(googleConnectionUsable(PEOPLE.amy as never, { gitwork: false, needs: ["driveRead"] })).toBe(false);
    expect(googleConnectionUsable(PEOPLE.bea as never, { gitwork: false, needs: ["driveRead"] })).toBe(true);
  });
});

describe("Backstage mail and calendar routes", () => {
  const inbox = async () => (await mailInbox(new Request("http://x/api/backstage/mail/inbox"))).json();
  const events = async () =>
    (await calendarEvents(new Request("http://x/api/backstage/calendar/events?from=2026-12-01T00:00:00Z&to=2026-12-08T00:00:00Z"))).json();

  it("Gitwork: Gitwork's client and token, as before", async () => {
    as("dan");
    expect(await inbox()).toMatchObject({ connected: true, connectedAs: "dan@gitwork.co.uk" });
    expect(lastUse()).toEqual(GITWORK_CLIENT);
    expect(await events()).toMatchObject({ connected: true });
    expect(lastUse()).toEqual(GITWORK_CLIENT);
  });
  it("a business: its own token", async () => {
    as("bea");
    expect(await inbox()).toMatchObject({ connected: true, connectedAs: "bea@acme.test" });
    expect(lastUse()).toEqual(BUSINESS_CLIENT);
    as("amy");
    expect(await events()).toMatchObject({ connected: true, connectedAs: "amy@acme.test" });
    expect(lastUse()).toEqual(BUSINESS_CLIENT);
  });
  it("a business without Gmail gets the empty state, not a 500", async () => {
    as("amy");
    const body = await inbox();
    expect(body).toMatchObject({ connected: false, messages: [] });
    expect(body.reason).toMatch(/not available yet/);
    expect(h.used).toHaveLength(0);
  });
});

describe("Backstage team calendar (backstage-gcal)", () => {
  const members = (ids: string[]) => ids.map((id) => ({ userId: id, user: PEOPLE[id] }));

  it("Gitwork: the same filter and token as before", async () => {
    let where: Row = {};
    on("workspaceMember", "findMany", (a) => ((where = a.where as Row), members(["dan"])));
    await getTeamCalendarEvents(as("dan"), ["dan"], 2026, 12);
    expect(where.user).toEqual({ googleOAuthRefreshToken: { not: null } });
    expect(lastUse()).toEqual(GITWORK_CLIENT);
  });
  it("a business: each member's own token, and lists only those with Calendar", async () => {
    on("workspaceMember", "findMany", () => members(["amy"]));
    await getTeamCalendarEvents(as("amy"), ["amy"], 2026, 12);
    expect(lastUse()).toEqual(BUSINESS_CLIENT);

    const noCalendar = { ...PEOPLE.bea, id: "cy", googleBusinessScopes: [GOOGLE_SCOPES.driveFile] };
    on("workspaceMember", "findMany", () => [...members(["amy"]), { userId: "cy", user: noCalendar }]);
    const listed = await listCalendarConnections(as("amy"));
    expect(listed.members.map((m) => m.id)).toEqual(["amy"]);
    h.used.splice(0);
    on("workspaceMember", "findMany", () => [{ userId: "cy", user: noCalendar }]);
    expect(await getTeamCalendarEvents(as("amy"), ["cy"], 2026, 12)).toEqual([]);
    expect(h.used).toHaveLength(0);
  });
});

describe("client Drive in the wiki (wiki-drive)", () => {
  const access = (readerUserId: string) => ({ wikiId: "w", rootId: "root", readerUserId, workspaceId: WS[readerUserId] });
  const withMembership = (a: Row) => {
    const p = byId(a);
    return p ? { ...p, memberships: [{ id: "m" }] } : null;
  };

  it("Gitwork: the reader's Gitwork token", async () => {
    on("user", "findUnique", withMembership);
    expect(await readerDrive(access("dan"))).not.toBeNull();
    expect(lastUse()).toEqual(GITWORK_CLIENT);
  });
  it("a business: the reader's own token with Drive read; without it, not available", async () => {
    on("user", "findUnique", withMembership);
    expect(await readerDrive(access("bea"))).not.toBeNull();
    expect(lastUse()).toEqual(BUSINESS_CLIENT);
    h.used.splice(0);
    expect(await readerDrive(access("amy"))).toBeNull();
    expect(h.used).toHaveLength(0);
  });
  it("switching it on checks with the right token, and refuses cleanly without the scope", async () => {
    const folder = "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz";
    for (const [id, expected] of [["dan", GITWORK_CLIENT], ["bea", BUSINESS_CLIENT]] as const) {
      on("workspaceClient", "findUnique", () => ({ googleDriveFolderUrl: folder, workspaceId: WS[id] }));
      await setWikiDriveEnabled("c1", true, id);
      expect(lastUse()).toEqual(expected);
    }
    on("workspaceClient", "findUnique", () => ({ googleDriveFolderUrl: folder, workspaceId: h.ACME }));
    const err = await setWikiDriveEnabled("c1", true, "amy").catch((e) => e);
    expect(err).toBeInstanceOf(WikiDriveSetupError);
    expect((err as WikiDriveSetupError).status).toBe(400);
  });
  it("the reader shows ready by the same rule", async () => {
    on("clientWiki", "findUnique", () => ({ driveEnabled: true, driveReaderUserId: "amy", client: { workspaceId: h.ACME } }));
    on("workspaceClient", "findUnique", () => ({ googleDriveFolderUrl: null }));
    on("user", "findUnique", withMembership);
    expect((await loadWikiDrive("c1")).reader?.ready).toBe(false);
    on("clientWiki", "findUnique", () => ({ driveEnabled: true, driveReaderUserId: "bea", client: { workspaceId: h.ACME } }));
    expect((await loadWikiDrive("c1")).reader?.ready).toBe(true);
  });
});

describe("Docs / HR Drive backup account", () => {
  const scopesOf = (p: Row) => p.googleBusinessScopes as string[];
  const findFirst = (rows: Row[]) => (a: Row) => {
    const where = a.where as Row;
    if (where.googleBusinessRefreshToken) {
      const want = ((where.googleBusinessScopes as Row).hasSome as string[]) ?? [];
      return rows.find((p) => p.googleBusinessRefreshToken && want.some((s) => scopesOf(p).includes(s))) ?? null;
    }
    return rows.find((p) => p.googleOAuthRefreshToken) ?? null;
  };

  it("Gitwork: Gitwork's token, and the business token is never looked for", async () => {
    const queries: Row[] = [];
    on("user", "findFirst", (a) => (queries.push(a.where as Row), findFirst([PEOPLE.dan])(a)));
    const account = await resolveWorkspaceGoogleAccount(h.GITWORK);
    expect(account?.ownerEmail).toBe("dan@gitwork.co.uk");
    expect(account?.client).toMatchObject({ clientId: "gitwork-client", creds: { refresh_token: "gw-refresh" } });
    expect(queries.some((q) => "googleBusinessRefreshToken" in q)).toBe(false);
  });
  it("a business: an admin's own connection with drive.file", async () => {
    on("user", "findFirst", findFirst([PEOPLE.amy]));
    const account = await resolveWorkspaceGoogleAccount(h.ACME);
    expect(account?.ownerEmail).toBe("amy@acme.test");
    expect(account?.client).toMatchObject({ clientId: "business-client", creds: { refresh_token: "biz-refresh" } });
  });
  it("a business with nobody holding drive.file has no backup account", async () => {
    on("user", "findFirst", findFirst([{ ...PEOPLE.amy, googleBusinessScopes: [GOOGLE_SCOPES.calendar] }]));
    expect(await resolveWorkspaceGoogleAccount(h.ACME)).toBeNull();
  });

  // §430: HR copies use the backup account or a Super Admin's Google, never any member's.
  const superAdminQuery = (a: Row) =>
    ((((a.where as Row).memberships as Row | undefined)?.some as Row | undefined)?.role) === "SUPER_ADMIN";
  it("superAdminOnly: a business whose only connection is a plain member's has no HR account", async () => {
    on("user", "findFirst", (a) => (superAdminQuery(a) ? null : findFirst([PEOPLE.amy])(a)));
    expect((await resolveWorkspaceGoogleAccount(h.ACME))?.ownerEmail).toBe("amy@acme.test");
    expect(await resolveWorkspaceGoogleAccount(h.ACME, { superAdminOnly: true })).toBeNull();
  });
  it("superAdminOnly: Gitwork without its owner accounts doesn't fall back to any member", async () => {
    on("user", "findFirst", (a) => {
      const where = a.where as Row;
      if ("OR" in where || superAdminQuery(a)) return null; // no owner account, no Super Admin with Google
      return findFirst([PEOPLE.dan])(a);
    });
    expect((await resolveWorkspaceGoogleAccount(h.GITWORK))?.ownerEmail).toBe("dan@gitwork.co.uk");
    expect(await resolveWorkspaceGoogleAccount(h.GITWORK, { superAdminOnly: true })).toBeNull();
  });
  it("superAdminOnly: a Super Admin's connection is used", async () => {
    on("user", "findFirst", (a) => (superAdminQuery(a) ? findFirst([PEOPLE.amy])(a) : null));
    expect((await resolveWorkspaceGoogleAccount(h.ACME, { superAdminOnly: true }))?.ownerEmail).toBe("amy@acme.test");
  });
});

describe("Dispatch's Google tools", () => {
  const scope = (id: string) =>
    ({ user: as(id), client: { id: "c1", name: "Lead", slug: "lead" }, surface: "web", isAdmin: true, canSeeMoney: false, inChannel: false }) as unknown as DispatchScope;
  const tool = (name: string) => [...WIDE_TOOLS, ...DISPATCH_TOOLS].find((t) => t.name === name)!;
  const run = (name: string, id: string, input: Row) => tool(name).run(scope(id), input as never, {} as never);

  beforeEach(() => {
    on("workspaceClient", "findFirst", () => ({ googleDriveFolderUrl: "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz", website: null, primaryContactEmail: null }));
  });

  for (const [name, input] of [
    ["gmail_search", { query: "invoice" }],
    ["drive_search", { query: "contract" }],
    ["my_calendar", { days: 3 }],
    ["search_drive", { query: "brief" }],
  ] as const) {
    it(`${name}: Gitwork's token for Gitwork, the business token for a business`, async () => {
      const gw = await run(name, "dan", input);
      expect(gw.isError ?? false).toBe(false);
      expect(lastUse()).toEqual(GITWORK_CLIENT);
      const biz = await run(name, "bea", input);
      expect(biz.isError ?? false).toBe(false);
      expect(lastUse()).toEqual(BUSINESS_CLIENT);
    });
  }
  for (const name of ["gmail_search", "drive_search", "search_drive"] as const) {
    it(`${name}: a business without the scope is told plainly, not an error from Google`, async () => {
      h.used.splice(0);
      const out = await run(name, "amy", { query: "anything" });
      expect(out).toMatchObject({ isError: true });
      expect(out.text).toMatch(/not available yet/);
      expect(h.used).toHaveLength(0);
    });
  }
});

describe("Commitments", () => {
  beforeEach(() => {
    on("commitmentSettings", "findFirst", () => ({
      id: "s1",
      gmailEnabled: true,
      calendarEnabled: true,
      slackEnabled: false,
      meetingsEnabled: false,
      lastSyncedAt: null,
    }));
  });

  it("Gitwork: Gmail and Calendar read with Gitwork's token", async () => {
    const res = await syncCommitments(as("dan"));
    expect(res.sources.gmail?.ok).toBe(true);
    expect(res.sources.calendar?.ok).toBe(true);
    expect(h.used.map((u) => ({ clientId: u.clientId, token: u.token }))).toEqual([GITWORK_CLIENT, GITWORK_CLIENT]);
  });
  it("a business: Calendar with its own token; Gmail not available yet, not thrown", async () => {
    const res = await syncCommitments(as("amy"));
    expect(res.sources.calendar?.ok).toBe(true);
    expect(res.sources.gmail).toMatchObject({ ok: false });
    expect(res.sources.gmail?.message).toMatch(/not available yet/);
    expect(h.used.map((u) => u.api)).toEqual(["calendar"]);
    expect(lastUse()).toEqual(BUSINESS_CLIENT);
  });
});

describe("CRM mailbox read", () => {
  const lead = (workspaceId: string) => ({
    id: "lead",
    workspaceId,
    name: "Lead",
    status: "LEAD",
    website: "https://lead.test",
    primaryContactEmail: null,
    crmEmailDomains: [],
    crmAutoEnabled: true,
    crmLastSyncedAt: null,
    slackInternalChannelId: null,
    slackChannelId: null,
    leadStage: "NEW",
    leadStagePinned: false,
    leadStageChangedAt: null,
    leadOwnerId: null,
  });
  const mailbox = (id: string) => () => [{ user: PEOPLE[id] }];

  it("Gitwork: Gitwork's token", async () => {
    on("workspaceClient", "findUnique", () => lead(h.GITWORK));
    on("workspaceMember", "findMany", mailbox("dan"));
    const res = await syncLeadCrm("lead", { canComputeAi: false });
    expect(res.counts.mailboxes).toBe(1);
    expect(lastUse()).toEqual(GITWORK_CLIENT);
  });
  it("a business: its own token once Gmail is approved; before that a plain message", async () => {
    on("workspaceClient", "findUnique", () => lead(h.ACME));
    on("workspaceMember", "findMany", mailbox("bea"));
    expect((await syncLeadCrm("lead", { canComputeAi: false })).counts.mailboxes).toBe(1);
    expect(lastUse()).toEqual(BUSINESS_CLIENT);

    h.used.splice(0);
    on("workspaceMember", "findMany", mailbox("amy"));
    const res = await syncLeadCrm("lead", { canComputeAi: false });
    expect(res.counts.mailboxes).toBe(0);
    expect(res.errors.join(" ")).toMatch(/can't read Gmail for this business yet/);
    expect(h.used).toHaveLength(0);
  });
});
