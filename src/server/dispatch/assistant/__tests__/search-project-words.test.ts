import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * search_project matches words, not one phrase, and ranks by how many each item holds (§357).
 * Checked end to end on real Postgres when written (a document found by its section text alone);
 * here the queries' shape and the ranking are pinned without a database.
 */

const prisma = vi.hoisted(() => ({
  task: { findMany: vi.fn() },
  clientWikiPage: { findMany: vi.fn(async () => [] as unknown[]) },
  document: { findMany: vi.fn(async () => [] as unknown[]) },
  wikiTextPage: { findMany: vi.fn(async () => [] as unknown[]) },
  $queryRaw: vi.fn<(sql: unknown) => Promise<unknown[]>>(async () => []),
}));
const listClientMeetings = vi.hoisted(() => vi.fn(async () => []));
vi.mock("@/lib/prisma", () => ({ prisma }));
vi.mock("../scope", () => ({ assertStillAllowed: vi.fn() }));
vi.mock("@/server/meetings", () => ({ listClientMeetings }));

const { runTool } = await import("../tools");

const scope = {
  user: { id: "u", name: "Syed", email: "s@x.test", role: "DEVELOPER", permissions: [], workspaceId: "ws", membershipId: "m" },
  client: { id: "c1", name: "Acme", slug: "acme" },
  surface: "web",
  canSeeMoney: false,
  isAdmin: false,
  documentTypes: ["PROPOSAL"],
} as unknown as Parameters<typeof runTool>[0];
const ctx = { conversationId: "c", imagesLeft: 3 };

beforeEach(() => {
  prisma.task.findMany.mockReset();
  prisma.document.findMany.mockReset().mockResolvedValue([]);
  prisma.$queryRaw.mockReset().mockResolvedValue([]);
  listClientMeetings.mockClear();
});

describe("search_project", () => {
  it("filters on any word, and puts the item holding every word first", async () => {
    prisma.task.findMany.mockResolvedValue([
      { id: "t-recent", title: "Fix the release pipeline", status: "TODO", description: null },
      { id: "t-best", title: "Collect iOS feedback before the release date", status: "TODO", description: null },
    ]);
    const out = await runTool(scope, "search_project", { query: "iOS release date feedback" }, ctx);

    const where = prisma.task.findMany.mock.calls[0][0].where;
    const words = where.OR.map((c: Record<string, { contains: string }>) => Object.values(c)[0].contains);
    expect(new Set(words)).toEqual(new Set(["ios", "release", "date", "feedback"]));
    expect(out.text.indexOf("Collect iOS feedback")).toBeLessThan(out.text.indexOf("Fix the release pipeline"));
    expect(listClientMeetings).toHaveBeenCalledWith("ws", "c1", "iOS release date feedback", { match: "any" });
  });

  it("finds a document by its section text, read in Postgres for visible documents only", async () => {
    prisma.task.findMany.mockResolvedValue([]);
    prisma.document.findMany.mockResolvedValue([
      { id: "d1", title: "Statement of work", documentType: "PROPOSAL", summary: null },
      { id: "d2", title: "Unrelated", documentType: "PROPOSAL", summary: null },
    ]);
    prisma.$queryRaw.mockResolvedValue([{ documentId: "d1", words: 3 }]);
    const out = await runTool(scope, "search_project", { query: "release date feedback" }, ctx);

    expect(out.text).toContain("[d1] Statement of work");
    expect(out.text).not.toContain("[d2]");
    const sql = prisma.$queryRaw.mock.calls[0][0] as { sql: string; values: unknown[] };
    expect(sql.sql).toMatch(/strpos/);
    expect(sql.sql).not.toMatch(/LIKE/i);
    expect(sql.values).toEqual(expect.arrayContaining(["d1", "d2", "release", "date", "feedback"]));
  });

  it("reads the most recently edited wiki pages first", async () => {
    prisma.task.findMany.mockResolvedValue([]);
    await runTool(scope, "search_project", { query: "runbook" }, ctx);
    expect(prisma.clientWikiPage.findMany).toHaveBeenCalledWith(expect.objectContaining({ orderBy: { updatedAt: "desc" } }));
  });
});
