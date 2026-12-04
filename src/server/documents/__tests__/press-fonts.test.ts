import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { FACES, FONT_DIR, deobfuscate } from "@/server/documents/press-fonts";
import { buildGitworkPressTemplate } from "@/server/documents/press-template";

/**
 * Embedding fails SILENTLY when it fails. A reader that cannot use the font parts — a missing
 * content type, a key that does not match the scrambled bytes, a missing `<w:embedTrueTypeFonts/>`
 * — substitutes exactly as if nothing were embedded, which looks identical to not having tried.
 * So every assertion here reads the bytes of the package rather than the code that wrote them.
 */

const FILES = [
  "Inter-Regular.ttf",
  "Inter-Bold.ttf",
  "DMSerifDisplay-Regular.ttf",
  "JetBrainsMono-Regular.ttf",
];

async function parts() {
  const bytes = await buildGitworkPressTemplate({ title: "Northwind", date: new Date("2026-12-03") });
  const zip = unzipSync(new Uint8Array(bytes));
  return { zip, read: (n: string) => strFromU8(zip[n]!), names: Object.keys(zip) };
}

describe("the fonts are on disk where the image will find them", () => {
  it("has every face committed under public/", () => {
    // `public/` is what the Dockerfile copies wholesale; the image is a standalone build, so a
    // font under `src/` would work locally and be missing in production. If these move, this
    // fails rather than production quietly shipping substituted documents.
    for (const file of FILES) {
      expect(existsSync(join(FONT_DIR, file)), `${file} is missing from ${FONT_DIR}`).toBe(true);
    }
  });

  it("ships real TrueType, not a renamed WOFF2", () => {
    // `00010000` is the sfnt version tag. A WOFF2 starts `wOF2`, and Word would reject it.
    for (const file of FILES) {
      const head = readFileSync(join(FONT_DIR, file)).subarray(0, 4).toString("hex");
      expect(head, `${file} is not TrueType`).toBe("00010000");
    }
  });
});

describe("the document carries the faces", () => {
  it("has a font part for each one", async () => {
    const { names } = await parts();

    expect(names.filter((n) => n.startsWith("word/fonts/")).sort()).toEqual(
      // One part per CUT, not per family: Fraunces alone is three (§214).
      FACES.map((_, index) => `word/fonts/font${index + 1}.odttf`).sort(),
    );
  });

  it("scrambles them so the key actually recovers the font", async () => {
    // The real risk: the obfuscation key is the GUID read BACKWARDS in byte pairs. Written
    // forwards, Word calls the file corrupt. Undoing it here and finding the sfnt tag is the only
    // way to know we got the direction right.
    const { zip, read } = await parts();
    const key = /w:fontKey="([^"]+)"/.exec(read("word/fontTable.xml"))?.[1];
    expect(key, "no fontKey in fontTable.xml").toBeTruthy();

    const recovered = deobfuscate(zip["word/fonts/font1.odttf"]!, key!);
    expect(Buffer.from(recovered.subarray(0, 4)).toString("hex")).toBe("00010000");
    // And it is byte-for-byte the file we committed, not merely something TrueType-shaped.
    expect(Buffer.from(recovered).equals(readFileSync(join(FONT_DIR, FILES[0])))).toBe(true);
  });

  it("names every family the document actually asks for", async () => {
    const { read } = await parts();
    const table = read("word/fontTable.xml");

    for (const family of ["Inter", "DM Serif Display", "JetBrains Mono"]) {
      expect(table, `${family} is used in the document but not embedded`).toContain(
        `w:name="${family}"`,
      );
    }
    // Bold has to be its own embed, under the same family.
    expect(table).toContain("w:embedBold");
  });

  it("turns embedding ON", async () => {
    // Without this the parts are carried and ignored — substituted exactly as if absent.
    const { read } = await parts();

    expect(read("word/settings.xml")).toContain("embedTrueTypeFonts");
  });

  it("declares the content types, or the file will not open", async () => {
    const { read } = await parts();
    const types = read("[Content_Types].xml");

    expect(types).toContain("obfuscatedFont");
    expect(types).toContain("/word/fontTable.xml");
    expect(types).toContain("/word/settings.xml");
  });

  it("resolves every font relationship", async () => {
    const { read } = await parts();
    const rels = read("word/_rels/document.xml.rels");
    const table = read("word/fontTable.xml");

    for (const id of [...table.matchAll(/r:id="([^"]+)"/g)].map((m) => m[1])) {
      expect(rels, `${id} is referenced but has no relationship`).toContain(`Id="${id}"`);
    }
    expect(rels).toContain("fontTable.xml");
    expect(rels).toContain("settings.xml");
  });
});

describe("Fraunces, the cover face", () => {
  it("embeds all three cuts under one family, each with its own element", async () => {
    const table = (await parts()).read("word/fontTable.xml");
    const fraunces = /<w:font w:name="Fraunces">([\s\S]*?)<\/w:font>/.exec(table)?.[1] ?? "";

    // A run asking for bold-italic Fraunces falls back to a synthesised slant if the cut is
    // missing, which is exactly the "looks nearly right" failure embedding exists to prevent.
    expect(fraunces).toContain("w:embedRegular");
    expect(fraunces).toContain("w:embedBold");
    expect(fraunces).toContain("w:embedItalic");
  });

  it("ships the licence beside the files", () => {
    expect(existsSync(join(FONT_DIR, "LICENSE-Fraunces.txt"))).toBe(true);
  });
});
