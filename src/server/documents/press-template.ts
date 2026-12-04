/**
 * The Gitwork Press template — what a new Word-compatible document starts as.
 *
 * WHY THIS IS A .docx AND NOT CSS
 * Press renders a real Word document, and the client opens the file we send them. A cover, a
 * running header and a footer drawn in the editor's chrome would vanish the moment that file left
 * Foundry. The branding has to live INSIDE the document — in its section properties, its header
 * and footer parts and its run formatting — which is what this module builds.
 *
 * WHY IT IS BUILT IN THREE STEPS RATHER THAN ONE
 * `createDocx()` is the obvious call and it is the wrong one here: it does not write header or
 * footer PARTS. It writes the reference into `document.xml` — as `r:id="undefined"`, pointing at a
 * relationship that does not exist — and emits no `word/header1.xml`. The result is not an
 * unbranded document, it is a broken one, and nothing short of unzipping the output shows it:
 * `tsc` passes, the build passes, and `parseDocx` round-trips the body quite happily.
 *
 * So instead:
 *   1. `baseScaffold()` zips a minimal OOXML package that already HAS the four header/footer parts
 *      and their relationships, using `fflate` (already a direct dependency).
 *   2. `parseDocx(..., { parseHeadersFooters: true })` reads it into the document model.
 *   3. The cover, header and footer content are filled in, and `repackDocx()` writes it back —
 *      which preserves every part it did not author, references intact.
 *
 * The scaffold is generated rather than committed so the branding stays reviewable in a diff: a
 * checked-in .docx is a zip, and nobody can see what changed inside one.
 *
 * Units are OOXML's own, and they are not forgiving:
 *   · twips on the page — 1 inch = 1440.
 *   · HALF-points for font size — `fontSize: 22` is 11pt, not 22pt.
 *   · twentieths of a point for line spacing — 276 is single spacing at 11pt.
 *   · colour is `{ rgb: "2563EB" }`, NOT the bare string. A bare string is dropped silently, which
 *     is how the first draft of this file lost every brand colour without failing anything.
 */

import { zipSync, strToU8 } from "fflate";
import { parseDocx, repackDocx } from "@casualoffice/docs/headless";
import type { PressCover } from "@/types/proposal";
import { embedPressFonts } from "@/server/documents/press-fonts";

/** 1 inch, in twips. */
const INCH = 1440;
/** US Letter, in twips — matches the scaffold's `pgSz`. */
const PAGE_WIDTH = 12240;

/**
 * Gitwork's faces, by the names Word looks for.
 *
 * ⚠️ A .docx carries font NAMES, not fonts: on a machine without Inter installed, Word substitutes,
 * so the document reads as Gitwork here and as something else on the client's screen. Embedding is
 * the fix and is NOT done. Foundry's fonts come from `@fontsource-variable/*`, which ship WOFF2
 * only where Word needs TTF, and Inter here is a variable font, so it also needs instancing to
 * static weights before it could be embedded.
 */
const DISPLAY = "DM Serif Display";
const BODY = "Inter";
const MONO = "JetBrains Mono";

/** Gitwork blue (--brand-500) and --text-1 / --text-3, as OOXML wants them: hex, no `#`. */
const BRAND = "2563EB";
const INK = "0F172A";
const MUTED = "475569";

/** The relationship ids the scaffold declares; the model is keyed by these after parsing. */
const REL = {
  headerDefault: "rIdHdrDefault",
  footerDefault: "rIdFtrDefault",
  headerFirst: "rIdHdrFirst",
  footerFirst: "rIdFtrFirst",
} as const;

type Run = Record<string, unknown>;
type Block = Record<string, unknown>;

function run(text: string, formatting: Record<string, unknown> = {}): Run {
  return {
    type: "run",
    content: [{ type: "text", text }],
    formatting: { fontFamily: { ascii: BODY, hAnsi: BODY }, fontSize: 22, ...formatting },
  };
}

function paragraph(content: Run[], formatting: Record<string, unknown> = {}): Block {
  return { type: "paragraph", content, formatting: { lineSpacing: 276, ...formatting } };
}

/** An empty line — the cover is the one place vertical rhythm is set by hand, not by a style. */
function spacer(): Block {
  return paragraph([]);
}

/**
 * The page number, as three runs.
 *
 * Word stores a field as begin / instruction / end rather than as a value, so this is not a
 * number — it is an instruction the reader evaluates. That is why the footer is right on page 40
 * of a document we never opened.
 */
