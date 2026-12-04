import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { buildGitworkPressTemplate } from "@/server/documents/press-template";

/**
 * This suite unzips the .docx and reads the XML, which is not how a test would normally be
 * written — and is the whole point.
 *
 * The first version of this template called `createDocx()`, type-checked, built, and round-tripped
 * its body through `parseDocx` without complaint. It was also broken: `createDocx` writes no
 * header or footer PARTS, and stamps the reference as `r:id="undefined"`, so Word gets a section
 * pointing at a relationship that does not exist. Every assertion available at the model level
 * passed. Only the bytes showed it.
 *
 * So these assertions are deliberately made against the package a reader actually receives.
 */

const FIXED = new Date("2026-12-03T00:00:00Z");

async function parts(options?: Partial<Parameters<typeof buildGitworkPressTemplate>[0]>) {
  const bytes = await buildGitworkPressTemplate({
    title: "Northwind Platform Rebuild",
    clientName: "Northwind",
    documentNumber: "PROP-2026-014",
    date: FIXED,
    ...options,
  });
  const zip = unzipSync(new Uint8Array(bytes));
  return {
    names: Object.keys(zip),
    read: (name: string) => strFromU8(zip[name]!),
    has: (name: string) => name in zip,
  };
}

describe("the package is a document Word can open", () => {
  it("carries a part for every header and footer it references", async () => {
    // The exact failure of the createDocx version: references with no parts behind them.
    const { has } = await parts();

    for (const name of ["word/header1.xml", "word/header2.xml", "word/footer1.xml", "word/footer2.xml"]) {
      expect(has(name), `${name} is referenced but not in the package`).toBe(true);
    }
  });

  it("resolves every reference to a real relationship", async () => {
    const { read } = await parts();
    const document = read("word/document.xml");
    const rels = read("word/_rels/document.xml.rels");

    // `r:id="undefined"` is what the broken version emitted, so assert on it by name.
    expect(document).not.toContain('r:id="undefined"');

    const referenced = [...document.matchAll(/(?:header|footer)Reference[^>]*r:id="([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(referenced.length, "no header/footer references at all").toBeGreaterThan(0);
    for (const id of referenced) {
      expect(rels, `${id} is referenced but has no relationship`).toContain(`Id="${id}"`);
    }
  });

  it("declares a content type for each part", async () => {
    // A part present in the zip but absent from [Content_Types].xml makes the file unopenable.
    const { read } = await parts();
    const types = read("[Content_Types].xml");

    for (const name of ["header1", "header2", "footer1", "footer2"]) {
      expect(types).toContain(`/word/${name}.xml`);
    }
  });
});

describe("the cover", () => {
  it("carries the title, client, number and date", async () => {
    const { read } = await parts();
    const document = read("word/document.xml");

    expect(document).toContain("Northwind Platform Rebuild");
    expect(document).toContain("GITWORK // PROP-2026-014");
    expect(document).toContain("Prepared for Northwind");
    expect(document).toContain("3 December 2026");
  });

  it("uses the Gitwork faces and brand colour", async () => {
    // The brand colour assertion exists because the first draft wrote `color: "2563EB"` where the
    // model wants `{ rgb: "2563EB" }`. The bare string was dropped silently — no error anywhere.
    const { read } = await parts();
    const document = read("word/document.xml");

    expect(document).toContain("DM Serif Display");
    expect(document).toContain("JetBrains Mono");
    expect(document).toContain("2563EB");
  });

  it("leaves the client line out of an internal document", async () => {
    const { read } = await parts({ clientName: undefined });

    expect(read("word/document.xml")).not.toContain("Prepared for");
  });

  it("breaks the page, so the document proper starts on page two", async () => {
    const { read } = await parts();

    expect(read("word/document.xml")).toMatch(/w:br[^>]*w:type="page"/);
  });
});

describe("the running header and footer", () => {
  it("puts the title in the header and the page number in the footer", async () => {
    const { read } = await parts();

    expect(read("word/header1.xml")).toContain("Northwind Platform Rebuild");
    const footer = read("word/footer1.xml");
    expect(footer).toContain("Gitwork");
    // A field, not a literal: Word evaluates PAGE per page.
    expect(footer).toContain("PAGE");
  });

  it("formats the page number like the rest of the footer", async () => {
    // The bug Dan saw: mono "Gitwork" beside a serif, oversized "2". A Word field needs
    // begin / instruction / SEPARATE / result / end — without the separate and a result run there
    // is nowhere for the number to live, so Word renders it in its own default face.
    const { read } = await parts();
    const footer = read("word/footer1.xml");

    expect(footer).toMatch(/w:fldChar[^>]*w:fldCharType="separate"/);
    expect(footer).toMatch(/w:fldChar[^>]*w:fldCharType="end"/);

    // The result run must carry the footer's own face, or it inherits Word's default.
    const separate = footer.indexOf('w:fldCharType="separate"');
    const end = footer.indexOf('w:fldCharType="end"');
    expect(separate, "no separate").toBeGreaterThan(-1);
    expect(end, "end before separate").toBeGreaterThan(separate);
    expect(footer.slice(separate, end)).toContain("JetBrains Mono");
  });

  it("puts the wordmark left and the number right", async () => {
    // A right-aligned tab stop at the right margin, rather than both pressed against one edge.
    const { read } = await parts();

    expect(read("word/footer1.xml")).toMatch(/w:tab[^>]*w:val="right"/);
  });

  it("keeps them off the cover", async () => {
    // `titlePg` plus empty `first` parts. Without titlePg the title is stamped across its own
    // cover page, which is the sort of thing nobody notices until a client has the file.
    const { read } = await parts();

    expect(read("word/document.xml")).toContain("titlePg");
    expect(read("word/header2.xml")).not.toContain("Northwind Platform Rebuild");
    expect(read("word/footer2.xml")).not.toContain("PAGE");
  });
});

describe("cover variants", () => {
  it("the light cover is the house cover: display face, brand eyebrow, no shading", async () => {
    const doc = (await parts({ cover: "light" })).read("word/document.xml");

    expect(doc).toContain("DM Serif Display");
    expect(doc).toContain('w:val="2563EB"');
    expect(doc).not.toContain("w:shd");
  });

  it("the dark cover shades every cover paragraph, spacers included", async () => {
    const doc = (await parts({ cover: "dark" })).read("word/document.xml");

    // A striped band is the failure mode here: a fill on the text paragraphs but not the blank
    // ones. Count the shading elements against the paragraphs before the page break.
    // Up to the page-break paragraph — that one belongs to the body, and is not shaded.
    const upToBreak = doc.slice(0, doc.indexOf('w:type="page"'));
    const cover = upToBreak.slice(0, upToBreak.lastIndexOf("<w:p>"));
    const paragraphs = cover.match(/<w:p[ >]/g)?.length ?? 0;
    const shaded = cover.match(/<w:shd /g)?.length ?? 0;

    expect(paragraphs).toBeGreaterThan(5);
    expect(shaded).toBe(paragraphs);
    expect(cover).toContain('w:fill="0F172A"');
    expect(cover).toContain('w:val="FFFFFF"'); // the title, inverted
  });

  it("the simple cover drops the display face and the brand colour", async () => {
    const doc = (await parts({ cover: "simple" })).read("word/document.xml");
    const cover = doc.slice(0, doc.indexOf('w:type="page"'));

    expect(cover).not.toContain("DM Serif Display");
    expect(cover).not.toContain('w:val="2563EB"');
    expect(cover).toContain("Northwind Platform Rebuild");
  });

  it("defaults to the light cover", async () => {
    expect((await parts()).read("word/document.xml")).not.toContain("w:shd");
  });
});
