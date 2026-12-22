/**
 * The new document tools, run through the REAL handler against a mocked store.
 *
 * Every one of these takes a document id straight from the caller, so the only thing standing
 * between a developer and another client's contract is the pair of gates in `reachable()`. These
 * assert both, per tool, because getting one right and the other wrong looks identical in the
 * source: `canReachDocument` is the CLIENT rule, `allowedDocTypesForUser` is the TYPE rule, and
 * `update_document` has always applied both (§211).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  doc: null as null | {
    id: string;
    workspaceId: string;
    clientId: string | null;
    ownerId: string;
    documentType: string;
    title: string;
    visibility: "PRIVATE" | "SHARED" | "WORKSPACE";
    members: string[];
  },
  shareCalls: [] as string[],
  unshareCalls: [] as string[],
  exports: [] as Array<Record<string, unknown>>,
  deleted: [] as string[],
  executed: false,
  isShared: false,
}));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));

/**
 * Prisma's `where`, as far as these tools use it: scalars, AND / OR, and the visibility rule's
 * `members: { some: { userId } }` (§279). Hoisted, because the prisma mock below calls it.
 */
const matches = vi.hoisted(() => {
  const fn = (row: Record<string, unknown>, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([key, value]) => {
      if (key === "AND") return (value as Record<string, unknown>[]).every((w) => fn(row, w));
      if (key === "OR") return (value as Record<string, unknown>[]).some((w) => fn(row, w));
      if (key === "members") return (row.members as string[]).includes((value as { some: { userId: string } }).some.userId);
      if (value && typeof value === "object" && "in" in (value as object)) return ((value as { in: unknown[] }).in).includes(row[key]);
      return row[key] === value;
    });
  return fn;
});

vi.mock("@/lib/prisma", () => ({
  prisma: {
    document: {
      findUnique: vi.fn(async () => store.doc),
      findUniqueOrThrow: vi.fn(async () => ({
        ...store.doc,
        isShared: store.isShared,
        shareToken: store.isShared ? "tok" : null,
        status: "DRAFT",
        sections: [],
      })),
      findMany: vi.fn(async () => []),
      findFirst: vi.fn(async (args: { where: Record<string, unknown> }) =>
        store.doc && matches(store.doc, args.where)
          ? { id: store.doc.id, title: store.doc.title, ownerId: store.doc.ownerId }
          : null,
      ),
      delete: vi.fn(async (args: { where: { id: string } }) => {
        store.deleted.push(args.where.id);
        return { id: args.where.id };
      }),
    },
    documentMember: {
      count: vi.fn(async (args: { where: { documentId: string; userId: string } }) =>
        store.doc && store.doc.id === args.where.documentId && store.doc.members.includes(args.where.userId) ? 1 : 0,
      ),
    },
    signatureRequest: {
      findMany: vi.fn(async () => []),
      findFirst: vi.fn(async () => (store.executed ? { id: "sr1", completedAt: new Date(0) } : null)),
    },
    export: {
      create: vi.fn(async (args: { data: Record<string, unknown>; select: unknown }) => {
        store.exports.push(args.data);
        return { id: "x1", format: args.data.format, status: args.data.status, requestedAt: new Date(0), completedAt: null };
      }),
    },
  },
}));

vi.mock("@/server/documents", async (orig) => ({
  ...(await orig<typeof import("@/server/documents")>()),
  enableDocumentShare: vi.fn(async (id: string) => {
    store.shareCalls.push(id);
    return { shareToken: "tok", url: "https://foundry.gitwork.co.uk/docs/tok" };
  }),
  disableDocumentShare: vi.fn(async (id: string) => {
    store.unshareCalls.push(id);
  }),
}));

vi.mock("@/server/proposals", async (orig) => ({
  ...(await orig<typeof import("@/server/proposals")>()),
  serializeProposal: vi.fn(() => ({ id: "d1", title: "Handover" })),
}));

vi.mock("@/server/document-analytics", () => ({ getDocumentAnalytics: vi.fn(async () => null) }));

vi.mock("@/server/tasks", async (orig) => ({
  ...(await orig<typeof import("@/server/tasks")>()),
  assignedClientIds: vi.fn(async () => ["client-mine"]),
}));

import { DOCUMENT_TOOLS } from "../document-tools";
import type { EffectiveUser } from "@/server/auth/effective-user";

const developer = {
  id: "u2",
  role: "DEVELOPER",
  workspaceId: "w1",
  permissions: ["clients", "proposals", "docs.manage", "docs.share"],
} as unknown as EffectiveUser;
/** Manages documents, but may not mint a public link: docs.share is its own, high-risk grant. */
const noShare = { ...developer, permissions: ["clients", "proposals", "docs.manage"] } as unknown as EffectiveUser;
const readOnly = { ...developer, permissions: ["clients", "proposals"] } as unknown as EffectiveUser;

