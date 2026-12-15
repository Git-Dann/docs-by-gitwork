import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ADVERTISED_CHECK_COUNT, ADVERTISED_CHECK_COUNT_LABEL, CHECKS_REGISTRY, LIVE_CHECKS } from "@/server/checks-registry";
import { WITHHELD } from "@/server/pulse-checks/check-relevance-data";
import { llmsTxt } from "@/app/production-ready/formats";

// ─────────────────────────────────────────────────────────────────────────────
// The same product was simultaneously advertised as "150+", "450+", "500+",
// "900" and "100+ checks" across /context, /pulse-overview (gone, §370), the OG image, the
// embed widget and the results email a visitor actually receives — against a real
// registry of 1,646. The email was the worst: it understated by 16x.
//
// I also mis-reported the registry size myself, because `grep -c 'key: "'` finds
// 1,099 of 1,646 entries — different formatting in the rest. Hence: derive it,
// never count it by hand.
// ─────────────────────────────────────────────────────────────────────────────

describe("the advertised count is derived and can only understate", () => {
  it("rounds down to the nearest hundred", () => {
    expect(ADVERTISED_CHECK_COUNT % 100).toBe(0);
    expect(ADVERTISED_CHECK_COUNT).toBeLessThanOrEqual(LIVE_CHECKS.length);
  });

  it("is never a wild understatement either", () => {
    expect(LIVE_CHECKS.length - ADVERTISED_CHECK_COUNT).toBeLessThan(100);
  });

  it("counts only checks a report can show: no withheld and no standards-catalogue rows", () => {
    expect(LIVE_CHECKS.some((c) => c.key.startsWith("standards_"))).toBe(false);
    expect(LIVE_CHECKS.some((c) => Object.prototype.hasOwnProperty.call(WITHHELD, c.key))).toBe(false);
    expect(LIVE_CHECKS.length).toBeLessThan(CHECKS_REGISTRY.length);
  });

  it("formats with a thousands separator", () => {
    expect(ADVERTISED_CHECK_COUNT_LABEL).toMatch(/^over [\d,]+$/);
  });

  it("has no duplicate check keys in the registry", () => {
    const keys = CHECKS_REGISTRY.map((c) => c.key);
    expect(keys.length - new Set(keys).size).toBe(0);
  });
});

describe("no surface hardcodes a stale count", () => {
  const FILES = [
    // /pulse-overview's page and OG image were here until §370 redirected it to /production-ready.
    "src/app/production-ready/page.tsx",
    "src/app/production-ready/content.ts",
    "src/app/embed/pulse/layout.tsx",
    "src/app/embed/pulse/page.tsx",
    "src/app/login/page.tsx",
    // leads.ts left this list in October 2026: the report email no longer quotes a check count.
  ];

  for (const f of FILES) {
    it(`${f} derives its figure`, () => {
      const src = readFileSync(f, "utf8");
      // Any "<number>+ checks" or "<number> automated checks" literal is drift.
      const literals = [...src.matchAll(/\b(\d{2,4})\+?\s+(?:automated\s+)?checks\b/gi)]
        .map((m) => m[0])
        // A per-scan figure is a different, legitimate quantity — see llms.txt note.
        .filter((t) => !/per scan/i.test(t));
      expect(literals, `hardcoded count in ${f}`).toEqual([]);
      expect(src).toContain("ADVERTISED_CHECK_COUNT_LABEL");
    });
  }

  it("llms.txt states the catalogue size, not a stale one", () => {
    // Generated from the content module since §253, so it carries the derived label itself
    // rather than a hand-typed figure that could fall behind.
    const txt = llmsTxt();
    expect(txt).toContain(`${ADVERTISED_CHECK_COUNT_LABEL} automated checks`);
    expect(txt.split(ADVERTISED_CHECK_COUNT_LABEL).join("")).not.toMatch(/\d[\d,]*\+?\s+(?:automated\s+)?checks\b/i);
    expect(existsSync("public/llms.txt"), "a static llms.txt would shadow the route").toBe(false);
  });
});
