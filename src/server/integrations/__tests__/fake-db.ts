/**
 * A small in-memory Prisma for the integration tests: enough of `where` to mean what it says, so
 * a query scoped to the wrong client really does come back empty.
 */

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
  audit: Row[];
}

export function fakeDb() {
  const tables: Tables = { connections: [], links: [], reviews: [], tasks: [], comments: [], audit: [] };
  let n = 0;
  const table = (name: keyof Tables, defaults: () => Row = () => ({})) => {
    const rows = () => tables[name];
    const find = (where?: Row) => rows().filter((r) => matches(r, where, tables));
    return {
      findFirst: async ({ where }: { where?: Row } = {}) => find(where)[0] ?? null,
      findUnique: async ({ where }: { where: Row }) => find(where)[0] ?? null,
      findUniqueOrThrow: async ({ where }: { where: Row }) => {
        const r = find(where)[0];
        if (!r) throw new Error(`no ${name} row`);
        return r;
      },
      findMany: async ({ where, skip = 0, take }: { where?: Row; skip?: number; take?: number } = {}) => find(where).slice(skip, take === undefined ? undefined : skip + take),
      count: async ({ where }: { where?: Row } = {}) => find(where).length,
      create: async ({ data }: { data: Row }) => {
        const row = { id: `${name}-${++n}`, createdAt: new Date(), ...defaults(), ...data };
        rows().push(row);
        return row;
      },
      update: async ({ where, data }: { where: Row; data: Row }) => {
        const r = find(where)[0];
        if (!r) throw new Error(`no ${name} row to update`);
        return Object.assign(r, data);
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const hit = find(where);
        hit.forEach((r) => Object.assign(r, data));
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
    integrationConnection: table("connections", () => ({ status: "PENDING", credentials: null, pendingSites: null, scopeKey: null, siteId: null, siteUrl: null, siteName: null, lastSyncedAt: null, syncLockedUntil: null, config: null })),
    integrationLink: table("links"),
    integrationReview: table("reviews", () => ({ status: "PENDING" })),
    task: table("tasks", () => ({ parentId: null, archivedAt: null, startedAt: null, completedAt: null, metadata: null, description: null, dueDate: null })),
    taskComment: table("comments"),
    workspace: { findUniqueOrThrow: async () => ({ id: "ws1" }) },
    $executeRaw: async () => 1,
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
