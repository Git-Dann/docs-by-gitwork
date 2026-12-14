/**
 * Adding to the end of a Press document (§345): what was there survives, the new text lands before
 * the body's section properties, and links are numbered after the ones already in the file.
 */

import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { rolesInText, docxText, signatureMarkdown } from "@/lib/press-signature";
import { appendPressBody, setPressBody } from "@/server/documents/press-body";
import { buildGitworkPressTemplate } from "@/server/documents/press-template";

async function template() {
  return new Uint8Array(await buildGitworkPressTemplate({ title: "Review", clientName: "Big Wedge", date: new Date("2026-12-08T00:00:00Z") }));
}
const xmlOf = (docx: Uint8Array) => new TextDecoder().decode(unzipSync(docx)["word/document.xml"]);
const relsOf = (docx: Uint8Array) => new TextDecoder().decode(unzipSync(docx)["word/_rels/document.xml.rels"]);

describe("appendPressBody", () => {
  it("keeps the body and adds after it, before the section properties", async () => {
    const first = setPressBody(await template(), "# First\n\nKeep me.");
    const xml = xmlOf(appendPressBody(first, "## Second\n\nAdded."));
    expect(xml.indexOf("Keep me.")).toBeGreaterThan(-1);
    expect(xml.indexOf("Keep me.")).toBeLessThan(xml.indexOf("Added."));
    expect(xml.indexOf("Added.")).toBeLessThan(xml.lastIndexOf("<w:sectPr"));
    expect(xml.trimEnd().endsWith("</w:document>")).toBe(true);
  });

  it("numbers new links after the ones already there", async () => {
    const first = setPressBody(await template(), "[One](https://one.example)");
    const both = appendPressBody(first, "[Two](https://two.example)");
    const rels = relsOf(both);
    expect(rels).toContain('Id="rIdPressLink1"');
    expect(rels).toContain('Id="rIdPressLink2"');
    expect(rels).toMatch(/rIdPressLink1"[^>]*Target="https:\/\/one\.example"/);
    expect(rels).toMatch(/rIdPressLink2"[^>]*Target="https:\/\/two\.example"/);
    expect(xmlOf(both)).toContain('r:id="rIdPressLink2"');
  });

  it("adds to a .docx that wasn't made here, with no section properties", () => {
    const xml =
      '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Theirs</w:t></w:r></w:p></w:body></w:document>';
    const docx = zipSync({ "word/document.xml": strToU8(xml) });
    const out = xmlOf(appendPressBody(docx, "Ours"));
    expect(out.indexOf("Theirs")).toBeLessThan(out.indexOf("Ours"));
    expect(out.indexOf("Ours")).toBeLessThan(out.indexOf("</w:body>"));
  });

  it("a signature block carries DocuSeal fields for each party", async () => {
    const signed = appendPressBody(await template(), signatureMarkdown("both"));
    expect(rolesInText(docxText(xmlOf(signed)))).toEqual(["Client", "Company"]);
    const clientOnly = appendPressBody(await template(), signatureMarkdown("client"));
    expect(rolesInText(docxText(xmlOf(clientOnly)))).toEqual(["Client"]);
  });
});
