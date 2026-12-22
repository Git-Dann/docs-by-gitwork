import { describe, expect, it } from "vitest";
import {
  clickjackingVerdict,
  followHttpRedirects,
  hasCanonicalLink,
  hasMixedContent,
  hasOpenGraphTag,
  hstsVerdict,
  metaRobotsState,
  siteRootProbeUrl,
} from "@/server/pulse-scan";
import { computeGrades } from "../grades";
import { frameAncestorsSourceLists, splitCspPolicies } from "../csp-sources";
import { sitemapLocs } from "../sitemap-reader";
import type { PulseScanCheckInput } from "@/types/pulse";

// §430: each case is the concrete input that produced a wrong verdict, plus the
// correct input that must keep its verdict.

describe(".env / .git probes go to the site root (§430)", () => {
  it("does not join onto a query or fragment", () => {
    expect(siteRootProbeUrl("https://www.gov.uk/?utm_source=x#top", "/.env")).toBe("https://www.gov.uk/.env");
    expect(siteRootProbeUrl("https://www.gov.uk/?utm_source=x#top", "/.git/HEAD")).toBe("https://www.gov.uk/.git/HEAD");
  });
  it("does not join onto a deep path", () => {
    expect(siteRootProbeUrl("https://example.com/posts/1/", "/.env")).toBe("https://example.com/.env");
    expect(siteRootProbeUrl("https://example.com", "/.env")).toBe("https://example.com/.env");
  });
});

describe("clickjackingVerdict: only honoured X-Frame-Options values pass (§430)", () => {
  it("does NOT pass on ALLOWALL or ALLOW-FROM", () => {
    for (const xfo of ["ALLOWALL", "ALLOW-FROM https://a.example", "DENY, SAMEORIGIN"]) {
      const verdict = clickjackingVerdict({ "x-frame-options": xfo });
      expect(verdict.status, xfo).toBe("WARN");
      expect(verdict.detail).toContain("browsers ignore");
    }
  });
  it("falls through to frame-ancestors when XFO is unhonoured", () => {
    expect(clickjackingVerdict({ "x-frame-options": "ALLOWALL", "content-security-policy": "frame-ancestors 'self'" }).status).toBe("PASS");
  });
  it("still passes DENY and SAMEORIGIN", () => {
    expect(clickjackingVerdict({ "x-frame-options": "DENY" }).status).toBe("PASS");
    expect(clickjackingVerdict({ "x-frame-options": " sameorigin " }).status).toBe("PASS");
  });
});

describe("joined CSP headers are read policy by policy (§430)", () => {
  it("splits and finds frame-ancestors in the second policy", () => {
    expect(splitCspPolicies("default-src 'self', frame-ancestors 'none'")).toEqual(["default-src 'self'", "frame-ancestors 'none'"]);
    expect(frameAncestorsSourceLists("default-src 'self', frame-ancestors 'none'")).toEqual([["'none'"]]);
  });
  it("clickjackingVerdict passes when the second joined policy restricts framing", () => {
    expect(clickjackingVerdict({ "content-security-policy": "default-src 'self', frame-ancestors 'none'" }).status).toBe("PASS");
    expect(clickjackingVerdict({ "content-security-policy": "frame-ancestors *, frame-ancestors 'self'" }).status).toBe("PASS");
  });
  it("still WARNs when every policy is permissive", () => {
    expect(clickjackingVerdict({ "content-security-policy": "frame-ancestors *, default-src 'self'" }).status).toBe("WARN");
  });
});

describe("grades exclude checks with no verdict (§430)", () => {
  const check = (checkKey: string, status: PulseScanCheckInput["status"], category = "Security"): PulseScanCheckInput =>
    ({ checkKey, status, category, label: checkKey, detail: "" }) as PulseScanCheckInput;

  it("does not count INCONCLUSIVE / NOT_APPLICABLE / ERROR as failures", () => {
    const grades = computeGrades([
      check("csp_header", "PASS"),
      check("hsts_header", "PASS"),
      check("x_frame_options", "INCONCLUSIVE"),
      check("referrer_policy", "NOT_APPLICABLE"),
      check("permissions_policy", "ERROR"),
      check("csp_report_directive", "NOT_TESTED"),
      check("csp_frame_ancestors", "EVIDENCE_REQUIRED"),
    ]);
    const sec = grades.find((g) => g.key === "security_headers");
    expect(sec?.score).toBe(100);
    expect(sec?.basis).toContain("2/2");
  });
  it("gives no grade (not NaN) when nothing reached a verdict", () => {
    const grades = computeGrades([
      check("csp_header", "INCONCLUSIVE"),
      check("alt_text", "NOT_APPLICABLE", "Accessibility"),
    ]);
    expect(grades.find((g) => g.key === "security_headers")).toBeUndefined();
    expect(grades.find((g) => g.key === "accessibility")).toBeUndefined();
  });
  it("accessibility counts only verdicts", () => {
    const grades = computeGrades([
      check("alt_text", "PASS", "Accessibility"),
      check("lang_attr", "FAIL", "Accessibility"),
      check("contrast", "INCONCLUSIVE", "Accessibility"),
    ]);
    expect(grades.find((g) => g.key === "accessibility")?.score).toBe(50);
  });
});

