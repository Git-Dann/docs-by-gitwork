import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  LEGAL_DOCUMENTS,
  LEGAL_FOOTER_LINKS,
  LEGAL_TOKENS,
  PRIVACY_CHOICES_PATH,
  TERMS_VERSION,
  fillLegalTokens,
  gpcRequested,
  legalPath,
  listPlaceholders,
  needsTermsReview,
} from "@/lib/legal";
import { renderLegalMarkdown } from "@/lib/legal-render";
import { PRIVACY_RETENTION_DAYS } from "@/server/privacy/retention";

/**
 * Foundry's legal pages (CLAUDE.md §425): the documents and the code agree, nothing unknown is
 * left in a published page, the internal ones are never published, and the Docker build can see
 * the files the pages are built from.
 */

const root = join(__dirname, "../../..");
const legalDir = join(root, "docs/legal");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const headers = (h: Record<string, string>) => new Headers(h);

describe("the published documents", () => {
  it("every listed document has a Markdown file whose title matches", () => {
    for (const doc of LEGAL_DOCUMENTS) {
      const file = join(legalDir, `${doc.slug}.md`);
      expect(existsSync(file), doc.slug).toBe(true);
      expect(renderLegalMarkdown(readFileSync(file, "utf8")).title, doc.slug).toBe(doc.title);
    }
  });

  it("every Markdown file in docs/legal is listed, so none is silently unpublished", () => {
    const files = readdirSync(legalDir).filter((f) => f.endsWith(".md") && f !== "README.md");
    expect(files.map((f) => f.replace(/\.md$/, "")).sort()).toEqual(LEGAL_DOCUMENTS.map((d) => d.slug).sort());
  });

  it("no internal document is ever a published slug", () => {
    const internal = readdirSync(join(legalDir, "internal")).map((f) => f.replace(/\.md$/, ""));
    expect(internal.length).toBeGreaterThanOrEqual(7);
    for (const slug of internal) expect(LEGAL_DOCUMENTS.some((d) => d.slug === slug)).toBe(false);
  });

  it("every {{TOKEN}} a published document uses is known", () => {
    for (const doc of LEGAL_DOCUMENTS) {
      const filled = fillLegalTokens(readFileSync(join(legalDir, `${doc.slug}.md`), "utf8"));
      expect(filled.match(/\{\{[A-Z_]+\}\}/g), doc.slug).toBeNull();
    }
  });

  it("published copy has no em dashes (house style)", () => {
    for (const doc of LEGAL_DOCUMENTS) {
      expect(readFileSync(join(legalDir, `${doc.slug}.md`), "utf8").includes("\u2014"), doc.slug).toBe(false);
    }
  });

  it("the README names every document, published and internal", () => {
    const readme = read("docs/legal/README.md");
    for (const doc of LEGAL_DOCUMENTS) expect(readme, doc.slug).toContain(`/foundry/legal/${doc.slug}`);
    for (const f of readdirSync(join(legalDir, "internal"))) expect(readme, f).toContain(`internal/${f}`);
  });

  it("the Docker build context includes the public documents and not the internal ones", () => {
    const ignore = read(".dockerignore").split("\n").map((l) => l.trim());
    expect(ignore).toContain("docs/");
    expect(ignore).toContain("!docs/legal/*.md");
    expect(ignore.some((l) => l.startsWith("!docs/legal/internal"))).toBe(false);
  });

  it("the retention schedule says what the sweep does", () => {
    const schedule = read("docs/legal/data-retention-schedule.md");
    // Every sweep window is 7 days; the schedule must say so for each kind it names.
    expect(new Set(Object.values(PRIVACY_RETENTION_DAYS))).toEqual(new Set([7]));
    for (const line of ["Sign-up links", "Password reset links", "Sign-in codes", "Rate-limit counters"]) {
      const row = schedule.split("\n").find((l) => l.startsWith(`| ${line}`));
      expect(row, line).toBeDefined();
      expect(row, line).toMatch(/7 days/);
    }
  });

  it("the legal pages are in the sitemap", () => {
    const sitemap = read("src/app/sitemap.ts");
    expect(sitemap).toContain("LEGAL_DOCUMENTS.map");
  });
});

describe("tokens and placeholders", () => {
  it("fills known tokens from the company record and leaves an unknown one visible", () => {
    expect(fillLegalTokens("No. {{COMPANY_NUMBER}}")).toBe(`No. ${LEGAL_TOKENS.COMPANY_NUMBER}`);
    expect(LEGAL_TOKENS.COMPANY_NUMBER).toMatch(/^\d+$/);
    expect(fillLegalTokens("{{NOT_A_TOKEN}}")).toBe("{{NOT_A_TOKEN}}");
  });

  it("lists each placeholder once", () => {
    expect(listPlaceholders("[[A]] and [[ B ]] and [[A]]")).toEqual(["A", "B"]);
    expect(listPlaceholders("no placeholders, [single] brackets")).toEqual([]);
  });
});

describe("Global Privacy Control", () => {
  it("counts only Sec-GPC: 1", () => {
    expect(gpcRequested(headers({ "Sec-GPC": "1" }))).toBe(true);
    expect(gpcRequested(headers({ "sec-gpc": " 1 " }))).toBe(true);
    expect(gpcRequested(headers({ "Sec-GPC": "0" }))).toBe(false);
    expect(gpcRequested(headers({ "Sec-GPC": "true" }))).toBe(false);
    expect(gpcRequested(headers({}))).toBe(false);
  });
});

describe("needsTermsReview", () => {
  it("asks a member of another business who hasn't accepted this version", () => {
    expect(needsTermsReview({ isGitwork: false, acceptedVersion: null })).toBe(true);
    expect(needsTermsReview({ isGitwork: false, acceptedVersion: "2000-01-01" })).toBe(true);
  });

  it("does not ask once they've accepted it", () => {
    expect(needsTermsReview({ isGitwork: false, acceptedVersion: TERMS_VERSION })).toBe(false);
  });

  it("never asks Gitwork's own people (Gitwork sees no change)", () => {
    expect(needsTermsReview({ isGitwork: true, acceptedVersion: null })).toBe(false);
    expect(needsTermsReview({ isGitwork: true, acceptedVersion: "old" })).toBe(false);
  });
});

describe("footer links", () => {
  it("point at Foundry's own pages, with privacy choices last", () => {
    expect(LEGAL_FOOTER_LINKS.map((l) => l.label)).toEqual(["Privacy", "Terms", "Cookies", "Your privacy choices"]);
    expect(LEGAL_FOOTER_LINKS[0].href).toBe(legalPath("privacy-notice"));
    expect(LEGAL_FOOTER_LINKS[3].href).toBe(PRIVACY_CHOICES_PATH);
  });

  it("the portal login keeps its relative company links and adds privacy choices", () => {
    const footer = read("src/components/public/portal-footer.tsx");
    for (const href of ['href="/privacy"', 'href="/terms"', 'href="/cookies"']) expect(footer).toContain(href);
    expect(footer).toContain('href="/foundry/legal/privacy-choices"');
  });
});
