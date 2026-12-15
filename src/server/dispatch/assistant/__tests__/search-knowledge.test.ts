import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * search_knowledge (§364): searches only the clients the asker can see, drops documents they
 * can't open, passes their money permission through, and never embeds a question without the
 * workspace's own key. §373: embeds with the workspace's own OpenAI or Gemini key and compares
 * only with passages of that model; Slack and Drive are left out while their source is off.
 */

type Row = { id: string };
const prisma = vi.hoisted(() => ({
  document: { findMany: vi.fn<(args: unknown) => Promise<Row[]>>(async () => []) },
  workspace: {
    findUnique: vi.fn<(args: unknown) => Promise<{ aiProvider?: string; openaiApiKey: string | null; geminiApiKey?: string | null; platformAiKeysAllowed: boolean } | null>>(),
  },
  workspaceClient: { findMany: vi.fn<(args: unknown) => Promise<Array<{ id: string; name: string }>>>(async () => []) },
}));
const searchKnowledge = vi.hoisted(() => vi.fn());
const hasEmbeddings = vi.hoisted(() => vi.fn(async () => true));
const knowledgeStats = vi.hoisted(() => vi.fn(async () => ({ passages: 10, sources: 3, embedded: 0 })));
const embedQuestion = vi.hoisted(() => vi.fn(async () => [0.1, 0.2]));
const assignedClientIds = vi.hoisted(() => vi.fn(async () => ["c1", "c2"]));
vi.mock("@/lib/prisma", () => ({ prisma }));
vi.mock("../scope", () => ({ assertStillAllowed: vi.fn() }));
vi.mock("@/server/knowledge/search", () => ({ searchKnowledge, hasEmbeddings, knowledgeStats }));
vi.mock("@/server/knowledge/index", () => ({ embedQuestion }));
vi.mock("@/server/tasks", () => ({ assignedClientIds }));
// next-auth can't load under vitest; only this rule is read.
vi.mock("@/server/auth/effective-user", () => ({ canSeeAllClients: () => false }));

const { runTool, DISPATCH_TOOLS } = await import("../tools");

const base = {
  user: { id: "u", name: "Syed", email: "s@x.test", role: "DEVELOPER", permissions: [], workspaceId: "ws", membershipId: "m" },
  client: { id: "c1", name: "Acme", slug: "acme" },
  surface: "web",
  canSeeMoney: false,
  isAdmin: false,
  documentTypes: ["PROPOSAL"],
} as unknown as Parameters<typeof runTool>[0];
const ctx = { conversationId: "c", imagesLeft: 3 };

const hit = (id: string, sourceType: string, sourceId: string, text: string, clientId = "c1") => ({
  id, sourceType, sourceId, clientId, title: `Title ${sourceId}`, sourceDate: new Date("2026-12-01T10:00:00Z"), text, meta: null, score: 1,
});

beforeEach(() => {
  vi.clearAllMocks();
  prisma.workspace.findUnique.mockResolvedValue({ openaiApiKey: null, platformAiKeysAllowed: false });
  prisma.document.findMany.mockResolvedValue([{ id: "d-ok" }]);
  searchKnowledge.mockResolvedValue([
    hit("1", "meeting", "m1", "We agreed the loyalty launch is 14 March."),
    hit("2", "document", "d-ok", "Overview of the loyalty build."),
    hit("3", "document", "d-hidden", "Private pricing for loyalty."),
  ]);
});

