/**
 * The Jira mirror's write path (CLAUDE.md §193), against an in-memory fake database and a fake
 * Jira: a new issue becomes a linked task, a Jira change is taken, a Foundry-only change is kept,
 * a clash goes to Jira with a comment saying what was lost, and a running sync is never doubled.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  connection: null as Row | null,
  links: [] as Row[],
  tasks: [] as Row[],
  comments: [] as Row[],
  issues: [] as Array<{ id: string; key: string; fields: Record<string, unknown> }>,
  jql: [] as string[],
  n: 0,
}));

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (k === "OR") return true; // the claim's lock window; the tests control it through `syncLockedUntil`
    if (v && typeof v === "object" && !(v instanceof Date)) return true;
    return row[k] === v;
  });
}

vi.mock("@/lib/prisma", () => {
  const client = {
    integrationConnection: {
      updateMany: async ({ data }: { data: Row }) => {
        const c = db.connection;
        if (!c || c.status !== "CONNECTED") return { count: 0 };
        const locked = c.syncLockedUntil instanceof Date && c.syncLockedUntil > new Date();
        if (locked && data.syncLockedUntil) return { count: 0 };
        Object.assign(c, data);
        return { count: 1 };
      },
      findUnique: async () => db.connection,
      findUniqueOrThrow: async () => db.connection,
      update: async ({ data }: { data: Row }) => Object.assign(db.connection as Row, data),
    },
    integrationLink: {
      findFirst: async ({ where }: { where: Row }) => db.links.find((l) => matches(l, where)) ?? null,
      create: async ({ data }: { data: Row }) => {
        const row = { id: `link${++db.n}`, ...data };
        db.links.push(row);
        return row;
      },
      update: async ({ where, data }: { where: Row; data: Row }) => Object.assign(db.links.find((l) => l.id === where.id) as Row, data),
    },
    task: {
      findFirst: async ({ where }: { where: Row }) => db.tasks.find((t) => matches(t, where)) ?? null,
      create: async ({ data }: { data: Row }) => {
        const row = { id: `task${++db.n}`, parentId: null, startedAt: null, completedAt: null, ...data };
        db.tasks.push(row);
        return { id: row.id };
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const hits = db.tasks.filter((t) => t.id === where.id && (where.parentId === undefined || t.parentId === where.parentId));
        hits.forEach((t) => Object.assign(t, data));
        return { count: hits.length };
      },
      aggregate: async () => ({ _max: { orderKey: 10 } }),
    },
    taskComment: {
      create: async ({ data }: { data: Row }) => {
        db.comments.push(data);
        return data;
      },
    },
  };
  return { prisma: { ...client, $transaction: async (fn: (tx: typeof client) => unknown) => fn(client) } };
});

vi.mock("@/server/integrations/jira/api", () => ({
  JiraApi: class {
    async searchIssues(jql: string) {
      db.jql.push(jql);
      return { issues: db.issues, nextPageToken: null };
    }
  },
  jqlString: (s: string) => `"${s}"`,
}));

import { runJiraSync } from "@/server/integrations/jira/sync";

const issue = (over: Record<string, unknown> = {}) => ({
  id: "10001",
  key: "ABC-1",
  fields: {
    summary: "Checkout button",
    status: { name: "To Do", statusCategory: { key: "new" } },
    priority: { name: "Medium" },
    duedate: null,
    updated: "2026-12-01T10:00:00.000+0000",
    issuetype: { name: "Task", subtask: false },
    ...over,
  },
});

beforeEach(() => {
  db.connection = {
    id: "conn1",
    provider: "JIRA",
    status: "CONNECTED",
    workspaceId: "ws1",
    clientId: "client1",
    createdById: "admin1",
    siteId: "cloud1",
    scopeKey: "ABC",
    config: null,
    lastSyncedAt: null,
    syncLockedUntil: null,
  };
  db.links = [];
  db.tasks = [];
  db.comments = [];
  db.issues = [issue()];
  db.jql = [];
  db.n = 0;
});

describe("runJiraSync", () => {
  it("creates a linked task for a new issue, then leaves it alone when nothing changed", async () => {
    const first = await runJiraSync("conn1");
    expect(first).toMatchObject({ status: "synced", stats: { created: 1, updated: 0 } });
    expect(db.tasks).toHaveLength(1);
    expect(db.tasks[0]).toMatchObject({ title: "Checkout button", status: "TODO", clientId: "client1", externalRef: "jira:ABC-1", orderKey: 11 });
    expect(db.links[0]).toMatchObject({ connectionId: "conn1", externalId: "10001", localId: db.tasks[0].id });
    expect(db.jql[0]).toBe('project = "ABC" ORDER BY updated ASC');

    const second = await runJiraSync("conn1");
    expect(second).toMatchObject({ stats: { created: 0, updated: 0 } });
    expect(db.tasks).toHaveLength(1);
    // Only what changed since the last run, by a relative date (timezone-proof).
    expect(db.jql[1]).toMatch(/^project = "ABC" AND updated >= -\d+m ORDER BY updated ASC$/);
  });

  it("takes a change made only in Jira", async () => {
    await runJiraSync("conn1");
    db.issues = [issue({ status: { name: "Done", statusCategory: { key: "done" } } })];
    const r = await runJiraSync("conn1");
    expect(r).toMatchObject({ stats: { updated: 1, overwritten: 0 } });
    expect(db.tasks[0].status).toBe("DONE");
    expect(db.tasks[0].completedAt).toBeInstanceOf(Date);
    expect(db.comments).toHaveLength(0);
  });

  it("keeps a change made only in Foundry, counted as waiting to go back", async () => {
    await runJiraSync("conn1");
    db.tasks[0].title = "Our better title";
    const r = await runJiraSync("conn1");
    expect(db.tasks[0].title).toBe("Our better title");
    expect(r).toMatchObject({ stats: { waitingToPush: 1, updated: 0 } });
  });

  it("on a clash, Jira wins and a comment records what Foundry lost", async () => {
    await runJiraSync("conn1");
    db.tasks[0].title = "Our title";
    db.issues = [issue({ summary: "Their title" })];
    const r = await runJiraSync("conn1");
    expect(db.tasks[0].title).toBe("Their title");
    expect(r).toMatchObject({ stats: { overwritten: 1 } });
    expect(db.comments).toHaveLength(1);
    expect(String(db.comments[0].body)).toContain("Foundry had Our title, now Their title");
  });

  it("recreates the task if it was deleted in Foundry, reusing the link", async () => {
    await runJiraSync("conn1");
    db.tasks = [];
    await runJiraSync("conn1");
    expect(db.tasks).toHaveLength(1);
    expect(db.links).toHaveLength(1);
    expect(db.links[0].localId).toBe(db.tasks[0].id);
  });

  it("never runs twice at once", async () => {
    (db.connection as Row).syncLockedUntil = new Date(Date.now() + 60_000);
    expect(await runJiraSync("conn1")).toEqual({ status: "busy" });
    expect(db.tasks).toHaveLength(0);
  });

  it("skips a connection that isn't live", async () => {
    (db.connection as Row).status = "NEEDS_RECONNECT";
    expect(await runJiraSync("conn1")).toMatchObject({ status: "skipped" });
  });

  it("hangs a Jira sub-task under its parent's task", async () => {
    db.issues = [
      issue(),
      { id: "10002", key: "ABC-2", fields: { ...issue().fields, summary: "Sub", parent: { id: "10001" }, issuetype: { name: "Sub-task", subtask: true } } },
    ];
    await runJiraSync("conn1");
    const parent = db.tasks.find((t) => t.title === "Checkout button");
    const child = db.tasks.find((t) => t.title === "Sub");
    expect(child?.parentId).toBe(parent?.id);
  });

  it("⚠️ a failed issue is tried again next run: the cursor stops before it (§430)", async () => {
    const last = new Date("2026-12-01T00:00:00.000Z");
    (db.connection as Row).lastSyncedAt = last;
    // A good issue changed after the bad one: the run reaches it, but must not resume past the bad one.
    db.issues = [
      { id: "bad", key: "ABC-0", fields: { ...issue().fields, summary: undefined as unknown as string, status: null, updated: "2026-12-01T09:00:00.000+0000" } },
      issue({ updated: "2026-12-01T11:00:00.000+0000" }),
    ];
    // Make the first issue throw inside the sync.
    const orig = db.issues[0].fields;
    Object.defineProperty(orig, "issuetype", { get() { throw new Error("boom"); } });
    const r = await runJiraSync("conn1");
    expect(r).toMatchObject({ status: "synced", stats: { failed: 1 } });
    expect((db.connection as Row).lastSyncedAt).toEqual(new Date("2026-12-01T09:00:00.000Z"));
  });

  it("a failed issue with no date keeps the cursor where it was (§430)", async () => {
    const last = new Date("2026-12-01T00:00:00.000Z");
    (db.connection as Row).lastSyncedAt = last;
    db.issues = [{ id: "bad", key: "ABC-0", fields: null as unknown as Record<string, unknown> }, issue()];
    await runJiraSync("conn1");
    expect((db.connection as Row).lastSyncedAt).toEqual(last);
  });

  it("one bad issue doesn't stop the rest", async () => {
    db.issues = [{ id: "bad", key: "ABC-0", fields: null as unknown as Record<string, unknown> }, issue()];
    const r = await runJiraSync("conn1");
    expect(r).toMatchObject({ status: "synced" });
    expect(db.tasks.some((t) => t.title === "Checkout button")).toBe(true);
  });
});
