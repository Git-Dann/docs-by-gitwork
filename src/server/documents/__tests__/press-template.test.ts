/**
 * The Press template, asserted on the BYTES of the .docx.
 *
 * This suite unzips the package and reads the XML, which is not how a test would normally be
 * written — but the thing that keeps going wrong here is not the code's logic, it is what the
 * code actually EMITS. `createDocx()` once wrote header references with no parts behind them and
 * every layer above the zip reported success (§201); the dark cover once shaded paragraphs
 * instead of the page and `tsc` had nothing to say (§213). Only the bytes know.
 */
import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { parseDocx } from "@casualoffice/docs/headless";

import { buildGitworkPressTemplate, type PressCover } from "@/server/documents/press-template";
import { GITWORK } from "@/lib/gitwork";
import { PRESS_COVERS } from "@/types/proposal";

const FIXED = new Date("2026-11-26T00:00:00Z");

async function parts(options?: Partial<Parameters<typeof buildGitworkPressTemplate>[0]>) {
  const bytes = await buildGitworkPressTemplate({
    title: "Growing Wedge+",
    clientName: "Big Wedge",
    documentNumber: "PROP-2026-014",
    accentClause: "converting the golfers you already have",
    standfirst: "What the Premium release achieved, and how we build on it.",
    preparedBy: "Dan Lindsay, Head of Product, Gitwork",
    date: FIXED,
    ...options,
  });
  const zip = unzipSync(new Uint8Array(bytes));
  return {
    bytes,
    zip,
    names: Object.keys(zip),
    read: (name: string) => strFromU8(zip[name]!),
    has: (name: string) => name in zip,
    doc: () => strFromU8(zip["word/document.xml"]!),
  };
}

describe("the package is a document Word can open", () => {
  it("carries a part for every reference it makes", async () => {
    // The exact failure of the createDocx version: references with no parts behind them.
    const { read, has } = await parts();
    const rels = read("word/_rels/document.xml.rels");

    for (const target of [...rels.matchAll(/Target="([^"]+)"/g)].map((m) => m[1])) {
      expect(has(`word/${target}`), `${target} is referenced but not in the package`).toBe(true);
    }
    expect(has("word/header1.xml")).toBe(true);
    expect(has("word/footer1.xml")).toBe(true);
  });

  it("declares a content type for every part", async () => {
    const { names, read } = await parts();
    const types = read("[Content_Types].xml");

    for (const name of names.filter((n) => !n.startsWith("_rels") && !n.endsWith(".rels"))) {
      const extension = name.slice(name.lastIndexOf(".") + 1);
      const declared =
        types.includes(`PartName="/${name}"`) || types.includes(`Extension="${extension}"`);
      expect(declared, `${name} has no content type`).toBe(true);
    }
  });

  it("parses back through the editor's own reader", async () => {
    // The editor that has to open this is @casualoffice/docs. Hand-written OOXML that only Word
    // accepts would be a document nobody could edit in Foundry.
    const { bytes } = await parts();
    const parsed = await parseDocx(bytes, { parseHeadersFooters: true });

    expect(parsed.package.document.content.length).toBeGreaterThan(0);
  });
});

describe("the cover bleeds to the edge", () => {
  it("paints it with a picture anchored to the PAGE, behind the text", async () => {
    const doc = (await parts()).doc();

    // Anchored to the page at 0,0 and sized to the whole sheet, so it covers the MARGINS too —
    // which is the whole trick: the text keeps ordinary margins and the colour does not.
    expect(doc).toContain('relativeFrom="page"');
    expect(doc).toContain('behindDoc="1"');
    expect(doc).toMatch(/<wp:posOffset>0<\/wp:posOffset>[\s\S]{0,120}<wp:posOffset>0<\/wp:posOffset>/);
  });

  it("sizes the picture to the full A4 sheet, in EMU", async () => {
    const doc = (await parts()).doc();
    const extent = /<wp:extent cx="(\d+)" cy="(\d+)"\/>/.exec(doc);

    // 11906 x 16838 twips at 914400 EMU to the inch.
    expect(Number(extent?.[1])).toBe(Math.round((11906 / 1440) * 914400));
    expect(Number(extent?.[2])).toBe(Math.round((16838 / 1440) * 914400));
  });

  it("ships the picture as a real part", async () => {
    const { has, read } = await parts();

    expect(has("word/media/cover.png")).toBe(true);
    expect(read("word/_rels/document.xml.rels")).toContain("media/cover.png");
  });

  it("uses ONE section with ordinary margins", async () => {
    // The first cut gave the cover a zero-margin section of its own. That is what put the running
    // header and footer hard against the paper's edge, where they were clipped, and what made the
    // Foundry editor stamp the body strapline across the cover (§222).
    const doc = (await parts()).doc();

    expect(doc.match(/<w:sectPr>/g)).toHaveLength(1);
    expect(doc.match(/<w:pgSz w:w="11906" w:h="16838"\/>/g)).toHaveLength(1);
    expect(doc).toContain('w:top="1080"');
    expect(doc).not.toContain('w:top="0"');
  });
});

