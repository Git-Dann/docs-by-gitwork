/**
 * Two-way sync with Jira (CLAUDE.md §447), end to end: the real engine and the real Jira client
 * against a stateful stand-in for Jira's REST API and an in-memory database.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { markdownToAdf } from "@/lib/integrations/markdown-adf";
import type { Row } from "./fake-db";

const h = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof import("./fake-db").fakeDb> }));
vi.mock("@/lib/prisma", async () => {
  h.db = (await import("./fake-db")).fakeDb();
  return { prisma: h.db.prisma };
});
vi.mock("@/server/workspaces/gate", () => ({ ACTIVE_WORKSPACE: {} }));
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: vi.fn(async () => undefined) }));
vi.mock("@/server/public-links", () => ({ loadPublicHost: async () => null }));
vi.mock("@/server/auth/effective-user", () => ({}));
vi.mock("@/server/client-assignments", () => ({ assertClientAccess: async () => undefined }));
vi.mock("@/server/integrations/credentials", () => ({
  accessTokenFor: async () => "token",
  openSecrets: () => ({}),
  sealSecrets: () => "",
  sealTokens: () => "",
  markNeedsReconnect: async (id: string) => void h.db.tables.connections.filter((c) => c.id === id).forEach((c) => (c.status = "NEEDS_RECONNECT")),
}));

import { addCardToTool, cardIntegration } from "@/server/integrations/cards";
import { listClientConnections, setSendChanges } from "@/server/integrations/connections";
import { runConnectionSync } from "@/server/integrations/engine";
import type { EffectiveUser } from "@/server/auth/effective-user";

const TODO = { id: "1", name: "To Do", statusCategory: { key: "new" } };
const DOING = { id: "2", name: "In Progress", statusCategory: { key: "indeterminate" } };
const DONE = { id: "3", name: "Done", statusCategory: { key: "done" } };
const PRIORITIES = ["High", "Medium", "Low"].map((name, i) => ({ id: String(i + 1), name }));

interface Issue {
  id: string;
  key: string;
  fields: Record<string, unknown>;
}

/** A small Jira: one project, one workflow. */
const jira = {
  issues: new Map<string, Issue>(),
  calls: [] as string[],
  clock: 0,
  moves: {} as Record<string, unknown[]>,
  editable: ["summary", "description", "priority", "duedate"],
  newNeeds: [] as string[],
  versions: [] as Row[],
  fail: null as null | ((method: string, path: string) => Response | null),
  /** What search returns, when it lags behind the issues themselves. */
  searchLag: null as Issue[] | null,
  /** Runs before each request, for a client editing at an awkward moment. */
  before: null as null | ((method: string, path: string) => void),
};
const stamp = () => new Date(Date.parse("2026-12-01T10:00:00.000Z") + ++jira.clock * 1000).toISOString();
const put = (id: string, fields: Record<string, unknown> = {}) => {
  const i: Issue = { id, key: `ABC-${id}`, fields: { summary: `Issue ${id}`, description: null, status: TODO, priority: PRIORITIES[1], duedate: null, issuetype: { name: "Task", subtask: false }, project: { key: "ABC" }, updated: stamp(), ...fields } };
  jira.issues.set(id, i);
  return i;
};
/** The client changing something in Jira themselves. */
const clientEdits = (id: string, fields: Record<string, unknown>) => Object.assign(jira.issues.get(id)!.fields, fields, { updated: stamp() });
const answer = (body: unknown, status = 200) => new Response(body === undefined ? null : JSON.stringify(body), { status });