describe("no_mixed_content looks at loaded subresources only (§430)", () => {
  it("ignores an ordinary link and an extension-prefix URL", () => {
    expect(hasMixedContent('<a href="http://example.org/style.css">styles</a>')).toBe(false);
    expect(hasMixedContent('<script src="https://x.example/a.js"></script><p>http://x.example/data.json</p>')).toBe(false);
    expect(hasMixedContent('<img data-src="http://cdn.example/a.png">')).toBe(false);
    expect(hasMixedContent('<script src="http://x.example/data.json"></script>')).toBe(false);
  });
  it("flags http: src= and <link href>", () => {
    expect(hasMixedContent('<script src="http://cdn.example/app.js"></script>')).toBe(true);
    expect(hasMixedContent("<img src=http://cdn.example/hero.webp>")).toBe(true);
    expect(hasMixedContent('<link rel="stylesheet" href="http://cdn.example/site.css?v=2">')).toBe(true);
  });
});

describe("og_tags / canonical_url accept unquoted attributes (§430)", () => {
  it("unquoted", () => {
    expect(hasOpenGraphTag("<meta property=og:title content=Home>")).toBe(true);
    expect(hasCanonicalLink("<link rel=canonical href=https://example.com/>")).toBe(true);
  });
  it("quoted still counts, absence still absent", () => {
    expect(hasOpenGraphTag(`<meta property='og:image' content="x">`)).toBe(true);
    expect(hasCanonicalLink('<link rel="canonical" href="/">')).toBe(true);
    expect(hasOpenGraphTag('<meta name="description" content="og: stuff">')).toBe(false);
    expect(hasCanonicalLink('<link rel="canonicalish" href="/">')).toBe(false);
  });
});

describe("meta_robots: noindex is read from the robots tag itself (§430)", () => {
  it("does not take noindex from another meta tag", () => {
    const html = '<meta name="robots" content="index,follow"><meta name="googlebot-news" content="noindex">';
    expect(metaRobotsState(html)).toEqual({ present: true, noindex: false });
  });
  it("still finds noindex on the robots tag (any attribute order)", () => {
    expect(metaRobotsState('<meta content="noindex, nofollow" name="robots">').noindex).toBe(true);
    expect(metaRobotsState("<meta name=robots content=none>").noindex).toBe(true);
    expect(metaRobotsState("<p>no meta</p>").present).toBe(false);
  });
});

describe("hsts_header reads max-age (§430)", () => {
  it("WARNs on max-age=0 and on no max-age", () => {
    expect(hstsVerdict("max-age=0").status).toBe("WARN");
    expect(hstsVerdict("includeSubDomains").status).toBe("WARN");
    expect(hstsVerdict(undefined).status).toBe("WARN");
  });
  it("PASSes a positive max-age", () => {
    expect(hstsVerdict("max-age=31536000; includeSubDomains; preload").status).toBe("PASS");
    expect(hstsVerdict('includeSubDomains; max-age="63072000"').status).toBe("PASS");
  });
});

describe("http_redirect follows http: hops (§430)", () => {
  const chain = (map: Record<string, { status: number; location: string }>) => {
    const seen: string[] = [];
    const inspect = async (url: string) => {
      seen.push(url);
      return map[url] ?? { status: 200, location: "" };
    };
    return { inspect, seen };
  };

  it("passes http://apex → http://www → https://www", async () => {
    const { inspect } = chain({
      "http://example.com": { status: 301, location: "http://www.example.com/" },
      "http://www.example.com/": { status: 301, location: "https://www.example.com/" },
    });
    const r = await followHttpRedirects("http://example.com", inspect);
    expect(r.reachesHttps).toBe(true);
    expect(r.status).toBe(301);
    expect(r.hops).toEqual(["http://www.example.com/", "https://www.example.com/"]);
  });
  it("resolves a relative Location against the hop", async () => {
    const { inspect } = chain({
      "http://example.com": { status: 302, location: "/en" },
      "http://example.com/en": { status: 301, location: "https://example.com/en" },
    });
    expect((await followHttpRedirects("http://example.com", inspect)).reachesHttps).toBe(true);
  });
  it("is bounded: an http loop stops after 5 hops and does not pass", async () => {
    const { inspect, seen } = chain({
      "http://a.example/": { status: 301, location: "http://b.example/" },
      "http://b.example/": { status: 301, location: "http://a.example/" },
    });
    const r = await followHttpRedirects("http://a.example/", inspect);
    expect(r.reachesHttps).toBe(false);
    expect(seen.length).toBeLessThanOrEqual(5);
  });
  it("an http chain ending in a 200 does not pass", async () => {
    const { inspect } = chain({ "http://example.com": { status: 301, location: "http://www.example.com/" } });
    expect((await followHttpRedirects("http://example.com", inspect)).reachesHttps).toBe(false);
  });
});

describe("sitemap <loc> values in CDATA (§430)", () => {
  it("reads CDATA-wrapped and plain locs", () => {
    const body = "<sitemapindex><sitemap><loc><![CDATA[https://x.example/news.xml]]></loc></sitemap><sitemap><loc>https://x.example/a.xml?x=1&amp;y=2</loc></sitemap></sitemapindex>";
    expect(sitemapLocs(body)).toEqual(["https://x.example/news.xml", "https://x.example/a.xml?x=1&y=2"]);
  });
});
