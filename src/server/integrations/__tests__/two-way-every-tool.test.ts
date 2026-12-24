/**
 * Two-way sync with every tool that has it (CLAUDE.md §452): the real engine and the real adapters
 * against stateful stand-ins (two-way-tools.ts). The first half is the same promise kept by all of
 * them; the second is what's peculiar to each. Jira has its own file.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Row } from "./fake-db";

const told = vi.hoisted(() => [] as Record<string, unknown>[]);
const h = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof import("./fake-db").fakeDb> }));
vi.mock("@/lib/prisma", async () => {
  h.db = (await import("./fake-db")).fakeDb();
  return { prisma: h.db.prisma };
});
vi.mock("@/server/notifications", () => ({ dispatchNotification: (n: Row) => void told.push(n) }));
vi.mock("@/server/workspaces/gate", () => ({ ACTIVE_WORKSPACE: {} }));
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: vi.fn(async () => undefined) }));
vi.mock("@/server/public-links", () => ({ loadPublicHost: async () => null }));
vi.mock("@/server/auth/effective-user", () => ({}));
vi.mock("@/server/client-assignments", () => ({ assertClientAccess: async () => undefined }));
vi.mock("@/server/integrations/credentials", () => ({
  accessTokenFor: async () => "token",
  openSecrets: () => ({ apiKey: "KEY-abc", apiToken: "TOKEN-xyz" }),
  sealSecrets: () => "",
  sealTokens: () => "",
  markNeedsReconnect: async (id: string) => void h.db.tables.connections.filter((c) => c.id === id).forEach((c) => (c.status = "NEEDS_RECONNECT")),
}));

import { PROVIDERS } from "@/lib/integrations/providers";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { ADAPTERS } from "@/server/integrations/adapters";
import { addCardToTool, cardIntegration } from "@/server/integrations/cards";
import { listClientConnections, listColumns, listPeople, setColumns, setPeople, setStatusNames } from "@/server/integrations/connections";
import { runConnectionSync } from "@/server/integrations/engine";
import { airtable, asana, clickup, github, gitlab, json, linear, monday, notion, trello, type FakeTool } from "./two-way-tools";

const T = () => h.db.tables;
const user = { id: "u1", workspaceId: "ws1", role: "ADMIN" } as EffectiveUser;
const scope = { workspaceId: "ws1", clientId: "c1" };
const conn = () => T().connections[0];
const card = (i = 0) => T().tasks[i];
const notes = () => T().comments.map((c) => c.body as string);
const edit = (data: Row, id = card().id) => h.db.prisma.task.updateMany({ where: { id }, data });

let sent: string[] = [];
/** Answers instead of the tool when it returns something. */
let instead: ((method: string, url: URL, body: Row) => Response | null) | null = null;

function connect(t: FakeTool) {
  t.reset();
  h.db.reset();
  sent = [];
  instead = null;
  T().connections.push({ id: "conn1", ...scope, provider: t.provider, status: "CONNECTED", scopeKey: t.scopeKey, scopeName: "Acme web", siteId: t.siteId ?? null, siteUrl: null, siteName: null, credentials: "x", config: null, createdById: "u1", sendChanges: true, lastSyncedAt: null, syncLockedUntil: null, createdAt: new Date() });
  vi.stubGlobal("fetch", async (address: string, init: RequestInit) => {
    const url = new URL(address);
    expect(url.host).toBe(t.host);
    // A key is never in an address, where it would end up in a log.
    expect(address).not.toMatch(/KEY-abc|TOKEN-xyz/);
    const body = init.body ? (JSON.parse(String(init.body)) as Row) : {};
    const method = init.method ?? "GET";
    if (t.writes(method, url, body)) sent.push(`${method} ${url.pathname}`);
    const r = instead?.(method, url, body) ?? t.handle(method, url, body);
    // What the tool holds now, not a reference that changes under us.
    return new Response(r.status === 204 ? null : await r.text(), { status: r.status, headers: r.headers });
  });
}
const sync = async (opts: { retry?: boolean } = {}) => {
  sent = [];
  const r = await runConnectionSync("conn1", opts);
  if (r.status !== "synced") throw new Error(JSON.stringify(r));
  expect(r.stats.failures).toEqual([]);
  return r.stats;
};
/** Two more runs change nothing on either side. */
const settled = async () => {
  for (let i = 0; i < 2; i++) {
    expect(await sync()).toMatchObject({ sent: 0, refused: 0, updated: 0, overwritten: 0, created: 0 });
    expect(sent).toEqual([]);
  }
};
const deny = (t: FakeTool) => (m: string, u: URL, b: Row) => (t.writes(m, u, b) ? t.denied() : null);

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-02T00:00:00Z") }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const TOOLS = [github(), gitlab(), linear(), trello(), asana(), clickup(), notion(), airtable(), monday()];

it("covers every tool that says it can be changed", () => {
  const says = PROVIDERS.filter((p) => p.writes).map((p) => p.id).sort();
  expect(says).toEqual(Object.values(ADAPTERS).filter((a) => a.writer).map((a) => a.provider).sort());
  expect(says).toEqual(["JIRA", ...TOOLS.map((t) => t.provider)].sort());
});

