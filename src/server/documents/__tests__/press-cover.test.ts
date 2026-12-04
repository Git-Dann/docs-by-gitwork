/**
 * Adding a cover to a document that already exists, asserted on the bytes.
 *
 * The risk here is not the cover — `press-template.test.ts` covers that — it is what happens to a
 * document that already HAS one, and to a file that is not ours. A menu item invites both (§221).
 */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { parseDocx } from "@casualoffice/docs/headless";

import { CoverRefused, COVER_OPEN, insertCover } from "@/server/documents/press-cover";
import { buildGitworkPressTemplate } from "@/server/documents/press-template";

const FIXED = new Date("2026-11-26T00:00:00Z");

/** A plain .docx with no Gitwork cover — the shape a client's own file arrives in. */
function plainDocx(): ArrayBuffer {
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const out = zipSync({
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
        `</Types>`,
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
    ),
    "word/document.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<w:document xmlns:w="${W}"><w:body>` +
        `<w:p><w:r><w:t>Their own words.</w:t></w:r></w:p>` +
        `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/>` +
        `<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>` +
        `</w:body></w:document>`,
    ),
  });
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}

const read = (bytes: ArrayBuffer, part: string) =>
  strFromU8(unzipSync(new Uint8Array(bytes))[part]!);
const names = (bytes: ArrayBuffer) => Object.keys(unzipSync(new Uint8Array(bytes)));

describe("inserting a cover", () => {
  it("puts it on a client's own document, and keeps their content", async () => {
    const out = insertCover(plainDocx(), { title: "Growing Wedge+", date: FIXED });
    const doc = read(out, "word/document.xml");

    expect(doc).toContain("Their own words.");
    expect(doc).toContain(COVER_OPEN);
    expect(doc.indexOf(COVER_OPEN)).toBeLessThan(doc.indexOf("Their own words."));
    expect(names(out)).toContain("word/media/gitwork-cover.png");
  });

  it("bleeds to THEIR page size, not ours", async () => {
    // The fixture is US Letter. A cover sized to our A4 would leave a white band down the side.
    const doc = read(insertCover(plainDocx(), { title: "T", date: FIXED }), "word/document.xml");
    const extent = /<wp:extent cx="(\d+)" cy="(\d+)"\/>/.exec(doc);

    expect(Number(extent?.[1])).toBe(Math.round((12240 / 1440) * 914400));
    expect(Number(extent?.[2])).toBe(Math.round((15840 / 1440) * 914400));
  });

  it("quietens page one so the body's header does not print on the cover", async () => {
    const doc = read(insertCover(plainDocx(), { title: "T", date: FIXED }), "word/document.xml");

    expect(doc).toContain("<w:titlePg/>");
    expect(doc).toContain('w:type="first"');
  });

  it("REPLACES an existing cover rather than stacking a second one", async () => {
    // A menu item invites exactly this.
    // Distinctive titles: "First" would also match the relationship id `rIdGwHdrFirst`, which is
    // how this assertion first failed on working code.
    const once = insertCover(plainDocx(), { title: "Zaphod", date: FIXED });
    const twice = insertCover(once, { title: "Trillian", date: FIXED });
    const doc = read(twice, "word/document.xml");

    expect(doc.split(COVER_OPEN).length - 1).toBe(1);
    expect(doc).toContain("Trillian");
    expect(doc).not.toContain("Zaphod");
    expect(doc).toContain("Their own words.");
  });

  it("REPLACES the cover the TEMPLATE built, not just one it built itself", async () => {
    // ⚠️ The regression this exists for. The test above inserts twice with the same function, so
    // there is always a fence of its own to find — it passes even when the template emits its
    // cover unfenced. The real path is template → Insert → Cover, and on that path the cover was
    // STACKED: a Gitwork document went from two pages to three, with the old cover still behind
    // the new one. Caught by driving the editor, not by a unit test.
    const fromTemplate = await buildGitworkPressTemplate({
      title: "Zaphod",
      cover: "dark",
      date: FIXED,
    });
    const recovered = insertCover(fromTemplate, { title: "Trillian", cover: "light", date: FIXED });
    const doc = read(recovered, "word/document.xml");

    expect(doc.split(COVER_OPEN).length - 1).toBe(1);
    expect(doc).toContain("Trillian");
    expect(doc).not.toContain("Zaphod");
  });

  it("still opens in the editor's own reader", async () => {
    const out = insertCover(plainDocx(), { title: "T", date: FIXED });

    await expect(parseDocx(out, { parseHeadersFooters: true })).resolves.toBeTruthy();
  });

  it("works on a document the template itself made", async () => {
    const made = await buildGitworkPressTemplate({ title: "Made", cover: "dark", date: FIXED });
    const out = insertCover(made, { title: "Made", cover: "light", date: FIXED });

    await expect(parseDocx(out, { parseHeadersFooters: true })).resolves.toBeTruthy();
  });

  it("refuses something that is not a Word document", () => {
      const junk = zipSync({ "hello.txt": strToU8("not a docx") });
    const bytes = junk.buffer.slice(junk.byteOffset, junk.byteOffset + junk.byteLength) as ArrayBuffer;

    expect(() => insertCover(bytes, { title: "T" })).toThrow(CoverRefused);
  });
});
