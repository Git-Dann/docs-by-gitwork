/**
 * The Requests MCP tools: each one's happy path, a request id from another client refused as
 * "not found", external roles refused on writes, promote needing Admin, and a release named by
 * version resolved against the client's own releases.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Item = {
  id: string;
  clientId: string;
  title: string;
  description: string | null;
  type: "BUG" | "FEEDBACK" | "TASK" | "DESIGN";
  status: "NEW" | "TRIAGED" | "PROMOTED" | "CLOSED";
  priority: string;
  label: string | null;
  categoryId: string | null;
  categoryLabel: string | null;
  releaseId: string | null;
  requestedBy: string | null;
  taskId: string | null;
  createdAt: Date;
  updatedAt: Date;
  comments: Array<Record<string, unknown>>;
  [k: string]: unknown;
};

const state = vi.hoisted(() => ({
  items: [] as Item[],
  releases: [] as Array<Record<string, unknown>>,
  calls: [] as Array<[string, ...unknown[]]>,
}));

type Where = Record<string, unknown> & {
  wiki?: { clientId?: string };
  OR?: Array<Record<string, { equals?: string; contains?: string } | string>>;
};

function matches(item: Item, where: Where): boolean {
  if (where.wiki?.clientId !== undefined && item.clientId !== where.wiki.clientId) return false;
  if (typeof where.id === "string" && item.id !== where.id) return false;
  if (where.status !== undefined) {
    const s = where.status as string | { not: string };
    if (typeof s === "string" ? item.status !== s : item.status === s.not) return false;
  }
  if (where.type !== undefined && item.type !== where.type) return false;
  if ("releaseId" in where && item.releaseId !== where.releaseId) return false;
  if (where.OR) {
    const hit = where.OR.some((cond) =>
      Object.entries(cond).some(([key, test]) => {
        const v = String(item[key] ?? "");
        if (typeof test === "string") return v === test;
        if (test.equals !== undefined) return v.toLowerCase() === test.equals.toLowerCase();
        if (test.contains !== undefined) return v.toLowerCase().includes(test.contains.toLowerCase());
        return false;
      }),
    );
    if (!hit) return false;
  }
  return true;
}

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    clientWikiIntakeItem: {
      findMany: vi.fn(async ({ where, take }: { where: Where; take?: number }) =>
        state.items
          .filter((i) => matches(i, where))
          .map((i) => ({ ...i, _count: { comments: i.comments.filter((c) => !c.deletedAt).length } }))
          .slice(0, take ?? Infinity),
      ),
      findFirst: vi.fn(async ({ where }: { where: Where }) => state.items.find((i) => matches(i, where)) ?? null),
    },
    clientRelease: {
      findMany: vi.fn(async ({ where }: { where: { clientId: string } }) =>
        state.releases.filter((r) => r.clientId === where.clientId),
      ),
    },
    clientWiki: { findUnique: vi.fn(async () => ({ intakeEnabled: true, intakeCategories: null })) },
    task: { findMany: vi.fn(async () => [{ id: "task-9", status: "DOING" }]) },
    workspaceMember: {
      findMany: vi.fn(async ({ where }: { where: { userId: { in: string[] } } }) =>
        where.userId.in.filter((id) => id.startsWith("u-")).map((userId) => ({ userId })),
      ),
    },
  },
}));
vi.mock("@/server/wiki", async (orig) => ({
  ...(await orig<typeof import("@/server/wiki")>()),
  addWikiIntakeItem: vi.fn(async (clientId: string, input: Record<string, unknown>) => {
    state.calls.push(["add", clientId, input]);
    return { id: "new-1", title: input.title, categoryLabel: input.categoryId ? "Bug" : null, ...input };
  }),
  updateWikiIntakeItem: vi.fn(async (id: string, patch: Record<string, unknown>) => {
    state.calls.push(["update", id, patch]);
    const item = state.items.find((i) => i.id === id)!;
    return { ...item, ...patch };
  }),
  deleteWikiIntakeItem: vi.fn(async (id: string) => void state.calls.push(["delete", id])),
  addWikiIntakeComment: vi.fn(async (client: unknown, id: string, author: unknown, body: string) => {
    state.calls.push(["comment", client, id, author, body]);
    return { id: "cm-1", authorKind: "TEAM", authorName: "Dan", body, wikiId: "wiki-1", canEdit: true, canDelete: true };
  }),
  promoteWikiIntakeItemToTask: vi.fn(async (id: string, userId: string, opts: unknown) => {
    state.calls.push(["promote", id, userId, opts]);
    return { item: { id, status: "PROMOTED" }, taskId: "task-new" };
  }),
}));
vi.mock("@/server/wiki-intake-reply-notify", () => ({
  emailRaiserOnTeamReply: vi.fn(async (input: unknown) => {
    state.calls.push(["email", input]);
    return { sent: true };
  }),
}));

import { buildRequestTools, resolveRequestRelease } from "@/server/mcp/request-tools";
import type { EffectiveUser } from "@/server/auth/effective-user";

const textResult = (payload: unknown, summary?: string) => ({
  content: [{ type: "text" as const, text: `${summary ?? ""}\n${JSON.stringify(payload)}` }],
});
// Like handler.ts's resolveClient: only the client the caller can see.
const resolveClient = async (_u: EffectiveUser, input: string) => {
  if (input !== "wedge") throw new Error(`No client matches "${input}".`);
  return { id: "c1", slug: "wedge", name: "Big Wedge Golf" };
};
const tools = buildRequestTools({ resolveClient, textResult });
const tool = (name: string) => tools.find((t) => t.name === name)!;
const text = (r: { content: { text: string }[] }) => r.content[0].text;

const user = (over: Partial<EffectiveUser> = {}): EffectiveUser => ({
  id: "u1", email: "dan@gitwork.co.uk", name: "Dan", avatarUrl: null, role: "SUPER_ADMIN",
  permissions: [], workspaceId: "w", membershipId: "m", ...over,
});

const item = (over: Partial<Item>): Item => ({
  id: "r1", clientId: "c1", title: "Scores don't save", description: "Lost my round", type: "BUG", status: "NEW",
  priority: "HIGH", label: null, categoryId: null, categoryLabel: null, releaseId: null, requestedBy: "Luke",
  taskId: null, createdAt: new Date("2026-12-01T10:00:00Z"), updatedAt: new Date("2026-12-01T10:00:00Z"),
  comments: [], mime: null, filename: null, attachmentUrls: null, ...over,
});

beforeEach(() => {
  state.calls = [];
  state.items = [
    item({
      id: "r1",
      releaseId: "rel-5",
      taskId: "task-9",
      status: "PROMOTED",
      comments: [
        { id: "k1", authorKind: "CLIENT", authorName: "Luke", body: "Still happening", createdAt: new Date("2026-12-02T09:00:00Z"), deletedAt: null },
        { id: "k2", authorKind: "TEAM", authorName: "Dan", body: "secret", createdAt: new Date("2026-12-02T10:00:00Z"), deletedAt: new Date() },
      ],
    }),
    item({ id: "r2", title: "Dark mode", type: "FEEDBACK", status: "CLOSED", priority: "LOW" }),
    // Another client's request — must never be reachable through Big Wedge.
    item({ id: "other-1", clientId: "c2", title: "Fellas secret" }),
  ];
  state.releases = [
    { id: "rel-4", clientId: "c1", version: "v2.0.0", name: "Q3", changelogVersion: "2.0.4", client: { releasesUseChangelog: true } },
    { id: "rel-5", clientId: "c1", version: "v2.0.1", name: "Q4 Refinement", changelogVersion: "2.0.5", client: { releasesUseChangelog: true } },
    { id: "rel-x", clientId: "c2", version: "v9.0.0", name: null, changelogVersion: null, client: null },
  ];
});

describe("list_requests", () => {
  it("lists the client's requests with release, stage and reply count", async () => {
    const out = text(await tool("list_requests").handler(user(), { client: "wedge" }));
    expect(out).toContain("Big Wedge Golf has 2 requests.");
    expect(out).toContain('"release":"v2.0.5 · Q4 Refinement"');
    expect(out).toContain('"stage":"In progress"');
    expect(out).toContain('"replies":1');
    expect(out).not.toContain("Fellas secret");
  });

  it("filters by status OPEN and by release version", async () => {
    const open = text(await tool("list_requests").handler(user(), { client: "wedge", status: "OPEN" }));
    expect(open).not.toContain("Dark mode");
    const byRelease = text(await tool("list_requests").handler(user(), { client: "wedge", release: "v2.0.5" }));
    expect(byRelease).toContain("Scores don't save");
    expect(byRelease).not.toContain("Dark mode");
    const none = text(await tool("list_requests").handler(user(), { client: "wedge", release: "none" }));
    expect(none).toContain("Dark mode");
    expect(none).not.toContain("Scores don't save");
  });
});

describe("get_request", () => {
  it("reads one by exact title, with replies, and never a deleted reply's words", async () => {
    const out = text(await tool("get_request").handler(user(), { client: "wedge", request: "scores don't save" }));
    expect(out).toContain('"Scores don\'t save" on Big Wedge Golf');
    expect(out).toContain("Still happening");
    expect(out).toContain("(reply deleted)");
    expect(out).not.toContain("secret");
  });
});

describe("another client's request id", () => {
  it.each([
    ["get_request", {}],
    ["update_request", { status: "CLOSED" }],
    ["delete_request", {}],
    ["comment_request", { body: "hi" }],
    ["promote_request", {}],
  ])("%s says not found and touches nothing", async (name, extra) => {
    await expect(
      tool(name).handler(user(), { client: "wedge", request: "other-1", ...extra }),
    ).rejects.toThrow(/No request "other-1" on Big Wedge Golf/);
    expect(state.calls).toEqual([]);
  });
});

describe("writes", () => {
  it("create_request raises one attributed to the caller, category deciding the type", async () => {
    const out = text(await tool("create_request").handler(user(), { client: "wedge", title: "Crash on launch", category: "bug" }));
    expect(state.calls[0]).toEqual([
      "add",
      "c1",
      expect.objectContaining({ title: "Crash on launch", categoryId: "BUG", requestedBy: "Dan" }),
    ]);
    expect(out).toContain('Raised "Crash on launch" on Big Wedge Golf\'s Requests');
  });

  it("create_request refuses a category the client doesn't have", async () => {
    await expect(
      tool("create_request").handler(user(), { client: "wedge", title: "x", category: "Rocket" }),
    ).rejects.toThrow(/Its categories: Bug, Feedback, Request, Design/);
  });

  it("update_request sets a release by its shown version, and '' clears it", async () => {
    const out = text(await tool("update_request").handler(user(), { client: "wedge", request: "r2", release: "2.0.4", priority: "HIGH" }));
    expect(state.calls[0]).toEqual(["update", "r2", { priority: "HIGH", releaseId: "rel-4" }]);
    expect(out).toContain("release v2.0.4 · Q3");
    await tool("update_request").handler(user(), { client: "wedge", request: "r2", release: "" });
    expect(state.calls[1]).toEqual(["update", "r2", { releaseId: null }]);
  });

  it("update_request refuses an unknown release, listing the client's own", async () => {
    await expect(
      tool("update_request").handler(user(), { client: "wedge", request: "r2", release: "v9.0.0" }),
    ).rejects.toThrow(/No release "v9.0.0" on Big Wedge Golf\. Its releases: v2.0.4 · Q3 \(id rel-4\); v2.0.5 · Q4 Refinement/);
    expect(state.calls).toEqual([]);
  });

  it("update_request with nothing to change is an error", async () => {
    await expect(tool("update_request").handler(user(), { client: "wedge", request: "r2" })).rejects.toThrow(/Nothing to change/);
  });

  it("delete_request deletes it and says the task stays", async () => {
    const out = text(await tool("delete_request").handler(user(), { client: "wedge", request: "r1" }));
    expect(state.calls).toEqual([["delete", "r1"]]);
    expect(out).toContain("Its Board task is still there.");
  });

  it("comment_request replies as the caller and emails the raiser", async () => {
    const out = text(await tool("comment_request").handler(user(), { client: "wedge", request: "Dark mode", body: "Done in 2.0.5" }));
    expect(state.calls[0]).toEqual([
      "comment",
      { slug: "wedge", workspaceId: "w" },
      "r2",
      { userId: "u1", name: "Dan", isAdmin: true },
      "Done in 2.0.5",
    ]);
    expect(state.calls[1]).toEqual(["email", expect.objectContaining({ wikiId: "wiki-1", itemId: "r2" })]);
    expect(out).toContain("has been emailed");
    expect(out).not.toContain("wiki-1");
  });

  it("promote_request promotes, checking assignees are in the workspace", async () => {
    const out = text(await tool("promote_request").handler(user(), { client: "wedge", request: "r2", assigneeIds: ["u-2"] }));
    expect(state.calls).toEqual([["promote", "r2", "u1", { assigneeIds: ["u-2"] }]]);
    expect(out).toContain("Promoted \"Dark mode\" to Big Wedge Golf's Board: task task-new");
    await expect(
      tool("promote_request").handler(user(), { client: "wedge", request: "r2", assigneeIds: ["stranger"] }),
    ).rejects.toThrow(/Not a current member of this workspace: stranger/);
  });

  it("promote_request is Admin or above", async () => {
    await expect(
      tool("promote_request").handler(user({ role: "DEVELOPER" }), { client: "wedge", request: "r2" }),
    ).rejects.toThrow(/Only an Admin/);
    expect(state.calls).toEqual([]);
  });

  it.each(["create_request", "update_request", "delete_request", "comment_request", "promote_request"])(
    "%s refuses an external role",
    async (name) => {
      await expect(
        tool(name).handler(user({ role: "GUEST" }), { client: "wedge", request: "r2", title: "x", body: "x", status: "CLOSED" }),
      ).rejects.toThrow(/Only the Gitwork team/);
      expect(state.calls).toEqual([]);
    },
  );
});

describe("list_request_categories", () => {
  it("returns the built-in four for a client without its own", async () => {
    const out = text(await tool("list_request_categories").handler(user(), { client: "wedge" }));
    expect(out).toContain("Big Wedge Golf's request categories (the built-in four): Bug, Feedback, Request, Design.");
  });
});

describe("resolveRequestRelease", () => {
  const rows = () => state.releases.filter((r) => r.clientId === "c1") as unknown as Parameters<typeof resolveRequestRelease>[0];

  it("finds by id, shown version, planning version and full label", () => {
    expect(resolveRequestRelease(rows(), "rel-5", "W")).toBe("rel-5");
    expect(resolveRequestRelease(rows(), "v2.0.5", "W")).toBe("rel-5");
    expect(resolveRequestRelease(rows(), "2.0.5", "W")).toBe("rel-5");
    expect(resolveRequestRelease(rows(), "v2.0.1", "W")).toBe("rel-5");
    expect(resolveRequestRelease(rows(), "v2.0.4 · Q3", "W")).toBe("rel-4");
    expect(resolveRequestRelease(rows(), "  ", "W")).toBeNull();
  });

  it("refuses an ambiguous version", () => {
    const dup = [...rows(), { id: "rel-6", version: "v2.0.5", name: null, changelogVersion: null, client: { releasesUseChangelog: true } }];
    expect(() => resolveRequestRelease(dup, "v2.0.5", "W")).toThrow(/matches 2 of W's releases\. Pass the release id/);
  });

  it("never resolves another client's release", () => {
    expect(() => resolveRequestRelease(rows(), "rel-x", "W")).toThrow(/No release "rel-x" on W/);
  });
});