describe.each(TOOLS.map((t) => [t.provider, t] as const))("%s", (_name, t) => {
  beforeEach(() => connect(t));

  it("sends nothing by itself", async () => {
    t.put("1");
    await sync();
    expect(T().tasks).toHaveLength(1);
    await settled();
  });

  it("takes an edited card's title, description, status, priority and due date, and settles", async () => {
    t.put("1");
    await sync();
    await edit({ title: "Better title", description: "Do this\n\nThen that", status: "DOING", priority: "HIGH", dueDate: new Date("2027-01-05") });
    expect(await sync()).toMatchObject({ sent: 1, refused: 0 });
    expect(t.see("1")).toMatchObject({ title: "Better title", description: "Do this\n\nThen that", status: t.words.doing, priority: t.words.high, due: t.lacks.includes("dueDate") ? null : "2027-01-05" });
    expect(card()).toMatchObject({ title: "Better title", status: "DOING", priority: "HIGH", dueDate: new Date("2027-01-05") });
    await settled();
    expect(notes()).toEqual([]);
  });

  it("follows a card to Done and back", async () => {
    t.put("1");
    await sync();
    for (const [status, word] of [["DONE", t.words.done], ["DOING", t.words.doing], ["TODO", t.words.todo], ["DONE", t.words.done], ["TODO", t.words.todo]]) {
      await edit({ status });
      await sync();
      expect(t.see("1").status).toBe(word);
      expect(card().status).toBe(status);
      await settled();
    }
    expect(notes()).toEqual([]);
  });

  it("can empty a field", async () => {
    t.put("1");
    await sync();
    await edit({ description: "Something", dueDate: new Date("2027-01-05") });
    await sync();
    await edit({ description: null, dueDate: null });
    await sync();
    expect(t.see("1")).toMatchObject({ description: null, due: null });
    await settled();
    expect(card()).toMatchObject({ description: null, dueDate: null });
  });

  it("only touches what was changed here, and lets the client's own change win", async () => {
    t.put("1");
    await sync();
    await edit({ title: "Ours", status: "DOING" });
    t.client("1", { title: "Theirs", description: "Added there" });
    expect(await sync()).toMatchObject({ sent: 1, overwritten: 1 });
    expect(t.see("1")).toMatchObject({ title: "Theirs", description: "Added there", status: t.words.doing });
    expect(card()).toMatchObject({ title: "Theirs", description: "Added there", status: "DOING" });
    expect(notes()).toHaveLength(1);
    await settled();
  });

  it("with a key that can only read: says so once, keeps syncing, and sends it all when it can", async () => {
    t.put("1");
    t.put("2");
    await sync();
    await edit({ title: "Ours 1" });
    await edit({ title: "Ours 2" }, card(1).id);
    instead = deny(t);
    t.client("2", { description: "Still arriving" });
    expect(await sync()).toMatchObject({ sent: 0, refused: 0, failed: 0 });
    expect(sent).toHaveLength(2);
    expect(conn()).toMatchObject({ status: "CONNECTED", lastSyncError: expect.stringContaining("won't let the connected key make changes") });
    expect(card(1)).toMatchObject({ title: "Ours 2", description: "Still arriving" });
    expect(notes()).toEqual([]);
    instead = null;
    expect(await sync()).toMatchObject({ sent: 2 });
    expect([t.see("1").title, t.see("2").title]).toEqual(["Ours 1", "Ours 2"]);
    expect(conn().lastSyncError).toBeNull();
  });

  it("doesn't let one item the key may not change hold up the others", async () => {
    t.put("1");
    t.put("2");
    await sync();
    await edit({ title: "Ours 1" });
    await edit({ title: "Ours 2" }, card(1).id);
    let first = true;
    instead = (m, u, b) => (t.writes(m, u, b) && first ? ((first = false), t.denied()) : null);
    expect(await sync()).toMatchObject({ sent: 1, refused: 1 });
    expect([t.see("1").title, t.see("2").title].sort()).toEqual(["Item 1", "Ours 2"]);
    expect(notes()).toEqual([expect.stringContaining("isn't allowed to change this one")]);
    expect(conn().lastSyncError).toBeNull();
    await settled();
  });

  it("doesn't blame the key for one item it can't see any more", async () => {
    if (["LINEAR", "MONDAY"].includes(t.provider)) return; // They leave it out of the answer instead.
    t.put("1");
    await sync();
    await edit({ title: "Ours" });
    const one = /\/(issues|cards|tasks|task|pages|tbl1)\/\w+$/;
    for (const status of [403, 401]) {
      instead = (m, u) => (m === "GET" && one.test(u.pathname) && !u.pathname.includes("/list/") ? new Response("{}", { status }) : null);
      await edit({ title: `Ours ${status}` });
      expect(await sync()).toMatchObject({ refused: 1 });
      expect(conn().status).toBe("CONNECTED");
    }
    // The key itself: nothing answers.
    instead = () => new Response("{}", { status: 401 });
    await edit({ title: "Ours again" });
    await expect(runConnectionSync("conn1")).rejects.toThrow("refused the key");
    expect(conn().status).toBe("NEEDS_RECONNECT");
    expect(notes()).toHaveLength(2);
  });

  it("leaves alone a title too long for us to hold", async () => {
    t.put("1", "x".repeat(700));
    await sync();
    await edit({ title: "Shorter" });
    expect(await sync()).toMatchObject({ refused: 1 });
    expect(t.see("1").title).toHaveLength(700);
  });

  it("says when the item has gone, once", async () => {
    t.put("1");
    await sync();
    t.remove("1");
    await edit({ title: "Ours" });
    expect(await sync()).toMatchObject({ refused: 1, sent: 0 });
    expect(notes()).toHaveLength(1);
    await settled();
    expect(card().title).toBe("Ours");
    expect((await listClientConnections("ws1", "c1"))[0]).toMatchObject({ stuckCount: 1, sendChanges: true });
  });

  it("tries again after a bad answer, without a note", async () => {
    t.put("1");
    await sync();
    await edit({ title: "Ours" });
    instead = (m, u, b) => (t.writes(m, u, b) ? json({}, 500) : null);
    const r = await runConnectionSync("conn1");
    expect(r).toMatchObject({ stats: { failed: 1, sent: 0 } });
    instead = null;
    expect(await sync()).toMatchObject({ sent: 1 });
    expect(t.see("1").title).toBe("Ours");
    expect(notes()).toEqual([]);
  });

  it("makes an item from a card, with everything on it", async () => {
    const made = await h.db.prisma.task.create({ data: { ...scope, title: "New page", description: "With care", status: "DOING", priority: "HIGH", dueDate: new Date("2027-01-05") } });
    expect((await cardIntegration(user, made.id as string)).canAddTo).toHaveLength(1);
    const r = await addCardToTool(user, made.id as string, "conn1");
    expect(r.linked?.stuck).toEqual([]);
    expect(r.linked?.url).toMatch(/^https:/);
    expect(t.count()).toBe(1);
    expect(t.see("100")).toMatchObject({ title: "New page", description: "With care", status: t.words.doing, priority: t.words.high, due: t.lacks.includes("dueDate") ? null : "2027-01-05" });
    await settled();
    expect(T().tasks).toHaveLength(1);
    expect(card()).toMatchObject({ status: "DOING", priority: "HIGH", dueDate: new Date("2027-01-05") });
  });

  it("doesn't say it failed when it may have been made", async () => {
    const made = await h.db.prisma.task.create({ data: { ...scope, title: "New page", status: "TODO", priority: "MEDIUM" } });
    instead = (m, u, b) => (t.writes(m, u, b) ? json({}, 500) : null);
    await expect(addCardToTool(user, made.id as string, "conn1")).rejects.toThrow("may have made this");
    expect(sent).toHaveLength(1);
    // "Unavailable" after the fact isn't a reason to ask for a second one.
    instead = (m, u, b) => (t.writes(m, u, b) ? json({}, 503) : null);
    await expect(addCardToTool(user, made.id as string, "conn1")).rejects.toThrow("may have made this");
    expect(sent).toHaveLength(2);
    expect(conn().syncLockedUntil).toBeNull();
  });

  it("never cuts short a description too long for us to hold", async () => {
    t.put("1");
    t.client("1", { description: "x".repeat(60_000) });
    await sync();
    await edit({ description: "Shorter" });
    expect(await sync()).toMatchObject({ refused: 1 });
    expect(t.see("1").description).toHaveLength(60_000);
  });
});

