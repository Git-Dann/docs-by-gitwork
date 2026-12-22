/**
 * Embedding the house faces into a Press document. They are the same four for every business;
 * a business's document theme picks which of them its headings and body use (§423).
 *
 * WHY THIS EXISTS
 * A .docx carries font NAMES, not fonts. Name "Inter" and a reader without Inter installed sees
 * Word's substitute — so the document looks branded on our screens and like something else
 * on the client's, which is the opposite of the point of branding it. Embedding puts the actual
 * outlines in the file (ECMA-376 Part 1, §15.2.13).
 *
 * WHY THE FONTS ARE .ttf IN `public/`, AND WHY THEY ARE COMMITTED
 * Foundry's fonts come from `@fontsource*`, which ships **WOFF2 only**, and Word reads TrueType.
 * The four faces here were decompressed once with `wawoff2` (`scripts/build-press-fonts.mjs`) and
 * committed as the artifacts, so neither the build nor the running server needs a WOFF2 decoder.
 * They sit in `public/` because the Dockerfile copies that directory wholesale; `src/` does not
 * ship, since the image is a Next **standalone** build that contains only traced files. A font
 * under `src/` would work locally and be missing in production.
 *
 * Inter is taken from the NON-variable `@fontsource/inter` package. The variable font Foundry uses
 * on the web would embed as a variable TTF, which Word handles poorly; static cuts are what Word
 * expects. All three families are OFL, which permits embedding and redistribution — their licences
 * are committed beside them.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { strToU8, unzipSync, zipSync } from "fflate";

const OOXML_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const OOXML_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

/**
 * The obfuscation key, as a GUID.
 *
 * Word does not care what it is — it only has to match the key the font data was scrambled with —
 * so this is a constant rather than a fresh GUID per document. That keeps the bytes of two
 * templates built from the same inputs identical, which is what lets the tests assert on them.
 */
const FONT_KEY = "{B1C2D3E4-5F60-4718-9A2B-3C4D5E6F7081}";

interface EmbeddedFace {
  /** The file in `public/fonts/press`. */
  file: string;
  /** The `w:font w:name` it is embedded under — must match what the runs ask for. */
  family: string;
  /** Regular or bold; Word wants them under one `w:font` element per family. */
  weight: "regular" | "bold" | "italic";
}

export const FACES: readonly EmbeddedFace[] = [
  { file: "Inter-Regular.ttf", family: "Inter", weight: "regular" },
  { file: "Inter-Bold.ttf", family: "Inter", weight: "bold" },
  { file: "DMSerifDisplay-Regular.ttf", family: "DM Serif Display", weight: "regular" },
  { file: "JetBrainsMono-Regular.ttf", family: "JetBrains Mono", weight: "regular" },
  // Fraunces is the cover title's face in the house template (§215); its accent clause is italic.
  { file: "Fraunces-Regular.ttf", family: "Fraunces", weight: "regular" },
  { file: "Fraunces-Bold.ttf", family: "Fraunces", weight: "bold" },
  { file: "Fraunces-Italic.ttf", family: "Fraunces", weight: "italic" },
];

/** `w:embedRegular` / `w:embedBold` / `w:embedItalic` — the element name carries the cut. */
const EMBED_ELEMENT = { regular: "embedRegular", bold: "embedBold", italic: "embedItalic" } as const;

/** Where the committed .ttf files live, relative to the server's working directory. */
export const FONT_DIR = join(process.cwd(), "public", "fonts", "press");

/**
 * Scramble the first 32 bytes, which is what makes a `.odttf`.
 *
 * The key is the GUID read BACKWARDS in byte pairs — not the order the GUID is written in. Get
 * that wrong and Word reports the file as corrupt rather than ignoring the font, so this is worth
 * reading twice: strip the braces and dashes, then take hex pairs from the END.
 */
function obfuscate(font: Uint8Array, guid: string): Uint8Array {
  const hex = guid.replace(/[{}-]/g, "");
  const key = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) {
    key[i] = Number.parseInt(hex.slice(30 - i * 2, 32 - i * 2), 16);
  }

  const out = new Uint8Array(font.length);
  out.set(font);
  for (let i = 0; i < 32; i += 1) out[i] ^= key[i % 16];
  return out;
}