async function fakeJira(url: string, init: RequestInit): Promise<Response> {
  const path = url.replace(/^.*\/rest\/api\/3/, "");
  const method = init.method ?? "GET";
  jira.before?.(method, path);
  jira.calls.push(`${method} ${path.split("?")[0]}`);
  const failed = jira.fail?.(method, path);
  if (failed) return failed;
  const body = init.body ? (JSON.parse(String(init.body)) as Record<string, never>) : ({} as Record<string, never>);
  if (path === "/search/jql") return answer({ issues: structuredClone(jira.searchLag ?? [...jira.issues.values()].filter((i) => (i.fields.project as Row).key === "ABC")), isLast: true });
  // What it won't show is left out after counting, so a short page isn't the last.
  if (path.startsWith("/user/assignable/search?project=ABC&startAt=0&")) return answer([{ accountId: "a-ana", displayName: "Ana Client", active: true, accountType: "atlassian" }, { accountId: "a-bot", displayName: "Kit Moss", active: true, accountType: "app" }]);
  if (path.startsWith("/user/assignable/search?project=ABC&startAt=100&")) return answer([{ accountId: "a-sam", displayName: "Sam Jones", active: true, accountType: "atlassian" }]);
  if (path.startsWith("/user/assignable/search")) return answer([]);
  if (path === "/project/ABC/versions") return answer(jira.versions);
  if (path.startsWith("/issue/createmeta/ABC/issuetypes?")) return answer({ issueTypes: [{ id: "9", name: "Epic", hierarchyLevel: 1 }, { id: "8", name: "Sub-task", subtask: true }, { id: "7", name: "Bug", hierarchyLevel: 0 }, { id: "10", name: "Task", hierarchyLevel: 0 }] });
  if (path.startsWith("/issue/createmeta/ABC/issuetypes/10")) {
    const field = (fieldId: string, name: string, required = false, more = {}) => ({ fieldId, name, required, ...more });
    return answer({ fields: [field("summary", "Summary", true), field("project", "Project", true), field("issuetype", "Issue Type", true), field("reporter", "Reporter", true), field("team", "Team", true, { hasDefaultValue: true }), field("description", "Description"), field("priority", "Priority", false, { allowedValues: PRIORITIES }), ...jira.newNeeds.map((n) => field(n, n, true))] });
  }
  if (path === "/issue" && method === "POST") {
    const { fields } = body as unknown as { fields: Record<string, unknown> };
    const id = String(100 + jira.issues.size);
    put(id, { ...fields, priority: PRIORITIES.find((p) => p.id === (fields.priority as Row | undefined)?.id) ?? PRIORITIES[1], issuetype: { name: "Task", subtask: false } });
    return answer({ id, key: `ABC-${id}` }, 201);
  }
  const [, id, rest] = path.match(/^\/issue\/(\w+)(?:\/(\w+))?/) ?? [];
  const issue = jira.issues.get(id);
  if (!issue) return answer({ errorMessages: ["Issue does not exist or you do not have permission to see it."] }, 404);
  if (rest === "editmeta") return answer({ fields: Object.fromEntries(jira.editable.map((f) => [f, { name: f, ...(f === "priority" ? { allowedValues: PRIORITIES } : {}) }])) });
  if (rest === "transitions" && method === "GET") return answer({ transitions: jira.moves[(issue.fields.status as Row).name as string] });
  if (rest === "transitions") {
    const t = jira.moves[(issue.fields.status as Row).name as string].find((m) => (m as Row).id === (body as unknown as { transition: Row }).transition.id) as Row;
    Object.assign(issue.fields, { status: t.to, updated: stamp() });
    return answer(undefined, 204);
  }
  if (method === "PUT") {
    const { fields } = body as unknown as { fields: Record<string, unknown> };
    if (fields.priority) fields.priority = PRIORITIES.find((p) => p.id === (fields.priority as Row).id);
    if (fields.fixVersions) fields.fixVersions = (fields.fixVersions as Row[]).map((v) => jira.versions.find((x) => x.id === v.id));
    Object.assign(issue.fields, fields, { updated: stamp() });
    return answer(undefined, 204);
  }
  return answer(structuredClone(issue));
}

const T = () => h.db.tables;
const scope = { workspaceId: "ws1", clientId: "c1" };
const user = { id: "u1", workspaceId: "ws1", role: "ADMIN" } as EffectiveUser;
const conn = () => T().connections[0];
const cards = () => T().tasks;
const task = (over: Row) => h.db.prisma.task.create({ data: { ...scope, title: "Ours", status: "TODO", priority: "MEDIUM", ...over } });
/** Someone on the team (or the client, on their wiki board) editing a card. */
const edit = (data: Row, id = cards()[0].id) => h.db.prisma.task.updateMany({ where: { id }, data });
const sync = async (opts: { retry?: boolean } = {}) => {
  jira.calls = [];
  const r = await runConnectionSync("conn1", opts);
  if (r.status !== "synced") throw new Error(JSON.stringify(r));
  return r.stats;
};
const writes = () => jira.calls.filter((c) => /^(PUT|POST) \/issue/.test(c));
const issue = (id = "1") => jira.issues.get(id)!.fields;
const notes = () => T().comments.map((c) => c.body as string);