function call(name: string, args: Record<string, unknown>, user: EffectiveUser = developer) {
  const tool = DOCUMENT_TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  return tool.handler(user, args);
}

/** A document the developer may reach: their own client, a type they may see. */
const MINE = {
  id: "d1",
  workspaceId: "w1",
  clientId: "client-mine",
  ownerId: "u9",
  documentType: "HANDOVER",
  title: "Handover",
  // Set to everyone, so these tests reach the gate they are about; visibility has its own block.
  visibility: "WORKSPACE" as const,
  members: [] as string[],
};

beforeEach(() => {
  store.doc = { ...MINE };
  store.shareCalls = [];
  store.unshareCalls = [];
  store.exports = [];
  store.deleted = [];
  store.executed = false;
  store.isShared = false;
});

const EVERY_TOOL = DOCUMENT_TOOLS.map((tool) => tool.name);

/**
 * The smallest VALID call for each tool. A tool with required arguments beyond `documentId` would
 * otherwise fail its schema before the scope check ever ran, and the test would pass for the
 * wrong reason — which is exactly what happened when `set_grid_content` arrived (§238; the tool
 * itself went with Grid in §247, but the trap it sprang is worth keeping guarded).
 */
const MINIMUM_ARGS: Record<string, Record<string, unknown>> = {
  set_press_content: { markdown: "A body." },
};
const argsFor = (name: string, documentId: string) => ({ documentId, ...(MINIMUM_ARGS[name] ?? {}) });

describe("every document tool refuses a document outside the caller's clients", () => {
  it.each(EVERY_TOOL)("%s", async (name) => {
    store.doc = { ...MINE, clientId: "client-someone-else" };

    await expect(call(name, argsFor(name, "d1"))).rejects.toThrow("Document not found.");
  });

  it.each(EVERY_TOOL)("%s refuses a type the role may not see", async (name) => {
    // A developer may not see proposals at all. Reaching the client is not enough.
    store.doc = { ...MINE, documentType: "PROPOSAL" };

    await expect(call(name, argsFor(name, "d1"))).rejects.toThrow("Document not found.");
  });

  it.each(EVERY_TOOL)("%s refuses an id that does not exist", async (name) => {
    store.doc = null;

    await expect(call(name, argsFor(name, "nope"))).rejects.toThrow("Document not found.");
  });
});

describe("sharing", () => {
  it("mints the link and says the link is a credential", async () => {
    const res = await call("share_document", { documentId: "d1" });

    expect(store.shareCalls).toEqual(["d1"]);
    expect(res.content[0].text).toContain("/docs/tok");
    expect(res.content[0].text).toMatch(/credential/i);
  });

  it("revokes when asked", async () => {
    await call("share_document", { documentId: "d1", shared: false });

    expect(store.unshareCalls).toEqual(["d1"]);
    expect(store.shareCalls).toEqual([]);
  });

  it("needs the Manage documents permission", async () => {
    await expect(call("share_document", { documentId: "d1" }, readOnly)).rejects.toThrow(
      /Manage documents/,
    );
    expect(store.shareCalls).toEqual([]);
  });
});

describe("exporting", () => {
  // A PDF is rendered on demand from the SHARED view; nothing has ever completed an `Export` row.
  // The tool used to record one as PENDING and promise it would finish (§238).
  it("refuses a PDF of a document that has not been shared, rather than promising one", async () => {
    await expect(call("export_document", { documentId: "d1", format: "PDF" })).rejects.toThrow(
      /has not been shared/,
    );
    expect(store.exports).toEqual([]);
  });

  it("names the URL that renders the PDF once the document is shared", async () => {
    store.isShared = true;

    const res = (await call("export_document", { documentId: "d1", format: "PDF" })) as {
      content: Array<{ text: string }>;
    };

    expect(store.exports).toEqual([
      expect.objectContaining({
        documentId: "d1",
        format: "PDF",
        status: "READY",
        url: "/api/proposals/d1/pdf",
      }),
    ]);
    expect(JSON.stringify(res.content)).toContain("/api/proposals/d1/pdf");
  });

  it("refuses a PDF of a file-backed document, which the renderer cannot draw", async () => {
    store.doc = { ...MINE, documentType: "PRESS" };
    store.isShared = true;

    await expect(call("export_document", { documentId: "d1", format: "PDF" })).rejects.toThrow(
      /prints from its own editor/,
    );
    expect(store.exports).toEqual([]);
  });

  it("records PRINT as ready, with somewhere to go", async () => {
    await call("export_document", { documentId: "d1", format: "PRINT" });

    expect(store.exports).toEqual([
      expect.objectContaining({ format: "PRINT", status: "READY", url: "/app/docs/d1/print" }),
    ]);
  });

  it("routes SHARE_LINK to the real share, rather than recording a file that never exists", async () => {
    await call("export_document", { documentId: "d1", format: "SHARE_LINK" });

    expect(store.shareCalls).toEqual(["d1"]);
    expect(store.exports).toEqual([]);
  });

  it("needs the Manage documents permission", async () => {
    await expect(call("export_document", { documentId: "d1" }, readOnly)).rejects.toThrow(
      /Manage documents/,
    );
  });
});