describe("releases", () => {
  const releaseOf = (version: string) => T().releases.find((r) => r.version === version)!.id;
  it.each([github(), gitlab(), linear()].map((t) => [t.provider, t] as const))("%s: a card moved to another release moves there, and out again", async (_n, t) => {
    connect(t);
    t.put("1");
    await sync();
    for (const v of ["2.1", "2.2"]) {
      await edit({ releaseId: releaseOf(v) });
      expect(await sync()).toMatchObject({ sent: 1, refused: 0 });
      expect(t.see("1").release).toBe(v);
      await settled();
    }
    await edit({ releaseId: null });
    await sync();
    expect(t.see("1").release).toBeNull();
    await settled();
    expect(notes()).toEqual([]);
  });
});

describe("GitHub", () => {
  const t = github();
  beforeEach(() => connect(t));

  it("keeps a due date set here, though a milestone brings one of its own", async () => {
    t.put("1");
    await sync();
    await edit({ dueDate: new Date("2027-01-10") });
    expect(await sync()).toMatchObject({ sent: 0, refused: 0 });
    await edit({ releaseId: T().releases.find((r) => r.version === "2.1")!.id });
    await sync();
    expect(card().dueDate).toEqual(new Date("2027-01-10"));
    t.milestones[0].due_on = "2027-02-28T08:00:00Z";
    t.client("1", { title: "Touched" });
    await sync();
    expect(card()).toMatchObject({ title: "Touched", dueDate: new Date("2027-01-10") });
    expect(notes()).toEqual([]);
  });

  it("uses only labels the repository has, and leaves the client's others on", async () => {
    t.put("1");
    t.issues.get("1")!.labels = [{ name: "bug" }, { name: "in review" }];
    t.labels = ["bug", "in review"];
    await sync();
    expect(card().status).toBe("IN_REVIEW");
    await edit({ status: "DOING", priority: "HIGH" });
    // Nothing there says either, so nothing changes there and nothing is wrong.
    expect(await sync()).toMatchObject({ refused: 0 });
    expect(sent).toEqual([]);
    expect(t.issues.get("1")!.labels).toEqual([{ name: "bug" }, { name: "in review" }]);
    expect(card()).toMatchObject({ status: "DOING", priority: "HIGH" });
    await settled();
    await edit({ status: "TODO" });
    await sync();
    expect(t.issues.get("1")!.labels).toEqual([{ name: "bug" }]);
  });

  it("never takes off a label that's there for another reason", async () => {
    t.put("1");
    t.issues.get("1")!.labels = [{ name: "high traffic" }];
    await sync();
    expect(card().priority).toBe("HIGH");
    await edit({ priority: "LOW" });
    expect(await sync()).toMatchObject({ refused: 1 });
    expect(t.issues.get("1")!.labels).toEqual([{ name: "high traffic" }]);
    expect(notes()[0]).toContain("“high traffic” label");
  });

  it("notices a change GitHub dropped without saying so", async () => {
    t.mute = ["milestone"];
    t.put("1");
    await sync();
    await edit({ title: "Ours", releaseId: T().releases.find((r) => r.version === "2.1")!.id });
    expect(await sync()).toMatchObject({ sent: 1, refused: 1 });
    expect(notes()[0]).toContain("GitHub kept its own");
    expect(t.see("1").title).toBe("Ours");
    await settled();
  });

  it("passes on GitHub's own reason for a no, and won't ask again until it's edited", async () => {
    t.put("1");
    await sync();
    await edit({ title: "Some forbidden words" });
    expect(await sync()).toMatchObject({ refused: 1 });
    expect(notes()[0]).toContain("GitHub said: title has forbidden words");
    await settled();
    await edit({ title: "Fine now" });
    expect(await sync()).toMatchObject({ sent: 1 });
  });

  it("leaves alone an issue that moved to another repository", async () => {
    t.put("1");
    await sync();
    await edit({ title: "Ours" });
    instead = (_m, u) => (u.pathname.endsWith("/issues/1") ? new Response("{}", { status: 301, headers: { location: "https://api.github.com/repositories/9/issues/3" } }) : null);
    expect(await sync()).toMatchObject({ refused: 1 });
    expect(sent).toEqual([]);
  });

  it("knows a limit that's only said in words from a key that can't edit", async () => {
    t.put("1");
    await sync();
    await edit({ title: "A" });
    instead = (m) => (m === "PATCH" ? json({ message: "You have exceeded a secondary rate limit." }, 403) : null);
    expect((await runConnectionSync("conn1")) as unknown).toMatchObject({ stats: { sent: 0, failed: 1 } });
    expect(conn().lastSyncError).toContain("slow down");
  });

  it("stops for now when it's told to slow down", async () => {
    t.put("1");
    t.put("2");
    await sync();
    await edit({ title: "A" });
    await edit({ title: "B" }, card(1).id);
    instead = (m) => (m === "PATCH" ? new Response("{}", { status: 403, headers: { "retry-after": "3600" } }) : null);
    expect((await runConnectionSync("conn1")) as unknown).toMatchObject({ stats: { sent: 0, failed: 1 } });
    expect(sent.filter((s) => s.startsWith("PATCH"))).toHaveLength(1);
    expect(conn().status).toBe("CONNECTED");
  });
});