beforeEach(() => {
  h.db.reset();
  Object.assign(jira, { issues: new Map(), calls: [], clock: 0, editable: ["summary", "description", "priority", "duedate"], newNeeds: [], versions: [], fail: null, searchLag: null, before: null });
  const [a, b, c] = [{ id: "11", name: "Reopen", to: TODO }, { id: "21", name: "Start", to: DOING }, { id: "31", name: "Finish", to: DONE }];
  jira.moves = { "To Do": [a, b, c], "In Progress": [a, b, c], Done: [a, b, c] };
  T().connections.push({ id: "conn1", ...scope, provider: "JIRA", status: "CONNECTED", scopeKey: "ABC", scopeName: "Acme web", siteId: "cloud", siteUrl: "https://acme.atlassian.net", siteName: "Acme", credentials: null, config: null, createdById: "u1", sendChanges: true, lastSyncedAt: null, syncLockedUntil: null, createdAt: new Date() });
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => fakeJira(url, init));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a change made in Foundry", () => {
  it("reaches Jira, field by field, and settles", async () => {
    put("1");
    await sync();
    expect(writes()).toEqual([]);
    await edit({ title: "Better title", description: "Do **this**\n\n- one", status: "DOING", priority: "HIGH", dueDate: new Date("2027-01-05") });
    expect(await sync()).toMatchObject({ sent: 1, refused: 0, failed: 0, updated: 0, overwritten: 0 });
    expect(issue()).toMatchObject({ summary: "Better title", status: DOING, priority: PRIORITIES[0], duedate: "2027-01-05", description: markdownToAdf("Do **this**\n\n- one") });
    // Our own edit comes back in the next searches, and is nobody's change.
    for (let i = 0; i < 2; i++) {
      expect(await sync()).toMatchObject({ sent: 0, updated: 0, overwritten: 0 });
      expect(writes()).toEqual([]);
    }
    expect(cards()).toHaveLength(1);
    expect(notes()).toEqual([]);
  });

  it("only sends what changed", async () => {
    put("1", { description: markdownToAdf("Theirs") });
    await sync();
    await edit({ dueDate: new Date("2027-02-01") });
    let sent: unknown;
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      if (init.method === "PUT") sent = JSON.parse(String(init.body));
      return fakeJira(url, init);
    });
    await sync();
    expect(sent).toEqual({ fields: { duedate: "2027-02-01" } });
    expect(writes()).toEqual(["PUT /issue/1"]);
  });

  it("can clear a field", async () => {
    put("1", { duedate: "2027-01-01", description: markdownToAdf("x") });
    await sync();
    await edit({ dueDate: null, description: null });
    await sync();
    expect(issue()).toMatchObject({ duedate: null, description: null });
  });

  it("isn't undone by a search that hasn't caught up", async () => {
    put("1");
    await sync();
    jira.searchLag = structuredClone([...jira.issues.values()]);
    await edit({ title: "New", status: "DONE" });
    await sync();
    expect(cards()[0]).toMatchObject({ title: "New", status: "DONE" });
    // The search now shows the first of our two changes but not the second.
    jira.searchLag = structuredClone([...jira.issues.values()]);
    Object.assign(jira.searchLag[0].fields, { status: TODO, updated: new Date(Date.parse(issue().updated as string) - 1).toISOString() });
    await sync();
    expect(cards()[0]).toMatchObject({ title: "New", status: "DONE" });
    expect(notes()).toEqual([]);
  });

  it("isn't sent when sending is off, and is counted", async () => {
    conn().sendChanges = false;
    put("1");
    await sync();
    await edit({ title: "Ours" });
    clientEdits("1", {});
    expect(await sync()).toMatchObject({ sent: 0, waitingToPush: 1 });
    expect(writes()).toEqual([]);
    expect(issue().summary).toBe("Issue 1");
  });
});

