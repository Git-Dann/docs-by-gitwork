/**
 * §367: the Docs demo's Press examples are real suite documents. These hold the fixtures, the
 * files in `public/demo/press/` and the analytics the panel reads to each other, so a template
 * change or a hand-edited fixture can't leave the library card saying one thing and the
 * document another.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { DEMO_PRESS_DOCS, demoPressAnalytics, demoPressListItem, demoPressPayment } from "@/lib/demo/demo-press";
import { draftSuiteDocument } from "@/server/documents/press-suite/build";
import { demoPressContext } from "../../../../scripts/build-demo-press";

const file = (id: string) => join(process.cwd(), "public", "demo", "press", `${id}.docx`);
/** The document's body, headers and footers as text, without the builder's own XML comments. */
const documentXml = (id: string) => {
  const zip = unzipSync(new Uint8Array(readFileSync(file(id))));
  return Object.keys(zip)
    .filter((n) => /^word\/(document|header\d|footer\d)\.xml$/.test(n))
    .map((n) => strFromU8(zip[n]).replace(/<!--[\s\S]*?-->/g, ""))
    .join("\n");
};

describe("the demo's Press examples", () => {
  it("covers quotes, invoices, a proposal and a contract", () => {
    const templates = new Set(DEMO_PRESS_DOCS.map((d) => d.template));
    expect([...templates].sort()).toEqual(["invoice", "msa", "proposal", "quote"]);
    expect(new Set(DEMO_PRESS_DOCS.map((d) => d.id)).size).toBe(DEMO_PRESS_DOCS.length);
  });

  it("calls each one what the suite builder calls it", () => {
    for (const doc of DEMO_PRESS_DOCS) {
      expect(draftSuiteDocument(doc.template, demoPressContext(doc)).title, doc.id).toBe(doc.title);
    }
  });

  it("has a written file for each, carrying its number and its client", () => {
    for (const doc of DEMO_PRESS_DOCS) {
      expect(existsSync(file(doc.id)), `${doc.id}.docx: run npx tsx scripts/build-demo-press.ts`).toBe(true);
      const xml = documentXml(doc.id);
      // A contract written from its blueprint doesn't print its number; the others all do.
      if (doc.template !== "msa") expect(xml, doc.id).toContain(doc.documentNumber);
      expect(xml, doc.id).toContain(doc.client.name);
    }
  });

  it("leaves no bank details invented and no fonts embedded", () => {
    for (const doc of DEMO_PRESS_DOCS.filter((d) => d.template === "invoice")) {
      expect(documentXml(doc.id), doc.id).toContain("[Sort code]");
    }
    for (const doc of DEMO_PRESS_DOCS) {
      const names = Object.keys(unzipSync(new Uint8Array(readFileSync(file(doc.id)))));
      expect(names.filter((n) => n.startsWith("word/fonts/")), doc.id).toEqual([]);
    }
  });

  it("names only the demo's own business and example addresses in the files", () => {
    for (const doc of DEMO_PRESS_DOCS) {
      const xml = documentXml(doc.id);
      expect(xml, doc.id).not.toMatch(/gitwork|Big Wedge|Fellas Loaded|Freeway|estato/i);
      for (const email of xml.match(/[a-z0-9._-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi) ?? []) expect(email, doc.id).toMatch(/\.example$/);
      // Every link the reader can click, from the package's external relationships.
      const rels = strFromU8(unzipSync(new Uint8Array(readFileSync(file(doc.id))))["word/_rels/document.xml.rels"]);
      for (const [, target] of rels.matchAll(/Target="([^"]+)" TargetMode="External"/g)) {
        expect(target.replace(/^(mailto:|https?:\/\/)/, "").split("/")[0], doc.id).toMatch(/\.example$/);
      }
    }
  });

  it("gives every invoice a total and a due date, and the paid one its date", () => {
    for (const doc of DEMO_PRESS_DOCS.filter((d) => d.template === "invoice")) {
      const p = demoPressPayment(doc)!;
      expect(p.total, doc.id).toBeGreaterThan(0);
      expect(p.dueAt, doc.id).toBeTruthy();
      expect(documentXml(doc.id), doc.id).toContain(`£${p.total!.toLocaleString("en-GB", { minimumFractionDigits: 2 })}`);
    }
    expect(DEMO_PRESS_DOCS.some((d) => demoPressPayment(d)?.paidAt)).toBe(true);
  });

  it("lists them as Press documents and reports per-page reading the panel can draw", () => {
    for (const doc of DEMO_PRESS_DOCS) {
      const row = demoPressListItem(doc);
      expect(row.documentType).toBe("PRESS");
      const a = demoPressAnalytics(doc);
      expect(a.totalViews).toBe(doc.share?.visits.length ?? 0);
      expect(a.pages.map((p) => p.sectionKey)).toEqual((doc.share?.pageSeconds ?? []).map((_, i) => `page-${i + 1}`));
      for (const link of a.links) for (const key of link.sections) expect(a.pages.map((p) => p.sectionKey)).toContain(key);
      if (a.pages.length) expect(a.pages.reduce((s, p) => s + p.sharePct, 0)).toBeGreaterThanOrEqual(98);
    }
  });
});