describe("search_knowledge", () => {
  it("offers every kind the index holds", async () => {
    const { KNOWLEDGE_TYPES } = await import("@/lib/knowledge");
    const def = DISPATCH_TOOLS.find((t) => t.name === "search_knowledge")!;
    const types = (def.input_schema as { properties: { types: { items: { enum: string[] } } } }).properties.types.items.enum;
    expect(types).toEqual([...KNOWLEDGE_TYPES]);
  });

  it("comes after every older tool, so the cached tool list doesn't move", () => {
    // Newer tools go after it (client_facts, §374); nothing older moves behind it.
    const names = DISPATCH_TOOLS.map((t) => t.name);
    expect(names.indexOf("search_knowledge")).toBe(names.indexOf("client_timeline") + 1);
    expect(names.indexOf("client_facts")).toBeGreaterThan(names.indexOf("search_knowledge"));
  });

  it("searches this client only, without prices for someone who can't see money, and drops documents they can't open", async () => {
    const out = await runTool(base, "search_knowledge", { query: "loyalty launch" }, ctx);
    expect(searchKnowledge).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: "ws", clientIds: ["c1"], allowPrices: false, questionEmbedding: null }));
    expect(out.text).toContain("loyalty launch is 14 March");
    expect(out.text).toContain("[d-ok]");
    expect(out.text).not.toContain("d-hidden");
    expect(out.text).toContain("Searched by words");
    // No key: the question is never sent to an embedding model.
    expect(embedQuestion).not.toHaveBeenCalled();
  });

  it("embeds the question with the workspace's own key when passages have embeddings", async () => {
    prisma.workspace.findUnique.mockResolvedValue({ openaiApiKey: "sk-own", platformAiKeysAllowed: false });
    const out = await runTool({ ...base, canSeeMoney: true }, "search_knowledge", { query: "loyalty launch" }, ctx);
    const openai = { provider: "OPENAI", model: "text-embedding-3-small", key: "sk-own" };
    expect(hasEmbeddings).toHaveBeenCalledWith("ws", "text-embedding-3-small");
    expect(embedQuestion).toHaveBeenCalledWith("ws", openai, "loyalty launch");
    expect(searchKnowledge).toHaveBeenCalledWith(expect.objectContaining({ allowPrices: true, questionEmbedding: [0.1, 0.2], embeddingModel: "text-embedding-3-small" }));
    expect(out.text).toContain("by meaning and by words");
  });

  it("a Claude business with a Gemini key searches by meaning with Gemini's model only", async () => {
    prisma.workspace.findUnique.mockResolvedValue({ aiProvider: "ANTHROPIC", openaiApiKey: null, geminiApiKey: "g-own", platformAiKeysAllowed: false });
    await runTool(base, "search_knowledge", { query: "loyalty launch" }, ctx);
    expect(hasEmbeddings).toHaveBeenCalledWith("ws", "gemini-embedding-001");
    expect(embedQuestion).toHaveBeenCalledWith("ws", { provider: "GEMINI", model: "gemini-embedding-001", key: "g-own" }, "loyalty launch");
    expect(searchKnowledge).toHaveBeenCalledWith(expect.objectContaining({ embeddingModel: "gemini-embedding-001" }));
  });

  it("searches Slack and Drive too, and leaves them out while their source is switched off", async () => {
    await runTool(base, "search_knowledge", { query: "loyalty" }, ctx);
    expect(searchKnowledge.mock.calls[0][0].types).toEqual(expect.arrayContaining(["slack", "drive"]));
    searchKnowledge.mockClear();
    await runTool(base, "search_knowledge", { query: "loyalty" }, { ...ctx, disabledSources: ["slack", "drive"] });
    const types = searchKnowledge.mock.calls[0][0].types as string[];
    expect(types).not.toContain("slack");
    expect(types).not.toContain("drive");
    expect(types).toContain("meeting");
    const out = await runTool(base, "search_knowledge", { query: "loyalty", types: ["slack"] }, { ...ctx, disabledSources: ["slack"] });
    expect(out.text).toMatch(/switched off/);
  });

  it("names a Slack day and a Drive file by what opens them", async () => {
    searchKnowledge.mockResolvedValue([
      { ...hit("4", "slack", "C1:2026-12-01", "10:00 Dan: launch on 14 March"), title: "#acme-team, Tuesday 1 December 2026" },
      { ...hit("5", "drive", "c1:FILE123", "The brief says 14 March"), meta: { fileId: "FILE123" } },
    ]);
    const out = await runTool(base, "search_knowledge", { query: "launch" }, ctx);
    expect(out.text).toContain("Slack [C1:2026-12-01] #acme-team");
    expect(out.text).toContain("Drive file [FILE123]");
  });

  // A Developer without "see all clients": only the clients they're assigned to.
  it("in a whole-company chat, searches the clients the asker is assigned to and names each", async () => {
    prisma.workspaceClient.findMany.mockResolvedValue([
      { id: "c1", name: "Acme" },
      { id: "c2", name: "Bolt" },
    ]);
    searchKnowledge.mockResolvedValue([hit("9", "task", "t9", "Bolt's loyalty card", "c2")]);
    const company = { ...base, company: true, client: { id: "", name: "Gitwork", slug: "" }, isAdmin: true } as typeof base;
    const out = await runTool(company, "search_knowledge", { query: "loyalty" }, ctx);
    expect(prisma.workspaceClient.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId: "ws", id: { in: ["c1", "c2"] } } }));
    expect(searchKnowledge).toHaveBeenCalledWith(expect.objectContaining({ clientIds: ["c1", "c2"] }));
    expect(out.text).toContain("· Bolt ·");
  });

  // On one client it falls back to the word search instead (§375, search-project-words.test.ts).
  it("in a whole-company chat, says when the index is still being built", async () => {
    searchKnowledge.mockResolvedValue([]);
    knowledgeStats.mockResolvedValueOnce({ passages: 0, sources: 0, embedded: 0 });
    const company = { ...base, company: true, client: { id: "", name: "Gitwork", slug: "" }, isAdmin: true } as typeof base;
    const out = await runTool(company, "search_knowledge", { query: "anything" }, ctx);
    expect(out.text).toMatch(/still being built/);
    expect(out.text).not.toMatch(/search_project/);
  });
});
