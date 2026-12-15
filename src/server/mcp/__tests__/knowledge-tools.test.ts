/**
 * The MCP's search_knowledge (§375): the search Dispatch runs (findInKnowledge), as the caller.
 * One client they can see or every client they can see, prices hidden unless they can see money,
 * documents limited to the types they may open, and never for a guest or someone without Portal.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
const findInKnowledge = vi.hoisted(() => vi.fn());
const clientsVisibleTo = vi.hoisted(() => vi.fn(async () => new Map([["c1", "Acme"], ["c2", "Bolt"]])));
vi.mock("@/server/knowledge/ask", () => ({ findInKnowledge, clientsVisibleTo }));

import type { EffectiveUser } from "@/server/auth/effective-user";
import { textResult } from "@/server/mcp/tool-kit";
import { buildKnowledgeTools, maySearchKnowledge } from "@/server/mcp/knowledge-tools";
import { mcpToolModule, mcpToolUse } from "@/server/mcp/tool-modules";

const resolveClient = vi.fn(async (_user: EffectiveUser, input: string) => {
  if (input !== "acme") throw new Error(`No client matches "${input}".`);
  return { id: "c1", slug: "acme", name: "Acme" };
});
const [tool] = buildKnowledgeTools({ resolveClient, textResult });

const person = (role: string, permissions: string[]) =>
  ({ id: "u1", name: "Syed", email: "s@x.test", role, permissions, workspaceId: "ws1", membershipId: "m1" }) as unknown as EffectiveUser;
const developer = person("DEVELOPER", ["clients", "proposals"]);

const hit = { sourceType: "meeting", sourceId: "m1", ref: "m1", label: "Meeting", title: "Kickoff", clientId: "c1", clientName: "Acme", date: "2026-12-01", teamOnly: true, snippet: "Launch is 14 March." };

beforeEach(() => {
  vi.clearAllMocks();
  findInKnowledge.mockResolvedValue({ hits: [hit], byMeaning: false, indexEmpty: false });
});

describe("search_knowledge over MCP (§375)", () => {
  it("is a read, in Portal, so a business read-only for billing keeps it", () => {
    expect(tool.name).toBe("search_knowledge");
    expect(mcpToolUse("search_knowledge")).toBe("read");
    expect(mcpToolModule("search_knowledge")).toBe("clients");
  });

  it("is refused to a guest, and to anyone without Portal", async () => {
    expect(maySearchKnowledge(person("GUEST", ["clients"]))).toBe(false);
    expect(maySearchKnowledge(person("STAFF", ["pulse"]))).toBe(false);
    expect(maySearchKnowledge(person("SUPER_ADMIN", []))).toBe(true);
    await expect(tool.handler(person("GUEST", ["clients"]), { query: "launch" })).rejects.toThrow(/Portal/);
    expect(findInKnowledge).not.toHaveBeenCalled();
  });

  it("searches one client the caller can see, without prices, as Dispatch would for them", async () => {
    const out = await tool.handler(developer, { query: "launch", client: "acme" });
    expect(resolveClient).toHaveBeenCalledWith(developer, "acme");
    const [asker, req] = findInKnowledge.mock.calls[0];
    expect(asker).toMatchObject({ user: developer, canSeeMoney: false });
    // A developer opens the lightweight document types only (§279), never proposals or contracts.
    expect(asker.documentTypes).not.toContain("PROPOSAL");
    expect([...req.clients.entries()]).toEqual([["c1", "Acme"]]);
    expect(req).toMatchObject({ query: "launch", limit: 8 });
    expect(clientsVisibleTo).not.toHaveBeenCalled();
    const body = JSON.parse(out.content[0].text.split("\n\n").slice(1).join("\n\n"));
    expect(body.hits[0]).toEqual({ type: "meeting", id: "m1", title: "Kickoff", client: { id: "c1", name: "Acme" }, date: "2026-12-01", teamOnly: true, passage: "Launch is 14 March." });
  });

  it("a client the caller can't see is refused before anything is searched", async () => {
    await expect(tool.handler(developer, { query: "launch", client: "someone-else" })).rejects.toThrow(/No client/);
    expect(findInKnowledge).not.toHaveBeenCalled();
  });

  it("without a client, searches every client the caller can see; money follows their permission", async () => {
    const finance = person("STAFF", ["clients", "docs.viewCosts", "docs.viewAdminTypes"]);
    const out = await tool.handler(finance, { query: "invoice terms", types: ["document"] });
    expect(clientsVisibleTo).toHaveBeenCalledWith(finance);
    const [asker, req] = findInKnowledge.mock.calls[0];
    expect(asker.canSeeMoney).toBe(true);
    expect(asker.documentTypes).toContain("PROPOSAL");
    expect(req.clients.size).toBe(2);
    expect(req.types).toEqual(["document"]);
    expect(out.content[0].text).toMatch(/^1 passage from 2 clients/);
  });

  it("says plainly when the index hasn't been built yet", async () => {
    findInKnowledge.mockResolvedValue({ hits: [], byMeaning: false, indexEmpty: true });
    const out = await tool.handler(developer, { query: "launch" });
    expect(out.content[0].text).toMatch(/hasn't been built/);
  });

  it("refuses an unknown kind of source", async () => {
    await expect(tool.handler(developer, { query: "x", types: ["email"] })).rejects.toThrow();
  });
});
