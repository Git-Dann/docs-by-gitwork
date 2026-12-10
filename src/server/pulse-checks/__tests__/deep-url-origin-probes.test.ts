import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { siteOrigin, type ExtendedCheckContext, type PulseScanCheckInput } from "../_types";
import { runAiAeoChecks } from "../ai-aeo";
import { runApiQualityChecks } from "../api-quality";
import { runMissingPagesExtended } from "../missing-pages-extended";
import { runSecurityExtended } from "../security-extended";
import { runSeoExtended } from "../seo-extended";
import { runTrustBrandExtended } from "../trust-brand-extended";

vi.mock("@/server/pulse-lite/url-guard", () => ({
  fetchScannableUrl: (url: string, init?: RequestInit) => fetch(url, init),
}));

/**
 * A scan of a page below the home page must look for site-wide files at the ROOT.
 * `${httpsUrl}/robots.txt` on https://foundry.gitwork.co.uk/production-ready asked for
 * /production-ready/robots.txt and /production-ready/llms.txt, got 404s, and reported a
 * site with both as having neither (Dec 2026). The exposed-file probes (/.env.prod,
 * /package.json, /graphql) were built the same way.
 */
const ORIGIN = "https://example.test";
const DEEP = `${ORIGIN}/production-ready`;

function context(html: string, httpsUrl: string): ExtendedCheckContext {
  return {
    pageResult: { ok: true, status: 200, headers: {}, html, responseTimeMs: 10, finalUrl: httpsUrl },
    httpsUrl,
    hostname: new URL(httpsUrl).hostname,
    platform: "MARKETING_SITE",
    ctx: { isPaymentEnabled: false, isAuthEnabled: false, isSaas: false, isMobileApp: false, hasBackend: true, authMethod: "unknown" },
    htmlLower: html.toLowerCase(),
    catchAll200: false,
  };
}

const ROUTES: Record<string, { body: string; type: string }> = {
  [`${ORIGIN}/robots.txt`]: { body: `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`, type: "text/plain" },
  [`${ORIGIN}/llms.txt`]: { body: "# Example\n\n> What this site is and which pages matter.\n", type: "text/plain; charset=utf-8" },
  [`${ORIGIN}/sitemap.xml`]: { body: `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${DEEP}</loc></url></urlset>`, type: "application/xml" },
};

let requested: string[] = [];
beforeEach(() => {
  requested = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
    requested.push(String(url));
    const r = ROUTES[String(url)];
    if (r) return new Response(r.body, { status: 200, headers: { "content-type": r.type } });
    return new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });
  }));
});
afterEach(() => vi.unstubAllGlobals());

const find = (checks: PulseScanCheckInput[], key: string) => checks.find((c) => c.checkKey === key);

describe("siteOrigin", () => {
  it("drops the path, query, fragment and trailing slash", () => {
    expect(siteOrigin(DEEP)).toBe(ORIGIN);
    expect(siteOrigin(`${ORIGIN}/`)).toBe(ORIGIN);
    expect(siteOrigin(`${ORIGIN}/?utm_source=x#top`)).toBe(ORIGIN);
    expect(siteOrigin(`${ORIGIN}/docs/api/`)).toBe(ORIGIN);
  });
});

describe("a deep-page scan probes the site root", () => {
  const html = `<html><head><title>Production readiness</title></head><body><h1>Is your app production-ready?</h1></body></html>`;

  it("finds the llms.txt, robots.txt and sitemap the site has", async () => {
    const checks = await runAiAeoChecks(context(html, DEEP));
    expect(find(checks, "aeo_llms_txt")?.status).toBe("PASS");
    expect(find(checks, "aeo_sitemap")?.status).toBe("PASS");
    expect(requested).toContain(`${ORIGIN}/robots.txt`);
    expect(requested).toContain(`${ORIGIN}/llms.txt`);
  });

  it("asks nothing under the scanned page, in any module that probes paths", async () => {
    const c = context(html, DEEP);
    await Promise.all([
      runAiAeoChecks(c),
      runApiQualityChecks({ ...c, platform: "API_BACKEND" }),
      runMissingPagesExtended(c),
      runSecurityExtended(c),
      runSeoExtended(c),
      runTrustBrandExtended(c),
    ]);
    expect(requested.length).toBeGreaterThan(10);
    expect(requested.filter((u) => u.startsWith(`${DEEP}/`))).toEqual([]);
    // The exposed-file probes in particular: a leaked .env on the origin must be asked for.
    for (const path of ["/.env.prod", "/package.json", "/graphql", "/rss.xml"]) {
      expect(requested, path).toContain(`${ORIGIN}${path}`);
    }
  });
});
