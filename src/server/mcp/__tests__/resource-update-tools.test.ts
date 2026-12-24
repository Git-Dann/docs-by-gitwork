/**
 * The Resources and Updates MCP tools: each one calls the route's server function, another
 * client's id is "not found", external roles can't write, and nothing returns a share token.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Doc = { id: string; clientId: string; title: string; kind: "LINK" | "FILE" | "FOUNDRY"; url: string | null; documentId: string | null };
type Update = { id: string; clientId: string; weekStart: string; subject: string; body: string; archived: boolean };

const state = vi.hoisted(() => ({
  docs: [] as Doc[],
  updates: [] as Update[],
  linkable: [] as Array<{ id: string; title: string; documentType: string; clientName: string | null; unassigned: boolean }>,
  visibleDocs: [] as Array<{ id: string; isShared: boolean }>,
  calls: [] as Array<[string, ...unknown[]]>,
}));

const dto = (d: Doc) => ({
  id: d.id, title: d.title, kind: d.kind, url: d.kind === "FILE" ? null : d.url,
  host: d.url ? new URL(d.url).host : null, fileName: d.kind === "FILE" ? "brief.pdf" : null,
  fileSize: d.kind === "FILE" ? 1200 : null, addedAt: "2026-12-01T00:00:00.000Z",
});
const published = (u: Update) => ({
  id: u.id, weekStart: u.weekStart, subject: u.subject, body: u.body, publishedAt: "2026-12-07T09:00:00.000Z", publishedBy: "Dan",
});

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/server/mcp/document-scope", () => ({ documentScopeWhere: vi.fn(async () => ({})) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    wikiDocument: {
      findMany: vi.fn(async ({ where }: { where: { wiki: { clientId: string } } }) =>
        state.docs.filter((d) => d.clientId === where.wiki.clientId && d.documentId).map((d) => ({ id: d.id, documentId: d.documentId })),
      ),
    },
    document: { findMany: vi.fn(async () => state.visibleDocs) },
    clientWiki: { findUnique: vi.fn(async ({ where }: { where: { clientId: string } }) => ({ id: `wiki-${where.clientId}` })) },
    user: { findUnique: vi.fn(async () => ({ name: "Dan Lindsay" })) },
    wikiWeeklyUpdate: {
      findFirst: vi.fn(async ({ where }: { where: { id: string; archivedAt: null; wiki?: { clientId: string } } }) => {
        const u = state.updates.find(
          (x) => x.id === where.id && !x.archived && (!where.wiki || x.clientId === where.wiki.clientId),
        );
        return u ? { id: u.id, weekStart: new Date(`${u.weekStart}T00:00:00Z`), subject: u.subject, body: u.body } : null;
      }),
    },
  },
}));
vi.mock("@/server/wiki-documents", () => ({
  loadWikiDocuments: vi.fn(async (clientId: string) => ({
    enabled: true,
    documents: state.docs.filter((d) => d.clientId === clientId).map(dto),
  })),
  listLinkableDocuments: vi.fn(async () => state.linkable),
  createLinkDocument: vi.fn(async (clientId: string, input: { title: string; url: string }) => {
    state.calls.push(["createLinkDocument", clientId, input]);
    return dto({ id: "new", clientId, title: input.title, kind: "LINK", url: input.url, documentId: null });
  }),
  addDocumentToWiki: vi.fn(async (clientId: string, documentId: string) => {
    state.calls.push(["addDocumentToWiki", clientId, documentId]);
    return dto({ id: "wd-new", clientId, title: "Handover", kind: "FOUNDRY", url: "https://foundry.gitwork.co.uk/docs/SECRET-TOKEN", documentId });
  }),
  updateDocument: vi.fn(async (clientId: string, id: string, input: { title?: string; url?: string }) => {
    state.calls.push(["updateDocument", clientId, id, input]);
    const d = state.docs.find((x) => x.id === id)!;
    return dto({ ...d, title: input.title ?? d.title, url: input.url ?? d.url });
  }),
  deleteDocument: vi.fn(async (clientId: string, id: string) => {
    state.calls.push(["deleteDocument", clientId, id]);
    return true;
  }),
}));
vi.mock("@/server/wiki-updates", () => ({
  loadUpdatesView: vi.fn(async (_w: string, clientId: string) => ({
    clientName: "x", weeks: [{ start: "2026-12-07", label: "This week", summary: "", items: [] }],
    state: { inProgress: [], upNext: [], waitingOnClient: [], nextRelease: null },
    published: state.updates.filter((u) => u.clientId === clientId && !u.archived).map(published),
    from: "2026-09-14", readAt: "2026-12-09T00:00:00.000Z", failed: [],
  })),
  publishUpdate: vi.fn(async (clientId: string, input: { weekStart: string; subject: string; body: string }, by: { name: string }) => {
    state.calls.push(["publishUpdate", clientId, input, by]);
    return { id: "up-new", ...input, publishedAt: "2026-12-09T00:00:00.000Z", publishedBy: "Dan" };
  }),
  unpublishUpdate: vi.fn(async (clientId: string, id: string) => {
    state.calls.push(["unpublishUpdate", clientId, id]);
  }),
}));
vi.mock("@/server/weekly-update", () => ({
  draftWeeklyUpdate: vi.fn(async (_u: unknown, clientId: string, opts: { week: string }) => {
    state.calls.push(["draftWeeklyUpdate", clientId, opts]);
    return {
      draft: { subject: "Fellas: weekly update", body: "Hi all" }, source: "plain", reason: "No AI provider is set up.",
      cached: false, facts: { secret: "internal" }, to: ["sam@fellas.co"], week: { start: "2026-12-07", label: "w/c 7 Dec" }, failed: [],
    };
  }),
}));

import { buildResourceUpdateTools } from "@/server/mcp/resource-update-tools";
import type { EffectiveUser } from "@/server/auth/effective-user";

const textResult = (payload: unknown, summary?: string) => ({
  content: [{ type: "text" as const, text: `${summary ?? ""}\n${JSON.stringify(payload)}` }],
});
const CLIENTS: Record<string, { id: string; slug: string; name: string }> = {
  fellas: { id: "c1", slug: "fellas", name: "Fellas Loaded" },
  wedge: { id: "c2", slug: "wedge", name: "Big Wedge Golf" },
};
const resolveClient = async (_u: EffectiveUser, input: string) => {
  const c = CLIENTS[input];
  if (!c) throw new Error(`No client matches "${input}".`);
  return c;
};
const tools = buildResourceUpdateTools({ resolveClient, textResult });
const tool = (name: string) => {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
};

const user = (over: Partial<EffectiveUser> = {}): EffectiveUser => ({
  id: "u1", email: "dan@gitwork.co.uk", name: "Dan", avatarUrl: null, role: "SUPER_ADMIN",
  permissions: [], workspaceId: "w", membershipId: "m", ...over,
});
const guest = () => user({ role: "GUEST" as EffectiveUser["role"] });
const dev = () => user({ role: "DEVELOPER", permissions: [] });
const text = (r: { content: { text: string }[] }) => r.content[0].text;
const called = (fn: string) => state.calls.filter((c) => c[0] === fn);

beforeEach(() => {
  state.calls = [];
  state.docs = [
    { id: "d1", clientId: "c1", title: "Brand guide", kind: "LINK", url: "https://docs.google.com/d/1", documentId: null },
    { id: "d2", clientId: "c1", title: "Proposal", kind: "FOUNDRY", url: "https://foundry.gitwork.co.uk/docs/SECRET-TOKEN", documentId: "doc-1" },
    { id: "d3", clientId: "c1", title: "Brief", kind: "FILE", url: null, documentId: null },
    { id: "w1", clientId: "c2", title: "Wedge plan", kind: "LINK", url: "https://wedge.example/plan", documentId: null },
  ];
  state.updates = [
    { id: "up1", clientId: "c1", weekStart: "2026-11-30", subject: "Week one", body: "Shipped login.", archived: false },
    { id: "upW", clientId: "c2", weekStart: "2026-11-30", subject: "Wedge week", body: "Courses.", archived: false },
  ];
  state.linkable = [
    { id: "doc-2", title: "Handover", documentType: "HANDOVER", clientName: null, unassigned: true },
    { id: "doc-3", title: "Secret proposal", documentType: "PROPOSAL", clientName: "Fellas", unassigned: false },
  ];
  state.visibleDocs = [{ id: "doc-2", isShared: false }];
});

describe("Resources", () => {
  it("list_resources lists this client's resources, with no share token and no file bytes", async () => {
    const out = text(await tool("list_resources").handler(user(), { client: "fellas", includeLinkable: true }));
    expect(out).toContain("Fellas Loaded — 3 resources.");
    expect(out).toContain('"documentId":"doc-1"');
    expect(out).not.toContain("SECRET-TOKEN");
    expect(out).not.toContain("Wedge plan");
    // Linkable is cut to the documents the caller can see in Docs.
    expect(out).toContain('"id":"doc-2"');
    expect(out).not.toContain("Secret proposal");
  });

  it("add_resource adds an http(s) link through createLinkDocument", async () => {
    const out = text(await tool("add_resource").handler(user(), { client: "fellas", title: "Figma", url: "https://figma.com/f/1" }));
    expect(out).toContain('"Figma" added to Resources');
    expect(called("createLinkDocument")).toEqual([["createLinkDocument", "c1", { title: "Figma", url: "https://figma.com/f/1" }]]);
  });

  it("add_resource refuses a link that isn't http(s)", async () => {
    await expect(
      tool("add_resource").handler(user(), { client: "fellas", title: "x", url: "javascript:alert(1)" }),
    ).rejects.toThrow();
    expect(called("createLinkDocument")).toHaveLength(0);
  });

  it("add_resource adds a Foundry document by title, without returning its share token", async () => {
    const out = text(await tool("add_resource").handler(user(), { client: "fellas", document: "handover" }));
    expect(called("addDocumentToWiki")).toEqual([["addDocumentToWiki", "c1", "doc-2"]]);
    expect(out).toContain("now shared");
    expect(out).not.toContain("SECRET-TOKEN");
  });

  it("add_resource won't put any document in front of a client without 'Share documents'", async () => {
    await expect(tool("add_resource").handler(dev(), { client: "fellas", document: "doc-2" })).rejects.toThrow(/put a document on a client's wiki/);
    expect(called("addDocumentToWiki")).toHaveLength(0);
  });

  it("add_resource won't add a document the caller can't see in Docs", async () => {
    await expect(tool("add_resource").handler(user(), { client: "fellas", document: "doc-3" })).rejects.toThrow(/No document/);
    expect(called("addDocumentToWiki")).toHaveLength(0);
  });

  it("update_resource renames through updateDocument", async () => {
    const out = text(await tool("update_resource").handler(user(), { client: "fellas", resource: "Brand guide", title: "Brand book" }));
    expect(out).toContain('"Brand book" updated');
    expect(called("updateDocument")).toEqual([["updateDocument", "c1", "d1", { title: "Brand book", url: undefined }]]);
  });

  it("update_resource won't give a file a link", async () => {
    await expect(
      tool("update_resource").handler(user(), { client: "fellas", resource: "d3", url: "https://x.co" }),
    ).rejects.toThrow(/uploaded file/);
  });

  it("delete_resource removes through deleteDocument", async () => {
    await tool("delete_resource").handler(user(), { client: "fellas", resource: "d1" });
    expect(called("deleteDocument")).toEqual([["deleteDocument", "c1", "d1"]]);
  });

  it("another client's resource id is not found, and nothing is written", async () => {
    await expect(tool("update_resource").handler(user(), { client: "fellas", resource: "w1", title: "Mine now" })).rejects.toThrow(
      /No resource "w1" on Fellas Loaded/,
    );
    await expect(tool("delete_resource").handler(user(), { client: "fellas", resource: "w1" })).rejects.toThrow(/No resource/);
    expect(called("updateDocument")).toHaveLength(0);
    expect(called("deleteDocument")).toHaveLength(0);
  });

  it("external roles can't write", async () => {
    await expect(tool("add_resource").handler(guest(), { client: "fellas", title: "x", url: "https://x.co" })).rejects.toThrow(/Gitwork team/);
    await expect(tool("delete_resource").handler(guest(), { client: "fellas", resource: "d1" })).rejects.toThrow(/Gitwork team/);
    expect(state.calls).toHaveLength(0);
  });
});

describe("Updates", () => {
  it("list_updates lists this client's published updates", async () => {
    const out = text(await tool("list_updates").handler(user(), { client: "fellas" }));
    expect(out).toContain("Fellas Loaded — 1 published update.");
    expect(out).toContain("Week one");
    expect(out).not.toContain("Wedge week");
    expect(out).not.toContain('"weeks"');
  });

  it("get_update reads one by week", async () => {
    const out = text(await tool("get_update").handler(user(), { client: "fellas", update: "2026-11-30" }));
    expect(out).toContain("Shipped login.");
  });

  it("get_update won't read another client's update", async () => {
    await expect(tool("get_update").handler(user(), { client: "fellas", update: "upW" })).rejects.toThrow(/no published update/);
  });

  it("draft_update returns a draft and stores nothing", async () => {
    const out = text(await tool("draft_update").handler(user(), { client: "fellas", week: "last" }));
    expect(called("draftWeeklyUpdate")).toEqual([["draftWeeklyUpdate", "c1", { week: "last", regenerate: undefined }]]);
    expect(out).toContain("Nothing has been sent or published");
    expect(out).not.toContain("internal");
    expect(called("publishUpdate")).toHaveLength(0);
  });

  it("publish_update publishes through publishUpdate as the caller", async () => {
    await tool("publish_update").handler(user(), { client: "fellas", weekStart: "2026-12-07", subject: "Week two", body: "More." });
    expect(called("publishUpdate")).toEqual([
      ["publishUpdate", "c1", { weekStart: "2026-12-07", subject: "Week two", body: "More." }, { userId: "u1", name: "Dan Lindsay" }],
    ]);
  });

  it("update_update republishes the same week with the new words", async () => {
    await tool("update_update").handler(user(), { client: "fellas", update: "up1", body: "Shipped login and SSO." });
    expect(called("publishUpdate")[0].slice(1, 3)).toEqual([
      "c1",
      { weekStart: "2026-11-30", subject: "Week one", body: "Shipped login and SSO." },
    ]);
  });

  it("delete_update unpublishes through unpublishUpdate", async () => {
    await tool("delete_update").handler(user(), { client: "fellas", update: "up1" });
    expect(called("unpublishUpdate")).toEqual([["unpublishUpdate", "c1", "up1"]]);
  });

  it("another client's update id is not found, and nothing is written", async () => {
    await expect(tool("update_update").handler(user(), { client: "fellas", update: "upW", subject: "Mine" })).rejects.toThrow(
      /Update not found/,
    );
    await expect(tool("delete_update").handler(user(), { client: "fellas", update: "upW" })).rejects.toThrow(/Update not found/);
    expect(called("publishUpdate")).toHaveLength(0);
    expect(called("unpublishUpdate")).toHaveLength(0);
  });

  it("writes need 'Manage clients' and refuse external roles", async () => {
    await expect(
      tool("publish_update").handler(dev(), { client: "fellas", weekStart: "2026-12-07", subject: "s", body: "b" }),
    ).rejects.toThrow(/permission/);
    await expect(tool("delete_update").handler(guest(), { client: "fellas", update: "up1" })).rejects.toThrow(/Gitwork team/);
    await expect(tool("draft_update").handler(guest(), { client: "fellas" })).rejects.toThrow(/Gitwork team/);
    expect(state.calls).toHaveLength(0);
  });
});
