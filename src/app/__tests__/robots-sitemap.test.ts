import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { NAMED_CRAWLERS, PRIVATE_PATHS, PUBLIC_PATHS } from "@/lib/crawl-rules";

// ─────────────────────────────────────────────────────────────────────────────
// robots.txt and the sitemap must agree with each other and with the middleware
// (CLAUDE.md §253). The traps this guards:
//
//   · RFC 9309: a crawler named in its own group ignores `*`. A named group that
//     forgot the private disallows would open the whole estate to that bot.
//   · A URL in the sitemap that robots.txt disallows is a contradiction search
//     consoles report, and it means one of the two is wrong.
//   · A public file the middleware gates (a login redirect) is a public file no
//     crawler can read.
// ─────────────────────────────────────────────────────────────────────────────

const SITE = "https://foundry.gitwork.co.uk";
const rules = robots();
const groups = Array.isArray(rules.rules) ? rules.rules : [rules.rules];
const asList = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/** robots.txt prefix matching (no wildcards are used in ours). */
const disallowed = (path: string) => PRIVATE_PATHS.some((p) => path.startsWith(p));

describe("robots.txt", () => {
  it("every group carries the full private disallow list — naming a bot never opens anything", () => {
    for (const g of groups) expect(asList(g.disallow)).toEqual([...PRIVATE_PATHS]);
  });

  it("never disallows the whole site, for anyone", () => {
    for (const g of groups) expect(asList(g.disallow)).not.toContain("/");
  });

  it("has a catch-all group and names the AI search and training crawlers", () => {
    const agents = groups.flatMap((g) => asList(g.userAgent));
    expect(agents).toContain("*");
    for (const bot of ["OAI-SearchBot", "ChatGPT-User", "GPTBot", "Claude-SearchBot", "ClaudeBot", "PerplexityBot", "Google-Extended", "Bingbot"]) {
      expect(agents).toContain(bot);
    }
    expect(new Set(NAMED_CRAWLERS).size).toBe(NAMED_CRAWLERS.length);
  });

  it("allows the public marketing files and disallows none of them", () => {
    for (const p of PUBLIC_PATHS) expect(disallowed(p), p).toBe(false);
    for (const p of ["/production-ready/opengraph-image", "/production-ready/twitter-image", "/sitemap.xml", "/robots.txt"]) {
      expect(disallowed(p), p).toBe(false);
    }
  });

  it("still keeps every token-gated client deliverable out", () => {
    for (const p of ["/docs/abc", "/report/abc", "/sign/abc", "/onboarding/abc", "/timeline/abc", "/brand/abc", "/wiki/abc", "/vet/abc", "/connect/abc", "/scan/abc", "/app", "/api/x", "/embed/pulse"]) {
      expect(disallowed(p), p).toBe(true);
    }
  });

  it("does not let a private prefix swallow the public page (the /app vs /apply trap)", () => {
    expect(disallowed("/production-ready")).toBe(false);
    expect(disallowed("/production-ready.md")).toBe(false);
  });

  it("points at the sitemap", () => {
    expect(rules.sitemap).toBe(`${SITE}/sitemap.xml`);
  });
});

describe("the sitemap", () => {
  const entries = sitemap();
  const paths = entries.map((e) => new URL(e.url).pathname);

  it("lists /production-ready first, at priority 1", () => {
    expect(paths[0]).toBe("/production-ready");
    expect(entries[0].priority).toBe(1);
  });

  it("lists nothing robots.txt disallows", () => {
    for (const p of paths) expect(disallowed(p), p).toBe(false);
  });

  it("lists /pricing, which crawlers may read (§422)", () => {
    expect(paths).toContain("/pricing");
    expect(disallowed("/pricing")).toBe(false);
  });

  it("no longer lists the noindexed internal Pulse pages", () => {
    expect(paths).not.toContain("/pulse-overview");
    expect(paths).not.toContain("/pulse/features");
  });

  it("/pulse-overview is a permanent redirect to /production-ready, and not listed (§370)", () => {
    // It was a noindex pitch page that said what /production-ready says; now the old address
    // lands on the page that replaced it, and the page itself is gone.
    const config = readFileSync("next.config.ts", "utf8");
    expect(config).toMatch(/source: "\/pulse-overview", destination: "\/production-ready", permanent: true/);
    expect(existsSync("src/app/pulse-overview")).toBe(false);
    expect(paths).not.toContain("/pulse-overview");
  });
});

describe("the middleware does not gate the public files", () => {
  const middleware = readFileSync("src/middleware.ts", "utf8");
  const publicFiles = [
    ...PUBLIC_PATHS.filter((p) => p !== "/"),
    "/production-ready/book",
    "/production-ready/opengraph-image",
    ...readdirSync("public").filter((f) => /^[0-9a-f]{32}\.txt$/.test(f)).map((f) => `/${f}`),
  ];

  it("the gated prefixes it checks are still /app, /deck, /canvas, /guidelines and /api/", () => {
    // If a new gate is added, this list (and the assertion below) must be reconsidered.
    expect(middleware).toContain('const isAppPage = pathname === "/app" || pathname.startsWith("/app/")');
    // Anything no gate claimed is passed on (§466: with identity headers dropped, see pass()).
    expect(middleware).toContain("const pass = () => NextResponse.next({ request: { headers: cleaned } });");
    expect(middleware).toMatch(/return pass\(\);\s*\}\);\s*$/m);
  });

  it("none of the public files falls under a gated prefix", () => {
    const gated = (p: string) =>
      p === "/app" || p.startsWith("/app/") || p.startsWith("/api/")
      || /^\/(deck|canvas|guidelines)(\/|$)/.test(p) || p === "/login";
    for (const p of publicFiles) expect(gated(p), p).toBe(false);
  });

  it("the IndexNow key file exists, holds its own name, and the workflow uses the same key", () => {
    const keys = readdirSync("public").filter((f) => /^[0-9a-f]{32}\.txt$/.test(f));
    expect(keys).toHaveLength(1);
    const key = keys[0].replace(/\.txt$/, "");
    expect(readFileSync(`public/${keys[0]}`, "utf8")).toBe(key);
    expect(readFileSync(".github/workflows/indexnow.yml", "utf8")).toContain(`INDEXNOW_KEY: ${key}`);
  });
});