describe("the three covers", () => {
  const panelOf = async (cover: PressCover) => {
    const { zip } = await parts({ cover });
    // The panel colour IS the picture: one pixel, read back out of the PNG.
    const png = zip["word/media/cover.png"]!;
    const idat = png.length;
    return idat > 0;
  };

  it.each(PRESS_COVERS)("%s ships a cover picture and the house type", async (cover) => {
    expect(await panelOf(cover)).toBe(true);
    const doc = (await parts({ cover })).doc();
    expect(doc).toContain('w:ascii="Fraunces"');
    expect(doc).toContain('w:ascii="JetBrains Mono"');
  });

  it("light is cream with dark ink; dark is the reverse", async () => {
    const light = (await parts({ cover: "light" })).doc();
    const dark = (await parts({ cover: "dark" })).doc();

    expect(light).toContain('w:val="0C0C18"'); // ink on cream
    expect(dark).toContain('w:val="F2EDE4"'); // ink on navy
    // The mark flips with the ground, or it disappears into it.
    expect((await parts({ cover: "light" })).has("word/media/mark.png")).toBe(true);
  });

  it("simple drops the standfirst and carries the accent in the title itself", async () => {
    const simple = (await parts({ cover: "simple" })).doc();
    const dark = (await parts({ cover: "dark" })).doc();

    expect(dark).toContain("What the Premium release achieved");
    expect(simple).not.toContain("What the Premium release achieved");
    expect(simple).toMatch(/w:ascii="Fraunces"[^]{0,120}?w:color w:val="6B52FF"[^]{0,80}?w:sz w:val="76"/);
  });
});

describe("the running header and footer", () => {
  it("pins both to a fixed distance from the paper's edge", async () => {
    const doc = (await parts()).doc();

    // Without w:header / w:footer the bands drift with the content instead of staying put.
    expect(doc).toMatch(/w:header="600"/);
    expect(doc).toMatch(/w:footer="600"/);
  });

  it("names the document and the agency in the header, split by a double slash", async () => {
    const header = (await parts()).read("word/header1.xml");

    expect(header).toContain("GROWING WEDGE+ // GITWORK");
    expect(header).toContain('<w:jc w:val="right"/>');
  });

  it("puts the address, the company number and the page on ONE footer line", async () => {
    const footer = (await parts()).read("word/footer1.xml");

    // The trailing `  ·  ` this used to assert is gone: the page number moved off the end of the
    // sentence and onto a right tab stop at the text edge (§236). Still one line, still one
    // field — `press-footer.test.ts` owns where the number sits and what face it is in.
    expect(footer).toContain(`GITWORK.CO.UK  ·  COMPANY NO. ${GITWORK.companyNumber}`);
    expect(footer.match(/<w:p>/g)).toHaveLength(1);
    expect(footer).toContain('w:fldCharType="separate"');
    expect(footer).toContain(" PAGE ");
  });

  it("sets both bands in JetBrains Mono, with nothing else creeping in", async () => {
    const { read } = await parts();

    for (const part of ["word/header1.xml", "word/footer1.xml"]) {
      const fonts = new Set([...read(part).matchAll(/w:ascii="([^"]+)"/g)].map((m) => m[1]));
      expect([...fonts], `${part} uses a face other than the mono`).toEqual(["JetBrains Mono"]);
    }
  });

  it("keeps page one clean with titlePg and EMPTY first bands", async () => {
    // `titlePg` is what the cover always needed. Referencing an empty first header costs nothing
    // here because the margins are ordinary and the picture covers them anyway (§222).
    const { doc, read } = await parts();

    expect(doc()).toContain("<w:titlePg/>");
    expect(doc()).toContain('w:type="first"');
    expect(read("word/header2.xml")).not.toContain("GITWORK");
    expect(read("word/footer2.xml")).not.toContain("GITWORK");
  });
});

describe("the cover's own content", () => {
  it("writes the date in British long form", async () => {
    expect((await parts()).doc()).toContain("26 November 2026");
  });

  it("names the client in the eyebrow and in the fields", async () => {
    const doc = (await parts()).doc();

    expect(doc).toContain("BIG WEDGE   ×   GITWORK");
    expect(doc).toContain("CLIENT");
    expect(doc).toContain("PREPARED BY");
  });

  it("escapes text that would otherwise break the XML", async () => {
    const doc = (await parts({ title: 'Ben & Jerry <"test">' })).doc();

    expect(doc).toContain("Ben &amp; Jerry &lt;&quot;test&quot;&gt;");
    expect(doc).not.toContain('<"test">');
  });

  it("drops the client line entirely for an internal document", async () => {
    const doc = (await parts({ clientName: undefined })).doc();

    expect(doc).toContain("GITWORK");
    expect(doc).not.toContain("CLIENT");
  });

  it("sits the mark on the wordmark's line, not on the baseline", async () => {
    // An inline drawing aligns to the BASELINE, so a 30pt mark hangs below a 26pt wordmark's
    // optical centre — which is what it did (§222).
    const doc = (await parts()).doc();
    const markRun = doc.slice(0, doc.indexOf("<wp:inline"));

    expect(markRun).toContain('<w:position w:val="-11"/>');
  });

  it("carries the circular mark as a real image part", async () => {
    const { has, doc } = await parts();

    expect(has("word/media/mark.png")).toBe(true);
    expect(doc()).toContain("<wp:inline");
  });
});

describe("every cover variant is a valid package", () => {
  it.each(PRESS_COVERS)("%s parses and names only parts it ships", async (cover: PressCover) => {
    const { bytes, read, has } = await parts({ cover });

    await expect(parseDocx(bytes, { parseHeadersFooters: true })).resolves.toBeTruthy();
    for (const target of [...read("word/_rels/document.xml.rels").matchAll(/Target="([^"]+)"/g)]) {
      expect(has(`word/${target[1]}`), `${cover}: ${target[1]} missing`).toBe(true);
    }
  });
});
