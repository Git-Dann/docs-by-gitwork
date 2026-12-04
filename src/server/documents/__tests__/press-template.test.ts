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
  it("puts the cover in its own section with no margins at all", async () => {
    const doc = (await parts()).doc();
    const [coverSect] = [...doc.matchAll(/<w:pgMar[^>]*>/g)].map((m) => m[0]);

    // Every margin zero is what lets the table reach the paper. One non-zero value and the panel
    // gets a white frame down that side.
    expect(coverSect).toMatch(/w:top="0"/);
    expect(coverSect).toMatch(/w:right="0"/);
    expect(coverSect).toMatch(/w:bottom="0"/);
    expect(coverSect).toMatch(/w:left="0"/);
    expect(doc.match(/<w:sectPr>/g)).toHaveLength(2);
  });

  it("paints the panel with a full-width, full-height table cell", async () => {
    const doc = (await parts()).doc();

    // Wider than the sheet on purpose: at exactly the page width, rounding leaves a white
    // hairline down one edge.
    const width = Number(/<w:tblW w:w="(\d+)"/.exec(doc)?.[1]);
    expect(width).toBeGreaterThan(11906);
    // The white strip along the bottom: a table is only as tall as its text unless the row is
    // pinned. Without this line the panel stops where the words stop.
    expect(doc).toContain('<w:trHeight w:val="16837" w:hRule="exact"/>');
    expect(doc).toContain('<w:shd w:val="clear" w:color="auto" w:fill="0C0C18"/>');
  });

  it("turns the table's own borders off", async () => {
    // Word's default table style draws hairlines, which on a dark panel read as a pale rectangle
    // inset from each edge — a bleed that visibly is not one.
    const doc = (await parts()).doc();
    const borders = /<w:tblBorders>(.*?)<\/w:tblBorders>/.exec(doc)?.[1] ?? "";

    expect(borders).not.toBe("");
    for (const side of ["top", "left", "bottom", "right"]) {
      expect(borders).toContain(`<w:${side} w:val="none"`);
    }
  });

  it("is A4, like the house templates", async () => {
    const doc = (await parts()).doc();
    expect(doc.match(/<w:pgSz w:w="11906" w:h="16838"\/>/g)).toHaveLength(2);
  });
});

describe("the three covers", () => {
  const panelOf = (doc: string) => /<w:shd [^>]*w:fill="([0-9A-F]{6})"/.exec(doc)?.[1];

  it.each(PRESS_COVERS)("%s paints a panel and sets the house type", async (cover) => {
    const doc = (await parts({ cover })).doc();

    expect(panelOf(doc)).toBeTruthy();
    expect(doc).toContain('w:ascii="Fraunces"');
    expect(doc).toContain('w:ascii="JetBrains Mono"');
  });

  it("light is cream with dark ink; dark is the reverse", async () => {
    const light = (await parts({ cover: "light" })).doc();
    const dark = (await parts({ cover: "dark" })).doc();

    expect(panelOf(light)).toBe("F2EDE4");
    expect(panelOf(dark)).toBe("0C0C18");
    // The mark has to flip with the ground, or it disappears into it.
    expect((await parts({ cover: "light" })).read("word/_rels/document.xml.rels")).toContain("mark.png");
    expect(light).toContain('w:val="0C0C18"'); // ink
    expect(dark).toContain('w:val="F2EDE4"');
  });

  it("simple drops the standfirst and carries the accent in the title itself", async () => {
    const simple = (await parts({ cover: "simple" })).doc();
    const dark = (await parts({ cover: "dark" })).doc();

    expect(dark).toContain("What the Premium release achieved");
    expect(simple).not.toContain("What the Premium release achieved");
    expect(simple).not.toContain("converting the golfers");
    // The title run itself is violet, rather than handing the colour to a second clause.
    expect(simple).toMatch(/w:ascii="Fraunces"[^]{0,120}?w:color w:val="6B52FF"[^]{0,80}?w:sz w:val="76"/);
  });

  it("defaults to the house dark cover", async () => {
    expect(panelOf((await parts()).doc())).toBe("0C0C18");
  });
});

describe("the running header and footer", () => {
  it("pins both to a fixed distance from the paper's edge", async () => {
    const doc = (await parts()).doc();
    const bodySect = [...doc.matchAll(/<w:pgMar[^>]*>/g)].map((m) => m[0])[1];

    // Without w:header / w:footer the bands drift with the content instead of staying put.
    expect(bodySect).toMatch(/w:header="600"/);
    expect(bodySect).toMatch(/w:footer="600"/);
    expect(bodySect).toMatch(/w:top="1080"/);
  });

  it("names the document and the agency in the header, split by a double slash", async () => {
    const header = (await parts()).read("word/header1.xml");

    expect(header).toContain("GROWING WEDGE+ // GITWORK");
    expect(header).toContain('<w:jc w:val="right"/>');
  });

  it("puts the address, the company number and the page on ONE footer line", async () => {
    const footer = (await parts()).read("word/footer1.xml");

    expect(footer).toContain(`GITWORK.CO.UK  ·  COMPANY NO. ${GITWORK.companyNumber}  ·  `);
    // One paragraph, so the three never split across lines or drift to opposite margins.
    expect(footer.match(/<w:p>/g)).toHaveLength(1);
    // begin / instruction / separate / result / end. Drop `separate` and the result run and Word
    // renders the number in its own default face beside our mono (§206).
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

  it("gives the cover NO band at all, not even an empty one", async () => {
    // An empty part still reserves a band — Word and LibreOffice give a referenced header a
    // minimum height, which on a zero-margin page shows as a ~13pt white strip along the top
    // edge. Measured on a render, not assumed (§215).
    const { doc, has } = await parts();
    const cover = doc().slice(0, doc().indexOf("</w:sectPr>"));

    expect(cover).not.toContain("headerReference");
    expect(cover).not.toContain("footerReference");
    expect(has("word/header2.xml")).toBe(false);
  });

  it("leaves room on page one for the paragraph that carries the section break", async () => {
    // At exactly the page height that 1pt paragraph spills and the document opens three pages
    // long with a blank second (§215).
    const doc = (await parts()).doc();
    const height = Number(/<w:trHeight w:val="(\d+)"/.exec(doc)?.[1]);
    const page = Number(/<w:pgSz w:w="\d+" w:h="(\d+)"/.exec(doc)?.[1]);

    // One twip — 1/1440 inch. A whole point short and the bleed loses its bottom edge.
    expect(height).toBeLessThan(page);
    expect(page - height).toBe(1);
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
