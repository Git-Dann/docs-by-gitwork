/**
 * Old /app addresses keep landing (§371). Most are next.config.ts redirects now, not page stubs:
 * Slack messages, emails, notifications, Needs you items and bookmarks made years ago hold them,
 * and none of those can be edited after the fact. Each must land on its canonical page, in one
 * hop, with its query string, and be gated there exactly as the old path was.
 *
 * Next's own matching is reproduced here for the only shapes the list uses (literal segments and
 * `:param`), including how it merges the query: the request's, then the destination's on top.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import nextConfig from "../../next.config";
import { moduleForPath } from "@/server/auth/module-gate";
import { workspaceModuleForPath } from "@/lib/workspace-modules";
import { DISPATCH_TABS, LEGACY_DISPATCH_SETTINGS, dispatchTabFor } from "@/lib/dispatch/page";
import { legacySupportRedirect } from "@/lib/care-links";

const ROOT = join(__dirname, "..", "..");
const APP = join(ROOT, "src", "app", "(app)", "app");

interface Rule {
  source: string;
  destination: string;
  permanent?: boolean;
}

async function appRules(): Promise<Rule[]> {
  const all = ((await nextConfig.redirects?.()) ?? []) as Rule[];
  return all.filter((r) => r.source === "/app" || r.source.startsWith("/app/"));
}

function sourceRegex(source: string): RegExp {
  const body = source
    .split("/")
    .map((seg) => (seg.startsWith(":") ? "([^/]+)" : seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
    .join("/");
  return new RegExp(`^${body}$`);
}

/** Where Next would send `url` (path + query), or null when no config redirect matches. */
function resolveConfig(rules: Rule[], url: string): string | null {
  const u = new URL(url, "https://foundry.test");
  for (const rule of rules) {
    const m = u.pathname.match(sourceRegex(rule.source));
    if (!m) continue;
    const names = rule.source.split("/").filter((s) => s.startsWith(":")).map((s) => s.slice(1));
    let dest = rule.destination;
    names.forEach((n, i) => (dest = dest.replace(`:${n}`, m[i + 1])));
    const d = new URL(dest, "https://foundry.test");
    const query = new URLSearchParams(u.search);
    for (const [k, v] of d.searchParams) query.set(k, v);
    const qs = query.toString();
    return `${d.pathname}${qs ? `?${qs}` : ""}`;
  }
  return null;
}

/** Every page in the app router, as a regex over /app paths. */
function pageRoutes(): { file: string; re: RegExp }[] {
  const out: { file: string; re: RegExp }[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name === "page.tsx") {
        const segs = relative(APP, dir).split("/").filter((s) => s && !/^\(.*\)$/.test(s));
        let body = "/app";
        for (const s of segs) {
          if (/^\[\[\.\.\..+\]\]$/.test(s)) body += "(?:/.+)?";
          else if (/^\[\.\.\..+\]$/.test(s)) body += "/.+";
          else if (/^\[.+\]$/.test(s)) body += "/[^/]+";
          else body += `/${s}`;
        }
        out.push({ file: relative(ROOT, p), re: new RegExp(`^${body}$`) });
      }
    }
  };
  walk(APP);
  return out;
}

describe("old /app addresses land on the canonical page (§371)", () => {
  it.each([
    // Portal, Docs, Staff: the legacy column of CLAUDE.md §4's canonical/legacy table.
    ["/app/clients", "/app/portal"],
    ["/app/clients/campfire?tab=tasks", "/app/portal/campfire?tab=tasks"],
    ["/app/proposals", "/app/docs"],
    ["/app/proposals/doc-1", "/app/docs/doc-1"],
    ["/app/proposals/doc-1/preview?v=2", "/app/docs/doc-1/preview?v=2"],
    ["/app/proposals/doc-1/print", "/app/docs/doc-1/print"],
    ["/app/code", "/app/staff"],
    ["/app/codeclear", "/app/staff/hiring/pipeline"],
    ["/app/codeclear/pipeline?stage=OFFER", "/app/staff/hiring/pipeline?stage=OFFER"],
    ["/app/codeclear/candidates?status=RECHECK_DUE", "/app/staff/developers?status=RECHECK_DUE"],
    ["/app/codeclear/candidates/c1", "/app/staff/hiring/candidates/c1"],
    ["/app/codeclear/devsignal", "/app/staff/hiring/devsignal"],
    ["/app/codeclear/devsignal/challenges", "/app/staff/hiring/devsignal/challenges"],
    ["/app/codeclear/devsignal/model", "/app/staff/hiring/devsignal/model"],
    ["/app/codeclear/devsignal/notice", "/app/staff/hiring/devsignal/notice"],
    ["/app/codeclear/devsignal/ds-9?tab=report", "/app/staff/hiring/devsignal/ds-9?tab=report"],
    ["/app/staff/hiring", "/app/staff/hiring/pipeline"],
    // Settings.
    ["/app/settings", "/app/settings/account"],
    ["/app/account-settings", "/app/settings/account"],
    ["/app/team", "/app/settings/people"],
    // Dispatch's old Settings tabs (§371), with whatever the link carried.
    ["/app/settings/dispatch", "/app/dispatch"],
    ["/app/settings/knowledge?tab=library", "/app/dispatch/knowledge?tab=library"],
    ["/app/settings/library", "/app/dispatch/library"],
    ["/app/settings/tuning?view=tests", "/app/dispatch/tuning?view=tests"],
  ])("%s → %s", async (from, to) => {
    expect(resolveConfig(await appRules(), from)).toBe(to);
  });

  it("Care's legacy paths stay page stubs, because they translate the query rather than copy it", () => {
    for (const f of ["support/page.tsx", "support/[...rest]/page.tsx", "support/reports/[reportId]/page.tsx"]) {
      expect(existsSync(join(APP, f)), f).toBe(true);
    }
    expect(legacySupportRedirect({}).startsWith("/app/care")).toBe(true);
  });

  it("Dispatch's old Settings tabs are exactly the map the page and the rail read", async () => {
    const rules = await appRules();
    for (const [from, to] of Object.entries(LEGACY_DISPATCH_SETTINGS)) expect(resolveConfig(rules, from), from).toBe(to);
    expect(Object.values(LEGACY_DISPATCH_SETTINGS).sort()).toEqual(DISPATCH_TABS.map((t) => t.href).sort());
  });
});

