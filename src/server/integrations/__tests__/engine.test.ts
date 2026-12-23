/**
 * The sync engine (CLAUDE.md §193, §445) on an in-memory database: what it may write to a client's
 * board, and what it must leave alone.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExternalItem } from "@/lib/integrations/item";
import type { FetchContext } from "@/server/integrations/adapters/types";
import type { Row } from "./fake-db";

const h = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof import("./fake-db").fakeDb>, items: [] as unknown[], ctx: [] as unknown[], error: null as Error | null, oldestFirst: true, onItem: null as null | (() => void) }));

vi.mock("@/lib/prisma", async () => {
  h.db = (await import("./fake-db")).fakeDb();
  return { prisma: h.db.prisma };
});
vi.mock("@/server/workspaces/gate", () => ({ ACTIVE_WORKSPACE: {} }));
vi.mock("@/server/integrations/adapters", () => {
  const adapter = {
    get oldestFirst() {
      return h.oldestFirst;
    },
    async *items(ctx: unknown) {
      h.ctx.push(ctx);
      if (h.error) throw h.error;
      for (const i of h.items) {
        h.onItem?.();
        yield i;
      }
    },
  };
  return { ADAPTERS: { JIRA: adapter, LINEAR: adapter, AI: adapter } };
});

import { runConnectionSync, SYNC_BUDGET_MS } from "@/server/integrations/engine";
import { runDueSyncs } from "@/server/integrations/sync";
import { decideReviews, listReviews } from "@/server/integrations/reviews";
import { ProviderError } from "@/server/integrations/adapters/types";

const AT = new Date("2026-12-01T10:00:00.000Z");
const item = (over: Partial<ExternalItem> & { fields?: Record<string, unknown> } = {}): ExternalItem =>
  ({
    id: "e1",
    key: "ABC-1",
    url: "https://example.com/ABC-1",
    updatedAt: AT,
    parentId: null,
    archived: false,
    meta: { status: "To Do" },
    ...over,
    fields: { title: "Rebuild the checkout page", description: null, status: "TODO", priority: "MEDIUM", dueDate: null, ...over.fields },
  }) as ExternalItem;

const card = (over: Row): Row => ({
  id: "t1",
  workspaceId: "ws1",
  clientId: "c1",
  title: "Rebuild the checkout page",
  description: "Our notes",
  status: "DOING",
  priority: "HIGH",
  dueDate: null,
  parentId: null,
  archivedAt: null,
  startedAt: null,
  completedAt: null,
  metadata: null,
  orderKey: 10,
  releaseId: null,
  itemType: null,
  productCardId: null,
  ...over,
});

const connect = (over: Row = {}) => {
  const row = { id: "conn1", workspaceId: "ws1", clientId: "c1", provider: "LINEAR", status: "CONNECTED", scopeKey: "team1", siteId: "org", siteUrl: null, siteName: null, credentials: null, config: null, createdById: "u1", lastSyncedAt: null, syncLockedUntil: null, ...over };
  h.db.tables.connections.push(row);
  return row;
};
const T = () => h.db.tables;
const scope = { workspaceId: "ws1", clientId: "c1", connectionId: "conn1" };
const run = async () => {
  const r = await runConnectionSync("conn1");
  if (r.status !== "synced") throw new Error(JSON.stringify(r));
  return r.stats;
};

beforeEach(() => {
  h.db.reset();
  h.items = [item()];
  h.ctx = [];
  h.error = null;
  h.oldestFirst = true;
  h.onItem = null;
});

describe("a new item", () => {
  it("becomes a card at the foot of its lane, linked, and is then left alone", async () => {
    connect();
    T().tasks.push(card({ id: "other", title: "Something else entirely", status: "TODO", orderKey: 10 }));
    expect(await run()).toMatchObject({ created: 1, matched: 0, toReview: 0 });
    expect(T().tasks[1]).toMatchObject({ title: "Rebuild the checkout page", clientId: "c1", workspaceId: "ws1", createdById: "u1", orderKey: 11, externalRef: "linear:ABC-1", metadata: { linear: { status: "To Do", url: "https://example.com/ABC-1" } } });
    expect(await run()).toMatchObject({ created: 0, updated: 0 });
    expect(T().tasks).toHaveLength(2);
    expect(T().links).toHaveLength(1);
  });

  it("links to the one card with the same title, and doesn't touch that card", async () => {
    connect();
    T().tasks.push(card({}));
    const before = { ...T().tasks[0] };
    expect(await run()).toMatchObject({ created: 0, matched: 1 });
    expect(T().tasks).toEqual([before]);
    // Nor on the next run, though the two sides differ on nearly every field…
    expect(await run()).toMatchObject({ updated: 0, overwritten: 0, waitingToPush: 3 });
    expect(T().tasks[0]).toMatchObject({ status: "DOING", description: "Our notes", priority: "HIGH" });
    // …but what changes in the tool from here on comes across.
    h.items = [item({ fields: { dueDate: "2027-01-05" } })];
    expect(await run()).toMatchObject({ updated: 1, overwritten: 0 });
    expect(T().tasks[0]).toMatchObject({ status: "DOING", dueDate: new Date("2027-01-05T00:00:00.000Z") });
  });

  it("asks when two cards share its title, or one is only close", async () => {
    connect();
    T().tasks.push(card({ id: "a" }), card({ id: "b" }), card({ id: "c", title: "Login screen redesign" }));
    h.items = [item(), item({ id: "e2", key: "ABC-2", fields: { title: "Login screen redesigns" } })];
    expect(await run()).toMatchObject({ created: 0, matched: 0, toReview: 2 });
    expect(T().reviews.map((r) => (r.candidates as { taskId: string }[]).map((c) => c.taskId))).toEqual([["a", "b"], ["c"]]);
    expect(T().tasks).toHaveLength(3);
    // Asked once, not every five minutes.
    expect(await run()).toMatchObject({ toReview: 0, created: 0 });
    expect(T().reviews).toHaveLength(2);
  });

  it.each([
    ["another client's", { clientId: "c2" }],
    ["another business's", { workspaceId: "ws2" }],
    ["an archived", { archivedAt: AT }],
    ["a sub-task's", { parentId: "p" }],
  ])("never matches %s card", async (_what, over) => {
    connect();
    T().tasks.push(card(over));
    expect(await run()).toMatchObject({ created: 1, matched: 0 });
  });

  it("never matches a card already tied to another tool, or one item's card to a second", async () => {
    connect();
    T().connections.push({ id: "conn2", workspaceId: "ws1", clientId: "c1" });
    T().tasks.push(card({}));
    T().links.push({ id: "l", connectionId: "conn2", entityType: "TASK", localId: "t1", externalId: "x" });
    h.items = [item(), item({ id: "e2", key: "ABC-2" })];
    expect(await run()).toMatchObject({ created: 2, matched: 0 });
  });

  it("isn't matched when it is a sub-task, and hangs under its parent's card", async () => {
    connect();
    T().tasks.push(card({ title: "QA" }));
    h.items = [item(), item({ id: "e2", key: "ABC-2", parentId: "e1", fields: { title: "QA" } })];
    expect(await run()).toMatchObject({ created: 2, matched: 0 });
    const parent = T().tasks.find((t) => t.title === "Rebuild the checkout page");
    expect(T().tasks.filter((t) => t.title === "QA").map((t) => t.parentId)).toEqual([null, parent?.id]);
  });

  it("is ignored when it's archived in the tool", async () => {
    connect();
    h.items = [item({ archived: true })];
    expect(await run()).toMatchObject({ created: 0, toReview: 0 });
  });
});

describe("a linked item", () => {
  beforeEach(async () => {
    connect();
    await run();
  });

  it("takes a change made only in the tool", async () => {
    h.items = [item({ fields: { status: "DONE" } })];
    expect(await run()).toMatchObject({ updated: 1, overwritten: 0 });
    expect(T().tasks[0]).toMatchObject({ status: "DONE", completedAt: expect.any(Date) });
    expect(T().comments).toHaveLength(0);
  });

  it("keeps a change made only in Foundry", async () => {
    T().tasks[0].title = "Our better title";
    expect(await run()).toMatchObject({ updated: 0, waitingToPush: 1 });
    expect(T().tasks[0].title).toBe("Our better title");
  });

  it("on a clash the tool wins, and a comment says what Foundry had", async () => {
    T().tasks[0].title = "Our title";
    h.items = [item({ fields: { title: "Their title" } })];
    expect(await run()).toMatchObject({ overwritten: 1 });
    expect(T().tasks[0].title).toBe("Their title");
    expect(String(T().comments[0].body)).toMatch(/^Linear \(ABC-1\) and Foundry both changed this, so Linear's version was kept:\n- title: Foundry had Our title, now Their title$/);
  });

  it("makes the card again if it was deleted here, reusing the link", async () => {
    T().tasks = [];
    await run();
    expect(T().tasks).toHaveLength(1);
    expect(T().links).toHaveLength(1);
    expect(T().links[0].localId).toBe(T().tasks[0].id);
  });
});

describe("the AI collector", () => {
  beforeEach(() => void connect({ provider: "AI", scopeKey: "collector" }));

  it("puts nothing on the board: everything waits, an exact match included", async () => {
    T().tasks.push(card({}));
    h.items = [item({ updatedAt: null }), item({ id: "e2", key: "x", updatedAt: null, fields: { title: "Brand new idea" } })];
    expect(await run()).toMatchObject({ created: 0, matched: 0, toReview: 2 });
    expect(T().tasks).toHaveLength(1);
    expect(T().reviews.map((r) => r.reason)).toEqual(["A card already has this title", "Not on the board yet"]);
  });

  it("leaves a card alone once a person has made it from what was collected", async () => {
    await run();
    await decideReviews(scope, [{ id: String(T().reviews[0].id), action: "create" }], "u1");
    h.items = [item({ fields: { description: "Reworded by the AI", status: "DONE" } })];
    expect(await run()).toMatchObject({ updated: 0, created: 0, toReview: 0 });
    expect(T().tasks[0]).toMatchObject({ status: "TODO", description: null });
  });

  it("isn't run on the schedule", async () => {
    expect(await runDueSyncs()).toMatchObject({ connections: 0 });
    T().connections.push({ ...T().connections[0], id: "conn9", provider: "LINEAR" });
    expect(await runDueSyncs()).toMatchObject({ connections: 1, synced: 1 });
  });
});

describe("deciding", () => {
  beforeEach(async () => {
    connect();
    T().tasks.push(card({ id: "a" }), card({ id: "b" }));
    await run();
  });
  const id = () => String(T().reviews[0].id);

  it("links to a card without changing it, and the item is then in step", async () => {
    const before = { ...T().tasks[0] };
    expect(await decideReviews(scope, [{ id: id(), action: "link", taskId: "a" }], "u1")).toMatchObject({ linked: 1, failed: [] });
    expect(T().tasks[0]).toEqual(before);
    expect(T().reviews[0]).toMatchObject({ status: "LINKED", decidedById: "u1" });
    expect(await run()).toMatchObject({ created: 0, toReview: 0 });
  });

  it("makes a new card", async () => {
    expect(await decideReviews(scope, [{ id: id(), action: "create" }], "u1")).toMatchObject({ created: 1 });
    expect(T().tasks[2]).toMatchObject({ title: "Rebuild the checkout page", clientId: "c1" });
    expect(await run()).toMatchObject({ created: 0, toReview: 0 });
  });

  it("remembers a skip", async () => {
    await decideReviews(scope, [{ id: id(), action: "skip" }], "u1");
    expect(await run()).toMatchObject({ created: 0, toReview: 0 });
    expect(T().tasks).toHaveLength(2);
  });

  it.each([
    ["another client's card", { clientId: "c2" }],
    ["an archived card", { archivedAt: AT }],
    ["a sub-task", { parentId: "a" }],
  ])("refuses to link %s, and the item still waits", async (_w, over) => {
    T().tasks.push(card({ id: "bad", ...over }));
    const r = await decideReviews(scope, [{ id: id(), action: "link", taskId: "bad" }], "u1");
    expect(r).toMatchObject({ linked: 0, failed: [{ message: expect.stringMatching(/can't be linked/) }] });
    expect(T().reviews[0].status).toBe("PENDING");
    expect(T().links).toHaveLength(0);
  });

  it("acts once when two people decide, and carries on past the one that failed", async () => {
    const r = await decideReviews(scope, [{ id: id(), action: "create" }, { id: id(), action: "create" }, { id: "gone", action: "skip" }], "u1");
    expect(r).toMatchObject({ created: 1, failed: [{ message: "Someone has already dealt with this." }, { message: "It isn't there any more." }] });
    expect(T().tasks).toHaveLength(3);
  });

  it("refuses a connection that isn't this client's", async () => {
    await expect(decideReviews({ ...scope, clientId: "c2" }, [{ id: id(), action: "skip" }], "u1")).rejects.toThrow("Connection not found.");
    await expect(listReviews({ ...scope, workspaceId: "ws2" })).rejects.toThrow("Connection not found.");
  });

  it("only offers cards that can still be linked", async () => {
    T().tasks[0].archivedAt = AT;
    expect((await listReviews(scope)).reviews[0].candidates.map((c) => c.taskId)).toEqual(["b"]);
  });
});

describe("pacing", () => {
  it("never runs twice at once, and skips one that isn't live", async () => {
    const c = connect({ syncLockedUntil: new Date(Date.now() + 60_000) });
    expect(await runConnectionSync("conn1")).toEqual({ status: "busy" });
    c.syncLockedUntil = null;
    c.status = "NEEDS_RECONNECT";
    expect(await runConnectionSync("conn1")).toMatchObject({ status: "skipped" });
    expect(T().tasks).toHaveLength(0);
  });

  it("asks only for what changed since the last run, with an overlap", async () => {
    connect({ lastSyncedAt: AT });
    await run();
    expect((h.ctx[0] as FetchContext).since?.toISOString()).toBe("2026-12-01T09:50:00.000Z");
  });

  it.each([
    [true, "from the last item it reached", new Date("2026-12-01T10:00:00.000Z")],
    [false, "from the start again, when items don't come in order", null],
  ])("out of time (oldest first: %s), the next run carries on %s", async (ordered, _w, resume) => {
    const c = connect();
    h.oldestFirst = ordered;
    h.items = [item(), item({ id: "e2", updatedAt: new Date("2026-12-02T10:00:00.000Z"), fields: { title: "Second" } })];
    let clock = 0;
    let seen = 0;
    h.onItem = () => {
      if (++seen === 2) clock = SYNC_BUDGET_MS + 1;
    };
    const r = await runConnectionSync("conn1", { now: () => clock });
    expect(r).toMatchObject({ stats: { partial: true, created: 1 } });
    expect(c.lastSyncedAt).toEqual(resume);
    expect(c.syncLockedUntil).toBeNull();
  });

  it("one bad item doesn't stop the rest, and the next run goes back for it", async () => {
    const c = connect();
    const create = h.db.prisma.task.create;
    h.db.prisma.task.create = async (a) => {
      if (a.data.title === "Bad") throw new Error("nope");
      return create(a);
    };
    h.items = [item({ id: "e0", key: "ABC-0", updatedAt: new Date("2026-11-01T00:00:00.000Z"), fields: { title: "Bad" } }), item()];
    try {
      expect(await run()).toMatchObject({ created: 1, failed: 1, failures: ["ABC-0: nope"] });
    } finally {
      h.db.prisma.task.create = create;
    }
    expect(c.lastSyncedAt).toEqual(new Date("2026-11-01T00:00:00.000Z"));
  });

  it("a refused key stops the schedule and says why; a passing fault doesn't", async () => {
    const c = connect({ lastSyncedAt: AT });
    h.error = new ProviderError("Linear took too long to answer.");
    await expect(runConnectionSync("conn1")).rejects.toThrow();
    expect(c).toMatchObject({ status: "CONNECTED", lastSyncError: "Linear took too long to answer.", lastSyncedAt: AT, syncLockedUntil: null });
    h.error = new ProviderError("Linear refused the key.", true);
    await expect(runConnectionSync("conn1")).rejects.toThrow();
    expect(c).toMatchObject({ status: "NEEDS_RECONNECT", lastSyncError: "Linear refused the key.", syncLockedUntil: null });
  });
});
