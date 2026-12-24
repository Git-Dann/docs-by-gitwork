import { describe, expect, it } from "vitest";
import { readSqlExtras, supabaseExtrasChecks } from "../supabase-functions";

const files = (...sql: string[]) => new Map(sql.map((s, i) => [`supabase/migrations/${i}.sql`, s]));
const check = (key: string, sql: string | string[], unread = 0) => supabaseExtrasChecks(files(...[sql].flat()), unread).find((c) => c.checkKey === key);
const fns = (sql: string | string[], unread = 0) => check("supabase_public_functions", sql, unread);
const make = (body: string, more = "", sig = "wipe(target uuid)") => `create or replace function ${sig} returns void language plpgsql security definer ${more} as $$ begin ${body} end; $$;`;
const DELETES = make("delete from public.orders where id = target;");

describe("database functions a stranger can call", () => {
  it("fails one that changes data with the owner's rights and never asks who is calling", () => {
    const r = fns(DELETES)!;
    expect(r.status).toBe("FAIL");
    expect(r.detail).toContain("`wipe`");
    expect(r.evidence).toContain("supabase/migrations/0.sql");
    expect(fns(make("execute format('drop table %I', target);"))!.status).toBe("FAIL");
    expect(fns(make("perform net.http_post(url := 'https://a.example');"))!.status).toBe("FAIL");
  });

  it("follows a check, and a change, into another function", () => {
    const admin = "create function is_admin() returns boolean language sql as $$ select (auth.jwt() ->> 'role') = 'admin' $$;";
    expect(fns(admin + make("if not is_admin() then raise exception 'no'; end if; delete from orders where id = target;"))!.status).toBe("PASS");
    expect(fns(DELETES + make("perform wipe(target);", "", "tidy(target uuid)"))!.detail).toContain("`tidy`");
  });

  it("accepts every way of asking who is calling, and a secret the caller must hold", () => {
    for (const ask of ["auth.uid()", "auth.role()", "current_setting('request.jwt.claims')"]) expect(fns(make(`if ${ask} is null then return; end if; delete from orders;`))!.status).toBe("PASS");
    expect(fns(make("update invites set used = true where token = invite_token;", "", "accept(invite_token text)"))!.status).toBe("PASS");
  });

  it("only warns about a form, a counter or a read, which are often meant to be public", () => {
    for (const body of ["insert into messages (body) values ('x');", "update posts set views = views + 1 where id = target;", "return query select * from profiles;", "insert into a values (1) on conflict (id) do update set b = 2;"]) expect(fns(make(body))!.status).toBe("WARN");
  });

  it("says nothing about trigger functions or ones that run as the caller", () => {
    expect(fns("create function f() returns trigger language plpgsql security definer as $$ begin delete from a; return new; end; $$;")).toBeUndefined();
    expect(fns("create function f() returns void language sql as $$ delete from a $$;")).toBeUndefined();
    expect(fns([DELETES, "alter function wipe(uuid) security invoker;"])).toBeUndefined();
    expect(fns(DELETES.replace("wipe(", "private.wipe("))).toBeUndefined();
  });

  it("replays who may call it the way Postgres does", () => {
    // `anon` still has what everyone has.
    expect(fns([DELETES, "revoke execute on function wipe(uuid) from anon;"])!.status).toBe("FAIL");
    // Older projects also granted `anon` by name, so this one is a question.
    expect(fns([DELETES, "revoke all on function public.wipe(uuid) from public;"])!.status).toBe("WARN");
    expect(fns([DELETES, "revoke execute on function wipe(uuid) from public, anon;"])!.status).toBe("PASS");
    expect(fns([DELETES, "revoke execute on all functions in schema public from public, anon;"])!.status).toBe("PASS");
    expect(fns([DELETES, "revoke execute on function wipe(uuid) from public, anon;", "grant execute on function wipe(uuid) to anon;"])!.status).toBe("WARN");
    // Replacing keeps the rights; dropping does not.
    expect(fns([DELETES, "revoke execute on function wipe(uuid) from public, anon;", DELETES])!.status).toBe("PASS");
    expect(fns([DELETES, "revoke execute on function wipe(uuid) from public, anon;", "drop function wipe(uuid);", DELETES])!.status).toBe("FAIL");
    expect(fns([DELETES, "drop function if exists wipe(uuid);"])).toBeUndefined();
  });

  it("knows a schema-limited default revoke leaves the grant to everyone in place", () => {
    expect(fns(["alter default privileges in schema public revoke execute on functions from public, anon;", DELETES])!.status).toBe("FAIL");
    expect(fns(["alter default privileges in schema public revoke execute on functions from anon; alter default privileges revoke execute on functions from public;", DELETES])!.status).toBe("PASS");
  });

  it("keeps overloads apart", () => {
    const two = [DELETES, make("delete from orders;", "", "wipe(a uuid, b int)"), "revoke execute on function wipe(uuid, int) from public, anon;"];
    expect(readSqlExtras(files(...two)).functions.map((f) => [f.args, f.everyone])).toEqual([[1, true], [2, false]]);
  });

  it("does not guess when SQL was not read, or rights are set as it runs", () => {
    expect(fns(DELETES, 2)).toMatchObject({ status: "INCONCLUSIVE" });
    expect(fns([DELETES, "do $$ declare f text; begin for f in select 1 loop execute format('revoke execute on function %s from public, anon', f); end loop; end $$;"])!.status).toBe("INCONCLUSIVE");
    expect(fns(make("if auth.uid() is null then return; end if;"), 1)!.status).toBe("INCONCLUSIVE");
  });
});

describe("the search path", () => {
  const path = (sql: string[]) => check("supabase_function_search_path", sql)!.status;
  it("wants it set, in the function or afterwards", () => {
    expect(path([DELETES])).toBe("WARN");
    expect(path([make("delete from public.a;", "set search_path = ''")])).toBe("PASS");
    expect(path([DELETES, "alter function wipe(uuid) set search_path = '';"])).toBe("PASS");
  });
});

describe("public buckets", () => {
  const BUCKET = "insert into storage.buckets (id, name, public) values ('avatars', 'avatars', true), ('private', 'private', false);";
  const rule = (using: string, name = "read") => `create policy "${name}" on storage.objects for select to public using (${using});`;
  const at = (sql: string[], unread = 0) => check("supabase_bucket_listing", sql, unread);
  it("warns only when the rule covers the whole bucket", () => {
    expect(at([BUCKET, rule("bucket_id = 'avatars'")])!.evidence).toBe('avatars: "read"');
    expect(at([BUCKET, rule("true")])!.status).toBe("WARN");
    expect(at([BUCKET, rule("bucket_id = 'avatars' and owner = auth.uid()")])!.status).toBe("PASS");
    expect(at([BUCKET, rule("bucket_id = 'private'")])!.status).toBe("PASS");
  });
  it("follows later changes, and says when it did not see them all", () => {
    expect(at([BUCKET, rule("true"), 'drop policy "read" on storage.objects;'])!.status).toBe("PASS");
    expect(at([BUCKET, rule("true"), "update storage.buckets set public = false where id = 'avatars';"])).toBeUndefined();
    expect(at([BUCKET, rule("true")], 3)!.status).toBe("INCONCLUSIVE");
  });
});

it("stays quick on hostile SQL", () => {
  const start = Date.now();
  supabaseExtrasChecks(files("create function f(".repeat(3000), "update a set ".repeat(20_000), `create function g() returns void security definer language sql as $$ ${"update a set b = ".repeat(20_000)} $$;`), 0);
  expect(Date.now() - start).toBeLessThan(3000);
});
