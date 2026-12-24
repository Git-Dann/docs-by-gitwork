/**
 * The wiki-scoped avatar route: a client can load their team's photos, and nothing else.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  wiki: null as null | { id: string; clientId: string },
  wikiWhere: null as unknown,
  /** What wikiStaffViewer answers: a member of THIS client's team, or null (§430). */
  staff: null as null | { id: string; name: string },
  unlocked: false,
  productTeam: [] as string[],
  placed: 0,
  placedWhere: null as unknown,
}));

vi.mock("@/server/wiki-board-access", () => ({ wikiStaffViewer: async () => h.staff }));
vi.mock("@/server/wiki-access", () => ({
  wikiAccessCookieName: (id: string) => `wiki_${id}`,
  verifyWikiAccessCookie: async () => h.unlocked,
}));
vi.mock("@/server/avatar-response", () => ({
  avatarResponse: async (id: string) => new Response(`img:${id}`, { status: 200 }),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    clientWiki: {
      findFirst: async (args: { where: unknown }) => {
        h.wikiWhere = args.where;
        return h.wiki;
      },
    },
    workspaceClient: { findUnique: async () => ({ productTeamUserIds: h.productTeam }) },
    placement: {
      count: async (args: { where: unknown }) => {
        h.placedWhere = args.where;
        return h.placed;
      },
    },
  },
}));

import { GET } from "../route";

const call = (userId = "user1", token = "share1") =>
  GET({ cookies: { get: () => ({ value: "c" }) } } as never, { params: Promise.resolve({ token, userId }) });

beforeEach(() => {
  h.wiki = { id: "w1", clientId: "c1" };
  h.staff = null;
  h.unlocked = true;
  h.productTeam = ["user1"];
  h.placed = 0;
});

describe("GET /api/wiki/[token]/avatars/[userId]", () => {
  it("⚠️ serves a product-team photo to a client who can open the wiki", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("img:user1");
  });

  it("serves a placed developer's photo", async () => {
    h.productTeam = [];
    h.placed = 1;
    expect((await call()).status).toBe(200);
  });

  it("a placed developer counts by their Staff photo or by being that user (§192)", async () => {
    h.productTeam = [];
    h.placed = 1;
    await call("user9");
    expect(h.placedWhere).toEqual({
      clientId: "c1",
      OR: [{ endDate: null }, { endDate: { gt: expect.any(Date) } }, { endDate: expect.any(Date) }],
      candidate: { OR: [{ avatarUrl: "/api/avatars/user9" }, { member: { userId: "user9" } }] },
    });
  });

  it("⚠️ is 404 for someone not on this wiki's team", async () => {
    h.productTeam = ["someone-else"];
    expect((await call()).status).toBe(404);
  });

  it("is 401 for a viewer who can't open the wiki", async () => {
    h.unlocked = false;
    expect((await call()).status).toBe(401);
  });

  it("a member of this client's team doesn't need the access cookie", async () => {
    h.unlocked = false;
    h.staff = { id: "staff", name: "Staff" };
    expect((await call()).status).toBe(200);
  });

  it("⚠️ any other Foundry session is not enough without the cookie (§430)", async () => {
    // wikiStaffViewer answers null for a session from another business, a guest, or someone
    // not on this client, so the route falls back to the access cookie like anyone else.
    h.unlocked = false;
    h.staff = null;
    expect((await call()).status).toBe(401);
  });

  it("is 404 for an unknown token, and only share tokens are looked up", async () => {
    h.wiki = null;
    expect((await call()).status).toBe(404);
    expect(JSON.stringify(h.wikiWhere)).not.toContain("courseIngestToken");
    expect(JSON.stringify(h.wikiWhere)).toContain("shareEnabled");
  });

  it("rejects a malformed user id without a lookup", async () => {
    expect((await call("../../etc")).status).toBe(404);
  });
});
