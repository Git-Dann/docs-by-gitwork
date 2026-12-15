import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The word search matches words, not one phrase, and ranks by how many each item holds (§357).
 * Checked end to end on real Postgres when written (a document found by its section text alone);
 * here the queries' shape and the ranking are pinned without a database.
 *
 * It was the `search_project` tool until §375. The model is now offered search_knowledge only,
 * which falls back to this (searchProjectByWords) while a business's index is still empty, and an
 * old chat's call to search_project runs search_knowledge.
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
const findInKnowledge = vi.hoisted(() => vi.fn());
const clientsVisibleTo = vi.hoisted(() => vi.fn(async () => new Map([["c1", "Acme"]])));
vi.mock("@/server/knowledge/ask", () => ({ findInKnowledge, clientsVisibleTo }));

const { runTool, searchProjectByWords, toolDefinitions, toolStatus, RETIRED_TOOLS, DISPATCH_TOOLS } = await import("../tools");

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
  findInKnowledge.mockReset();
});

describe("the word search (searchProjectByWords)", () => {
  it("filters on any word, and puts the item holding every word first", async () => {
    prisma.task.findMany.mockResolvedValue([
      { id: "t-recent", title: "Fix the release pipeline", status: "TODO", description: null },
      { id: "t-best", title: "Collect iOS feedback before the release date", status: "TODO", description: null },
    ]);
    const out = await searchProjectByWords(scope, "iOS release date feedback");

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
    const out = await searchProjectByWords(scope, "release date feedback");

    expect(out.text).toContain("[d1] Statement of work");
    expect(out.text).not.toContain("[d2]");
    const sql = prisma.$queryRaw.mock.calls[0][0] as { sql: string; values: unknown[] };
    expect(sql.sql).toMatch(/strpos/);
    expect(sql.sql).not.toMatch(/LIKE/i);
    expect(sql.values).toEqual(expect.arrayContaining(["d1", "d2", "release", "date", "feedback"]));
  });

  it("reads the most recently edited wiki pages first", async () => {
    prisma.task.findMany.mockResolvedValue([]);
    await searchProjectByWords(scope, "runbook");
    expect(prisma.clientWikiPage.findMany).toHaveBeenCalledWith(expect.objectContaining({ orderBy: { updatedAt: "desc" } }));
  });
});

describe("search_project is retired into search_knowledge (§375)", () => {
  it("isn't offered to the model, and nothing it's offered names it", () => {
    expect(DISPATCH_TOOLS.map((t) => t.name)).not.toContain("search_project");
    expect(JSON.stringify(toolDefinitions())).not.toContain("search_project");
  });

  it("falls back to the word search on one client while the index is empty", async () => {
    findInKnowledge.mockResolvedValue({ hits: [], byMeaning: false, indexEmpty: true });
    prisma.task.findMany.mockResolvedValue([{ id: "t1", title: "Collect iOS feedback", status: "TODO", description: null }]);
    const out = await runTool(scope, "search_knowledge", { query: "iOS feedback" }, ctx);
    expect(out.text).toContain("Collect iOS feedback");
    expect(prisma.task.findMany.mock.calls[0][0].where).toMatchObject({ workspaceId: "ws", clientId: "c1" });
  });

  it("doesn't fall back once the index has passages, nor in a whole-company chat", async () => {
    findInKnowledge.mockResolvedValue({ hits: [], byMeaning: false, indexEmpty: false });
    expect((await runTool(scope, "search_knowledge", { query: "iOS" }, ctx)).text).toMatch(/Nothing Foundry holds matches/);
    findInKnowledge.mockResolvedValue({ hits: [], byMeaning: false, indexEmpty: true });
    const company = { ...scope, company: true, client: { id: "", name: "Gitwork", slug: "" }, isAdmin: true } as typeof scope;
    expect((await runTool(company, "search_knowledge", { query: "iOS" }, ctx)).text).toMatch(/still being built/);
    expect(prisma.task.findMany).not.toHaveBeenCalled();
  });

  it("an old chat that asks for search_project gets search_knowledge, with the same input", async () => {
    findInKnowledge.mockResolvedValue({
      hits: [{ sourceType: "meeting", sourceId: "m1", ref: "m1", label: "Meeting", title: "Kickoff", clientId: "c1", clientName: "Acme", date: "2026-12-01", teamOnly: false, snippet: "We agreed the launch date." }],
      byMeaning: false,
      indexEmpty: false,
    });
    const out = await runTool(scope, "search_project", { query: "launch date" }, ctx);
    expect(out.isError).toBeFalsy();
    expect(out.text).toContain("Meeting [m1] Kickoff");
    expect(findInKnowledge).toHaveBeenCalledWith(scope, expect.objectContaining({ query: "launch date" }));
  });

  it("a rating or review that recorded search_project still reads in its own words", () => {
    expect(RETIRED_TOOLS.get("search_project")?.now).toBe("search_knowledge");
    expect(toolStatus("search_project")).toBe("Searching the project");
    expect(toolStatus("search_knowledge")).toBe("Searching what Foundry knows");
  });
});