describe("both sides", () => {
  it("the client wins the same field, the rest of ours still goes, and what was lost is written down", async () => {
    put("1");
    await sync();
    await edit({ title: "Ours", priority: "LOW" });
    clientEdits("1", { summary: "Theirs", status: DOING });
    expect(await sync()).toMatchObject({ overwritten: 1, sent: 1 });
    expect(cards()[0]).toMatchObject({ title: "Theirs", status: "DOING", priority: "LOW" });
    expect(issue()).toMatchObject({ summary: "Theirs", priority: PRIORITIES[2] });
    expect(notes()).toHaveLength(1);
    expect(notes()[0]).toContain("Foundry had Ours, now Theirs");
  });

  it("a client's edit landing during the run is picked up, not lost", async () => {
    put("1");
    await sync();
    await edit({ title: "Ours" });
    jira.before = (m, p) => {
      if (m !== "PUT" || !p.startsWith("/issue/1")) return;
      jira.before = null;
      clientEdits("1", { duedate: "2027-03-03" });
    };
    await sync();
    expect(cards()[0]).toMatchObject({ title: "Ours", dueDate: new Date("2027-03-03") });
    expect(issue()).toMatchObject({ summary: "Ours", duedate: "2027-03-03" });
  });

  it("an edit made here while we were sending goes next time", async () => {
    put("1");
    await sync();
    await edit({ title: "First" });
    jira.before = (m) => {
      if (m !== "PUT") return;
      jira.before = null;
      void edit({ title: "Second" });
    };
    await sync();
    expect(issue().summary).toBe("First");
    await sync();
    expect(issue().summary).toBe("Second");
    expect(cards()[0].title).toBe("Second");
  });

  it("follows Jira when the client's own automation answers our change", async () => {
    put("1");
    await sync();
    await edit({ status: "DONE" });
    jira.moves["To Do"] = [{ id: "31", name: "Finish", to: DONE }];
    const real = fakeJira;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const r = await real(url, init);
      if (init.method === "POST" && url.endsWith("/transitions")) clientEdits("1", { status: DOING });
      return r;
    });
    await sync();
    expect(cards()[0].status).toBe("DOING");
    expect(writes()).toEqual(["POST /issue/1/transitions"]);
  });
});

describe("what Jira says differently", () => {
  it("In review on a workflow without one is In Progress there and stays In review here", async () => {
    put("1");
    await sync();
    await edit({ status: "IN_REVIEW" });
    await sync();
    expect(issue().status).toBe(DOING);
    await sync();
    expect(cards()[0].status).toBe("IN_REVIEW");
    expect(writes()).toEqual([]);
    // The client finishing it isn't a clash: nothing of ours is lost.
    clientEdits("1", { status: DONE });
    expect(await sync()).toMatchObject({ overwritten: 0, updated: 1 });
    expect(cards()[0].status).toBe("DONE");
    expect(notes()).toEqual([]);
  });

  it("markdown Jira tidies isn't sent over and over", async () => {
    put("1");
    await sync();
    await edit({ description: "* one\n* two  \n\n\n\nEnd" });
    await sync();
    expect(cards()[0].description).toBe("* one\n* two  \n\n\n\nEnd");
    await sync();
    expect(writes()).toEqual([]);
    expect(cards()[0].description).toBe("* one\n* two  \n\n\n\nEnd");
  });
});

