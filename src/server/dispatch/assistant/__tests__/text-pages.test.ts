import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Dispatch reads the wiki's free-text Pages (§180, §182): the word search finds them (search_project
 * until §375, now search_knowledge's fallback, searchProjectByWords) and
 * get_wiki_page opens one. Every query is scoped to the asker's client, deleted pages are left out,
 * and a team-only page says so, so it isn't quoted to the client.
 */

const prisma = vi.hoisted(() => ({
  task: { findMany: vi.fn(async () => []) },
  clientWikiPage: { findMany: vi.fn(async () => []), findFirst: vi.fn(async () => null) },
  document: { findMany: vi.fn(async () => []) },
  wikiTextPage: { findMany: vi.fn(), findFirst: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma }));
vi.mock("../scope", () => ({ assertStillAllowed: vi.fn() }));
vi.mock("@/server/meetings", () => ({ listClientMeetings: vi.fn(async () => []) }));

const { runTool, searchProjectByWords } = await import("../tools");

const scope = {
  user: { id: "u", name: "Syed", email: "s@x.test", role: "DEVELOPER", permissions: [], workspaceId: "ws", membershipId: "m" },
  client: { id: "c1", name: "Big Wedge", slug: "big-wedge" },
  surface: "web",
  canSeeMoney: false,
  isAdmin: false,
  documentTypes: [],
} as unknown as Parameters<typeof runTool>[0];
const ctx = { conversationId: "c", imagesLeft: 3 };

beforeEach(() => {
  prisma.wikiTextPage.findMany.mockReset();
  prisma.wikiTextPage.findFirst.mockReset();
});

describe("the word search finds Pages", () => {
  it("searches this client's live Pages, and marks a team-only one", async () => {
    prisma.wikiTextPage.findMany.mockResolvedValue([
      { id: "p1", title: "FAQs", content: "How do I reset my password? Use the sign-in page.", teamOnly: false },
      { id: "p2", title: "Internal notes", content: "password rotation is quarterly", teamOnly: true },
    ]);
    const out = await searchProjectByWords(scope, "password");
    expect(out.text).toContain("[p1] FAQs (Page)");
    expect(out.text).toContain("[p2] Internal notes (Page, team only)");
    expect(prisma.wikiTextPage.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ archivedAt: null, wiki: { clientId: "c1" } }) }),
    );
  });
});

describe("get_wiki_page opens a Page", () => {
  it("reads it, scoped to the client and not deleted", async () => {
    prisma.wikiTextPage.findFirst.mockResolvedValue({ id: "p1", title: "FAQs", content: "## Signing in", teamOnly: false });
    const out = await runTool(scope, "get_wiki_page", { pageId: "p1" }, ctx);
    expect(out.text).toContain("## Signing in");
    expect(out.text).not.toContain("Team-only");
    expect(out.sources?.[0]).toMatchObject({ id: "p1", href: "/app/portal/big-wedge/wiki#pages" });
    expect(prisma.wikiTextPage.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "p1", archivedAt: null, wiki: { clientId: "c1" } } }),
    );
  });

  it("says a team-only Page isn't for the client", async () => {
    prisma.wikiTextPage.findFirst.mockResolvedValue({ id: "p2", title: "Internal notes", content: "x", teamOnly: true });
    const out = await runTool(scope, "get_wiki_page", { pageId: "p2" }, ctx);
    expect(out.text).toContain("Team-only Page: not on the client's wiki");
  });

  it("another client's page, or none, is not found", async () => {
    prisma.wikiTextPage.findFirst.mockResolvedValue(null);
    const out = await runTool(scope, "get_wiki_page", { pageId: "nope" }, ctx);
    expect(out.isError).toBe(true);
  });
});
