/**
 * Writing a Press body — asserted on the BYTES, not on the code that wrote them (§238).
 *
 * The thing that can go wrong here is not the markdown parsing; it is collateral damage. A body
 * writer that quietly dropped the cover, the section properties or the embedded fonts would still
 * produce a document that opens, and only someone looking at page one would notice. So most of
 * this checks what SURVIVED.
 */

import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { PressBodyRefused, setPressBody } from "@/server/documents/press-body";
import { COVER_CLOSE, COVER_OPEN, buildGitworkPressTemplate } from "@/server/documents/press-template";

async function template() {
  const buffer = await buildGitworkPressTemplate({
    title: "Booking flow review",
    clientName: "Big Wedge",
    date: new Date("2026-12-08T00:00:00Z"),
  });
  return new Uint8Array(buffer);
}

function parts(docx: Uint8Array) {
  const files = unzipSync(docx);
  return {
    names: Object.keys(files),
    xml: new TextDecoder().decode(files["word/document.xml"]),
  };
}

describe("setPressBody", () => {
  it("keeps the cover, the furniture and the fonts", async () => {
    const before = await template();
    const beforeParts = parts(before);

    const after = parts(setPressBody(before, "# Heading\n\nA paragraph."));

    // Every part still there, cover picture and obfuscated fonts included.
    expect(after.names.sort()).toEqual(beforeParts.names.sort());
    expect(after.names).toContain("word/fontTable.xml");
    expect(after.names.filter((n) => n.startsWith("word/fonts/")).length).toBeGreaterThan(0);

    // The cover block is byte-identical, and there is still exactly one of it.
    const cover = (xml: string) => xml.slice(xml.indexOf(COVER_OPEN), xml.indexOf(COVER_CLOSE));
    expect(cover(after.xml)).toBe(cover(beforeParts.xml));
    expect(after.xml.split(COVER_OPEN).length - 1).toBe(1);

    // The section properties — page size, margins, the header/footer references and titlePg.
    const sect = (xml: string) => xml.slice(xml.indexOf("<w:sectPr"));
    expect(sect(after.xml)).toBe(sect(beforeParts.xml));
  });

  it("writes headings, bullets, numbers and inline emphasis", async () => {
    const { xml } = parts(
      setPressBody(
        await template(),
        "# Title\n## Sub\n- a **bold** point\n1. first *step*\nPlain `code` line.",
      ),
    );
    const body = xml.slice(xml.indexOf(COVER_CLOSE));

    expect(body).toContain('w:ascii="Fraunces"'); // headings in the display face
    expect(body).toContain("•"); // a literal bullet, since there is no numbering part
    // A real tab element, not a tab character inside the text, which readers treat as a space (§337).
    expect(body).toContain('<w:t xml:space="preserve">1.</w:t><w:tab/>');
    expect(body).not.toMatch(/<w:t[^>]*>[^<]*\t/);
    expect(body).toContain("<w:b/>");
    expect(body).toContain("<w:i/>");
    expect(body).toContain('w:ascii="JetBrains Mono"'); // `code`
    // The markers themselves are gone, not left as text.
    expect(body).not.toContain("**bold**");
  });

  it("escapes markup rather than letting it into the XML", async () => {
    const { xml } = parts(await template().then((d) => setPressBody(d, "5 < 6 & <w:p/> too")));
    expect(xml).toContain("5 &lt; 6 &amp; &lt;w:p/&gt; too");
  });

  it("replaces the body rather than appending to it", async () => {
    const once = setPressBody(await template(), "First version.");
    const twice = setPressBody(once, "Second version.");
    const { xml } = parts(twice);
    expect(xml).toContain("Second version.");
    expect(xml).not.toContain("First version.");
  });

  it("leaves a paragraph behind when given nothing", async () => {
    const { xml } = parts(setPressBody(await template(), "   \n\n  "));
    expect(xml.slice(xml.indexOf(COVER_CLOSE))).toContain("<w:p/>");
  });

  it("refuses a document it did not make", () => {
    // No `sectPr`: a file whose body it cannot find the end of. Cutting on a guess would destroy
    // a client's own .docx.
    const strange = zipSync({
      "word/document.xml": strToU8("<w:document><w:body><w:p/></w:body></w:document>"),
    });
    expect(() => setPressBody(strange, "x")).toThrow(PressBodyRefused);
  });

  it("refuses a file that is not a Word document at all", () => {
    const notWord = zipSync({ "hello.txt": strToU8("hi") });
    expect(() => setPressBody(notWord, "x")).toThrow(PressBodyRefused);
  });
});