describe("GitLab", () => {
  const t = gitlab();
  beforeEach(() => connect(t));

  it("never sends a line GitLab would run as a command", async () => {
    t.put("1");
    await sync();
    await edit({ description: "Notes\n/close\n/assign @someone" });
    expect(await sync()).toMatchObject({ refused: 1 });
    const made = await h.db.prisma.task.create({ data: { ...scope, title: "Another", description: "/confidential", status: "TODO", priority: "MEDIUM" } });
    const r = await addCardToTool(user, made.id as string, "conn1");
    expect(r.linked?.stuck[0]).toMatch(/run the lines that start with \//);
    expect(t.ran).toEqual([]);
    expect(t.see("1")).toMatchObject({ description: null, status: "opened:" });
  });

  it("doesn't add a label the project hasn't got", async () => {
    t.labels = ["bug"];
    t.put("1");
    await sync();
    await edit({ status: "IN_REVIEW", priority: "LOW" });
    expect(await sync()).toMatchObject({ refused: 0 });
    expect(t.labels).toEqual(["bug"]);
    await settled();
    expect(card()).toMatchObject({ status: "IN_REVIEW", priority: "LOW" });
  });

  it("notices a due date dropped for somebody who may not set one", async () => {
    t.mute = ["due_date"];
    t.put("1");
    await sync();
    await edit({ dueDate: new Date("2027-01-05") });
    expect(await sync()).toMatchObject({ refused: 1 });
  });
});

describe("Linear", () => {
  const t = linear();
  beforeEach(() => connect(t));

  it("picks Done out of several, never Canceled, and asks when it can't tell", async () => {
    t.put("1");
    await sync();
    await edit({ status: "DONE" });
    await sync();
    expect(t.see("1").status).toBe("Done");
    t.states = [t.states[1], { id: "a", name: "Building", type: "started" }, { id: "b", name: "Pairing", type: "started" }, t.states[5]];
    await edit({ status: "DOING" });
    expect(await sync()).toMatchObject({ refused: 1 });
    expect(notes()[0]).toContain("more than one status for Doing (Building, Pairing)");
  });

  it("doesn't raise an urgent issue to high, or change one that already agrees", async () => {
    t.put("1");
    t.issues.get("1")!.priority = 1;
    await sync();
    await edit({ title: "Ours" });
    await sync();
    expect(t.see("1").priority).toBe("1");
  });
});

describe("Trello", () => {
  const t = trello();
  beforeEach(() => connect(t));

  it("ticks a card off where it is when there's no one Done list, and unticks it", async () => {
    t.lists = t.lists.filter((l) => l.name !== "Done");
    t.put("1");
    await sync();
    await edit({ status: "DONE" });
    await sync();
    expect(t.see("1").status).toBe("To do ticked");
    await settled();
    await edit({ status: "DOING" });
    await sync();
    expect(t.see("1").status).toBe("Doing");
  });

  it("goes by where the team said each list goes, and never to an archived one or one it's unsure of", async () => {
    t.lists = [{ id: "l0", name: "Resources", closed: false }, { id: "l1", name: "Inbox", closed: false }, { id: "l5", name: "Dan's desk", closed: false }, { id: "l9", name: "In progress", closed: true }];
    t.put("1");
    await sync();
    await edit({ status: "DOING" });
    expect(await sync()).toMatchObject({ refused: 1 });
    expect(notes()[0]).toContain("no list for Doing");
    await setStatusNames({ ...scope, connectionId: "conn1", actorId: "u1", statusNames: [{ name: "Dan's desk", status: "DOING" }] });
    expect(await sync({ retry: true })).toMatchObject({ sent: 1 });
    expect(t.see("1").status).toBe("Dan's desk");
    expect(card().status).toBe("DOING");
    await settled();
  });

  it("sends the rest when one field is refused", async () => {
    t.put("1");
    await sync();
    await edit({ title: "Ours", status: "DOING", description: "x".repeat(17_000) });
    expect(await sync()).toMatchObject({ sent: 1, refused: 1 });
    expect(t.see("1")).toMatchObject({ title: "Ours", status: "Doing", description: null });
    expect(notes()[0]).toContain("Description: Trello said: invalid value for desc");
    expect(notes()[0]).not.toContain("Title");
    await settled();
  });

  it("keeps the time of day the client set", async () => {
    t.put("1");
    t.cards.get("1")!.due = "2027-01-01T17:30:00.000Z";
    await sync();
    await edit({ dueDate: new Date("2027-01-08") });
    await sync();
    expect(t.cards.get("1")!.due).toBe("2027-01-08T17:30:00.000Z");
  });

  it("starts a new card in the list for its status, or the first one there is", async () => {
    t.lists = [{ id: "l0", name: "Resources", closed: false }, { id: "l1", name: "Clients", closed: false }];
    const made = await h.db.prisma.task.create({ data: { ...scope, title: "New page", status: "TODO", priority: "MEDIUM" } });
    await addCardToTool(user, made.id as string, "conn1");
    expect(t.see("100").status).toBe("Resources");
  });
});

describe("Asana", () => {
  const t = asana();
  beforeEach(() => connect(t));

  it("keeps the time of day the client set", async () => {
    t.put("1");
    Object.assign(t.tasks.get("1")!, { due_on: "2027-01-01", due_at: "2027-01-01T15:00:00.000Z" });
    await sync();
    await edit({ dueDate: new Date("2027-01-08") });
    await sync();
    expect(t.tasks.get("1")).toMatchObject({ due_on: "2027-01-08", due_at: "2027-01-08T15:00:00.000Z" });
  });

  it("won't flatten a formatted description, but a link by itself is fine", async () => {
    t.put("1");
    t.put("2");
    Object.assign(t.tasks.get("1")!, { notes: "Bold", html_notes: "<body><strong>Bold</strong></body>" });
    Object.assign(t.tasks.get("2")!, { notes: "See https://a.example/x", html_notes: '<body>See <a href="https://a.example/x">https://a.example/x</a></body>' });
    await sync();
    await edit({ description: "Ours" });
    await edit({ description: "Ours" }, card(1).id);
    expect(await sync()).toMatchObject({ sent: 1, refused: 1 });
    expect([t.see("1").description, t.see("2").description]).toEqual(["Bold", "Ours"]);
    expect(notes()[0]).toContain("has formatting");
  });
});

describe("ClickUp", () => {
  const t = clickup();
  beforeEach(() => connect(t));

  it("takes a status of ours to the nearest one the list has", async () => {
    t.put("1");
    await sync();
    await edit({ status: "IN_REVIEW" });
    expect(await sync()).toMatchObject({ sent: 1, refused: 0 });
    expect(t.see("1").status).toBe("in progress");
    expect(card().status).toBe("IN_REVIEW");
    await settled();
  });

  it("doesn't touch a task taken out of the connected list", async () => {
    t.put("1");
    await sync();
    t.tasks.get("1")!.locations = [];
    await edit({ title: "Ours" });
    instead = (_m, u) => (u.pathname.endsWith("/list/list1/task") ? json({ tasks: [], last_page: true }) : null);
    expect(await sync()).toMatchObject({ refused: 1 });
    expect(sent).toEqual([]);
  });
});

describe("a table whose columns are the client's own (§453)", () => {
  const release = async (id: string, version: string) => ({ id, ...scope, version, name: null, startDate: null, endDate: null, orderKey: 9, changelogVersion: null, client: { releasesUseChangelog: false } });

  it.each([
    [notion(), "Sprint 4", "Sprint 5"],
    [airtable(), "2.1", "2.2"],
    [monday(), "2.1", "2.2"],
  ] as const)("%o moves to another release by its column's options", async (t, from, to) => {
    connect(t);
    for (const id of ["1", "2"]) t.put(id);
    if (t.provider === "NOTION") for (const [id, name] of [["1", from], ["2", to]]) (t as ReturnType<typeof notion>).cell(id, "Sprint").select = { name };
    if (t.provider === "AIRTABLE") for (const [id, name] of [["1", from], ["2", to]]) ((t as ReturnType<typeof airtable>).records.get(id)!.fields as Row).Milestone = name;
    if (t.provider === "MONDAY") for (const [id, name] of [["1", from], ["2", to]]) (t as ReturnType<typeof monday>).cell(id, "c5").text = name;
    await sync();
    const [a, b] = [card().releaseId, card(1).releaseId];
    expect(a && b && a !== b).toBeTruthy();
    await edit({ releaseId: b });
    expect(await sync()).toMatchObject({ sent: 1, refused: 0 });
    expect(t.see("1").release).toBe(to);
    await settled();
    await edit({ releaseId: null });
    await sync();
    expect(t.see("1").release).toBeNull();
    await settled();
    T().releases.push(await release("own", "Ours alone"));
    expect(notes()).toEqual([]);
  });

  it("keeps here, quietly, what the table has no column for", async () => {
    const t = notion();
    connect(t);
    for (const c of ["Notes", "Priority", "When", "Sprint"]) delete t.schema[c];
    t.put("1");
    await sync();
    await edit({ title: "Ours", description: "Words", priority: "HIGH", dueDate: new Date("2027-01-05") });
    expect(await sync()).toMatchObject({ sent: 1, refused: 0 });
    expect(t.see("1").title).toBe("Ours");
    t.client("1", { status: "Done" });
    await sync();
    expect(card()).toMatchObject({ status: "DONE", description: "Words", priority: "HIGH", dueDate: new Date("2027-01-05") });
    expect(notes()).toEqual([]);
    await settled();
  });

  it("Notion: won't flatten formatting or a mention, and leaves the other fields to go", async () => {
    const t = notion();
    connect(t);
    t.put("1");
    t.cell("1", "Notes").rich_text = [{ plain_text: "un", annotations: { bold: true } }, { plain_text: "believable" }];
    await sync();
    expect(card().description).toBe("unbelievable");
    await edit({ title: "Ours", description: "Flat" });
    expect(await sync()).toMatchObject({ sent: 1, refused: 1 });
    expect(t.see("1")).toMatchObject({ title: "Ours", description: "unbelievable" });
    expect(notes()[0]).toContain("has formatting");
  });

  it("Notion: long words go in runs it will take, and come back whole", async () => {
    const t = notion();
    connect(t);
    t.put("1");
    await sync();
    const long = Array.from({ length: 900 }, (_, i) => `word${i}`).join(" ");
    await edit({ description: long });
    expect(await sync()).toMatchObject({ sent: 1 });
    expect(t.see("1").description).toBe(long);
    expect(card().description).toBe(long);
    await settled();
  });

  it("Notion: a range keeps its start, a time its time, and no option is ever added", async () => {
    const t = notion();
    connect(t);
    for (const id of ["1", "2", "3"]) t.put(id);
    t.cell("1", "When").date = { start: "2027-01-01", end: "2027-01-20", time_zone: null };
    t.cell("2", "When").date = { start: "2027-01-01T09:30:00.000+00:00", end: null, time_zone: null };
    await sync();
    await edit({ dueDate: new Date("2027-01-25") });
    await edit({ dueDate: new Date("2027-01-08") }, card(1).id);
    await edit({ priority: "HIGH", status: "IN_REVIEW" }, card(2).id);
    expect(await sync()).toMatchObject({ sent: 3, refused: 0 });
    expect(t.cell("1", "When").date).toMatchObject({ start: "2027-01-01", end: "2027-01-25" });
    expect(t.cell("2", "When").date).toMatchObject({ start: "2027-01-08T09:30:00.000+00:00" });
    expect(t.see("3")).toMatchObject({ priority: "High", status: "In progress" });
    await edit({ dueDate: null });
    expect(await sync()).toMatchObject({ refused: 1 });
    expect(notes()[0]).toContain("has a start date too");
    expect(((t.schema.Priority as Row).select as { options: unknown[] }).options).toHaveLength(3);
  });

  it("Airtable: ticks a Done box when there's no status, and says when a column can't be set", async () => {
    const t = airtable();
    connect(t);
    t.fields = [{ id: "f1", name: "Thing", type: "singleLineText" }, { id: "f2", name: "Done", type: "checkbox" }, { id: "f3", name: "Deadline", type: "formula" }];
    t.put("1");
    delete (t.records.get("1")!.fields as Row).Status;
    await sync();
    await edit({ status: "DONE", dueDate: new Date("2027-01-05") });
    expect(await sync()).toMatchObject({ sent: 1, refused: 1 });
    expect(t.records.get("1")!.fields).toEqual({ Thing: "Item 1", Done: true });
    expect(notes()[0]).toContain("“Deadline” isn't a kind of column we can change");
    await edit({ status: "TODO" });
    await sync();
    expect(t.records.get("1")!.fields).toEqual({ Thing: "Item 1" });
    await settled();
  });

  it("Airtable: a title it works out by itself is left alone", async () => {
    const t = airtable();
    connect(t);
    t.fields[0].type = "formula";
    t.put("1");
    await sync();
    await edit({ title: "Ours", status: "DOING" });
    expect(await sync()).toMatchObject({ sent: 1, refused: 1 });
    expect(t.see("1")).toMatchObject({ title: "Item 1", status: "Doing" });
    const made = await h.db.prisma.task.create({ data: { ...scope, title: "New", status: "TODO", priority: "MEDIUM" } });
    await expect(addCardToTool(user, made.id as string, "conn1")).rejects.toThrow("first column");
    expect(t.count()).toBe(1);
  });

  it("Airtable: the only pick-list isn't a status if it's the priority", async () => {
    const t = airtable();
    connect(t);
    t.fields = t.fields.filter((f) => ["Thing", "Priority"].includes(f.name as string));
    t.put("1");
    delete (t.records.get("1")!.fields as Row).Status;
    await sync();
    await edit({ status: "DOING", priority: "LOW" });
    expect(await sync()).toMatchObject({ sent: 1, refused: 0 });
    expect(t.see("1").priority).toBe("P3");
    expect(card().status).toBe("DOING");
    await settled();
  });

  it("monday.com: moves between groups on a board with no status column", async () => {
    const t = monday();
    connect(t);
    t.columns = t.columns.filter((c) => c.type !== "status");
    t.put("1");
    await sync();
    for (const [status, group] of [["DOING", "Doing"], ["DONE", "Done"], ["TODO", "To do"]]) {
      await edit({ status });
      expect(await sync()).toMatchObject({ sent: 1, refused: 0 });
      expect((t.items.get("1")!.group as Row).title).toBe(group);
      await settled();
    }
  });

  it("monday.com: a timeline keeps its start, a date its time in the client's zone", async () => {
    const t = monday();
    connect(t);
    t.columns.push({ id: "c7", title: "Dates", type: "timeline", settings: {} });
    t.put("1");
    t.put("2");
    Object.assign(t.cell("1", "c4"), { text: "2027-01-01 01:00", value: '{"date":"2026-12-31","time":"23:00:00"}' });
    Object.assign(t.cell("2", "c7"), { text: "2027-01-01 - 2027-01-20" });
    await sync();
    expect(card(1).dueDate).toEqual(new Date("2027-01-20"));
    await edit({ dueDate: new Date("2027-01-08") });
    await edit({ dueDate: new Date("2027-01-25") }, card(1).id);
    await sync();
    expect(JSON.parse(String(t.cell("1", "c4").value))).toEqual({ date: "2027-01-07", time: "23:00:00" });
    expect(t.cell("2", "c7").text).toBe("2027-01-01 - 2027-01-25");
  });

  it("never writes into the only pick-list or date when it's about something else", async () => {
    const t = airtable();
    connect(t);
    t.fields = [{ id: "f1", name: "Thing", type: "singleLineText" }, { id: "f2", name: "Discipline", type: "singleSelect", options: { choices: [{ name: "Design" }, { name: "Development" }, { name: "Testing" }] } }, { id: "f3", name: "Start date", type: "date" }];
    t.records.set("1", { id: "1", fields: { Thing: "One", Discipline: "Design", "Start date": "2027-01-01" } });
    await sync();
    expect(card().dueDate ?? null).toBeNull();
    await edit({ status: "DOING", dueDate: new Date("2027-02-01") });
    expect(await sync()).toMatchObject({ refused: 0 });
    expect(t.records.get("1")!.fields).toEqual({ Thing: "One", Discipline: "Design", "Start date": "2027-01-01" });
    expect(card()).toMatchObject({ status: "DOING", dueDate: new Date("2027-02-01") });
    await settled();
  });

  it("uses names exactly as the tool keeps them, spaces and all", async () => {
    const t = airtable();
    connect(t);
    Object.assign(t.fields[2], { name: "Status ", options: { choices: [{ name: "To do" }, { name: "Doing " }, { name: "Done" }] } });
    Object.assign(t.fields[4], { name: "Deadline ", type: "dateTime" });
    t.records.set("1", { id: "1", fields: { Thing: "One", "Status ": "To do", "Deadline ": "2027-01-01T17:30:00.000Z" } });
    await sync();
    await edit({ status: "DOING", dueDate: new Date("2027-01-08") });
    expect(await sync()).toMatchObject({ sent: 1, refused: 0 });
    expect(t.records.get("1")!.fields).toMatchObject({ "Status ": "Doing ", "Deadline ": "2027-01-08T17:30:00.000Z" });
    await settled();

    const n = notion();
    connect(n);
    const options = ((n.schema.Priority as Row).select as { options: Row[] }).options;
    options[0].name = "High ";
    n.put("9");
    T().tasks.length = 0;
    T().links.length = 0;
    await sync();
    await edit({ priority: "HIGH" });
    await sync();
    expect((n.cell("9", "Priority").select as Row).name).toBe("High ");
    expect(options).toHaveLength(3);
  });

  it("monday.com: of two columns with one name, reads and changes the first", async () => {
    const t = monday();
    connect(t);
    t.columns.push({ id: "c8", title: "Due date", type: "date", settings: {} });
    t.put("1");
    t.cell("1", "c4").text = "2027-01-01";
    t.cell("1", "c8").text = "2027-01-20";
    await sync();
    expect(card().dueDate).toEqual(new Date("2027-01-01"));
    await edit({ dueDate: new Date("2027-01-05") });
    expect(await sync()).toMatchObject({ sent: 1, refused: 0 });
    expect([t.cell("1", "c4").text, t.cell("1", "c8").text]).toEqual(["2027-01-05", "2027-01-20"]);
  });

  it("monday.com: won't flatten formatted long text", async () => {
    const t = monday();
    connect(t);
    t.put("1");
    t.client("1", { description: "Bold words" });
    await sync();
    t.html = "<p><strong>Bold</strong> words</p>";
    await edit({ title: "Ours", description: "Flat" });
    expect(await sync()).toMatchObject({ sent: 1, refused: 1 });
    expect(t.see("1")).toMatchObject({ title: "Ours", description: "Bold words" });
    t.html = "<p>Bold words</p>";
    await edit({ description: "Flatter" });
    expect(await sync()).toMatchObject({ sent: 1, refused: 0 });
    expect(t.see("1").description).toBe("Flatter");
  });

  it("Notion: a Done worked out from the status doesn't stop the status changing", async () => {
    const t = notion();
    connect(t);
    t.schema.Done = { id: "dn", type: "formula", formula: {} };
    t.put("1");
    t.cell("1", "Stage").status = { name: "Done" };
    Object.defineProperty(t.cell("1", "Done"), "formula", { get: () => ({ type: "boolean", boolean: t.see("1").status === "Done" }), enumerable: true });
    await sync();
    expect(card().status).toBe("DONE");
    await edit({ status: "DOING" });
    expect(await sync()).toMatchObject({ sent: 1, refused: 0 });
    expect(t.see("1").status).toBe("In progress");
    await settled();
  });

  it("Notion: long words are never cut through an emoji", async () => {
    const t = notion();
    connect(t);
    t.put("1");
    await sync();
    const words = `${"a".repeat(1999)}😀${"b".repeat(50)}`;
    await edit({ description: words });
    await sync();
    expect(t.see("1").description).toBe(words);
  });
});

/** Columns the team matched themselves (§481): a second pick-list that's the real status, a second date. */
describe("matched columns", () => {
  const states = ["To do", "Doing", "Done"];
  const n = notion();
  const a = airtable();
  const m = monday();
  const cases = [
    {
      t: n as FakeTool,
      add: () => Object.assign(n.schema, { "Where it is": { id: "wi", type: "select", select: { options: states.map((name) => ({ name })) } }, Ships: { id: "sh", type: "date", date: {} } }),
      put: (state: string, day: string) => {
        n.cell("1", "Where it is").select = { name: state };
        n.cell("1", "Ships").date = { start: day, end: null, time_zone: null };
      },
      get: () => [(n.cell("1", "Where it is").select as Row).name, (n.cell("1", "Ships").date as Row | null)?.start],
      high: () => void (n.cell("1", "Priority").select = { name: "High" }),
      rename: () => {
        n.schema.Elsewhere = n.schema["Where it is"];
        delete n.schema["Where it is"];
        const p = n.pages.get("1")!.properties as Row;
        p.Elsewhere = p["Where it is"];
        delete p["Where it is"];
      },
    },
    {
      t: a as FakeTool,
      add: () => a.fields.push({ id: "f8", name: "Where it is", type: "singleSelect", options: { choices: states.map((name) => ({ name })) } }, { id: "f9", name: "Ships", type: "date" }),
      put: (state: string, day: string) => void Object.assign(a.records.get("1")!.fields as Row, { "Where it is": state, Ships: day }),
      get: () => [(a.records.get("1")!.fields as Row)["Where it is"], (a.records.get("1")!.fields as Row).Ships],
      high: () => void ((a.records.get("1")!.fields as Row).Priority = "P1"),
      rename: () => {
        a.fields.find((f) => f.id === "f8")!.name = "Elsewhere";
        const f = a.records.get("1")!.fields as Row;
        f.Elsewhere = f["Where it is"];
        delete f["Where it is"];
      },
    },
    {
      t: m as FakeTool,
      add: () => m.columns.push({ id: "c8", title: "Where it is", type: "status", settings: { labels: states.map((label, id) => ({ id, label })) } }, { id: "c9", title: "Ships", type: "date", settings: {} }),
      put: (state: string, day: string) => {
        m.cell("1", "c8").text = state;
        m.cell("1", "c9").text = day;
      },
      get: () => [m.cell("1", "c8").text, m.cell("1", "c9").text],
      high: () => void (m.cell("1", "c3").text = "High"),
      rename: () => {
        m.columns.find((c) => c.id === "c8")!.title = "Elsewhere";
        (m.cell("1", "c8").column as Row).title = "Elsewhere";
      },
    },
  ];
  const save = (columns: Record<string, string | null>) => setColumns({ ...scope, connectionId: "conn1", actorId: "u1", columns });

  it.each(cases.map((c) => [c.t.provider, c] as const))("%s: reads and changes the ones that were chosen", async (_n, c) => {
    connect(c.t);
    c.add();
    c.t.put("1");
    c.put("Doing", "2027-02-01");
    await sync();
    expect(card().status).toBe("TODO");

    const found = await listColumns({ ...scope, connectionId: "conn1" });
    expect(found.columns).toEqual(expect.arrayContaining([{ name: "Where it is", kind: "choice" }, { name: "Ships", kind: "date" }]));
    expect(found.choices).toEqual({});

    await save({ status: "Where it is", due: "Ships", priority: null });
    await sync();
    expect(card()).toMatchObject({ status: "DOING", dueDate: new Date("2027-02-01") });
    await settled();

    const before = c.t.see("1").status;
    await edit({ status: "DONE", dueDate: new Date("2027-03-01"), priority: "LOW" });
    expect(await sync()).toMatchObject({ sent: 1, refused: 0 });
    expect(c.get()).toEqual(["Done", "2027-03-01"]);
    // Not the column that would have been guessed, and nothing for the one we were told to leave.
    expect(c.t.see("1")).toMatchObject({ status: before, priority: null });
    c.high();
    c.t.client("1", {});
    await sync();
    expect(card()).toMatchObject({ status: "DONE", priority: "LOW" });
    await settled();
    expect(notes()).toEqual([]);

    // Renamed there: found by name again, and the dialog no longer shows it as chosen.
    c.rename();
    c.t.client("1", {});
    await sync();
    expect(card().status).toBe("TODO");
    expect((await listColumns({ ...scope, connectionId: "conn1" })).choices).toEqual({ due: "Ships", priority: null });
  });

  it("isn't offered where fields are set, or during a sync", async () => {
    connect(github());
    await expect(listColumns({ ...scope, connectionId: "conn1" })).rejects.toThrow("set fields");
    await expect(save({})).rejects.toThrow("set fields");
    connect(n);
    conn().syncLockedUntil = new Date(Date.now() + 60_000);
    await expect(save({ status: null })).rejects.toThrow("syncing right now");
    await expect(listColumns({ ...scope, clientId: "c2", connectionId: "conn1" })).rejects.toThrow("not found");
  });
});

describe.each(TOOLS.filter((t) => t.give).map((t) => [t.provider, t] as const))("%s: who's on it (§484)", (provider, t) => {
  const { assigns } = PROVIDERS.find((p) => p.id === provider)!;
  /** As a save in the app does: the list alone doesn't count as the card changing. */
  const assign = (...ids: string[]) => edit({ assignees: ids.map((id) => ({ id })), updatedAt: new Date() });
  const on = () => (card().assignees as Row[]).map((a) => a.id).sort();
  const here = { ...scope, connectionId: "conn1", actorId: "u1" };
  const member = (id: string, name: string, github: string | null = null, role = "ADMIN") => T().members.push({ workspaceId: "ws1", role, github, user: { id, name, email: `${id}@gitwork.test` } });

  beforeEach(() => {
    connect(t);
    told.length = 0;
    member("sam", "Sam Jones", "12");
    member("kit", "Kit Moss", "13");
    member("lee", "Lee Other");
    t.put("1");
  });

  it("follows both ways, and settles", async () => {
    t.give!("1", ["12"]);
    await sync();
    expect(on()).toEqual(["sam"]);
    await settled();
    await assign("kit", "lee");
    expect(await sync()).toMatchObject({ sent: 1, refused: 0 });
    expect(t.on!("1")).toEqual(["13"]);
    await settled();
    // Lee isn't anybody there, so stays put whatever they do.
    t.give!("1", ["12"]);
    expect(await sync()).toMatchObject({ updated: 1 });
    expect(on()).toEqual(["lee", "sam"]);
    await settled();
    await assign("lee");
    await sync();
    expect(t.on!("1")).toEqual([]);
    await settled();
  });

  it("tells somebody given work there, but not about what was already theirs", async () => {
    t.give!("1", ["12"]);
    await sync();
    expect(told).toEqual([]);
    card().client = { slug: "acme" };
    t.give!("1", ["13"]);
    await sync();
    expect(told).toMatchObject([{ event: "tasks.assigned", target: { userIds: ["kit"] }, clientId: "c1" }]);
  });

  it("never moves the client's own person", async () => {
    t.give!("1", ["11"]);
    await sync();
    expect(on()).toEqual([]);
    await assign("sam");
    const r = await sync();
    if (assigns === "one") {
      expect(r).toMatchObject({ refused: 1 });
      expect(t.on!("1")).toEqual(["11"]);
      expect(notes().join()).toContain("isn't matched to anyone here");
    } else expect(t.on!("1").sort()).toEqual(["11", "12"]);
    await settled();
    await assign();
    await sync();
    expect(t.on!("1")).toEqual(["11"]);
    await settled();
  });

  it("changes nobody already on a card when it's linked, or when the matches change", async () => {
    t.give!("1", ["12"]);
    T().tasks.push({ id: "t1", ...scope, title: "Item 1", description: null, status: "TODO", priority: "MEDIUM", dueDate: null, parentId: null, archivedAt: null, startedAt: null, completedAt: null, metadata: null, releaseId: null, itemType: null, productCardId: null, orderKey: 1, assigneeId: null, assignees: [{ id: "kit" }], updatedAt: new Date() });
    await sync();
    await settled();
    expect([on(), t.on!("1")]).toEqual([["kit"], ["12"]]);
    await setPeople({ ...here, people: [{ userId: "sam", id: "13" }, { userId: "kit", id: "12" }] });
    await sync();
    await settled();
    expect([on(), t.on!("1")]).toEqual([["kit"], ["12"]]);
    // It's Kit's there now too, so taking Kit off here does count.
    await assign("sam");
    await sync();
    expect(t.on!("1")).toEqual(["13"]);
  });

  it("fills in who's on it for cards linked before people were matched", async () => {
    T().members = [];
    t.give!("1", ["12"]);
    await sync();
    await settled();
    expect(on()).toEqual([]);
    member("sam", "Sam Jones", "12");
    vi.setSystemTime(new Date("2026-12-04T00:00:00Z"));
    await sync();
    expect(on()).toEqual(["sam"]);
    expect(told).toEqual([]);
    await settled();
  });

  it("offers the team, never a guest or an address, and keeps what's said", async () => {
    member("guest", "Ana Client", null, "GUEST");
    await sync();
    const found = await listPeople(here);
    expect(found.team).toEqual([{ userId: "kit", name: "Kit Moss", id: "13" }, { userId: "lee", name: "Lee Other", id: null }, { userId: "sam", name: "Sam Jones", id: "12" }]);
    expect(found.people.map((p) => p.id).sort()).toEqual(["11", "12", "13"]);
    expect(JSON.stringify(found) + JSON.stringify(conn().config)).not.toContain("@");
    await setPeople({ ...here, people: [{ userId: "sam", id: null }, { userId: "lee", id: "12" }] });
    vi.setSystemTime(new Date("2026-12-04T00:00:00Z"));
    await sync();
    expect((await listPeople(here)).team.map((p) => p.id)).toEqual(["13", "12", null]);
    await expect(setPeople({ ...here, people: [{ userId: "sam", id: "12" }] })).rejects.toThrow("only be one of the team");
    await expect(setPeople({ ...here, people: [{ userId: "sam", id: "99" }] })).rejects.toThrow("any more");
  });

  it("carries on without it when the people can't be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    instead = (_m, u, b) => (/members?(\/all)?$|assignees$|projects\/proj1$/.test(u.pathname) || String(b.query).startsWith("query People") ? t.denied() : null);
    expect(await sync()).toMatchObject({ created: 1 });
    vi.restoreAllMocks();
  });
});

describe("room for one", () => {
  it("others still on the card aren't put on the item when the client takes one off", async () => {
    const t = linear();
    connect(t);
    T().members.push(...["sam:Sam Jones", "kit:Kit Moss"].map((m) => ({ workspaceId: "ws1", role: "ADMIN", user: { id: m.slice(0, 3), name: m.slice(4), email: null } })));
    t.put("1");
    t.give!("1", ["12"]);
    await sync();
    await edit({ assignees: [{ id: "sam" }, { id: "kit" }], updatedAt: new Date() });
    await sync();
    expect(t.on!("1")).toEqual(["12"]);
    t.give!("1", []);
    await sync();
    await settled();
    expect([card().assignees, t.on!("1")]).toEqual([[{ id: "kit" }], []]);
  });
});
