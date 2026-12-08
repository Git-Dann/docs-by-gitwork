/**
 * The Press footer: the facts on the left, the page number on the far right, one face throughout.
 *
 * Two things had gone wrong and both were invisible from the code that wrote them (§236):
 * the page number sat inline after a `·` instead of on the right edge, and it rendered in a
 * different face from the line it sits on, because `pageNumberField` carried its own near-copy of
 * the run properties that omitted `w:cs`.
 *
 * Asserted on the BYTES. The footer is a field — the reader computes its result — so the only
 * thing that can be checked ahead of a render is that every part of it names the same font and
 * that the tab stop is where the text edge is.
 */

import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { buildGitworkPressTemplate } from "@/server/documents/press-template";

const PAGE_WIDTH = 11906;
const BODY_MARGIN = 1080;

async function footerXml(): Promise<string> {
  const bytes = await buildGitworkPressTemplate({ title: "T", date: new Date("2026-12-08") });
  const zip = unzipSync(new Uint8Array(bytes));
  const name = Object.keys(zip).find(
    (k) =>
      /footer\d*\.xml$/.test(k) && new TextDecoder().decode(zip[k]).includes("GITWORK.CO.UK"),
  );
  expect(name, "no footer part carries the company line").toBeTruthy();
  return new TextDecoder().decode(zip[name!]);
}

describe("the Press footer", () => {
  it("puts the page number on a right tab stop at the text edge", async () => {
    const xml = await footerXml();
    const stop = /<w:tab w:val="right" w:pos="(\d+)"\/>/.exec(xml);
    expect(stop, "no right tab stop — the page number would sit inline again").toBeTruthy();
    // Measured from the margins Word is already using, so it holds at any page size.
    expect(Number(stop![1])).toBe(PAGE_WIDTH - BODY_MARGIN * 2);
    // …and something actually advances to it, before the field.
    expect(xml).toMatch(/<w:tab\/><\/w:r>[\s\S]*fldCharType="begin"/);
  });

  it("names one face for every run, the field and the paragraph mark", async () => {
    const xml = await footerXml();
    const fonts = new Set([...xml.matchAll(/w:ascii="([^"]+)"/g)].map((m) => m[1]));
    expect([...fonts]).toEqual(["JetBrains Mono"]);
    // `w:cs` too: its absence on the field's own copy is why the number came out wrong.
    expect(
      (xml.match(/<w:rFonts(?![^>]*w:cs=)/g) ?? []).length,
      "an rFonts without w:cs — a reader may pick its own face for that run",
    ).toBe(0);
    // The paragraph mark carries it as well, because a reader may format a field result from it.
    expect(xml).toMatch(/<w:spacing[^>]*\/><w:rPr>/);
  });

  it("still carries the company line, from the one filed copy of the number", async () => {
    const xml = await footerXml();
    expect(xml).toContain("GITWORK.CO.UK");
    expect(xml).toMatch(/COMPANY NO\. \d+/);
  });
});
