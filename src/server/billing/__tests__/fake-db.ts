/**
 * A small in-memory stand-in for the Prisma delegates billing uses (§421 tests). Enough of
 * `where` for these modules: equality, not, in, gte/lte/gt (dates or numbers); `data` with
 * `{ increment }` or `{ decrement }`; updateMany (§422); and delete.
 * Not a general Prisma fake: add operators here when a test needs one.
 */

type Row = Record<string, unknown> & { id: string };

function matches(row: Row, where: Record<string, unknown> | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, cond]) => {
    const v = row[k];
    if (cond !== null && typeof cond === "object" && !(cond instanceof Date) && !Array.isArray(cond)) {
      const c = cond as Record<string, unknown>;
      if ("not" in c && (c.not === null ? v === null || v === undefined : v === c.not)) return false;
      if ("in" in c && !(c.in as unknown[]).includes(v)) return false;
      if ("gte" in c && !(v instanceof Date && v >= (c.gte as Date))) return false;
      if ("lte" in c && !(v instanceof Date && v <= (c.lte as Date))) return false;
      if ("gt" in c && !((v instanceof Date || typeof v === "number") && (v as number | Date) > (c.gt as number | Date))) return false;
      return true;
    }
    return (v ?? null) === (cond ?? null);
  });
}

function apply(row: Row, data: Record<string, unknown>) {
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === "object" && "increment" in (v as object)) row[k] = Number(row[k] ?? 0) + Number((v as { increment: number }).increment);
    else if (v && typeof v === "object" && "decrement" in (v as object)) row[k] = Number(row[k] ?? 0) - Number((v as { decrement: number }).decrement);
    else row[k] = v;
  }
}

export function makeTable(prefix: string, defaults: Record<string, unknown> = {}) {
  const rows: Row[] = [];
  let n = 0;
  return {
    rows,
    findUnique: async ({ where }: { where: Record<string, unknown> }) => rows.find((r) => matches(r, where)) ?? null,
    findFirst: async ({ where }: { where?: Record<string, unknown> } = {}) => rows.find((r) => matches(r, where)) ?? null,
    findMany: async ({ where }: { where?: Record<string, unknown> } = {}) => rows.filter((r) => matches(r, where)),
    count: async ({ where }: { where?: Record<string, unknown> } = {}) => rows.filter((r) => matches(r, where)).length,
    create: async ({ data }: { data: Record<string, unknown> }) => {
      const row = { id: `${prefix}${++n}`, createdAt: new Date(), ...defaults, ...data } as Row;
      rows.push(row);
      return row;
    },
    update: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const row = rows.find((r) => matches(r, where));
      if (!row) throw new Error(`${prefix}: no row to update`);
      apply(row, data);
      return row;
    },
    updateMany: async ({ where, data }: { where?: Record<string, unknown>; data: Record<string, unknown> }) => {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => apply(r, data));
      return { count: hit.length };
    },
    delete: async ({ where }: { where: Record<string, unknown> }) => {
      const i = rows.findIndex((r) => matches(r, where));
      if (i < 0) throw new Error(`${prefix}: no row to delete`);
      return rows.splice(i, 1)[0];
    },
    reset() {
      rows.length = 0;
      n = 0;
    },
  };
}
