/**
 * Two-way sync with every tool that has it (CLAUDE.md §452): the real engine and the real adapters
 * against stateful stand-ins (two-way-tools.ts). The first half is the same promise kept by all of
 * them; the second is what's peculiar to each. Jira has its own file.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  openSecrets: () => ({ apiKey: "KEY-abc", apiToken: "TOKEN-xyz" }),
  sealSecrets: () => "",
  sealTokens: () => "",
  markNeedsReconnect: async (id: string) => void h.db.tables.connections.filter((c) => c.id === id).forEach((c) => (c.status = "NEEDS_RECONNECT")),
}));

import { PROVIDERS } from "@/lib/integrations/providers";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { ADAPTERS } from "@/server/integrations/adapters";
import { addCardToTool, cardIntegration } from "@/server/integrations/cards";
import { listClientConnections, setStatusNames } from "@/server/integrations/connections";
import { runConnectionSync } from "@/server/integrations/engine";
import { asana, clickup, github, gitlab, json, linear, trello, type FakeTool } from "./two-way-tools";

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

const TOOLS = [github(), gitlab(), linear(), trello(), asana(), clickup()];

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
    if (t.provider === "LINEAR") return; // Linear leaves it out of the answer instead.
    t.put("1");
    await sync();
    await edit({ title: "Ours" });
    const one = /\/(issues|cards|tasks|task)\/\w+$/;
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