describe("what Jira won't take", () => {
  const stuck = async () => (await listClientConnections("ws1", "c1"))[0];

  it("is said once on the card, kept here, shown on the connection, and tried again on Sync now", async () => {
    jira.moves["To Do"] = [{ id: "21", name: "Start", to: DOING }];
    put("1");
    await sync();
    await edit({ status: "DONE" });
    expect(await sync()).toMatchObject({ refused: 1, sent: 0, failed: 0 });
    const why = "Status: Jira's workflow can't move this from To Do to Done in one step.";
    expect(notes()).toEqual([`This was changed here but not in Jira (ABC-1):\n- ${why}`]);
    expect(cards()[0].status).toBe("DONE");
    expect(await stuck()).toMatchObject({ stuckCount: 1, stuck: [{ key: "ABC-1", title: "Issue 1", reasons: [why] }] });
    expect((await cardIntegration(user, cards()[0].id as string)).linked).toEqual({ tool: "Jira", key: "ABC-1", url: "https://acme.atlassian.net/browse/ABC-1", stuck: [why], canSendNotes: true });

    // Another edit to the card doesn't ask again; Sync now does, without saying it twice.
    await edit({ priority: "HIGH" });
    await sync();
    expect(writes()).toEqual(["PUT /issue/1"]);
    await sync({ retry: true });
    expect(notes()).toHaveLength(1);
    jira.moves["To Do"] = [{ id: "31", name: "Finish", to: DONE }];
    expect(await sync({ retry: true })).toMatchObject({ sent: 1 });
    expect(issue().status).toBe(DONE);
    expect(await stuck()).toMatchObject({ stuckCount: 0, stuck: [] });
  });

  it("can be asked for again after the client moves it on", async () => {
    jira.moves["To Do"] = [{ id: "21", name: "Start", to: DOING }];
    put("1");
    await sync();
    await edit({ status: "DONE" });
    await sync();
    clientEdits("1", { status: DOING });
    await sync();
    expect(cards()[0].status).toBe("DOING");
    await edit({ status: "DONE" });
    await sync();
    expect(issue().status).toBe(DONE);
  });

  it("never replaces a description holding something Foundry can't", async () => {
    const table = { type: "doc", version: 1, content: [{ type: "table", content: [] }] };
    put("1", { description: table });
    await sync();
    await edit({ description: "Mine", title: "Fine" });
    expect(await sync()).toMatchObject({ sent: 1, refused: 1 });
    expect(issue()).toMatchObject({ description: table, summary: "Fine" });
    expect(notes()[0]).toContain("Description: Jira's version has a table, which ours would delete.");
  });

  it("covers fields that can't be edited, limits, and Jira's own reasons", async () => {
    put("1");
    await sync();
    jira.editable = ["summary", "duedate"];
    await edit({ title: "x".repeat(256), priority: "HIGH", dueDate: new Date("2027-01-01") });
    jira.fail = (m) => (m === "PUT" ? answer({ errorMessages: [], errors: { duedate: "Dates are locked." } }, 400) : null);
    expect(await sync()).toMatchObject({ refused: 3, failed: 0 });
    expect(notes()[0].split("\n").slice(1).sort()).toEqual(["- Due date: Jira said: Dates are locked.", "- Priority: Jira doesn't let this be changed on this issue.", "- Title: Jira's titles stop at 255 characters."]);
  });

  it("leaves alone an issue that is gone, or was moved to a project we weren't given", async () => {
    put("1");
    put("2");
    await sync();
    jira.issues.delete("1");
    (issue("2").project as Row).key = "SECRET";
    for (const c of cards()) await edit({ title: "Ours" }, c.id);
    expect(await sync()).toMatchObject({ refused: 2, sent: 0 });
    expect(writes()).toEqual([]);
    expect(issue("2").summary).toBe("Issue 2");
    expect(cards()).toHaveLength(2);
  });
});

describe("when Jira is having a bad day", () => {
  it("tries again next time, and says nothing on the card", async () => {
    put("1");
    await sync();
    await edit({ title: "Ours" });
    jira.fail = (m) => (m === "PUT" ? answer({}, 500) : null);
    expect(await sync()).toMatchObject({ failed: 1, sent: 0 });
    expect(conn().lastSyncError).toContain("couldn't be synced");
    expect(notes()).toEqual([]);
    jira.fail = null;
    expect(await sync()).toMatchObject({ failed: 0, sent: 1 });
    expect(issue().summary).toBe("Ours");
  });

  it("finishes a change that was half made", async () => {
    put("1");
    await sync();
    await edit({ title: "Ours", status: "DONE" });
    jira.fail = (m, p) => (m === "POST" && p.endsWith("/transitions") ? answer({}, 500) : null);
    await sync();
    expect(issue()).toMatchObject({ summary: "Ours", status: TODO });
    jira.fail = null;
    await sync();
    expect(writes()).toEqual(["POST /issue/1/transitions"]);
    expect(cards()[0]).toMatchObject({ title: "Ours", status: "DONE" });
    expect(notes()).toEqual([]);
  });

  it("asks for a new sign-in once Jira refuses ours", async () => {
    put("1");
    await sync();
    await edit({ title: "Ours" });
    jira.fail = () => answer({}, 401);
    await expect(runConnectionSync("conn1")).rejects.toThrow(/refused our sign-in/);
    expect(conn()).toMatchObject({ status: "NEEDS_RECONNECT", syncLockedUntil: null });
  });
});

describe("where it starts", () => {
  it("linking to a card that was already there changes neither", async () => {
    await task({ title: "Checkout", description: "Our notes", status: "DOING", priority: "HIGH" });
    put("1", { summary: "Checkout" });
    expect(await sync()).toMatchObject({ matched: 1 });
    await sync();
    expect(writes()).toEqual([]);
    expect(cards()[0]).toMatchObject({ description: "Our notes", status: "DOING" });
    await edit({ priority: "LOW" });
    await sync();
    expect(issue()).toMatchObject({ priority: PRIORITIES[2], description: null, status: TODO });
  });

  it("switching it on sends only what's edited from then on", async () => {
    conn().sendChanges = false;
    put("1");
    await sync();
    await edit({ title: "An old difference" });
    const input = { ...scope, connectionId: "conn1", actorId: "u1" };
    expect(await setSendChanges({ ...input, sendChanges: true })).toMatchObject({ sendChanges: true });
    await sync();
    await edit({ priority: "HIGH" });
    await sync();
    expect(issue()).toMatchObject({ summary: "Issue 1", priority: PRIORITIES[0] });
    await expect(setSendChanges({ ...input, clientId: "c2", sendChanges: false })).rejects.toThrow("not found");
    conn().provider = "FEED";
    await expect(setSendChanges({ ...input, sendChanges: false })).rejects.toThrow("can't make changes in Data feed");
  });

  it("a card nobody has asked to send never is", async () => {
    await task({ title: "Fix our internal tooling" });
    await sync();
    await edit({ title: "Fix our internal tooling, urgently" });
    await sync();
    expect(jira.issues.size).toBe(0);
  });
});