function pageNumberField(formatting: Record<string, unknown>): Run[] {
  return [
    { type: "run", content: [{ type: "fieldChar", charType: "begin" }], formatting },
    { type: "run", content: [{ type: "instrText", text: " PAGE " }], formatting },
    // `separate`, then a RESULT run, then `end`. Without these two Word has nowhere to put the
    // number, so it renders the result in its own default face — which is exactly why the footer
    // read as mono "Gitwork" next to a serif, oversized "2" (§206). The "1" is a placeholder Word
    // overwrites on open; its formatting is what survives.
    { type: "run", content: [{ type: "fieldChar", charType: "separate" }], formatting },
    { type: "run", content: [{ type: "text", text: "1" }], formatting },
    { type: "run", content: [{ type: "fieldChar", charType: "end" }], formatting },
  ];
}

const OOXML_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const OOXML_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function headerFooterPart(tag: "hdr" | "ftr"): string {
  // Deliberately empty: every word in the header and footer is written by this module through the
  // document model, so the scaffold only has to make the PARTS exist.
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:${tag} xmlns:w="${OOXML_W}" xmlns:r="${OOXML_R}"><w:p/></w:${tag}>`;
}

/**
 * A minimal, valid .docx carrying the four header/footer parts, their relationships, and a
 * `sectPr` that references them. `titlePg` is what keeps the running header and footer OFF the
 * cover: it tells Word to use the `first` header and footer on page one, and those are left empty.
 * Without it the title is stamped across its own cover page.
 */
function baseScaffold(): Uint8Array {
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
${["header1", "header2"]
  .map(
    (n) =>
      `<Override PartName="/word/${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>`,
  )
  .join("\n")}
${["footer1", "footer2"]
  .map(
    (n) =>
      `<Override PartName="/word/${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>`,
  )
  .join("\n")}
</Types>`;

  const packageRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="${OOXML_R}/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const documentRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="${REL.headerDefault}" Type="${OOXML_R}/header" Target="header1.xml"/>
<Relationship Id="${REL.footerDefault}" Type="${OOXML_R}/footer" Target="footer1.xml"/>
<Relationship Id="${REL.headerFirst}" Type="${OOXML_R}/header" Target="header2.xml"/>
<Relationship Id="${REL.footerFirst}" Type="${OOXML_R}/footer" Target="footer2.xml"/>
</Relationships>`;

  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${OOXML_W}" xmlns:r="${OOXML_R}"><w:body>
