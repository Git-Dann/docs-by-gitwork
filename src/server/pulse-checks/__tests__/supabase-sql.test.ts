import { describe, expect, it } from "vitest";
import { readSqlAccess, settleFromMigrations, sqlStatements, supabaseSqlCheck } from "../supabase-sql";
import { supabaseSqlPaths } from "../native-repo";
import { NO_ROWS } from "../vibe-security";
import type { PulseScanCheckInput } from "@/types/pulse";

const files = (...sql: string[]) => new Map(sql.map((s, i) => [`supabase/migrations/${String(i).padStart(3, "0")}.sql`, s]));
const check = (sql: string | Map<string, string>, more: { unread?: number; usedByApp?: string[] } = {}) =>
  supabaseSqlCheck({ files: typeof sql === "string" ? files(sql) : sql, unread: more.unread ?? 0, usedByApp: new Set(more.usedByApp) });
const ORDERS = "create table public.orders (id uuid primary key, user_id uuid, email text);\nalter table public.orders enable row level security;\n";
const OWN = 'create policy "own" on public.orders for select to authenticated using ((select auth.uid()) = user_id);';

describe("supabase tables, one at a time", () => {
  it("names the one table that was forgotten, even when every other table is protected", () => {
    const r = check(`${ORDERS}${OWN}\ncreate table invoices (id int, total numeric(10,2), check (total > 0));`);
    expect(r.status).toBe("FAIL");
    expect(r.detail).toMatch(/^invoices is created without row-level security, while 1 other table has it/);
    expect(r.evidence).toContain("supabase/migrations/000.sql");
  });

  it("passes when every table has rules, and counts them", () => {
    const r = check(`${ORDERS}${OWN}`);
    expect(r.status).toBe("PASS");
    expect(r.detail).toContain("the one table");
  });

  it("replays migrations in order: enabled later, dropped, renamed, moved out of the API, switched off again", () => {
    expect(check(files("create table a (id int);", "alter table a enable row level security;")).status).toBe("PASS");
    expect(check(files(`${ORDERS}create table tmp (id int);`, "drop table if exists tmp cascade;")).status).toBe("PASS");
    expect(check(files("create table old (id int); alter table old enable row level security;", 'alter table old rename to "New";')).evidence).toContain("New");
    expect(check(files(`${ORDERS}create table jobs (id int);`, "alter table jobs set schema private;")).status).toBe("PASS");
    expect(check(files(ORDERS, "alter table orders disable row level security;")).status).toBe("FAIL");
  });

  it("is not fooled by a comment, a string or a function body", () => {
    expect(check("create table a (id int);\n-- alter table a enable row level security;\n/* alter table a enable row level security; */").status).toBe("FAIL");
    expect(check("create table a (id int); insert into notes values ('x; alter table a enable row level security;');").status).toBe("FAIL");
    expect(sqlStatements("select 'it''s; fine'; create function f() returns void as $x$ begin; end; $x$ language plpgsql;")).toHaveLength(2);
  });

  it("leaves tables outside the public schema, and tables closed to the public key, alone", () => {
    expect(check(`${ORDERS}create table private.keys (id int);`).status).toBe("PASS");
    expect(check(`${ORDERS}create table jobs (id int); revoke all on table public.jobs from anon, authenticated;`).status).toBe("PASS");
    // Taken from strangers only: anyone can still sign up and read it.
    expect(check("create table jobs (id int); revoke all on jobs from anon;").status).toBe("FAIL");
  });

  it("fails a rule that says yes to everyone, and explains the service-role mix-up", () => {
    const r = check(`${ORDERS}create policy "Service role full access" on orders for all using (true) with check (true);`);
    expect(r.status).toBe("FAIL");
    expect(r.detail).toMatch(/nothing in it says so/);
    expect(check(`${ORDERS}create policy "Service role full access" on orders for all to service_role using (true);`).status).toBe("PASS");
    expect(check(files(`${ORDERS}create policy p on orders using (true);`, `drop policy p on orders; ${OWN}`)).status).toBe("PASS");
  });

  it("allows public reading of public content, and a form anyone may fill in", () => {
    expect(check(`create table posts (id int, title text); alter table posts enable row level security; create policy r on posts for select using (true);
      create policy "send" on posts for insert to anon with check (true);`).status).toBe("PASS");
  });

  it("warns when a private table is readable by all, when a user can edit what the rule trusts, and about owner views", () => {
    expect(check(`${ORDERS}create policy r on orders for select to authenticated using (true);`)).toMatchObject({ status: "WARN", detail: expect.stringMatching(/orders looks private and can be read by every signed-in person/) });
    expect(check(`${ORDERS}create policy r on orders for select using ((auth.jwt() -> 'user_metadata' ->> 'role') = 'admin');`).detail).toMatch(/user_metadata/);
    expect(check(`${ORDERS}${OWN} create view all_orders as select * from orders;`).detail).toMatch(/security_invoker/);
    expect(check(`${ORDERS}${OWN} create view all_orders with (security_invoker = on) as select * from orders;`).status).toBe("PASS");
  });

  it("says it can't tell when RLS is switched on in a loop, or SQL was not read", () => {
    expect(check("create table a (id int); do $$ declare t text; begin for t in select 1 loop execute format('alter table %I enable row level security', t); end loop; end $$;").status).toBe("INCONCLUSIVE");
    expect(check("create table a (id int);", { unread: 2 }).status).toBe("INCONCLUSIVE");
    expect(check("insert into a values (1);").status).toBe("INCONCLUSIVE");
  });

  it("only accuses a database it knows is Supabase's", () => {
    const prisma = new Map([["prisma/migrations/1_init/migration.sql", 'CREATE TABLE "User" ("id" TEXT NOT NULL);']]);
    expect(check(prisma).status).toBe("WARN");
    expect(check(prisma, { usedByApp: ["User"] }).status).toBe("FAIL");
  });

  it("reads policies written inside a DO block", () => {
    const a = readSqlAccess(files(`${ORDERS}do $$ begin create policy own on orders for delete using (true); exception when duplicate_object then null; end $$;`));
    expect(a.tables[0].policies).toMatchObject([{ name: "own", command: "delete", using: "true" }]);
  });

  it("stays quick on a large dump", () => {
    const big = Array.from({ length: 1500 }, (_, i) => `create table t${i} (id int, "a b" text default 'x', c numeric(1,2)); alter table t${i} enable row level security; create policy p${i} on t${i} using (auth.uid() = id);`).join("\n");
    const at = performance.now();
    expect(check(big).status).toBe("PASS");
    expect(performance.now() - at).toBeLessThan(2_000);
  });
});

