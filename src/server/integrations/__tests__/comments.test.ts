/**
 * Comments between a card and the client's tool (CLAUDE.md §483). What matters most is what must
 * never happen: a note leaving that nobody chose to send, a private one coming in, or either side's
 * coming round again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Row } from "./fake-db";

const h = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof import("./fake-db").fakeDb>, told: [] as Record<string, unknown>[] }));
vi.mock("@/lib/prisma", async () => {
  h.db = (await import("./fake-db")).fakeDb();
  return { prisma: h.db.prisma };
});
vi.mock("@/lib/encryption", () => ({ encrypt: (s: string) => `sealed:${s}`, decrypt: (s: string) => s.replace(/^sealed:/, "") }));
vi.mock("@/server/workspaces/gate", () => ({ ACTIVE_WORKSPACE: {}, workspaceRefusal: async () => null }));
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: vi.fn(async () => undefined) }));
vi.mock("@/server/public-links", () => ({ loadPublicHost: async () => null }));
vi.mock("@/server/auth/effective-user", () => ({ ForbiddenError: class ForbiddenError extends Error {} }));
vi.mock("@/server/client-assignments", () => ({ assertClientAccess: async () => undefined }));
vi.mock("@/server/notifications", () => ({ dispatchNotification: (n: Record<string, unknown>) => void h.told.push(n) }));
vi.mock("@/server/integrations/credentials", () => ({
  accessTokenFor: async () => "token",
  openSecrets: () => ({ apiKey: "KEY-abc", apiToken: "TOKEN-xyz" }),
  sealSecrets: () => "",
  sealTokens: () => "",
  markNeedsReconnect: async () => undefined,
}));

import { ADAPTERS } from "@/server/integrations/adapters";
import type { WriteContext } from "@/server/integrations/adapters/types";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { deliverNote, noteDestination, resendNote } from "@/server/integrations/comment-send";
import { runConnectionSync } from "@/server/integrations/engine";
import { clickup, github, json, type FakeTool } from "./two-way-tools";

const T = () => h.db.tables;
const NOW = new Date("2026-12-02T00:00:00Z");
const user = { id: "u1", workspaceId: "ws1", role: "ADMIN", permissions: {} } as unknown as EffectiveUser;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("what each tool is asked, and what is left out", () => {
  const ctx: WriteContext = { connectionId: "c", workspaceId: "w", secrets: { apiKey: "KEY", apiToken: "TOKEN" }, sites: [{ id: "s", url: "https://acme.atlassian.net", name: "Acme" }], siteId: "s", scopeKey: "acme/web", config: null };
  const since = new Date("2026-12-01T00:00:00Z");
  const at = "2026-12-01T09:00:00.000Z";
  const old = "2026-11-01T09:00:00.000Z";
  const adf = (text: string) => ({ type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
  /** Its answer to a read, holding one to take and every kind to leave; then its answer to an add. */
  const CASES: Record<string, { read: unknown; made: unknown; asks: RegExp; sends: RegExp; item?: object }> = {
    LINEAR: {
      read: { data: { comments: { nodes: [{ id: "k1", body: "Yes please", createdAt: at, issueId: "i1", user: { displayName: "Ana" } }, { id: "k2", body: "Too old", createdAt: old, issueId: "i1", user: null }], pageInfo: { hasNextPage: false } } } },
      made: { data: { commentCreate: { success: true, comment: { id: "new1" } } } },
      asks: /api\.linear\.app/,
      sends: /"issueId":"i1"/,
    },
    GITHUB: {
      read: [{ id: "k1", body: "Yes please", created_at: at, issue_url: "https://api.github.com/repos/acme/web/issues/7", user: { login: "Ana" } }, { id: "k2", body: "Edited since, but made before", created_at: old, issue_url: "https://api.github.com/repos/acme/web/issues/7", user: null }],
      made: { id: "new1" },
      asks: /repos\/acme\/web\/issues\/comments\?since=/,
      sends: /issues\/7\/comments/,
      item: { key: "#7" },
    },
    GITLAB: {
      read: [
        { id: "k1", body: "Yes please", created_at: at, author: { name: "Ana" } },
        { id: "k2", body: "Between ourselves", created_at: at, internal: true, author: { name: "Ana" } },
        { id: "k3", body: "Between ourselves, older name", created_at: at, confidential: true, author: { name: "Ana" } },
        { id: "k4", body: "changed the milestone", created_at: at, system: true, author: { name: "Ana" } },
      ],
      made: { id: "new1" },
      asks: /issues\/7\/notes\?activity_filter=only_comments/,
      sends: /issues\/7\/notes/,
    },
    JIRA: {
      read: {
        comments: [
          { id: "k1", body: adf("Yes please"), created: at, author: { displayName: "Ana" } },
          { id: "k2", body: adf("Admins only"), created: at, visibility: { type: "role", value: "Administrators" }, author: { displayName: "Ana" } },
          { id: "k3", body: adf("Internal note"), created: at, jsdPublic: false, author: { displayName: "Ana" } },
        ],
      },
      made: { id: "new1" },
      asks: /issue\/i1\/comment\?orderBy=-created/,
      sends: /issue\/i1\/comment/,
    },
    TRELLO: {
      read: [{ id: "k1", date: at, data: { text: "Yes please", card: { id: "i1" } }, memberCreator: { fullName: "Ana" } }],
      made: { id: "new1" },
      asks: /actions\?filter=commentCard/,
      sends: /cards\/i1\/actions\/comments/,
    },
    ASANA: {
      read: { data: [{ gid: "k1", resource_subtype: "comment_added", text: "Yes please", created_at: at, created_by: { name: "Ana" } }, { gid: "k2", resource_subtype: "assigned", text: "assigned to Ana", created_at: at, created_by: { name: "Ana" } }] },
      made: { data: { gid: "new1" } },
      asks: /tasks\/i1\/stories\?resource_subtype=comment_added/,
      sends: /tasks\/i1\/stories/,
    },
    CLICKUP: {
      read: { comments: [{ id: "k1", comment_text: "Yes please", date: String(Date.parse(at)), user: { username: "Ana" } }] },
      made: { id: "new1" },
      asks: /task\/i1\/comment/,
      sends: /"notify_all":false/,
    },
    MONDAY: {
      read: { data: { boards: [{ updates: [{ id: "k1", item_id: "i1", text_body: "Yes please", created_at: at, creator: { name: "Ana" } }, { id: "k2", item_id: "i1", text_body: "Too old", created_at: old, creator: null }] }] } },
      made: { data: { create_update: { id: "new1" } } },
      asks: /api\.monday\.com/,
      sends: /"item":"i1"/,
    },
  };

  it("covers every tool that has comments", () => {
    expect(Object.entries(ADAPTERS).flatMap(([p, a]) => (a.comments ? [p] : [])).sort()).toEqual(Object.keys(CASES).sort());
  });

  it.each(Object.entries(CASES))("%s", async (provider, c) => {
    const sent: { url: string; body: string }[] = [];
    let answer = c.read;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      sent.push({ url: String(url), body: String(init.body ?? "") });
      return json(answer);
    });
    const comments = ADAPTERS[provider as keyof typeof ADAPTERS].comments!;
    const item = { id: "i1", key: "#7" };
    const found = await comments.read(ctx, since, comments.everywhere ? null : item);
    expect(found).toEqual([{ id: "k1", item: c.item ?? { id: "i1" }, author: "Ana", body: "Yes please", at: new Date(at) }]);
    expect(sent[0].url).toMatch(c.asks);

    sent.length = 0;
    answer = c.made;
    expect(await comments.add(ctx, item, "Sam (Gitwork):\n\nDone <today>")).toBe("new1");
    expect(sent).toHaveLength(1);
    expect(`${sent[0].url} ${sent[0].body}`).toMatch(c.sends);
    expect(sent[0].body).toContain("Sam (Gitwork)");
    if (provider === "MONDAY") expect(sent[0].body).toContain("&lt;today&gt;");

    // Made, but no word of which: said, or it would come back as the client's.
    answer = provider === "LINEAR" || provider === "MONDAY" ? { data: {} } : {};
    await expect(comments.add(ctx, item, "Again")).rejects.toThrow(/Look there before sending it again/);
  });

  it("never lets GitLab run a line as a command", async () => {
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    await expect(ADAPTERS.GITLAB.comments!.add(ctx, { id: "i1", key: "#7" }, "Sam:\n\nDone\n/close")).rejects.toThrow(/run as a command/);
    expect(fetched).not.toHaveBeenCalled();
  });
});