/** Undo `obfuscate` — the operation is its own inverse, named so tests read clearly. */
export const deobfuscate = obfuscate;

function fontTableXml(ids: Map<string, string>): string {
  const families = [...new Set(FACES.map((face) => face.family))];
  const fonts = families
    .map((family) => {
      const embeds = FACES.filter((face) => face.family === family)
        .map(
          (face) =>
            `<w:${EMBED_ELEMENT[face.weight]} r:id="${ids.get(face.file)}" w:fontKey="${FONT_KEY}" w:subsetted="0"/>`,
        )
        .join("");
      return `<w:font w:name="${family}">${embeds}</w:font>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:fonts xmlns:w="${OOXML_W}" xmlns:r="${OOXML_R}">${fonts}</w:fonts>`;
}

/**
 * `<w:embedTrueTypeFonts/>` is the switch. Without it the font parts are carried in the package
 * and ignored, and the reader substitutes exactly as if they were not there — a silent failure
 * that looks identical to not embedding at all.
 */
const SETTINGS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="${OOXML_W}"><w:embedTrueTypeFonts/></w:settings>`;

/**
 * Add the font parts to a finished .docx.
 *
 * Done AFTER the document is packed rather than through the document model, because `repackDocx`
 * owns `fontTable` as a known part and would re-serialise whatever the model held over the top.
 * Post-processing the zip keeps the whole mechanism in one readable place.
 *
 * Returns the bytes unchanged if the fonts are not on disk: a document with substituted fonts is
 * worth more than no document. `press-fonts.test.ts` asserts they ARE there, so a move or a
 * Dockerfile change fails the build rather than quietly shipping unembedded documents.
 */
export function embedPressFonts(docx: ArrayBuffer): ArrayBuffer {
  let faces: Array<EmbeddedFace & { data: Uint8Array }>;
  try {
    faces = FACES.map((face) => ({ ...face, data: new Uint8Array(readFileSync(join(FONT_DIR, face.file))) }));
  } catch {
    return docx;
  }

  const zip = unzipSync(new Uint8Array(docx));
  const ids = new Map<string, string>();

  faces.forEach((face, index) => {
    const id = `rIdFont${index + 1}`;
    ids.set(face.file, id);
    zip[`word/fonts/font${index + 1}.odttf`] = obfuscate(face.data, FONT_KEY) as Uint8Array<ArrayBuffer>;
  });

  zip["word/fontTable.xml"] = strToU8(fontTableXml(ids));
  zip["word/settings.xml"] = strToU8(SETTINGS_XML);

  // Relationships: each font part, plus the two new document-level parts.
  const relsPath = "word/_rels/document.xml.rels";
  const rels = new TextDecoder().decode(zip[relsPath]);
  const added = [
    ...faces.map(
      (face, index) =>
        `<Relationship Id="${ids.get(face.file)}" Type="${OOXML_R}/font" Target="fonts/font${index + 1}.odttf"/>`,
    ),
    `<Relationship Id="rIdFontTable" Type="${OOXML_R}/fontTable" Target="fontTable.xml"/>`,
    `<Relationship Id="rIdSettings" Type="${OOXML_R}/settings" Target="settings.xml"/>`,
  ].join("");
  zip[relsPath] = strToU8(rels.replace("</Relationships>", `${added}</Relationships>`));

  // Content types. A part present in the zip but absent here makes the file unopenable, so the
  // two XML parts need Overrides and the .odttf extension needs a Default.
  const typesPath = "[Content_Types].xml";
  const types = new TextDecoder().decode(zip[typesPath]);
  const overrides =
    `<Default Extension="odttf" ContentType="application/vnd.openxmlformats-officedocument.obfuscatedFont"/>` +
    `<Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/>` +
    `<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>`;
  zip[typesPath] = strToU8(types.replace("</Types>", `${overrides}</Types>`));

  const out = zipSync(zip);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}