describe("Add to Jira", () => {
  it("makes the issue, brings its status across, and links it", async () => {
    const t = await task({ title: "New page", description: "With *care*", status: "DOING", priority: "HIGH", metadata: { other: 1 } });
    expect((await cardIntegration(user, t.id as string)).canAddTo).toEqual([{ id: "conn1", tool: "Jira", name: "Acme web" }]);
    const r = await addCardToTool(user, t.id as string, "conn1");
    expect(r).toEqual({ linked: { tool: "Jira", key: "ABC-100", url: "https://acme.atlassian.net/browse/ABC-100", stuck: [], canSendNotes: true }, canAddTo: [] });
    expect(issue("100")).toMatchObject({ summary: "New page", status: DOING, priority: PRIORITIES[0] });
    expect(cards()[0].metadata).toMatchObject({ other: 1, jira: { key: "ABC-100" } });
    expect(conn().syncLockedUntil).toBeNull();
    expect(await sync()).toMatchObject({ created: 0, matched: 0, updated: 0, sent: 0 });
    expect(cards()).toHaveLength(1);
    await expect(addCardToTool(user, t.id as string, "conn1")).rejects.toThrow("already linked");
  });

  it("is refused, with nothing made, when it can't be done", async () => {
    const t = await task({});
    const go = () => addCardToTool(user, t.id as string, "conn1");
    jira.newNeeds = ["Cost centre"];
    await expect(go()).rejects.toThrow("Jira asks for Cost centre on every new Task.");
    expect(conn().syncLockedUntil).toBeNull();
    jira.newNeeds = [];
    conn().syncLockedUntil = new Date(Date.now() + 60_000);
    await expect(go()).rejects.toThrow("syncing at the moment");
    conn().syncLockedUntil = null;
    conn().sendChanges = false;
    await expect(go()).rejects.toThrow("aren't being sent");
    conn().sendChanges = true;
    await edit({ archivedAt: new Date() });
    await expect(go()).rejects.toThrow("archived");
    await expect(addCardToTool({ ...user, workspaceId: "ws2" } as EffectiveUser, t.id as string, "conn1")).rejects.toThrow("Task not found");
    expect(jira.issues.size).toBe(0);
    expect(T().links).toEqual([]);
  });

  it("asks once, and says so when it can't tell whether Jira did it", async () => {
    const t = await task({});
    jira.fail = (m, p) => (m === "POST" && p === "/issue" ? answer({}, 503) : null);
    await expect(addCardToTool(user, t.id as string, "conn1")).rejects.toThrow("it may have made this");
    expect(jira.calls.filter((c) => c === "POST /issue")).toHaveLength(1);
    conn().status = "NEEDS_RECONNECT";
    await expect(addCardToTool(user, t.id as string, "conn1")).rejects.toThrow("needs connecting again");
  });

  it("isn't offered to a developer", async () => {
    const t = await task({});
    expect(await cardIntegration({ ...user, role: "DEVELOPER" } as unknown as EffectiveUser, t.id as string)).toEqual({ linked: null, canAddTo: [] });
  });
});

