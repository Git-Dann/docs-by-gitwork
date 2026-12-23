/**
 * Foundry is safe for a second business (CLAUDE.md §270).
 *
 * Every fix keys off the workspace, so each path here runs twice: as Gitwork ("gw"), asserting
 * exactly today's behaviour, and as another business ("acme"), asserting the new one. Prisma is
 * mocked; the database-backed proof lives in tests/isolation.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  workspaces: [] as Array<Record<string, unknown> & { id: string }>,
  members: [] as Array<{ workspaceId: string; archivedAt: Date | null; user: { name: string | null; email: string | null } }>,
  templateFindFirst: vi.fn(),
  workspaceUpdate: vi.fn(),
}));

function matches(row: Record<string, unknown>, where: Record<string, unknown> = {}): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (k === "OR") return true; // the backfill's "has a token" clause; fixtures always have one
    return row[k] === v;
  });
}

vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: {
      findUnique: vi.fn(async ({ where }: { where: Record<string, unknown> }) => db.workspaces.find((w) => matches(w, where)) ?? null),
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => db.workspaces.find((w) => matches(w, where)) ?? null),
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => db.workspaces.filter((w) => matches(w, where))),
      update: db.workspaceUpdate,
    },
    workspaceMember: {
      findMany: vi.fn(async ({ where }: { where: { workspaceId: string; archivedAt?: null } }) =>
        db.members.filter((m) => m.workspaceId === where.workspaceId && (where.archivedAt === undefined || m.archivedAt === null)),
      ),
    },
    documentTemplate: { findFirst: db.templateFindFirst },
  },
}));
// next-auth's ESM entry can't load in Node.
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/server/bootstrap", () => ({ ensureBaseRecords: vi.fn() }));
vi.mock("@/server/stored-secret", () => ({ readSecret: (v: string | null | undefined) => v ?? null }));
vi.mock("@/server/slack/client", () => ({
  getSlackBotToken: (ws: { slackBotToken?: string | null }) => ws.slackBotToken ?? null,
  authTest: vi.fn(async () => ({ ok: true, data: { team_id: "T-GITWORK", team: "Gitwork" } })),
}));

import {
  allMonitorsPath,
  assertGitworkCaller,
  hasCourseRequestsIn,
  hasGolfData,
  isGitworkWorkspace,
  ownEmailDomains,
  resetGitworkWorkspaceCache,
  serverGithubFor,
} from "@/server/workspaces/home";
import { starterTemplateFor } from "@/server/documents-scope";
import { anthropicAdminKey, anthropicAdminKeyFromServer } from "@/server/ai-cost";
import { backfillSlackTeamId, slackWorkspaceForTeam } from "@/server/slack/workspace-routing";
import { deskRosterFor } from "@/server/slack/commands";
import { mcpToolAllowed, mcpToolModule } from "@/server/mcp/tool-modules";
import { assertWorkspaceAllowsRequest } from "@/server/auth/effective-user";
import { resolveWorkspaceModules } from "@/lib/workspace-modules";
import { attributeMeeting } from "@/lib/meeting-attribution";
import { pickRaiserEmail } from "@/lib/wiki-intake-reply-notify";

const ROOT = join(__dirname, "..", "..", "..");
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");

const GITWORK = { id: "gw", slug: "gitwork", slackTeamId: null as string | null, slackBotToken: "xoxb-gw", allowedEmailDomains: ["gitwork.co.uk"] };
const ACME = { id: "acme", slug: "acme", slackTeamId: "T-ACME" as string | null, slackBotToken: "xoxb-acme", allowedEmailDomains: ["acme.test"] };

beforeEach(() => {
  resetGitworkWorkspaceCache();
  db.workspaces = [{ ...GITWORK }, { ...ACME }];
  db.members = [];
  db.templateFindFirst.mockReset().mockResolvedValue({ id: "acme-template" });
  db.workspaceUpdate.mockReset();
  delete process.env.GITHUB_TOKEN;
  delete process.env.ANTHROPIC_ADMIN_KEY;
  delete process.env.OPENAI_ADMIN_KEY;
});

describe("Gitwork's workspace, and what is Gitwork's alone", () => {
  it("knows Gitwork's workspace by its slug, and no other", async () => {
    expect(await isGitworkWorkspace("gw")).toBe(true);
    expect(await isGitworkWorkspace("acme")).toBe(false);
    expect(await isGitworkWorkspace(null)).toBe(false);
  });

  it("Golf Data and course requests: Gitwork's `wedge` only, never a `wedge` in another business", async () => {
    expect(await hasGolfData("gw", "wedge")).toBe(true);
    expect(await hasCourseRequestsIn("gw", "wedge")).toBe(true);
    expect(await hasGolfData("acme", "wedge")).toBe(false);
    expect(await hasCourseRequestsIn("acme", "wedge")).toBe(false);
    expect(await hasGolfData("gw", "northwind")).toBe(false);
  });

  it("every Golf Data route asks hasGolfData, not the slug alone", () => {
    const dir = "src/app/api/clients/[slug]/wiki/golf-data";
    const files = ["route.ts", ...["clubs", "course-backend", "integrations", "user-data", "run-job"].map((d) => `${d}/route.ts`)];
    for (const f of files) {
      const src = read(`${dir}/${f}`);
      expect(src, f).toMatch(/hasGolfData\(/);
      expect(src, f).not.toMatch(/GOLF_DATA_SLUGS\.includes/);
    }
  });

  it("Pulse leads: Gitwork and the env key pass, another business gets a 404", async () => {
    await expect(assertGitworkCaller({ workspaceId: "gw" })).resolves.toBeUndefined();
    await expect(assertGitworkCaller(null)).resolves.toBeUndefined();
    await expect(assertGitworkCaller({ workspaceId: "acme" })).rejects.toMatchObject({ status: 404 });
    for (const f of ["route.ts", "[id]/route.ts", "[id]/import/route.ts", "[id]/preview/route.ts"]) {
      expect(read(`src/app/api/pulse/leads/${f}`), f).toMatch(/await assertGitworkCaller\(user\)/);
    }
  });

  it("the server's GitHub token reads for Gitwork only, and every workspace-facing caller asks", async () => {
    process.env.GITHUB_TOKEN = "ghp_test";
    expect(await serverGithubFor("gw")).toBe(true);
    expect(await serverGithubFor("acme")).toBe(false);
    delete process.env.GITHUB_TOKEN;
    expect(await serverGithubFor("gw")).toBe(false);
    for (const f of [
      "src/server/dispatch/assistant/tools-code.ts",
      "src/server/dispatch/assistant/link-check.ts",
      "src/server/dispatch/assistant/knowledge.ts",
    ]) {
      // Through githubAccessFor, which asks serverGithubFor for Gitwork (§273).
      expect(read(f), f).toMatch(/githubAccessFor\(/);
    }
  });

  it("the env AI admin keys are Gitwork's; another business only ever reads with its own", async () => {
    process.env.ANTHROPIC_ADMIN_KEY = "sk-ant-admin-env";
    expect(await anthropicAdminKey({ id: "gw", anthropicAdminApiKey: null })).toBe("sk-ant-admin-env");
    expect(await anthropicAdminKeyFromServer("gw")).toBe(true);
    expect(await anthropicAdminKey({ id: "acme", anthropicAdminApiKey: null })).toBeNull();
    expect(await anthropicAdminKey({ id: "acme", anthropicAdminApiKey: "sk-ant-admin-acme" })).toBe("sk-ant-admin-acme");
    expect(await anthropicAdminKeyFromServer("acme")).toBe(false);
  });
});

describe("templates", () => {
  it("Gitwork keeps its own choice; another business gets one it can see, never Gitwork's", async () => {
    const gitworkChoice = vi.fn(async () => ({ id: "gitwork-proposal" }));
    expect(await starterTemplateFor("gw", "PROPOSAL", gitworkChoice)).toEqual({ id: "gitwork-proposal" });
    expect(db.templateFindFirst).not.toHaveBeenCalled();

    gitworkChoice.mockClear();
    expect(await starterTemplateFor("acme", "PROPOSAL", gitworkChoice)).toEqual({ id: "acme-template" });
    expect(gitworkChoice).not.toHaveBeenCalled();
    expect(db.templateFindFirst.mock.calls[0][0].where).toEqual({
      AND: [{ OR: [{ workspaceId: "acme" }, { workspaceId: null }] }, { documentType: "PROPOSAL" }],
    });
  });

  it("every caller that picks a starter template goes through starterTemplateFor", () => {
    for (const f of [
      "src/app/api/proposals/route.ts",
      "src/server/foundry-automation.ts",
      "src/server/pulse.ts",
      "src/server/support-report-doc.ts",
    ]) {
      expect(read(f), f).toMatch(/starterTemplateFor\(/);
    }
    // The MCP makes Press documents only since §409, from the business's own identity, and picks
    // no stored template at all, so it can't pick Gitwork's.
    expect(read("src/server/mcp/handler.ts")).not.toMatch(/documentTemplate\.findFirst/);
  });
});

describe("/api/dev", () => {
  /** Every route file under src/app/api/dev. */
  function devRoutes(dir = "src/app/api/dev"): string[] {
    return readdirSync(join(ROOT, dir)).flatMap((name) => {
      const rel = `${dir}/${name}`;
      if (statSync(join(ROOT, rel)).isDirectory()) return devRoutes(rel);
      return name === "route.ts" ? [rel] : [];
    });
  }

  it("every handler needs a platform admin (or the server's own key), whatever the workspace", () => {
    const routes = devRoutes();
    expect(routes.length).toBeGreaterThan(5);
    const bare: string[] = [];
    for (const f of routes) {
      const src = read(f);
      const handlers = [...src.matchAll(/export async function (GET|POST|PUT|PATCH|DELETE)\b/g)];
      expect(handlers.length, f).toBeGreaterThan(0);
      handlers.forEach((h, i) => {
        const end = handlers[i + 1]?.index ?? src.length;
        const body = src.slice(h.index, end);
        if (!/requirePlatformAdmin(OrServerKey)?\(/.test(body)) bare.push(`${h[1]} ${f}`);
      });
    }
    expect(bare).toEqual([]);
  });
});