interface Said {
  id: string;
  on: string;
  who: string;
  body: string;
  at: Date;
}

/** A tool read in one go, and one read item by item. */
const TOOLS = [
  {
    tool: github() as FakeTool,
    path: /\/issues\/(?:comments|(\d+)\/comments)$/,
    list: (said: Said[]) => said.map((s) => ({ id: s.id, body: s.body, created_at: s.at.toISOString(), issue_url: `https://api.github.com/repos/acme/web/issues/${s.on}`, user: { login: s.who } })),
    text: (b: Row) => String(b.body),
  },
  {
    tool: clickup() as FakeTool,
    path: /\/task\/(\w+)\/comment$/,
    list: (said: Said[]) => ({ comments: said.map((s) => ({ id: s.id, comment_text: s.body, date: String(s.at.getTime()), user: { username: s.who } })) }),
    text: (b: Row) => String(b.comment_text),
  },
];

describe.each(TOOLS.map((t) => [t.tool.provider, t] as const))("%s, end to end", (_name, t) => {
  let said: Said[] = [];
  let posts = 0;
  let answer: ((method: string) => Response | null) | null = null;
  const card = () => T().tasks.find((c) => c.title === "Item 1")!;
  const notes = () => T().comments.filter((c) => c.taskId === card().id && c.via);
  const task = () => ({ id: String(card().id), clientId: "c1" });
  const later = (minutes: number) => vi.setSystemTime(new Date(Date.now() + minutes * 60_000));
  const clientSays = (body: string, id = `k${said.length + 1}`) => {
    said.push({ id, on: "1", who: "Ana", body, at: new Date() });
    // Most tools count it as the item changing.
    const items = t.tool as unknown as { issues?: Map<string, Row>; tasks?: Map<string, Row> };
    Object.assign((items.issues ?? items.tasks)!.get("1")!, { updated_at: new Date().toISOString(), date_updated: String(Date.now()) });
  };
  const write = async (body: string) => {
    const row = await h.db.prisma.taskComment.create({ data: { taskId: card().id, authorId: "u1", author: { name: "Sam Jones" }, body, ...(await noteDestination(user, task())) } });
    await deliverNote(user, task(), String(row.id));
    return T().comments.find((c) => c.id === row.id)!;
  };

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    h.db.reset();
    h.told = [];
    said = [];
    posts = 0;
    answer = null;
    t.tool.reset();
    t.tool.put("1");
    vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const method = init.method ?? "GET";
      const body = (init.body ? JSON.parse(String(init.body)) : {}) as Row;
      const hit = t.path.exec(url.pathname);
      if (!hit) return t.tool.handle(method, url, body);
      if (method === "POST") posts++;
      const odd = answer?.(method);
      if (odd) return odd;
      if (method === "GET") return json(t.list(said));
      const id = `made${posts}`;
      said.push({ id, on: hit[1], who: "Key owner", body: t.text(body), at: new Date() });
      return json({ id });
    });
    T().connections.push({ id: "conn1", workspaceId: "ws1", clientId: "c1", provider: t.tool.provider, status: "CONNECTED", scopeKey: t.tool.scopeKey, credentials: "x", siteId: null, siteUrl: null, siteName: null, pendingSites: null, config: null, sendChanges: true, lastSyncedAt: null, syncLockedUntil: null, commentsFrom: null, client: { slug: "acme" } });
    clientSays("From long before", "before");
    later(5);
    await runConnectionSync("conn1");
    Object.assign(card(), { assigneeId: "u2", client: { slug: "acme" } });
    later(5);
  });

  it("brings in what the client says from now on, once, and tells whoever's on the card", async () => {
    await runConnectionSync("conn1");
    expect(notes()).toEqual([]);
    clientSays("Can it be blue?");
    later(1);
    const res = await runConnectionSync("conn1");
    expect(res).toMatchObject({ status: "synced", stats: { comments: 1 } });
    expect(notes()).toEqual([expect.objectContaining({ body: "Can it be blue?", externalAuthor: "Ana", authorId: null, externalId: "k2" })]);
    expect(h.told).toEqual([expect.objectContaining({ event: "tasks.commented", clientId: "c1", target: { kind: "users", userIds: ["u2"] } })]);
    later(1);
    await runConnectionSync("conn1");
    await runConnectionSync("conn1", { full: true });
    expect(notes()).toHaveLength(1);
  });

  it("brings them in whether or not changes are being sent", async () => {
    T().connections[0].sendChanges = false;
    clientSays("Still here?");
    later(1);
    await runConnectionSync("conn1");
    expect(notes()).toHaveLength(1);
  });

  it("never sends a note nobody asked it to", async () => {
    await h.db.prisma.taskComment.create({ data: { taskId: card().id, authorId: "u1", body: "Client is being difficult" } });
    later(1);
    await runConnectionSync("conn1");
    await runConnectionSync("conn1", { full: true });
    expect(posts).toBe(0);
  });

  it("sends one that was, saying who wrote it, and doesn't take it for the client's after", async () => {
    const row = await write("Done, @[Priya Shah](u9) checked it");
    expect(row).toMatchObject({ sendState: "SENT", externalId: "made1", sendError: null });
    expect(said.at(-1)!.body).toBe("Sam Jones (Gitwork):\n\nDone, Priya Shah checked it");
    expect(T().connections[0].syncLockedUntil).toBeNull();
    later(1);
    await runConnectionSync("conn1", { full: true });
    expect(notes()).toHaveLength(1);
    expect(h.told).toEqual([]);
  });

  it("tries once, says why it didn't go, and goes again only when asked", async () => {
    answer = (m) => (m === "POST" ? json({ message: "Too long", err: "Too long" }, 422) : null);
    const row = await write("Hello");
    expect(posts).toBe(1);
    expect(row).toMatchObject({ sendState: "FAILED", sendError: expect.stringContaining("Too long") });
    answer = null;
    later(1);
    await runConnectionSync("conn1");
    expect(posts).toBe(1);
    await resendNote(user, task().id, String(row.id));
    expect(posts).toBe(2);
    expect(notes()).toEqual([expect.objectContaining({ sendState: "SENT", externalId: "made2" })]);
    await expect(resendNote(user, task().id, String(row.id))).rejects.toThrow(/has been sent/);
  });

  it("knows its own when the answer was lost but the comment got there", async () => {
    answer = (m) => {
      if (m !== "POST") return null;
      clientSays("Sam Jones (Gitwork):\n\n**Hello** there", "lost1");
      return json({ message: "Bad gateway" }, 502);
    };
    expect(await write("Hello there")).toMatchObject({ sendState: "FAILED" });
    answer = null;
    later(1);
    await runConnectionSync("conn1", { full: true });
    expect(notes()).toEqual([expect.objectContaining({ sendState: "SENT", externalId: "lost1", authorId: "u1" })]);
  });

  it("doesn't mistake the client's own words for one of ours that failed", async () => {
    answer = (m) => (m === "POST" ? json({ message: "No" }, 422) : null);
    await write("ok");
    answer = null;
    clientSays("That's not ok");
    clientSays("ok");
    later(1);
    await runConnectionSync("conn1");
    expect(notes().filter((n) => n.externalAuthor === "Ana").map((n) => n.body)).toEqual(["That's not ok", "ok"]);
    expect(notes().find((n) => n.authorId === "u1")).toMatchObject({ sendState: "FAILED" });
  });

  it("keeps syncing cards when the key can't read comments, and says so once", async () => {
    answer = (m) => (m === "GET" ? json({ message: "Missing permission", err: "Missing permission" }, 403) : null);
    t.tool.put("2");
    clientSays("Unseen");
    later(1);
    const res = await runConnectionSync("conn1");
    expect(res).toMatchObject({ status: "synced", stats: { failed: 0, created: 1 } });
    expect((res as { stats: { notes: string[] } }).stats.notes.filter((n) => /comments couldn't be read/.test(n))).toHaveLength(1);
  });

  it("comes back for them when the tool was only having a bad moment", async () => {
    clientSays("Don't lose me");
    answer = (m) => (m === "GET" ? json({ message: "Oops" }, 500) : null);
    later(1);
    await runConnectionSync("conn1");
    expect(notes()).toEqual([]);
    answer = null;
    later(60);
    await runConnectionSync("conn1");
    expect(notes()).toHaveLength(1);
  });

  it("refuses to send from a card that isn't linked, when changes are off, or for a guest", async () => {
    await expect(noteDestination({ ...user, role: "GUEST" } as EffectiveUser, task())).rejects.toThrow(/can't be sent/);
    await expect(noteDestination(user, { id: "other", clientId: "c1" })).rejects.toThrow(/can't be sent/);
    await expect(noteDestination(user, { id: task().id, clientId: "someone-else" })).rejects.toThrow(/can't be sent/);
    T().connections[0].sendChanges = false;
    await expect(noteDestination(user, task())).rejects.toThrow(/can't be sent/);
    expect(posts).toBe(0);
  });
});
