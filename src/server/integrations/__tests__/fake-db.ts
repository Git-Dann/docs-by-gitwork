/**
 * A small in-memory Prisma for the integration tests: enough of `where` to mean what it says, so
 * a query scoped to the wrong client really does come back empty.
 */

import { Prisma } from "@prisma/client";

export type Row = Record<string, unknown>;

function matches(row: Row, where: Row = {}, tables: Tables): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (v === undefined) return true;
    if (k === "OR") return (v as Row[]).some((w) => matches(row, w, tables));
    if (k === "connection") {
      const c = tables.connections.find((x) => x.id === row.connectionId);
      return c !== undefined && matches(c, v as Row, tables);
    }
    if (k === "client") return true;
    const got = row[k] ?? null;
    if (v && typeof v === "object" && !(v instanceof Date)) {
      const c = v as { in?: unknown[]; not?: unknown; lt?: Date; gte?: Date };
      if (c.in && !c.in.includes(got)) return false;
      if ("not" in c && got === (c.not ?? null)) return false;
      if (c.lt && !(got instanceof Date && got < c.lt)) return false;
      if (c.gte && !(got instanceof Date && got >= c.gte)) return false;
      return true;
    }
    return got === v;
  });
}

export interface Tables {
  connections: Row[];
  links: Row[];
  reviews: Row[];
  tasks: Row[];
  comments: Row[];
  releases: Row[];
  audit: Row[];
  nudges: Row[];
  members: Row[];
}

/** A write as Postgres keeps it: JSON null is null, and a card's updatedAt always moves on. */
let clock = Date.parse("2026-12-02T00:00:00.000Z");
function written(name: string, data: Row): Row {
  const list = (v: unknown) => (v as { set?: Row[]; connect?: Row[] }).set ?? (v as { connect?: Row[] }).connect ?? v;
  const out = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v === Prisma.DbNull ? null : k === "assignees" ? list(v) : v]));
  // Except that a list in a table of its own doesn't count as the card changing.
  if (name === "tasks" && Object.keys(out).length === 1 && "assignees" in out) return out;
  return name === "tasks" ? { ...out, updatedAt: new Date((clock += 1000)) } : out;
}