describe("fix versions (§448)", () => {
  const V1 = { id: "501", name: "2.1", startDate: "2027-01-01", releaseDate: "2027-01-31", released: false, archived: false };
  const V2 = { id: "502", name: "2.2", releaseDate: "2027-03-31", released: false, archived: false };
  const releaseOf = (version: string) => T().releases.find((r) => r.version === version)!.id;
  beforeEach(() => {
    jira.versions = [V1, V2];
    jira.editable.push("fixVersions");
  });

  it("a card moved to another release here moves there, both ways, and settles", async () => {
    put("1", { fixVersions: [V1] });
    await sync();
    expect(cards()[0].releaseId).toBe(releaseOf("2.1"));
    await edit({ releaseId: releaseOf("2.2") });
    expect(await sync()).toMatchObject({ sent: 1 });
    expect(issue().fixVersions).toEqual([V2]);
    await sync();
    expect(writes()).toEqual([]);
    await edit({ releaseId: null });
    await sync();
    expect(issue().fixVersions).toEqual([]);
    clientEdits("1", { fixVersions: [V1] });
    await sync();
    expect(cards()[0].releaseId).toBe(releaseOf("2.1"));
    expect(notes()).toEqual([]);
  });

  it("won't replace several versions with one of ours", async () => {
    put("1", { fixVersions: [V2, V1] });
    await sync();
    // The next to go out.
    expect(cards()[0].releaseId).toBe(releaseOf("2.1"));
    await edit({ releaseId: releaseOf("2.2") });
    expect(await sync()).toMatchObject({ refused: 1, sent: 0 });
    expect(issue().fixVersions).toEqual([V2, V1]);
    expect(cards()[0].releaseId).toBe(releaseOf("2.2"));
    expect((await listClientConnections("ws1", "c1"))[0].stuck[0].reasons[0]).toMatch(/2 versions/);
  });

  it("says when a card leaves a version for a release Jira doesn't have, and only then", async () => {
    put("1", { fixVersions: [V1] });
    put("2", { fixVersions: [] });
    await sync();
    T().releases.push({ id: "own", workspaceId: "ws1", clientId: "c1", version: "Ours", name: null, startDate: null, endDate: null, orderKey: 9, changelogVersion: null, client: { releasesUseChangelog: false } });
    await edit({ releaseId: "own" }, cards()[1].id);
    expect(await sync()).toMatchObject({ refused: 0, sent: 0 });
    await edit({ releaseId: "own", title: "Renamed" }, cards()[0].id);
    expect(await sync()).toMatchObject({ refused: 1, sent: 1 });
    expect(issue("1")).toMatchObject({ summary: "Renamed", fixVersions: [V1] });
    expect((await listClientConnections("ws1", "c1"))[0].stuck[0].reasons[0]).toMatch(/isn't in Jira, where this is still in 2\.1/);
    expect(cards().map((c) => c.releaseId)).toEqual(["own", "own"]);
  });

  it("deleting a release here doesn't take it off the client's issues", async () => {
    put("1", { fixVersions: [V1] });
    await sync();
    T().releases = T().releases.filter((r) => r.version !== "2.1");
    await edit({ releaseId: null });
    await sync();
    await edit({ title: "Later" });
    await sync();
    expect(issue()).toMatchObject({ summary: "Later", fixVersions: [V1] });
  });

  it("switching to versions doesn't send a release somebody chose here before", async () => {
    jira.versions = [];
    put("1");
    await sync();
    T().releases.push({ id: "own", workspaceId: "ws1", clientId: "c1", version: "2.2", name: null, startDate: null, endDate: null, orderKey: 9, changelogVersion: null, client: { releasesUseChangelog: false } });
    await edit({ releaseId: "own" });
    jira.versions = [V1, V2];
    clientEdits("1", { fixVersions: [V1] });
    await sync();
    await sync();
    expect(issue().fixVersions).toEqual([V1]);
    expect(cards()[0].releaseId).toBe("own");
  });

  it("a client's move to a version Foundry doesn't have isn't replaced by ours", async () => {
    put("1", { fixVersions: [V1] });
    await sync();
    // Archived, so there's no release here for it.
    jira.versions = [V1, V2, { id: "503", name: "1.0", released: true, archived: true, releaseDate: "2020-01-01" }];
    clientEdits("1", { fixVersions: [jira.versions[2]] });
    for (const releaseId of [releaseOf("2.2"), null]) {
      await edit({ releaseId, title: `Renamed ${releaseId}` });
      await sync();
      await sync();
      expect(issue()).toMatchObject({ summary: `Renamed ${releaseId}`, fixVersions: [{ id: "503" }] });
    }
    expect(notes().at(-1)).toContain("in a release Foundry doesn't have");
  });

  it("nor is it when Jira wouldn't list its versions", async () => {
    put("1", { fixVersions: [V1] });
    await sync();
    clientEdits("1", { fixVersions: [{ id: "777", name: "Brand new" }] });
    jira.fail = (_m, path) => (path === "/project/ABC/versions" ? answer({}, 500) : null);
    await edit({ releaseId: null });
    await sync();
    expect(issue().fixVersions).toEqual([{ id: "777", name: "Brand new" }]);
  });

  it("a release kept here isn't sent when the client makes a version with its name", async () => {
    T().releases.push({ id: "own", workspaceId: "ws1", clientId: "c1", version: "9.9", name: null, startDate: null, endDate: null, orderKey: 9, changelogVersion: null, client: { releasesUseChangelog: false } });
    await task({ title: "Issue 1", releaseId: "own" });
    put("1", { fixVersions: [V1] });
    await sync();
    expect(cards()).toHaveLength(1);
    const V9 = { id: "900", name: "9.9", releaseDate: "2027-05-31", released: false, archived: false };
    jira.versions = [V1, V2, V9];
    clientEdits("1", { assignee: { displayName: "Sam" } });
    await sync();
    await edit({ title: "Touched" });
    await sync();
    await sync();
    expect(issue()).toMatchObject({ summary: "Touched", fixVersions: [V1] });
    expect(cards()[0].releaseId).toBe("own");
    // Somebody choosing another one is a change, and goes.
    await edit({ releaseId: releaseOf("2.2") });
    await sync();
    expect(issue().fixVersions).toEqual([V2]);
  });

  it("one somebody did choose here goes once Jira has it", async () => {
    put("1", { fixVersions: [] });
    await sync();
    T().releases.push({ id: "own", workspaceId: "ws1", clientId: "c1", version: "9.9", name: null, startDate: null, endDate: null, orderKey: 9, changelogVersion: null, client: { releasesUseChangelog: false } });
    await edit({ releaseId: "own" });
    await sync();
    expect(issue().fixVersions).toEqual([]);
    const V9 = { id: "900", name: "9.9", releaseDate: "2027-05-31", released: false, archived: false };
    jira.versions = [V1, V2, V9];
    await sync();
    await edit({ title: "Touched" });
    await sync();
    expect(issue().fixVersions).toEqual([V9]);
  });

  it("a card added to Jira goes in with its release; an epic comes in as a product card", async () => {
    jira.versions = [V1];
    await sync();
    await task({ releaseId: releaseOf("2.1") });
    await addCardToTool(user, cards()[0].id as string, "conn1");
    await sync();
    expect(cards()[0].releaseId).toBe(releaseOf("2.1"));
    put("50", { summary: "Payments", issuetype: { name: "Epic", hierarchyLevel: 1 } });
    put("51", { parent: { id: "50" } });
    await sync();
    const [epic, child] = cards().slice(-2);
    expect(epic.itemType).toBe("feature");
    expect(child).toMatchObject({ itemType: null, productCardId: epic.id, parentId: null });
  });
});

describe("who's on it (§484)", () => {
  const ana = { accountId: "a-ana", displayName: "Ana Client" };
  const sam = { accountId: "a-sam", displayName: "Sam Jones" };
  const assign = (...ids: string[]) => edit({ assignees: ids.map((id) => ({ id })), updatedAt: new Date() });
  beforeEach(() => {
    jira.editable.push("assignee");
    for (const [id, name] of [["sam", "Sam Jones"], ["kit", "Kit Moss"]]) T().members.push({ workspaceId: "ws1", role: "ADMIN", user: { id, name, email: null } });
  });

  it("follows both ways, and never matches an app", async () => {
    put("1", { assignee: sam });
    await sync();
    expect(cards()[0].assignees).toEqual([{ id: "sam" }]);
    expect(conn().config).toMatchObject({ people: [{ userId: "sam", id: "a-sam" }] });
    await assign("kit");
    expect(await sync()).toMatchObject({ sent: 1 });
    expect(issue().assignee).toBeNull();
    await assign("sam", "kit");
    await sync();
    expect(issue().assignee).toEqual({ accountId: "a-sam" });
  });

  it("leaves an issue with the client's own person, and says so once", async () => {
    put("1", { assignee: ana });
    await sync();
    await assign("sam");
    expect(await sync()).toMatchObject({ sent: 0, refused: 1 });
    expect(await sync()).toMatchObject({ sent: 0, refused: 0 });
    expect(issue().assignee).toEqual(ana);
    expect(notes()).toHaveLength(1);
    expect(notes()[0]).toContain("Who's on it: In Jira this is with Ana Client, who isn't matched to anyone here.");
    // Taking ours off again asks nothing of Jira.
    await assign();
    expect(await sync()).toMatchObject({ refused: 0 });
    expect(writes()).toEqual([]);
  });
});