describe("the redirect list itself", () => {
  it("is temporary, as the page stubs' redirect() was: nothing is cached for good", async () => {
    for (const r of await appRules()) expect(r.permanent, r.source).toBe(false);
  });

  it("lands every entry on a page that exists", async () => {
    const routes = pageRoutes();
    for (const r of await appRules()) {
      const dest = r.destination.replace(/:[A-Za-z]+/g, "x1").split("?")[0];
      expect(routes.some((p) => p.re.test(dest)), `${r.source} → ${dest} has no page`).toBe(true);
    }
  });

  it("lands in one hop: no destination is itself redirected", async () => {
    const rules = await appRules();
    for (const r of rules) {
      const dest = r.destination.replace(/:[A-Za-z]+/g, "x1");
      expect(resolveConfig(rules, dest), `${r.source} → ${dest} redirects again`).toBeNull();
    }
  });

  it("leaves no dead page behind: a redirected path has no page file of its own", async () => {
    // The config redirect runs first, so a page left at the old path could never render.
    for (const r of await appRules()) {
      if (r.source.includes(":")) {
        const dir = r.source.replace(/^\/app\/?/, "").replace(/:[A-Za-z]+/g, "[x]");
        const parent = join(APP, dir.split("/").slice(0, -1).join("/"));
        const dynamicHere = existsSync(parent) && readdirSync(parent).some((n) => /^\[[^.[]/.test(n) && existsSync(join(parent, n, "page.tsx")));
        expect(dynamicHere, `${r.source} still has a page`).toBe(false);
      } else {
        expect(existsSync(join(APP, r.source.replace(/^\/app\/?/, ""), "page.tsx")), `${r.source} still has a page`).toBe(false);
      }
    }
  });

  it("puts the most specific source first, so no rule is shadowed by an earlier one", async () => {
    const rules = await appRules();
    rules.forEach((r, i) => {
      const probe = r.source.replace(/:[A-Za-z]+/g, "x1");
      const first = rules.findIndex((other) => sourceRegex(other.source).test(probe));
      expect(first, `${r.source} is shadowed by ${rules[first]?.source}`).toBe(i);
    });
  });

  it("keeps the gate: the new page needs the same module the old path did", async () => {
    for (const r of await appRules()) {
      const from = r.source.replace(/:[A-Za-z]+/g, "x1");
      const to = r.destination.replace(/:[A-Za-z]+/g, "x1").split("?")[0];
      const before = moduleForPath(from);
      if (before) expect(moduleForPath(to), `${r.source} needed ${before}`).toBe(before);
      // The business-level module (src/lib/workspace-modules.ts): an old path a business needed a
      // module for never lands on a page open to every business. It may land on a narrower one:
      // /app/codeclear and its candidates were Staff's and land in Hiring, as their stubs did.
      if (workspaceModuleForPath(from)) expect(workspaceModuleForPath(to), `${r.source} (workspace)`).not.toBeNull();
    }
  });

  it("only sends a Settings or Dispatch address to a section that page will open", async () => {
    const settingsPage = readFileSync(join(APP, "settings/[section]/page.tsx"), "utf8");
    const valid = settingsPage.slice(settingsPage.indexOf("const VALID_SECTIONS"), settingsPage.indexOf("];", settingsPage.indexOf("const VALID_SECTIONS")));
    for (const r of await appRules()) {
      const settings = r.destination.match(/^\/app\/settings\/([^/?]+)$/);
      if (settings) expect(valid, r.destination).toContain(`"${settings[1]}"`);
      const dispatch = r.destination.match(/^\/app\/dispatch(?:\/(.+))?$/);
      if (dispatch) expect(dispatchTabFor(dispatch[1] ? [dispatch[1]] : []), r.destination).not.toBeNull();
    }
    // …and the Settings page no longer opens Dispatch's old tabs itself: the redirect is the only door.
    for (const id of ["dispatch", "knowledge", "library", "tuning"]) expect(valid).not.toContain(`"${id}"`);
  });
});