describe("the live site and the migrations together", () => {
  const live = (evidence: string): PulseScanCheckInput => ({ category: "Security", checkKey: "supabase_rls_enforced", label: "RLS", status: "INCONCLUSIVE", detail: "", evidence }) as PulseScanCheckInput;
  it("settles an empty answer when the migrations protect every table asked for", () => {
    const sql = check(`${ORDERS}${OWN}`);
    expect(settleFromMigrations(live(`Probed 1 · ${NO_ROWS}orders`), sql)?.status).toBe("PASS");
    expect(settleFromMigrations(live(`Probed 2 · ${NO_ROWS}orders, bookings`), sql)).toBeNull();
    expect(settleFromMigrations(live("Probed 1"), sql)).toBeNull();
    expect(settleFromMigrations(live(`${NO_ROWS}orders`), check("create table orders (id int);"))).toBeNull();
  });
});

describe("which SQL is read", () => {
  it("takes migrations at any depth and leaves out seeds, tests and undo scripts", () => {
    expect(supabaseSqlPaths(["prisma/migrations/1_init/migration.sql", "supabase/migrations/1.sql", "supabase/seed.sql", "supabase/tests/a.sql", "db/migrations/1.down.sql", "docs/example.sql"]))
      .toEqual(["prisma/migrations/1_init/migration.sql", "supabase/migrations/1.sql"]);
  });
});
