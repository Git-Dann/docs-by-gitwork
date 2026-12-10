// @vitest-environment node
/**
 * Scribe's transcript pull (CLAUDE.md §273): Gitwork's organisers through Gitwork's Google
 * client, as before, then each other business through its own members' business Google, inside
 * its own workspace.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({
  memberQueries: [] as Array<{ workspaceId?: string; user?: { googleBusinessScopes?: unknown } }>,
  pulls: [] as Array<{ via: string; token: string }>,
  meetingQueries: [] as string[],
  gitworkMembers: [] as unknown[],
  acmeMembers: [] as unknown[],
}));

vi.mock("@/server/auth/cron", () => ({ assertCron: vi.fn() }));
vi.mock("@/server/proposals", () => ({ DEFAULT_WORKSPACE_SLUG: "gitwork" }));
vi.mock("@/server/workspaces/home", () => ({ gitworkWorkspaceId: vi.fn(async () => "ws-gitwork") }));
vi.mock("@/server/google-auth", () => ({
  googleClientForRefreshToken: vi.fn((token: string) => ({ via: "gitwork", token })),
}));
vi.mock("@/server/google-business-oauth", () => ({
  GOOGLE_SCOPES: { driveRead: "https://www.googleapis.com/auth/drive.readonly" },
  businessGoogleClient: vi.fn((stored: string) => ({ via: "business", token: stored })),
}));
vi.mock("@/server/meetings", () => ({
  listRecentMeetCalls: vi.fn(async (client: { via: string; token: string }) => {
    s.pulls.push(client);
    return [];
  }),
  attributeToClient: vi.fn(),
  ingestMeeting: vi.fn(),
  retryFailedSummaries: vi.fn(async () => ({ due: 0, summarised: 0, errors: 0 })),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: {
      findFirst: vi.fn(async () => ({ id: "ws-gitwork" })),
      findMany: vi.fn(async ({ where }: { where: { id?: { not: string } } }) =>
        [{ id: "ws-gitwork" }, { id: "ws-acme" }].filter((w) => w.id !== where?.id?.not),
      ),
    },
    workspaceMember: {
      findMany: vi.fn(async (args: { where: { workspaceId?: string; user?: { googleBusinessScopes?: unknown } } }) => {
        s.memberQueries.push(args.where);
        return args.where.workspaceId === "ws-gitwork" ? s.gitworkMembers : s.acmeMembers;
      }),
    },
    meeting: {
      findMany: vi.fn(async ({ where }: { where: { workspaceId: string } }) => {
        s.meetingQueries.push(where.workspaceId);
        return [];
      }),
    },
  },
}));

import { GET } from "../route";

const run = () => GET(new NextRequest("http://localhost/api/cron/meet-transcripts"));

beforeEach(() => {
  s.memberQueries = [];
  s.pulls = [];
  s.meetingQueries = [];
  s.gitworkMembers = [
    { user: { id: "dan", googleOAuthRefreshToken: "gw-dan", googleOAuthEmail: "dan@gitwork.co.uk" } },
    // Not a Scribe organiser: skipped, as before.
    { user: { id: "dev", googleOAuthRefreshToken: "gw-dev", googleOAuthEmail: "dev@gitwork.co.uk" } },
  ];
  s.acmeMembers = [{ user: { id: "amy", googleBusinessRefreshToken: "biz-amy", googleBusinessEmail: "amy@acme.test" } }];
});

describe("meet-transcripts across businesses", () => {
  it("reads Gitwork's organisers with Gitwork's client, then each business with its own members' business Google", async () => {
    const res = await run();
    expect(res.status).toBe(200);
    expect(s.pulls).toEqual([
      { via: "gitwork", token: "gw-dan" },
      { via: "business", token: "biz-amy" },
    ]);
    // Each pull stayed in its own workspace.
    expect(s.meetingQueries).toEqual(["ws-gitwork", "ws-acme"]);
    const acmeQuery = s.memberQueries.find((q) => q.workspaceId === "ws-acme")!;
    expect(acmeQuery.user?.googleBusinessScopes).toEqual({ has: "https://www.googleapis.com/auth/drive.readonly" });
    const body = await res.json();
    expect(body.data?.businesses ?? body.businesses).toEqual([expect.objectContaining({ workspaceId: "ws-acme", ok: true })]);
  });

  it("still runs other businesses when Gitwork has no organiser connected", async () => {
    s.gitworkMembers = [];
    await run();
    expect(s.pulls).toEqual([{ via: "business", token: "biz-amy" }]);
  });

  it("never reads a Gitwork member's Gitwork token for another business", async () => {
    s.acmeMembers = [];
    await run();
    expect(s.pulls.filter((p) => p.via === "business")).toEqual([]);
    expect(s.meetingQueries).toEqual(["ws-gitwork"]);
  });
});
