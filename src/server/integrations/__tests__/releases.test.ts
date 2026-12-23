/**
 * Releases, epics and pushed work (CLAUDE.md §448) through the real engine on an in-memory
 * database: what lands on a client's Plan, and what is never touched.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExternalItem } from "@/lib/integrations/item";
import type { ExternalRelease } from "@/lib/integrations/release";
import type { FetchContext } from "@/server/integrations/adapters/types";
import type { Row } from "./fake-db";

const h = vi.hoisted(() => ({
  db: null as unknown as ReturnType<typeof import("./fake-db").fakeDb>,
  items: [] as unknown[],
  releases: [] as unknown[],
  releasesFail: false,
  ctx: [] as unknown[],
}));
vi.mock("@/lib/prisma", async () => {
  h.db = (await import("./fake-db")).fakeDb();
  return { prisma: h.db.prisma };
});
vi.mock("@/server/workspaces/gate", () => ({ ACTIVE_WORKSPACE: {}, assertWorkspaceUsable: vi.fn(async () => undefined) }));
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: vi.fn(async () => undefined) }));
vi.mock("@/server/rate-limit", () => ({ assertWithinRateLimit: vi.fn(async () => undefined) }));
vi.mock("@/server/public-links", () => ({ loadPublicHost: async () => null }));
vi.mock("@/server/integrations/adapters", () => {
  const items = async function* (ctx: unknown) {
    h.ctx.push(ctx);
    yield* h.items;
  };
  const tool = {
    oldestFirst: true,
    items,
    async releases() {
      if (h.releasesFail) throw new Error("Tool is down.");
      return h.releases;
    },
  };
  return { ADAPTERS: { LINEAR: tool, AIRTABLE: tool, TRELLO: tool, FEED: { oldestFirst: false, items }, PUSH: { oldestFirst: false, async *items() {} } } };
});

import { createPushAddress, disconnectConnection, listClientConnections, setStatusNames } from "@/server/integrations/connections";
import { runConnectionSync } from "@/server/integrations/engine";
import { connectionForPush, receivePush } from "@/server/integrations/push";
import { decideReviews, listReviews } from "@/server/integrations/reviews";
import { runDueSyncs } from "@/server/integrations/sync";

let clock = 0;
const item = (over: Partial<ExternalItem> & { fields?: Record<string, unknown> } = {}): ExternalItem =>
  ({
    id: "e1",
    key: "ABC-1",
    url: null,
    updatedAt: new Date(Date.parse("2026-12-01T10:00:00Z") + ++clock * 1000),
    parentId: null,
    archived: false,
    meta: {},
    ...over,
    fields: { title: `Item ${over.id ?? "e1"} to build`, description: null, status: "TODO", priority: "MEDIUM", dueDate: null, ...over.fields },
  }) as ExternalItem;
const rel = (over: Partial<ExternalRelease> = {}): ExternalRelease => ({ id: "r1", name: "2.1 - Checkout", startDate: "2027-01-01", endDate: "2027-01-31", released: false, archived: false, ...over });
const T = () => h.db.tables;
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
const local = (over: Row = {}): Row => {
  const r = { id: "rel1", workspaceId: "ws1", clientId: "c1", version: "2.1", name: null, startDate: null, endDate: null, orderKey: 1, changelogVersion: null, client: { releasesUseChangelog: false }, ...over };
  T().releases.push(r);
  return r;
};
const connect = (over: Row = {}) => {
  const row = { id: "conn1", workspaceId: "ws1", clientId: "c1", provider: "LINEAR", status: "CONNECTED", scopeKey: "team1", siteId: "org", credentials: null, config: null, createdById: "u1", createdAt: new Date(), lastSyncedAt: null, syncLockedUntil: null, ...over };
  T().connections.push(row);
  return row;
};
const run = async (opts = {}) => {
  const r = await runConnectionSync("conn1", opts);
  if (r.status !== "synced") throw new Error(JSON.stringify(r));
  return r.stats;
};
const edit = (id: string, data: Row) => h.db.prisma.task.update({ where: { id }, data });
const card = () => T().tasks[0];

beforeEach(() => {
  h.db.reset();
  Object.assign(h, { items: [], releases: [rel()], releasesFail: false, ctx: [] });
});

describe("releases", () => {
  it("arrive with their dates, and the cards in them", async () => {
    connect();
    h.items = [item({ releaseId: "r1" }), item({ id: "e2", releaseId: null })];
    expect(await run()).toMatchObject({ releases: 1, created: 2 });
    expect(T().releases).toMatchObject([{ version: "2.1", name: "Checkout", startDate: day("2027-01-01"), endDate: day("2027-01-31"), clientId: "c1" }]);
    expect(T().tasks.map((t) => t.releaseId)).toEqual([T().releases[0].id, null]);
    // And stay put.
    expect(await run()).toMatchObject({ releases: 0, updated: 0, created: 0 });
    // Links to releases aren't cards.
    expect((await listClientConnections("ws1", "c1"))[0].linkedCount).toBe(2);
  });

  it("move when the tool moves them, though no item changed", async () => {
    connect();
    await run();
    h.releases = [rel({ endDate: "2027-02-14", name: "2.1 - Checkout and basket" })];
    expect(await run()).toMatchObject({ releases: 1 });
    expect(T().releases[0]).toMatchObject({ endDate: day("2027-02-14"), name: "Checkout and basket" });
  });

  it("keep a date changed here, until the tool changes the same one: then it wins and says so", async () => {
    connect();
    await run();
    T().releases[0].endDate = day("2027-03-01");
    expect(await run()).toMatchObject({ releases: 0, notes: [] });
    expect(T().releases[0].endDate).toEqual(day("2027-03-01"));
    h.releases = [rel({ endDate: "2027-02-14" })];
    expect((await run()).notes?.[0]).toMatch(/2\.1.*changed here and in Linear/);
    expect(T().releases[0].endDate).toEqual(day("2027-02-14"));
  });

  it("match the one that's here, filling only its blanks", async () => {
    connect();
    local({ name: "Our name", endDate: day("2027-05-01") });
    h.items = [item({ releaseId: "r1" })];
    expect(await run()).toMatchObject({ releases: 1 });
    // A start of 1 January goes before its end, so it's filled; the end we had stays.
    expect(T().releases).toMatchObject([{ name: "Our name", startDate: day("2027-01-01"), endDate: day("2027-05-01") }]);
    expect(card().releaseId).toBe("rel1");
  });

  it("are never matched to another client's, and two that fit are left for a person", async () => {
    connect();
    local({ id: "theirs", clientId: "c2" });
    await run();
    expect(T().releases).toHaveLength(2);
    expect(T().releases[0]).toMatchObject({ id: "theirs", startDate: null });
    h.db.reset();
    connect();
    local({ id: "a" });
    local({ id: "b", version: "v2.1" });
    h.items = [item({ releaseId: "r1" })];
    const s = await run();
    expect(s.notes?.[0]).toMatch(/2 releases here could be/);
    expect(T().releases).toHaveLength(2);
    expect(card().releaseId).toBeNull();
  });

  it("deleted here stay deleted, and their cards are left alone", async () => {
    connect();
    h.items = [item({ releaseId: "r1" })];
    await run();
    T().releases.length = 0;
    await edit(card().id as string, { releaseId: null });
    h.items = [item({ releaseId: "r1" })];
    expect(await run()).toMatchObject({ releases: 0 });
    expect(T().releases).toHaveLength(0);
    expect(card().releaseId).toBeNull();
  });

  it("old and archived ones aren't brought in", async () => {
    connect();
    h.releases = [rel({ released: true, endDate: "2020-01-01", startDate: null }), rel({ id: "r2", name: "3.0", archived: true })];
    h.items = [item({ releaseId: "r1" })];
    expect(await run()).toMatchObject({ releases: 0, created: 1 });
    expect(T().releases).toHaveLength(0);
  });

  it("a connection from before releases goes over everything once", async () => {
    connect({ lastSyncedAt: new Date() });
    await run();
    expect((h.ctx[0] as FetchContext).since).toBeNull();
    await run();
    expect((h.ctx[1] as FetchContext).since).not.toBeNull();
  });

  it("fill a card with none, and leave one somebody has chosen", async () => {
    h.releases = [];
    connect();
    h.items = [item(), item({ id: "e2" })];
    await run();
    local({ id: "ours", version: "9" });
    await edit(T().tasks[1].id as string, { releaseId: "ours" });
    h.releases = [rel()];
    h.items = [item({ releaseId: "r1" }), item({ id: "e2", releaseId: "r1" })];
    await run();
    const made = T().releases.find((r) => r.version === "2.1")!.id;
    expect(T().tasks.map((t) => t.releaseId)).toEqual([made, "ours"]);
    // …until the tool itself moves it.
    h.items = [item({ id: "e2", releaseId: null })];
    expect(await run()).toMatchObject({ overwritten: 1 });
    expect(T().tasks[1].releaseId).toBeNull();
    // In words a person can read, not ids.
    expect(T().comments[0].body).toMatch(/release: Foundry had .*9.*, now/);
  });

  it("couldn't be read: the cards still come, and are come back for", async () => {
    connect();
    h.releasesFail = true;
    const first = item({ releaseId: "r1" });
    h.items = [first];
    const s = await run();
    expect(s).toMatchObject({ created: 1, failed: 0 });
    expect(s.notes?.[0]).toMatch(/releases couldn't be read this time/);
    expect(T().connections[0].lastSyncedAt).toEqual(first.updatedAt);
    h.releasesFail = false;
    await run();
    expect(card().releaseId).toBe(T().releases[0].id);
  });

  it("known only by name are made from the items, once", async () => {
    connect({ provider: "FEED" });
    h.items = ["e1", "e2"].map((id) => item({ id, releaseId: "name:sprint 4", releaseName: "Sprint 4" }));
    expect(await run()).toMatchObject({ releases: 1, created: 2 });
    await run();
    expect(T().releases).toMatchObject([{ version: "Sprint 4", endDate: null }]);
    expect(new Set(T().tasks.map((t) => t.releaseId))).toEqual(new Set([T().releases[0].id]));
  });

  it("follow an item through review", async () => {
    connect();
    T().tasks.push(...["a", "b"].map((id) => ({ id, workspaceId: "ws1", clientId: "c1", title: "Item e1 to build", status: "TODO", priority: "LOW", description: null, dueDate: null, parentId: null, archivedAt: null, metadata: null, orderKey: 1, releaseId: null, itemType: null, productCardId: null })));
    h.items = [item({ releaseId: "r1" })];
    expect(await run()).toMatchObject({ toReview: 1 });
    const scope = { workspaceId: "ws1", clientId: "c1", connectionId: "conn1" };
    const { reviews } = await listReviews(scope);
    await decideReviews(scope, [{ id: reviews[0].id, action: "link", taskId: "a" }], "u1");
    expect(T().tasks[0]).toMatchObject({ releaseId: T().releases[0].id, priority: "LOW" });
  });
});

describe("epics", () => {
  const epic = () => item({ id: "p1", isEpic: true, epicId: null, fields: { title: "Payments overhaul" } });
  it("become product cards, with their items as the work", async () => {
    connect();
    // The item comes first: the epic isn't here yet when it's read.
    h.items = [item({ epicId: "p1" }), epic(), item({ id: "e3", epicId: null })];
    await run();
    const [child, parent, loose] = T().tasks;
    expect([parent.itemType, child.itemType, child.productCardId, loose.productCardId]).toEqual(["feature", null, parent.id, null]);
    h.items = [item({ epicId: null })];
    await run();
    expect(child.productCardId).toBeNull();
  });
  it("never turn a card that was here into one the client can read", async () => {
    connect();
    T().tasks.push({ id: "a", workspaceId: "ws1", clientId: "c1", title: "Payments overhaul", status: "TODO", priority: "LOW", description: "Private notes", dueDate: null, parentId: null, archivedAt: null, metadata: null, orderKey: 1, releaseId: null, itemType: null, productCardId: null });
    h.items = [epic(), item({ epicId: "p1" })];
    expect(await run()).toMatchObject({ matched: 1, created: 1 });
    expect(T().tasks[0].itemType).toBeNull();
    expect(T().tasks[1].productCardId).toBeNull();
  });
  it("leave a card somebody has linked to another product card", async () => {
    connect();
    h.items = [epic(), item({ epicId: "p1" })];
    await run();
    await edit(T().tasks[1].id as string, { productCardId: "elsewhere" });
    h.items = [item({ epicId: "p1" })];
    await run();
    expect(T().tasks[1].productCardId).toBe("elsewhere");
  });
});

describe("an address to send work to", () => {
  const make = async (over = {}) => {
    const r = await createPushAddress({ workspaceId: "ws1", clientId: "c1", actorId: "u1", name: "Zapier", ...over });
    return { id: r.connection.id, key: r.connectUrl.split("/").pop()!, url: r.connectUrl };
  };
  const send = async (key: string, doc: unknown) => receivePush((await connectionForPush(key)).id, JSON.stringify(doc), false);

  it("works from the start, and keeps only a hash", async () => {
    const a = await make();
    expect(a.url).toMatch(/\/api\/integration-push\/[\w-]{43}$/);
    expect(JSON.stringify(T().connections)).not.toContain(a.key);
    expect(await send(a.key, { id: 7, title: "Fix the login page", release: "Sprint 4" })).toMatchObject({ created: 1, problems: [] });
    expect(card()).toMatchObject({ title: "Fix the login page", clientId: "c1", status: "TODO", releaseId: T().releases[0].id });
  });

  it("changes only what is sent next time, quietly", async () => {
    const a = await make();
    await send(a.key, { id: 7, title: "Fix the login page", url: "https://example.com/7" });
    await edit(card().id as string, { priority: "HIGH" });
    expect(await send(a.key, { id: 7, status: "In progress" })).toMatchObject({ updated: 1, created: 0 });
    expect(card()).toMatchObject({ title: "Fix the login page", status: "DOING", priority: "HIGH", metadata: { push: { url: "https://example.com/7" } } });
    expect(T().comments).toHaveLength(0);
  });

  it("says so when there's nothing it could do", async () => {
    const a = await make();
    await expect(send(a.key, { id: 9, status: "Done" })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/needs a title/) });
    await expect(send(a.key, {})).rejects.toMatchObject({ status: 400 });
    expect(T().tasks).toHaveLength(0);
  });

  it("stops working when replaced or disconnected, and a guess finds nothing", async () => {
    const a = await make();
    const b = await make({ connectionId: a.id });
    expect(b.id).toBe(a.id);
    await expect(connectionForPush(a.key)).rejects.toMatchObject({ status: 404 });
    await connectionForPush(b.key);
    await disconnectConnection({ workspaceId: "ws1", clientId: "c1", connectionId: a.id, actorId: "u1" });
    await expect(connectionForPush(b.key)).rejects.toMatchObject({ status: 404 });
    for (const bad of ["", "x", "a".repeat(43)]) await expect(connectionForPush(bad)).rejects.toMatchObject({ status: 404 });
    await expect(make({ connectionId: a.id, clientId: "c2" })).rejects.toMatchObject({ status: 404 });
  });

  it("isn't synced on the schedule", async () => {
    await make();
    expect(await runDueSyncs()).toMatchObject({ connections: 0 });
  });
});

it("a tool that counts calls is asked less often, but not when it has just been connected or was cut short", async () => {
  const min = (n: number) => new Date(Date.now() - n * 60_000);
  const at = (id: string, over: Row) => connect({ id, provider: "AIRTABLE", lastSyncedAt: min(400), updatedAt: min(10), lastSyncStats: null, lastSyncError: null, ...over });
  at("recent", {});
  at("due", { updatedAt: min(200) });
  at("new", { lastSyncedAt: null });
  at("failing", { lastSyncedAt: null, lastSyncError: "No." });
  at("cut", { lastSyncStats: { partial: true } });
  at("other", { provider: "LINEAR" });
  expect(await runDueSyncs()).toMatchObject({ connections: 4, synced: 4 });
});

describe("where the tool's statuses go", () => {
  const cooking = (id: string, over: Partial<ExternalItem> = {}) => item({ id, meta: { status: "Cooking" }, ...over });
  const place = (status: "DOING" | "DONE") => setStatusNames({ workspaceId: "ws1", clientId: "c1", connectionId: "conn1", actorId: "u1", statusNames: [{ name: "Cooking", status }] });
  const statuses = async () => (await listClientConnections("ws1", "c1"))[0].statuses;
  beforeEach(() => void connect({ provider: "TRELLO" }));

  it("asks about a name it doesn't know, then moves the cards and stops asking", async () => {
    h.items = [cooking("a"), item({ id: "b", meta: { status: "Done" }, fields: { status: "DONE" } })];
    await run();
    expect(await statuses()).toEqual([{ name: "Cooking", status: "TODO", unsure: true }, { name: "Done", status: "DONE", unsure: false }]);
    await place("DOING");
    expect(T().connections[0].lastSyncedAt).toBeNull();
    await run();
    expect(T().tasks.map((t) => t.status)).toEqual(["DOING", "DONE"]);
    expect((await statuses())?.some((s) => s.unsure)).toBe(false);
    expect(T().comments).toHaveLength(0);
  });

  it("leaves a card somebody has moved here, until the client moves it", async () => {
    h.items = [cooking("a")];
    await run();
    await edit(card().id as string, { status: "IN_REVIEW" });
    await place("DOING");
    await run();
    expect(card().status).toBe("IN_REVIEW");
    expect(T().comments).toHaveLength(0);
    await run();
    expect(card().status).toBe("IN_REVIEW");
    h.items = [item({ id: "a", meta: { status: "Shipped" }, fields: { status: "DONE" } })];
    await run();
    expect(card().status).toBe("DONE");
  });

  it("remembers names between runs that see only some, and can't change mid-sync", async () => {
    h.items = [cooking("a")];
    await run();
    h.items = [];
    await run();
    expect(await statuses()).toHaveLength(1);
    T().connections[0].syncLockedUntil = new Date(Date.now() + 60_000);
    await expect(place("DONE")).rejects.toMatchObject({ status: 409 });
  });

  it("isn't asked of a tool that says what its statuses mean, or for somebody else's connection", async () => {
    T().connections[0].provider = "LINEAR";
    h.items = [cooking("a")];
    await run();
    expect(await statuses()).toBeNull();
    await expect(place("DONE")).rejects.toMatchObject({ status: 409 });
    await expect(setStatusNames({ workspaceId: "ws2", clientId: "c1", connectionId: "conn1", actorId: "u1", statusNames: [] })).rejects.toMatchObject({ status: 404 });
  });
});

describe("something an automation sent that's waiting for review", () => {
  it("keeps what it said before when it only says what changed", async () => {
    const made = await createPushAddress({ workspaceId: "ws1", clientId: "c1", actorId: "u1" });
    const send = async (doc: unknown) => receivePush((await connectionForPush(made.connectUrl.split("/").pop()!)).id, JSON.stringify(doc), false);
    for (const id of ["a", "b"]) T().tasks.push({ id, workspaceId: "ws1", clientId: "c1", title: "Same title here", status: "TODO", priority: "MEDIUM", archivedAt: null, parentId: null, releaseId: null, description: null, dueDate: null, metadata: null, updatedAt: new Date(), startedAt: null, completedAt: null });
    await send({ id: "1", title: "Same title here", description: "The detail", due: "2027-01-31" });
    await send({ id: "1", status: "Done" });
    const scope = { workspaceId: "ws1", clientId: "c1", connectionId: made.connection.id };
    expect(T().reviews).toHaveLength(1);
    expect(T().reviews[0].fields).toMatchObject({ title: "Same title here", description: "The detail", dueDate: "2027-01-31", status: "DONE" });
    const { reviews } = await listReviews(scope);
    await decideReviews(scope, [{ id: reviews[0].id, action: "create" }], "u1");
    expect(T().tasks.at(-1)).toMatchObject({ description: "The detail", status: "DONE", dueDate: day("2027-01-31") });
  });
});