<w:p/>
<w:sectPr>
<w:headerReference w:type="default" r:id="${REL.headerDefault}"/>
<w:footerReference w:type="default" r:id="${REL.footerDefault}"/>
<w:headerReference w:type="first" r:id="${REL.headerFirst}"/>
<w:footerReference w:type="first" r:id="${REL.footerFirst}"/>
<w:titlePg/>
<w:pgSz w:w="12240" w:h="15840"/>
<w:pgMar w:top="${INCH}" w:right="${INCH}" w:bottom="${INCH}" w:left="${INCH}" w:header="720" w:footer="720"/>
</w:sectPr></w:body></w:document>`;

  return zipSync({
    "[Content_Types].xml": strToU8(contentTypes),
    "_rels/.rels": strToU8(packageRels),
    "word/document.xml": strToU8(document),
    "word/_rels/document.xml.rels": strToU8(documentRels),
    "word/header1.xml": strToU8(headerFooterPart("hdr")),
    "word/header2.xml": strToU8(headerFooterPart("hdr")),
    "word/footer1.xml": strToU8(headerFooterPart("ftr")),
    "word/footer2.xml": strToU8(headerFooterPart("ftr")),
  });
}

/**
 * The three front covers a Press document can start with.
 *
 * `light` is the house cover. `dark` is the same cover inverted, for a document that will be read
 * on screen or printed on a deck-style job. `simple` drops the display face and the colour
 * entirely — one line of body text — for the documents nobody wants a statement cover on: an NDA,
 * a change order, anything a client just needs to sign.
 *
 * ⚠️ `dark` shades the cover PARAGRAPHS, margin to margin. It is not full bleed, because OOXML has
 * no per-section page background — `w:background` is document-wide, so using it would make page
 * forty dark too. A band is the honest version of this in a .docx; a bleed needs a background
 * image, which is a bigger change than a cover variant. (§213)
 */
// Re-exported for the callers that already reach for it here; it LIVES in @/types/proposal
// so the client bundle can have it without this module's `node:fs` (§213).
export { PRESS_COVERS, type PressCover } from "@/types/proposal";

/** Paper (where the cover is shaded) and the three ink weights, per variant. */
const COVER_PALETTE: Record<PressCover, { fill?: string; eyebrow: string; title: string; quiet: string }> = {
  light: { eyebrow: BRAND, title: INK, quiet: MUTED },
  dark: { fill: INK, eyebrow: "93C5FD", title: "FFFFFF", quiet: "CBD5E1" },
  simple: { eyebrow: MUTED, title: INK, quiet: MUTED },
};

export interface PressTemplateOptions {
  /** The document's title — on the cover, and in the running header. */
  title: string;
  /** The client it is for, under the title. Omitted for an internal document. */
  clientName?: string;
  /** Foundry's document number (e.g. `PROP-2026-014`), in the cover eyebrow. */
  documentNumber?: string;
  /** Which front cover to start with. Defaults to the house `light` cover. */
  cover?: PressCover;
  /** Overrides today's date on the cover. Only so tests can assert a fixed string. */
  date?: Date;
}

/**
 * Build the starting .docx for a new Press document.
 *
 * Returns the bytes, ready to write to `Document.pressDoc`. This module knows nothing about
 * Prisma — the caller owns storage, which is what lets it be tested without a database.
 */
export async function buildGitworkPressTemplate(
  options: PressTemplateOptions,
): Promise<ArrayBuffer> {
  const { title, clientName, documentNumber, cover = "light", date = new Date() } = options;

  const scaffold = baseScaffold();
  const doc = await parseDocx(
    scaffold.buffer.slice(
      scaffold.byteOffset,
      scaffold.byteOffset + scaffold.byteLength,
    ) as ArrayBuffer,
    { parseHeadersFooters: true },
  );

  const packaged = doc.package as unknown as {
    document: { content: Block[] };
    headers?: Map<string, { content: Block[] }>;
    footers?: Map<string, { content: Block[] }>;
  };

  const printed = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);

  // ── The cover ───────────────────────────────────────────────────────────────────────────
  // Mono eyebrow, serif title, then the quiet facts — the same order the Blocks cover uses, so a
  // Press document and a Blocks document read as the same house.
  const ink = COVER_PALETTE[cover];
  // `dark` is a shaded band, so every cover paragraph carries the fill — including the blank
  // spacers, or the band would be striped with white gaps.
  const band = ink.fill ? { shading: { fill: { rgb: ink.fill }, pattern: "clear" as const } } : {};
  const line = (content: Run[]) => paragraph(content, band);
  const gap = () => line([]);

  packaged.document.content = [
    gap(),
    gap(),
    ...(cover === "simple" ? [] : [gap()]),
    line([
      run(documentNumber ? `GITWORK // ${documentNumber}` : "GITWORK", {
        fontFamily: { ascii: MONO, hAnsi: MONO },
        fontSize: 18,
        bold: true,
        color: { rgb: ink.eyebrow },
      }),
    ]),
    gap(),
    line([
      run(title, {
        // The simple cover is deliberately set in the body face at body-ish size: it is a label,
        // not a statement.
        fontFamily: cover === "simple"
          ? { ascii: BODY, hAnsi: BODY }
          : { ascii: DISPLAY, hAnsi: DISPLAY },
        fontSize: cover === "simple" ? 36 : 72, // 18pt / 36pt
        bold: cover === "simple",
        color: { rgb: ink.title },
      }),
    ]),
    gap(),
    ...(clientName
      ? [line([run(`Prepared for ${clientName}`, { fontSize: 24, color: { rgb: ink.quiet } })])]
      : []),
    line([run(printed, { fontSize: 20, color: { rgb: ink.quiet } })]),
    ...(ink.fill ? [gap(), gap(), gap()] : []),

    // Everything above is the cover; the document proper starts on page two.
    paragraph([{ type: "run", content: [{ type: "break", breakType: "page" }], formatting: {} }]),
    paragraph([run("")]),
  ];

  // ── Running header and footer ──────────────────────────────────────────────────────────
  // Only the `default` parts are written. The `first` pair stay empty, which together with the
  // scaffold's `titlePg` is what keeps the cover clean.
  const quiet = { fontFamily: { ascii: MONO, hAnsi: MONO }, fontSize: 16, color: { rgb: MUTED } };

  const defaultHeader = packaged.headers?.get(REL.headerDefault);
  if (defaultHeader) {
    defaultHeader.content = [
      paragraph([run(title, { fontSize: 16, color: { rgb: MUTED } })], { alignment: "right" }),
    ];
  }

  const defaultFooter = packaged.footers?.get(REL.footerDefault);
  if (defaultFooter) {
    defaultFooter.content = [
      paragraph(
        [
          run("Gitwork", quiet),
          // A right-aligned tab stop at the right margin, so the wordmark sits left and the page
          // number sits right rather than the pair drifting together against one edge.
          { type: "run", content: [{ type: "tab" }], formatting: quiet },
          ...pageNumberField(quiet),
        ],
        {
          tabs: [{ position: PAGE_WIDTH - INCH * 2, alignment: "right" }],
        },
      ),
    ];
  }

  // The faces go in LAST, over the packed file: `repackDocx` owns `fontTable` as a known part
  // and would re-serialise the model's version over anything written through it (§209).
  return embedPressFonts(await repackDocx(doc));
}
