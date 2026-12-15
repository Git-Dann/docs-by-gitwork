/**
 * The Staff pages left /app/codeclear (CLAUDE.md §87). Old links — notifications, Slack,
 * bookmarks, the iOS app — must still land on the same view, query string included, and
 * nothing in the app may keep linking to the old prefix.
 */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { withSearch } from "../legacy-redirect";

const ROOT = join(__dirname, "..", "..", "..");
const APP = join(ROOT, "src", "app", "(app)", "app");

describe("withSearch", () => {
  it("keeps every query param, repeated ones included", () => {
    expect(withSearch("/app/staff/developers", { status: "RECHECK_DUE" })).toBe("/app/staff/developers?status=RECHECK_DUE");
    expect(withSearch("/app/staff/developers", { stack: ["ios", "web"], q: "a b" })).toBe(
      "/app/staff/developers?stack=ios&stack=web&q=a+b",
    );
  });

  it("joins onto a target that already has a query", () => {
    expect(withSearch("/app/staff?view=archived", { q: "x" })).toBe("/app/staff?view=archived&q=x");
  });

  it("adds nothing when there is nothing to add", () => {
    expect(withSearch("/app/staff/hiring", {})).toBe("/app/staff/hiring");
    expect(withSearch("/app/staff/hiring", undefined)).toBe("/app/staff/hiring");
    expect(withSearch("/app/staff/hiring", { a: undefined })).toBe("/app/staff/hiring");
  });
});

/** Every page.tsx under a directory, as /app/... route paths. */
function routesUnder(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name === "page.tsx") out.push(p);
    }
  };
  walk(dir);
  return out;
}

// Where each old /app/codeclear path lands, and that it does, is in
// src/__tests__/legacy-app-redirects.test.ts: they are next.config.ts redirects since §371.
describe("the one /app/codeclear page left is a redirect stub, and only that", () => {
  const stubs = routesUnder(join(APP, "codeclear"));

  it("is Archived alone: its target carries its own query, which a config redirect can't append to", () => {
    expect(stubs.map((s) => relative(APP, s))).toEqual(["codeclear/archived/page.tsx"]);
  });

  it.each(stubs.map((s) => [relative(APP, s)]))("%s redirects and keeps the query string", (rel) => {
    const src = readFileSync(join(APP, rel), "utf8");
    expect(src).toMatch(/redirect\(withSearch\(/);
    expect(src).toMatch(/await searchParams/);
    // A stub renders nothing of its own: no shell, no component.
    expect(src).not.toMatch(/AppShell|from "@\/components\//);
  });

  it("the new pages exist", () => {
    for (const path of [
      "staff/hiring/pipeline",
      "staff/hiring/candidates/[id]",
      "staff/hiring/devsignal",
      "staff/hiring/devsignal/challenges",
      "staff/hiring/devsignal/model",
      "staff/hiring/devsignal/notice",
      "staff/hiring/devsignal/[assessmentId]",
      "staff/developers",
    ]) {
      expect(existsSync(join(APP, path, "page.tsx")), path).toBe(true);
    }
  });
});

describe("nothing links to the old prefix", () => {
  it("no /app/codeclear path in src outside the stubs and the code that maps them", () => {
    // These name the old prefix on purpose: the stubs themselves, the redirect map, the
    // permission gates that must still cover the stubs, the demo's link reroute, and tests.
    const allowed = [
      /^src\/app\/\(app\)\/app\/codeclear\//,
      /^src\/lib\/legacy-redirect\.ts$/,
      /^src\/server\/auth\/module-gate\.ts$/,
      /^src\/lib\/workspace-modules\.ts$/,
      /^src\/lib\/demo\/use-demo-nav\.ts$/,
      /^src\/components\/app-shell\.tsx$/,
      /^src\/app\/\(app\)\/app\/staff\/hiring\/candidates\/\[id\]\/opengraph-image\.tsx$/,
      /__tests__\//,
    ];
    const offenders: string[] = [];
    const walk = (d: string) => {
      for (const name of readdirSync(d)) {
        const p = join(d, name);
        if (statSync(p).isDirectory()) {
          if (name === "node_modules" || name === "__tests__") continue;
          walk(p);
        } else if (/\.tsx?$/.test(name)) {
          const rel = relative(ROOT, p);
          if (allowed.some((re) => re.test(rel))) continue;
          if (/\/app\/codeclear(?![\w-])/.test(readFileSync(p, "utf8"))) offenders.push(rel);
        }
      }
    };
    walk(join(ROOT, "src"));
    expect(offenders).toEqual([]);
  }, 30_000);
});