describe("public links need docs.share, as the REST share route does (§430)", () => {
  it("share_document refuses without it, both ways", async () => {
    await expect(call("share_document", { documentId: "d1" }, noShare)).rejects.toThrow(/share documents publicly/);
    await expect(call("share_document", { documentId: "d1", shared: false }, noShare)).rejects.toThrow(
      /share documents publicly/,
    );
    expect(store.shareCalls).toEqual([]);
    expect(store.unshareCalls).toEqual([]);
  });

  it("export_document's SHARE_LINK is not a way round it", async () => {
    await expect(call("export_document", { documentId: "d1", format: "SHARE_LINK" }, noShare)).rejects.toThrow(
      /share documents publicly/,
    );
    expect(store.shareCalls).toEqual([]);
  });
});

describe("get_document hides costs from those who may not see them (§430)", () => {
  it("passes canViewCosts to the serializer, as the editor's loader does", async () => {
    const { serializeProposal } = await import("@/server/proposals");
    vi.mocked(serializeProposal).mockClear();
    await call("get_document", { documentId: "d1" }, readOnly);
    expect(serializeProposal).toHaveBeenCalledWith(expect.anything(), { canViewCosts: false });

    const costs = { ...readOnly, permissions: ["clients", "proposals", "docs.viewCosts"] } as unknown as EffectiveUser;
    await call("get_document", { documentId: "d1" }, costs);
    expect(serializeProposal).toHaveBeenLastCalledWith(expect.anything(), { canViewCosts: true });
  });
});

describe("reading", () => {
  it("does NOT need the Manage documents permission", async () => {
    // Reading one is not changing it; a developer on the client may read their handover.
    await expect(call("get_document", { documentId: "d1" }, readOnly)).resolves.toBeTruthy();
  });

  it("says plainly when there are no views yet", async () => {
    const res = await call("get_document_analytics", { documentId: "d1" });

    expect(res.content[0].text).toContain("No views recorded");
  });
});

describe("delete_document", () => {
  // Deleting is the owner's or an admin's (§279), so the developer owns the document here.
  beforeEach(() => {
    store.doc = { ...MINE, ownerId: "u2" };
  });

  it("deletes a document the caller can reach", async () => {
    const res = await call("delete_document", { documentId: "d1" });

    expect(store.deleted).toEqual(["d1"]);
    expect(res.content[0].text).toContain("Deleted Handover");
  });

  it("needs the Manage documents permission", async () => {
    await expect(call("delete_document", { documentId: "d1" }, readOnly)).rejects.toThrow(
      /Manage documents/,
    );
    expect(store.deleted).toEqual([]);
  });

  it("refuses an executed contract, and says to archive it instead", async () => {
    store.executed = true;

    await expect(call("delete_document", { documentId: "d1" })).rejects.toThrow(
      /signed and executed[\s\S]*Archive it instead/,
    );
    expect(store.deleted).toEqual([]);
  });
});

describe("visibility (§279)", () => {
  it("a private document of someone else's is not found, by every tool", async () => {
    store.doc = { ...MINE, visibility: "PRIVATE", ownerId: "u9" };
    for (const name of ["get_document_analytics", "share_document", "export_document", "delete_document"]) {
      const args = name === "export_document" ? { documentId: "d1", format: "PRINT" } : { documentId: "d1" };
      await expect(call(name, args), name).rejects.toThrow(/not found/i);
    }
    expect(store.shareCalls).toEqual([]);
    expect(store.deleted).toEqual([]);
  });

  it("a document shared with the caller by name can be read and shared", async () => {
    store.doc = { ...MINE, visibility: "SHARED", ownerId: "u9", members: ["u2"] };

    await call("share_document", { documentId: "d1" });

    expect(store.shareCalls).toEqual(["d1"]);
  });

  it("someone it is shared with cannot delete it: that is the owner's or an admin's", async () => {
    store.doc = { ...MINE, visibility: "SHARED", ownerId: "u9", members: ["u2"] };

    await expect(call("delete_document", { documentId: "d1" })).rejects.toThrow(/Only the owner/);
    expect(store.deleted).toEqual([]);
  });

  it("an Admin reaches anyone's private document", async () => {
    store.doc = { ...MINE, visibility: "PRIVATE", ownerId: "u9" };
    const admin = { ...developer, id: "u7", role: "ADMIN" } as unknown as EffectiveUser;

    await call("share_document", { documentId: "d1" }, admin);

    expect(store.shareCalls).toEqual(["d1"]);
  });
});