describe("module gate for callers the middleware doesn't see", () => {
  const acmeModules = resolveWorkspaceModules({ modulesRestricted: true, enabledModules: ["clients", "proposals"] });
  const gitworkModules = resolveWorkspaceModules({ modulesRestricted: false, enabledModules: [] });

  it("an API key or mobile request: Gitwork reaches everything, another business only its modules", () => {
    const pulse = new Request("http://localhost/api/pulse/scans");
    const clients = new Request("http://localhost/api/clients");
    expect(() => assertWorkspaceAllowsRequest(pulse, gitworkModules)).not.toThrow();
    expect(() => assertWorkspaceAllowsRequest(clients, acmeModules)).not.toThrow();
    expect(() => assertWorkspaceAllowsRequest(pulse, acmeModules)).toThrow(/doesn't have that module/);
  });

  it("requireAuthedUser applies it to every caller but a browser session", () => {
    expect(read("src/server/auth/effective-user.ts")).toMatch(
      // A support view (§420) is a browser session that is gated too: it reads a business it is
      // not a member of, so the middleware's JWT module list (its own Gitwork one) can't cover it.
      /if \(claimedWorkspace\.via !== "session" \|\| support\) \{\s*assertWorkspaceAllowsRequest\(req, resolveWorkspaceModules\(membership\.workspace\)\);/,
    );
  });

  it("MCP tools follow the modules: Gitwork keeps every tool, another business loses Pulse's", () => {
    expect(mcpToolModule("pulse_scan")).toBe("pulse");
    expect(mcpToolModule("whoami")).toBeNull();
    expect(mcpToolAllowed("pulse_scan", gitworkModules)).toBe(true);
    expect(mcpToolAllowed("pulse_scan", acmeModules)).toBe(false);
    expect(mcpToolAllowed("create_document", acmeModules)).toBe(true);
    expect(mcpToolAllowed("whoami", [])).toBe(true);
    const handler = read("src/server/mcp/handler.ts");
    expect(handler).toMatch(/mcpToolAllowed\(/);
    expect(handler).toMatch(/mcpToolRefusal\(/);
  });
});

describe("Slack routing", () => {
  const select = { id: true } as const;

  it("a team id that is recorded goes to its own workspace", async () => {
    expect(await slackWorkspaceForTeam("T-ACME", select)).toEqual(expect.objectContaining({ id: "acme" }));
  });

  it("Gitwork's unrecorded team still reaches Gitwork, as before the backfill", async () => {
    expect(await slackWorkspaceForTeam("T-GITWORK", select)).toEqual(expect.objectContaining({ id: "gw" }));
    expect(await slackWorkspaceForTeam(null, select)).toEqual(expect.objectContaining({ id: "gw" }));
  });

  it("an unknown team never lands on another business, nor on Gitwork once Gitwork's is recorded", async () => {
    db.workspaces = [{ ...GITWORK, slackTeamId: "T-GITWORK" }, { ...ACME }];
    expect(await slackWorkspaceForTeam("T-STRANGER", select)).toBeNull();
    db.workspaces = [{ ...GITWORK, slackTeamId: "T-GITWORK" }, { ...ACME, slackTeamId: null }];
    expect(await slackWorkspaceForTeam("T-STRANGER", select)).toBeNull();
  });

  it("the start-up backfill records the one unrecorded team, and leaves any doubt alone", async () => {
    expect(await backfillSlackTeamId()).toBe("T-GITWORK");
    expect(db.workspaceUpdate).toHaveBeenCalledWith({ where: { id: "gw" }, data: { slackTeamId: "T-GITWORK", slackTeamName: "Gitwork" } });

    db.workspaceUpdate.mockClear();
    db.workspaces = [{ ...GITWORK }, { ...ACME, slackTeamId: null }];
    expect(await backfillSlackTeamId()).toBeNull();
    expect(db.workspaceUpdate).not.toHaveBeenCalled();
  });
});

describe("smaller items", () => {
  it("View all monitors: Gitwork's wiki board for Gitwork, the Monitors page for another business", async () => {
    expect(await allMonitorsPath("gw")).toBe("/app/portal/gitwork/wiki#monitors");
    expect(await allMonitorsPath("acme")).toBe("/app/monitors");
    for (const f of ["src/server/wiki-monitors.ts", "src/server/wiki-monitor-expiry.ts"]) {
      expect(read(f), f).not.toMatch(/AGENCY_CLIENT_SLUG\}\/wiki#monitors/);
    }
  });

  it("/desk: Gitwork names its roster; another business names its own members, never Gitwork's", async () => {
    db.members = [
      { workspaceId: "acme", archivedAt: null, user: { name: "Pat Acme", email: "pat@acme.test" } },
      { workspaceId: "acme", archivedAt: new Date(), user: { name: "Gone Person", email: "gone@acme.test" } },
    ];
    const gitwork = await deskRosterFor("gw");
    expect(gitwork.byName("Dan Lindsay")?.email).toBe("dan@gitwork.co.uk");
    const acme = await deskRosterFor("acme");
    expect(acme.byName("Dan Lindsay")).toBeNull();
    expect(acme.byFirstName("dan")).toBeNull();
    expect(acme.byName("pat acme")?.email).toBe("pat@acme.test");
    expect(acme.byFirstName("Pat")?.email).toBe("pat@acme.test");
    expect(acme.byFirstName("Gone")).toBeNull();
  });

  it("our own email domains: Gitwork's list for Gitwork, the business's sign-in domains for it", async () => {
    expect(await ownEmailDomains("gw", ["gitwork.co.uk", "gitwork.io"])).toEqual(["gitwork.co.uk", "gitwork.io"]);
    expect(await ownEmailDomains("acme", ["gitwork.co.uk", "gitwork.io"])).toEqual(["acme.test"]);
    // The pure halves default to Gitwork's and take another business's.
    const users = [{ email: "pat@acme.test", name: "Pat" }];
    expect(pickRaiserEmail("Pat", users)).toBe("pat@acme.test");
    expect(pickRaiserEmail("Pat", users, ["acme.test"])).toBeNull();
    // A call with only Acme's own people: a client to Gitwork, internal to Acme.
    const clients = [{ id: "c1", name: "Acme Ltd", slug: "acme-ltd", website: "https://acme.test", primaryContactEmail: null }];
    const call = { attendees: ["pat@acme.test"], title: null };
    expect(attributeMeeting(call, clients)?.clientId).toBe("c1");
    expect(attributeMeeting(call, clients, ["acme.test"])).toBeNull();
  });

  it("a clash between two integrations is judged inside the business", () => {
    // Behaviour in src/server/integrations/__tests__/connections.test.ts.
    const c = read("src/server/integrations/connections.ts");
    expect(c).toMatch(/const same = \{[^}]*workspaceId: c\.workspaceId/);
    expect(c).toMatch(/integrationConnection\.findFirst\(\{ where: \{ id: \{ not: c\.id \}, \.\.\.same/);
  });

  it("page titles look the client up in the viewer's own workspace", () => {
    const clients = read("src/server/clients.ts");
    expect(clients).toMatch(/export async function getClientNameBySlug\(slug: string, workspaceId: string\)/);
    expect(read("src/server/session-client-name.ts")).toMatch(/getClientNameBySlug\(slug, member\.workspaceId\)/);
  });
});
