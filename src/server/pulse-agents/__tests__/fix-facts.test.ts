import { afterEach, describe, expect, it, vi } from "vitest";
import { buildFixKit } from "@/lib/pulse-fix-kit";
import { emptyFixFacts } from "@/lib/pulse-fix-kit/facts";
import { sqlStatements, supabaseSqlCheck } from "@/server/pulse-checks/supabase-sql";
import { commonSuffix, cookieFlags, languageOf, policyOrigin, repoFactsFrom, resolvePins, txtValue } from "../fix-facts";

const snapshot = (files: Record<string, string>, more: string[] = []) => ({ owner: "acme", repo: "shop", paths: [...Object.keys(files), ...more], files: new Map(Object.entries(files)), truncated: false, accessible: true });

afterEach(() => vi.unstubAllGlobals());

describe("what the kit is written from", () => {
  it("keeps a cookie's name and flags, never its value", () => {
    const c = cookieFlags("sid=abc123; Path=/; Secure; HttpOnly; SameSite=Lax\nplain=xyz");
    expect(c).toEqual([{ name: "sid", secure: true, httpOnly: true, sameSite: "Lax" }, { name: "plain", secure: false, httpOnly: false, sameSite: null }]);
  });
  it("names only addresses that belong in a public policy", () => {
    expect(policyOrigin("https://a.example.com/x?y=1")).toBe("https://a.example.com");
    expect(policyOrigin("wss://a.example.com/s")).toBe("wss://a.example.com");
    for (const u of ["http://127.0.0.1:3000/x", "http://localhost/x", "chrome-extension://abc/x", "http://[::1]/"]) expect(policyOrigin(u), u).toBeNull();
  });
  it("joins the strings of a long TXT record", () => expect(txtValue('"v=spf1 include:a.com " "~all"')).toBe("v=spf1 include:a.com ~all"));
  it("finds the site's name for itself, and does not guess", () => {
    expect(commonSuffix(["Home | Acme", "About | Acme", "Contact | Acme"])).toBe("Acme");
    const same = "Acme - The best thing";
    expect(commonSuffix([same, same, same, "A story - Acme"])).toBe("Acme");
    expect(commonSuffix([same, same, same])).toBeNull();
    expect(commonSuffix(["Home", "About"])).toBeNull();
  });
  it("tells a page's language only when it is clear", () => {
    expect(languageOf("The shop is open and we have all of the things that you need for the home. ".repeat(6))).toBe("en");
    expect(languageOf("ok")).toBeNull();
  });
  it("reads a repository, and leaves out a file that holds a secret", () => {
    const r = repoFactsFrom(snapshot({
      "package.json": '{"scripts":{"test":"vitest"},"dependencies":{"next":"15"}}',
      "Dockerfile": `FROM node:22\nENV GITHUB_TOKEN=ghp_${"a".repeat(36)}\n`, ".github/workflows/ci.yml": "on: push\n",
      "src/app/api/health/route.ts": "export {}",
    }, ["pnpm-lock.yaml", ".env", ".env.example"]), true)!;
    expect(r).toMatchObject({ packageManager: "pnpm", hasLockfile: true, frameworks: ["Next.js"], healthPath: "/api/health", private: true, committedEnvFiles: [".env"] });
    expect(r.files.map((f) => f.path)).not.toContain("Dockerfile");
    expect(r.otherFiles).toContain("Dockerfile");
  });
  it("reads an action's commit, the peeled one for an annotated tag, and leaves a missing one out", async () => {
    const a = "1".repeat(40), b = "2".repeat(40), c = "3".repeat(40);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(url.includes("one") ? `003d${a} refs/tags/v3 peeled:${b}\n003d${c} refs/tags/v30\n0000` : "0000")));
    expect(await resolvePins(["o/one@v3", "o/two@v1", "./local"])).toEqual({ "o/one@v3": b });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await resolvePins(["o/one@v3"])).toEqual({});
  });
});

describe("row-level security for exactly the tables without it", () => {
  const sql = (files: Record<string, string>, unread = 0) => ({ ...snapshot({ "package.json": '{"dependencies":{"@supabase/supabase-js":"2"}}' }, Object.keys(files)), sql: { files: new Map(Object.entries(files)), unread } });
  const M1 = `create table public.orders (id uuid primary key, user_id uuid, total int);
create table "Order" (id int);
create table done (id int); alter table done enable row level security; create policy p on done for select using (id = 1);
create table gone (id int); drop table gone;`;
  const kitFor = (s: ReturnType<typeof sql>, status = "FAIL") => buildFixKit({ projectName: "x", techStack: [], inputGithubRepo: "acme/shop", now: new Date("2026-12-23T12:00:00Z"),
    checks: [{ checkKey: "web_supabase_rls_migrations", status }], facts: { ...emptyFixFacts(), repo: repoFactsFrom(s, true) } }).fixes;

  it("closes the finding when the migration is added, and touches no other table", () => {
    const files = { "supabase/migrations/20260101000000_init.sql": M1 };
    const before = supabaseSqlCheck({ files: new Map(Object.entries(files)), unread: 0, usedByApp: new Set() });
    expect(before.status).toBe("FAIL");
    const [fix] = kitFor(sql(files));
    const file = fix!.files[0]!;
    expect(file.path).toBe("supabase/migrations/20261223120000_enable_row_level_security.sql");
    expect(sqlStatements(file.content)).toEqual(['alter table public."orders" enable row level security', 'alter table public."Order" enable row level security']);
    expect(file.content).toContain("--   using ((select auth.uid()) = user_id)");
    expect(fix!.caution).toMatch(/goes blank/);
    expect(fix!.confidence).toBe("check first");
    expect(supabaseSqlCheck({ files: new Map([...Object.entries(files), [file.path, file.content]]), unread: 0, usedByApp: new Set() }).status).toBe("PASS");
  });
  it("runs after a newer migration", () => expect(kitFor(sql({ "supabase/migrations/20270101000000_later.sql": M1 }))[0]!.files[0]!.path).toContain("/20270101000001_"));
  it("offers nothing when the check passes, when some SQL was not read, or when code picks the tables", () => {
    expect(kitFor(sql({ "supabase/migrations/1.sql": M1 }), "PASS")).toEqual([]);
    expect(kitFor(sql({ "supabase/migrations/1.sql": M1 }, 2))).toEqual([]);
    expect(kitFor(sql({ "supabase/migrations/1.sql": `${M1}\ndo $$ begin execute format('alter table %I enable row level security', 't'); end $$;` }))).toEqual([]);
  });
});