export function fakeDb() {
  const tables: Tables = { connections: [], links: [], reviews: [], tasks: [], comments: [], releases: [], audit: [], nudges: [], members: [] };
  let n = 0;
  const table = (name: keyof Tables, defaults: () => Row = () => ({})) => {
    const rows = () => tables[name];
    /** What a read hands back: a snapshot, so a later write doesn't change it underneath. */
    const seen = (r: Row | undefined): Row | null => (r ? { ...r, ...(name === "links" ? { connection: tables.connections.find((c) => c.id === r.connectionId) } : {}) } : null);
    const find = (where?: Row) => rows().filter((r) => matches(r, where, tables));
    return {
      findFirst: async ({ where }: { where?: Row } = {}) => seen(find(where)[0]),
      findFirstOrThrow: async ({ where }: { where: Row }) => {
        const r = find(where)[0];
        if (!r) throw new Error(`no ${name} row`);
        return seen(r)!;
      },
      findUnique: async ({ where }: { where: Row }) => seen(find(where)[0]),
      findUniqueOrThrow: async ({ where }: { where: Row }) => {
        const r = find(where)[0];
        if (!r) throw new Error(`no ${name} row`);
        return seen(r)!;
      },
      findMany: async ({ where, skip = 0, take }: { where?: Row; skip?: number; take?: number } = {}) => find(where).slice(skip, take === undefined ? undefined : skip + take).map((r) => seen(r)!),
      count: async ({ where }: { where?: Row } = {}) => find(where).length,
      create: async ({ data }: { data: Row }) => {
        const row = { id: `${name}-${++n}`, createdAt: new Date(), ...defaults(), ...written(name, data) };
        rows().push(row);
        return row;
      },
      update: async ({ where, data }: { where: Row; data: Row }) => {
        const r = find(where)[0];
        if (!r) throw new Error(`no ${name} row to update`);
        return Object.assign(r, written(name, data));
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const hit = find(where);
        hit.forEach((r) => Object.assign(r, written(name, data)));
        return { count: hit.length };
      },
      deleteMany: async ({ where }: { where: Row }) => {
        const hit = new Set(find(where));
        tables[name] = rows().filter((r) => !hit.has(r));
        return { count: hit.size };
      },
      groupBy: async ({ where }: { where?: Row }) => {
        const by = new Map<unknown, number>();
        for (const r of find(where)) by.set(r.connectionId, (by.get(r.connectionId) ?? 0) + 1);
        return [...by].map(([connectionId, c]) => ({ connectionId, _count: { _all: c } }));
      },
      aggregate: async ({ where }: { where?: Row }) => ({ _max: { orderKey: Math.max(0, ...find(where).map((r) => Number(r.orderKey ?? 0))) } }),
    };
  };
  const client = {
    integrationConnection: table("connections", () => ({ status: "PENDING", credentials: null, pendingSites: null, scopeKey: null, siteId: null, siteUrl: null, siteName: null, sendChanges: false, lastSyncedAt: null, syncLockedUntil: null, config: null })),
    integrationLink: table("links", () => ({ holds: null, localSeenAt: null, stuck: false, externalUpdatedAt: null })),
    integrationReview: table("reviews", () => ({ status: "PENDING" })),
    task: table("tasks", () => ({ parentId: null, archivedAt: null, startedAt: null, completedAt: null, metadata: null, releaseId: null, itemType: null, productCardId: null, description: null, dueDate: null, assigneeId: null, assignees: [] })),
    clientRelease: table("releases", () => ({ version: "", name: null, startDate: null, endDate: null, orderKey: 0, changelogVersion: null, client: { releasesUseChangelog: false } })),
    taskComment: table("comments"),
    integrationNudge: { ...table("nudges"), createMany: async ({ data }: { data: Row[] }) => void data.forEach((d) => tables.nudges.push({ id: `nudges-${++n}`, createdAt: new Date(), ...d })) },
    workspace: { findUniqueOrThrow: async () => ({ id: "ws1", name: "Gitwork" }) },
    workspaceMember: table("members"),
    candidate: { findMany: async () => tables.members.flatMap((m) => (m.github ? [{ githubHandle: m.github, member: { userId: (m.user as Row).id } }] : [])) },
    /** The engine's raw writes: a lock, which one thread doesn't need, and forgetPeople. */
    $executeRaw: async (sql: TemplateStringsArray, ...given: unknown[]) => {
      if (sql.join("").includes("- 'assignee'")) {
        for (const l of tables.links.filter((x) => x.connectionId === given[0])) for (const k of ["base", "holds"]) if (l[k]) l[k] = Object.fromEntries(Object.entries(l[k] as Row).filter(([f]) => f !== "assignee"));
      }
      return 1;
    },
    /** The engine's one raw read: links whose card has moved on since they last looked. */
    $queryRaw: async (_sql: TemplateStringsArray, connectionId: string, retry: boolean) =>
      tables.links.flatMap((l) => {
        const t = tables.tasks.find((x) => x.id === l.localId);
        const due = l.connectionId === connectionId && l.entityType === "TASK" && t && (!l.localSeenAt || (t.updatedAt as Date) > (l.localSeenAt as Date) || (retry && l.stuck));
        return due ? [{ id: l.id }] : [];
      }),
  };
  /** Rolls back on a throw, as the real one does. */
  const prisma = {
    ...client,
    $transaction: async (fn: (tx: typeof client) => Promise<unknown>) => {
      const before = Object.fromEntries(Object.entries(tables).map(([k, rows]) => [k, (rows as Row[]).map((r) => ({ r, copy: { ...r } }))]));
      try {
        return await fn(client);
      } catch (err) {
        for (const [k, rows] of Object.entries(before)) {
          tables[k as keyof Tables] = rows.map(({ r, copy }) => {
            for (const key of Object.keys(r)) delete r[key];
            return Object.assign(r, copy);
          });
        }
        throw err;
      }
    },
  };
  const reset = () => {
    for (const k of Object.keys(tables) as (keyof Tables)[]) tables[k] = [];
    n = 0;
  };
  return { prisma, tables, reset };
}
