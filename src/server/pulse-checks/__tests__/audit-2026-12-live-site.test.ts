// @vitest-environment node
/**
 * December 2026 accuracy pass over 15 live sites: verdicts that accused a page of something
 * its own words did not show. Each behaviour is tested both ways.
 */
import { describe, expect, it } from "vitest";
import { parseRobots } from "../ai-aeo";
import { runGlobalDistributionExtended } from "../global-distribution-extended";
import type { ExtendedCheckContext } from "../_types";

describe("aeo_ai_crawlers_allowed reads robots.txt the way a crawler does (RFC 9309)", () => {
  it("a bot named in its own group ignores a blocked wildcard", () => {
    const r = parseRobots("User-agent: *\nDisallow: /\n\nUser-agent: GPTBot\nAllow: /\n");
    expect(r.blockedBots).not.toContain("gptbot");
    expect(r.blockedBots).toContain("perplexitybot");
    expect(r.wildcardBlocked).toBe(false);
  });
  it("a group with an Allow lets part of the site through, so it is not a full block", () => {
    expect(parseRobots("User-agent: GPTBot\nDisallow: /\nAllow: /blog/\n").blockedBots).toEqual([]);
  });
  it("still reports a bot that is fully blocked, and an empty Disallow blocks nothing", () => {
    expect(parseRobots("User-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /\n").blockedBots).toEqual(["gptbot", "claudebot"]);
    expect(parseRobots("User-agent: GPTBot\nDisallow:\n").blockedBots).toEqual([]);
  });
  it("still reports a wildcard block with no exceptions, across a crawl-delay line", () => {
    const r = parseRobots("User-agent: *\nCrawl-delay: 5\nDisallow: /\n");
    expect(r.wildcardBlocked).toBe(true);
    expect(r.blockedBots).toContain("gptbot");
  });
});

const run = async (html: string, hostname: string, paid = true) => {
  const ctx = {
    pageResult: { ok: true, status: 200, headers: {}, html, responseTimeMs: 10, finalUrl: `https://${hostname}` },
    httpsUrl: `https://${hostname}`, hostname, platform: "SAAS", htmlLower: html.toLowerCase(), catchAll200: false,
    ctx: { isPaymentEnabled: paid, isAuthEnabled: false, isSaas: true, isMobileApp: false, hasBackend: true, authMethod: "unknown" },
  } as ExtendedCheckContext;
  const checks = await runGlobalDistributionExtended(ctx);
  return (key: string) => checks.find((c) => c.checkKey === key)?.status;
};

describe("country rules need a country, not a word", () => {
  it("a UK shop that ships to Australia and has a French menu is neither Australian nor French", async () => {
    const at = await run(`<html lang="en-GB"><body><a>Français</a><p>Delivery to Australia and European countries, livraison en France</p></body></html>`, "shop.co.uk");
    for (const key of ["cnil_france_compliant", "local_legal_notice", "consumer_law_aus", "vat_moss_oss_signals"]) {
      expect(["NOT_APPLICABLE", "PASS"], key).toContain(at(key));
    }
  });
  it("a site that does belong to the country is still looked at", async () => {
    expect((await run(`<html lang="fr"><body>Boutique</body></html>`, "boutique.fr"))("local_legal_notice")).toBe("WARN");
    expect((await run(`<html lang="en"><body>Buy</body></html>`, "shop.com.au"))("consumer_law_aus")).toBe("INCONCLUSIVE");
    expect((await run(`<html lang="en"><body>Our goods come with consumer guarantees</body></html>`, "shop.com.au"))("consumer_law_aus")).toBe("PASS");
  });
  it("'acl' and 'moss' inside other words are not compliance", async () => {
    expect((await run(`<html lang="en"><body>oracle tackle</body></html>`, "shop.com.au"))("consumer_law_aus")).toBe("INCONCLUSIVE");
    expect((await run(`<html lang="en"><body>€10 moss private across</body></html>`, "shop.eu"))("vat_moss_oss_signals")).toBe("INCONCLUSIVE");
    expect((await run(`<html lang="en"><body>€10, VAT is paid through the EU OSS</body></html>`, "shop.eu"))("vat_moss_oss_signals")).toBe("PASS");
  });
});
