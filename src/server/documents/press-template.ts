/**
 * The Gitwork Press template — what a new Word-compatible document starts as.
 *
 * WHY THE WHOLE PACKAGE IS WRITTEN BY HAND
 * The first version built the cover through `@casualoffice/docs`'s document model. The model has
 * no way to express the two things the house cover actually needs — a mid-body section break, and
 * a table whose cell is the page — so the cover came out as shaded paragraphs inside the margins:
 * a dark band with a white frame round it (§213). This module now emits the OOXML directly. A
 * template is a static starting file, so there is nothing the model was buying. `press-template`
 * tests parse the result with `parseDocx` to prove the editor can still open what we write.
 *
 * HOW THE COVER BLEEDS TO THE EDGE
 * Two sections. The FIRST has every margin set to zero and holds a single-cell table as wide as
 * the sheet, with the panel colour as its cell fill — so the colour runs to all four edges, and
 * the cover's own padding is the cell's padding. The SECOND restores the 0.75in body margins and
 * carries the running header and footer. This is the same construction as the house Gitwork
 * templates in Google Docs, which is deliberate: it is what Docs produces, so these files
 * round-trip to Docs and back without the cover falling apart. It needs no image, no anchoring
 * and no `w:background` (which is document-wide and would darken page forty too).
 *
 * GEOMETRY
 * A4, matching the house templates — not Letter. Twips throughout (1in = 1440, 1pt = 20), except
 * `w:sz`, which is HALF-points, and the drawing extents, which are EMU (1in = 914400).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { deflateSync } from "node:zlib";

import { GITWORK } from "@/lib/gitwork";
import type { WorkspaceIdentity } from "@/lib/workspace-identity";
import { ooxmlHex, type DocTheme } from "@/lib/doc-theme";
import { embedPressFonts } from "@/server/documents/press-fonts";
import type { PressCover } from "@/types/proposal";

export { PRESS_COVERS, type PressCover } from "@/types/proposal";

export const OOXML_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
export const OOXML_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const NS_WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
export const NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main";
export const NS_PIC = "http://schemas.openxmlformats.org/drawingml/2006/picture";

/** A4 and the body margins the house templates use, in twips. */
export const PAGE = { width: 11906, height: 16838 };
/** The panel overshoots the sheet so rounding cannot leave a hairline down an edge. */
const BLEED = 40;
const BODY_MARGIN = 1080; // 54pt
const HEADER_MARGIN = 600; // 30pt
/** Cell padding: 64pt / 48pt / 60pt, as measured off the house cover. */
const CELL_PAD = { top: 1280, bottom: 960, side: 1200 };

// Exported because `press-body.ts` sets the document's own text in the same three faces. One
// place names them; a second copy is a second thing to get wrong when a face changes.
export const DISPLAY = "Fraunces";
export const BODY = "Inter";
export const MONO = "JetBrains Mono";

/**
 * The cover palettes.
 *
 * `dark` and `light` are the same cover in two grounds. `simple` is the stripped version — no
 * standfirst, and the title carries the accent itself rather than handing it to a second clause.
 */
interface Palette {
  /** The panel the whole page is painted with. */
  panel: string;
  /** Headline and value text. */
  ink: string;
  /** The violet. Unchanged between grounds: it reads on both. */
  accent: string;
  /** The standfirst. */
  body: string;
  /** Field labels and the tagline. */
  quiet: string;
  /** Which circular mark reads on this ground. */
  mark: string;
}

/**
 * The palette for a business's cover (§423): its primary colour as the accent and, on the dark
 * grounds, its secondary colour as the panel. No theme (Gitwork, always): the house palette itself.
 */
export function themedPalette(cover: PressCover, theme: DocTheme | null | undefined): Palette {
  const base = PALETTES[cover];
  if (!theme) return base;
  return {
    ...base,
    ...(theme.primaryHex ? { accent: ooxmlHex(theme.primaryHex) } : {}),
    ...(theme.secondaryHex && cover !== "light" ? { panel: ooxmlHex(theme.secondaryHex) } : {}),
  };
}

/**
 * What `setPressBody` / `appendPressBody` need to write a business's body in its own theme (§423).
 * Gitwork: nothing, so its body is written exactly as before.
 */
export function pressBodyOptions(
  identity: WorkspaceIdentity | null | undefined,
  theme: DocTheme | null | undefined,
): { accent?: string; headingFont?: string; bodyFont?: string } {
  if (!identity || identity.isGitwork) return {};
  const accent = theme?.primaryHex ?? identity.accentHex;
  return {
    ...(accent ? { accent: ooxmlHex(accent) } : {}),
    ...(theme ? { headingFont: theme.headingFont.family, bodyFont: theme.bodyFont.family } : {}),
  };
}

/** The OOXML family names a theme sets the cover and body in, or the house faces. */
export function themeFonts(theme: DocTheme | null | undefined): { display: string; body: string } {
  return { display: theme?.headingFont.family ?? DISPLAY, body: theme?.bodyFont.family ?? BODY };
}

export const PALETTES: Record<PressCover, Palette> = {
  dark: { panel: "0C0C18", ink: "F2EDE4", accent: "6B52FF", body: "C9C5BE", quiet: "A29F9A", mark: "brand/gitwork-mark-round-light.png" },
  simple: { panel: "0C0C18", ink: "F2EDE4", accent: "6B52FF", body: "C9C5BE", quiet: "A29F9A", mark: "brand/gitwork-mark-round-light.png" },
  light: { panel: "F2EDE4", ink: "0C0C18", accent: "6B52FF", body: "3D3A35", quiet: "6B6B6B", mark: "brand/gitwork-mark-round-dark.png" },
};

/** The running header and footer sit in the same grey on every ground — they are on white paper. */
export const RULE_GREY = "6B6B6B";

function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export interface RunStyle {
  font?: string;
  /** Points. Halved on the way out, because `w:sz` is half-points. */
  size: number;
  color: string;
  bold?: boolean;
  italic?: boolean;
  /** A link's underline (§338). */
  underline?: boolean;
}

/**
 * The `<w:rPr>` for a style. One builder, used by every run, the tab, the page-number field and
 * the paragraph mark — the page number came out in the wrong face because the field had its own
 * near-copy of this that was missing `w:cs` (§236).
 */
function runProps(style: RunStyle): string {
  const font = style.font ?? BODY;
  return (
    `<w:rPr>` +
    `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/>` +
    (style.bold ? `<w:b/>` : "") +
    (style.italic ? `<w:i/>` : "") +
    `<w:color w:val="${style.color}"/>` +
    `<w:sz w:val="${style.size * 2}"/><w:szCs w:val="${style.size * 2}"/>` +
    (style.underline ? `<w:u w:val="single"/>` : "") +
    `</w:rPr>`
  );
}

export function run(text: string, style: RunStyle): string {
  // A "\t" becomes a real `<w:tab/>`: a literal tab inside `<w:t>` is whitespace to Word and to
  // the editor, so a clause number's gap came out as one space on one line and a wide gap on the
  // next (§337).
  const inner = text
    .split("\t")
    .map((piece) => (piece ? `<w:t xml:space="preserve">${esc(piece)}</w:t>` : ""))
    .join("<w:tab/>");
  return `<w:r>${runProps(style)}${inner}</w:r>`;
}

export interface ParaStyle {
  /** Points of space after the paragraph. */
  after?: number;
  /** Percent of single line spacing; 240 twips is single, so 105 becomes 252. */
  line?: number;
  align?: "left" | "right" | "center";
  tabRight?: number;
  /**
   * Formatting for the PARAGRAPH MARK. A field result is re-rendered by the reader, and some
   * readers take the mark's formatting rather than the field runs' — which is how the page
   * number came out in a different face from the line it sits on (§236).
   */
  mark?: RunStyle;
  /** Points of space before the paragraph (§337). */
  before?: number;
  /** Left indent and hanging indent, in twips — a numbered clause hangs its number (§337). */
  indent?: { left: number; hanging?: number };
  /** A hairline under the paragraph, as a rule (§337). */
  borderBottom?: string;
  /** Keep this paragraph on the same page as the next — a heading never ends a page (§337). */
  keepNext?: boolean;
}

export function para(runs: string, style: ParaStyle = {}): string {
  const { after = 0, line = 100, align, tabRight, mark, before = 0, indent, borderBottom, keepNext } = style;
  return (
    `<w:p><w:pPr>` +
    (keepNext ? `<w:keepNext/>` : "") +
    (borderBottom ? `<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="6" w:color="${borderBottom}"/></w:pBdr>` : "") +
    // A hanging indent gets a tab stop where the text starts, so the number's tab lands there in
    // every reader: Word treats the hanging indent as an implicit stop, the editor does not (§337).
    (tabRight || indent?.hanging
      ? `<w:tabs>${indent?.hanging ? `<w:tab w:val="left" w:pos="${indent.left}"/>` : ""}${tabRight ? `<w:tab w:val="right" w:pos="${tabRight}"/>` : ""}</w:tabs>`
      : "") +
    `<w:spacing w:before="${before * 20}" w:after="${after * 20}" w:line="${Math.round((line / 100) * 240)}" w:lineRule="auto"/>` +
    (indent ? `<w:ind w:left="${indent.left}"${indent.hanging ? ` w:hanging="${indent.hanging}"` : ""}/>` : "") +
    (align === "right" ? `<w:jc w:val="right"/>` : align === "center" ? `<w:jc w:val="center"/>` : "") +
    (mark ? runProps(mark) : "") +
    `</w:pPr>${runs}</w:p>`
  );
}

/** A tab character, carrying the same face as the text either side of it. */
function tab(style: RunStyle): string {
  return `<w:r>${runProps(style)}<w:tab/></w:r>`;
}

function pageNumberField(style: RunStyle): string {
  const rPr = runProps(style);
  // Five runs. Without `separate` and a RESULT run Word has nowhere to put the number and falls
  // back to its own default face — the mono wordmark beside a serif "2" of §206. The rPr is the
  // shared builder now: this used to carry its own copy that omitted `w:cs`, which is how the
  // number still came out in the wrong face next to the line it sits on (§236).
  return (
    `<w:r>${rPr}<w:fldChar w:fldCharType="begin"/></w:r>` +
    `<w:r>${rPr}<w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>` +
    `<w:r>${rPr}<w:fldChar w:fldCharType="separate"/></w:r>` +
    `<w:r>${rPr}<w:t>1</w:t></w:r>` +
    `<w:r>${rPr}<w:fldChar w:fldCharType="end"/></w:r>`
  );
}

/** The circular Gitwork mark, inline, at 30pt square. */
export function markDrawing(relId: string): string {
  const side = Math.round((30 / 72) * 914400);
  return (
    // An inline drawing sits ON the baseline, so a 30pt mark hangs well below a 26pt wordmark's
    // optical centre. `w:position` shifts the run in HALF-points: -11 drops it 5.5pt, which puts
    // the two centres on the same line (§222).
    `<w:r><w:rPr><w:position w:val="-11"/></w:rPr>` +
    `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${side}" cy="${side}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="1" name="Gitwork"/><wp:cNvGraphicFramePr/>` +
    `<a:graphic><a:graphicData uri="${NS_PIC}"><pic:pic>` +
    `<pic:nvPicPr><pic:cNvPr id="1" name="Gitwork"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${side}" cy="${side}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic>` +
    `</wp:inline></w:drawing></w:r>`
  );
}

/** The circular mark that reads on this ground, as bytes. */
export function markBytes(cover: PressCover): Uint8Array {
  return new Uint8Array(readFileSync(join(process.cwd(), "public", PALETTES[cover].mark)));
}

export interface PressTemplateOptions {
  /** The document's title — the cover headline, and the running header. */
  title: string;
  /** The client it is for. Omitted for an internal document. */
  clientName?: string;
  /** Foundry's document number (e.g. `PROP-2026-014`). */
  documentNumber?: string;
  /** Which front cover. Defaults to the house `dark` cover. */
  cover?: PressCover;
  /**
   * The clause that follows the title in the accent, italic — "converting the golfers you already
   * have". Ignored by the `simple` cover, which has no room for it.
   */
  accentClause?: string;
  /** The standfirst under the title. Ignored by the `simple` cover. */
  standfirst?: string;
  /** The "PREPARED BY" line. */
  preparedBy?: string;
  /** The "STATUS" line. Defaults to the house wording. */
  status?: string;
  /** Overrides today's date. Only so tests can assert a fixed string. */
  date?: Date;
  /**
   * Whose document it is (§271). Omitted, or Gitwork: the house template, unchanged. Another
   * business: its name in the wordmark, eyebrow, header and footer, its website and company number
   * in the footer, and no Gitwork mark.
   */
  identity?: WorkspaceIdentity;
  /**
   * No front cover (§337): page one carries the running header and footer like every other page,
   * and the body opens straight onto its own letterhead. For an invoice, a quote or a letter, where
   * a full-page cover would be absurd. The cover fence is still written, empty, so a cover can be
   * put on later and the body writer still knows where the body starts.
   */
  noCover?: boolean;
  /**
   * The business's document theme (§423): faces, colours, the wordmark's position and its
   * letterhead. Ignored for Gitwork (and when no identity is given), whatever is passed.
   */
  theme?: DocTheme | null;
}

/** The theme that applies: never one for Gitwork or a call with no identity. */
export function effectiveTheme(options: Pick<PressTemplateOptions, "identity" | "theme">): DocTheme | null {
  return options.identity && !options.identity.isGitwork ? (options.theme ?? null) : null;
}

/** The agency name as the template prints it, and the footer's register line. */
function agency(
  identity: WorkspaceIdentity | undefined,
  theme: DocTheme | null = null,
): { name: string; upper: string; footer: string; tagline: string; mark: boolean } {
  if (!identity || identity.isGitwork) {
    return {
      name: "Gitwork",
      upper: "GITWORK",
      footer: `GITWORK.CO.UK  ·  COMPANY NO. ${GITWORK.companyNumber}`,
      tagline: "gitwork.co.uk  ·  From prompt to production.",
      mark: true,
    };
  }
  const { legal } = identity;
  const footerLines = theme?.letterhead.footerLines ?? [];
  return {
    name: identity.companyName,
    upper: identity.companyName.toUpperCase(),
    footer: (footerLines.length
      ? footerLines.map((line) => line.toUpperCase())
      : [legal.website.toUpperCase(), legal.companyNumber ? `COMPANY NO. ${legal.companyNumber}` : ""]
    )
      .filter(Boolean)
      .join("  ·  "),
    tagline: legal.website,
    mark: false,
  };
}

/** The cover's contents, as paragraphs inside the panel. */
/**
 * The fence around a cover, so the ONE that is there can be found and replaced.
 *
 * Defined here rather than in `press-cover.ts` because BOTH producers have to agree on it and
 * this is the one they share — `press-cover` imports from this module, not the other way round.
 * ⚠️ The template emitted its cover unfenced at first, so Insert → Cover (§224) found nothing to
 * replace on a Gitwork-created document and put a SECOND cover in front of the first. The page
 * count going 2 → 3 is what gave it away; the unit test could not, because it inserted twice
 * with the same function and so always had its own fence to find.
 */
export const COVER_OPEN = "<!--gitwork-cover-->";
export const COVER_CLOSE = "<!--/gitwork-cover-->";

export function coverBody(
  options: Required<Pick<PressTemplateOptions, "title">> & PressTemplateOptions,
  palette: Palette,
  markRel: string,
  printed: string,
  /** The page-anchored bleed. Rides in the cover's FIRST paragraph, behind everything. */
  bleed: string,
): string {
  const { title, clientName, cover = "dark", accentClause, standfirst, preparedBy, status = "Draft for discussion." } = options;
  const simple = cover === "simple";

  const theme = effectiveTheme(options);
  const fonts = themeFonts(theme);
  const display = fonts.display;
  const label = (text: string): string => run(text, { font: MONO, size: 7, color: palette.quiet, bold: true });
  const value = (text: string): string => run(`   ${text}`, { font: theme ? fonts.body : undefined, size: 10, color: palette.ink });
  const field = (name: string, text: string, after: number): string =>
    para(label(name) + value(text), { after });

  const who = agency(options.identity, theme);
  const wordmarkAlign = theme && theme.letterhead.logoPosition !== "left"
    ? (theme.letterhead.logoPosition === "centre" ? "center" : "right")
    : undefined;
  const eyebrow = clientName ? `${clientName.toUpperCase()}   ×   ${who.upper}` : who.upper;

  return [
    // The mark, then the wordmark set in the display face. 240pt of space after it is what pushes
    // the rest of the cover down the page — the house cover's whole vertical rhythm is this one
    // measurement, not a fixed row height.
    para(
      bleed +
        (who.mark ? markDrawing(markRel) : "") +
        run(who.mark ? `  ${who.name}` : who.name, { font: display, size: 26, color: palette.ink, bold: true }) +
        run(".", { font: display, size: 26, color: palette.accent, bold: true }),
      wordmarkAlign ? { after: 240, align: wordmarkAlign } : { after: 240 },
    ),
    para(run(eyebrow, { font: MONO, size: 8, color: palette.ink, bold: true }), { after: 10 }),
    para(
      run(simple ? title : `${title} `, {
        font: display,
        size: 38,
        color: simple ? palette.accent : palette.ink,
        bold: true,
      }) +
        (!simple && accentClause
          ? run(accentClause, { font: display, size: 38, color: palette.accent, italic: true })
          : ""),
      { after: 14, line: 105 },
    ),
    !simple && standfirst
      ? para(run(standfirst, { font: theme ? fonts.body : undefined, size: 12, color: palette.body }), { after: 40, line: 145 })
      : "",
    clientName ? field("CLIENT", clientName, 5) : "",
    preparedBy ? field("PREPARED BY", preparedBy, 5) : "",
    field("DATE", printed, 5),
    field("STATUS", status, 22),
    who.tagline ? para(run(who.tagline, { font: MONO, size: 7, color: palette.quiet })) : "",
    // The business's address from its letterhead (§423), under the tagline in the same mono.
    ...(theme?.letterhead.addressLines ?? []).map((line) => para(run(line.toUpperCase(), { font: MONO, size: 7, color: palette.quiet }))),
  ].join("");
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const body = new Uint8Array(type.length + data.length);
  body.set([...type].map((c) => c.charCodeAt(0)));
  body.set(data, type.length);
  const out = new Uint8Array(body.length + 8);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(body, 4);
  view.setUint32(out.length - 4, crc32(body));
  return out;
}

/** A one-pixel PNG of one colour. The reader scales it to the page. */
export function solidPng(hex: string): Uint8Array {
  const rgb = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(rgb.slice(i, i + 2), 16));
  const ihdr = new Uint8Array(13);
  const header = new DataView(ihdr.buffer);
  header.setUint32(0, 1);
  header.setUint32(4, 1);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  const idat = new Uint8Array(deflateSync(Buffer.from([0, r, g, b])));
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", new Uint8Array(0)),
  ];
  const png = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    png.set(part, at);
    at += part.length;
  }
  return png;
}

/** EMU — 914400 to the inch. A4 at 210 x 297mm. */
const PAGE_EMU = { width: Math.round((PAGE.width / 1440) * 914400), height: Math.round((PAGE.height / 1440) * 914400) };

/**
 * The cover's colour, as a picture anchored to the PAGE at 0,0 and sized to the whole sheet,
 * behind the text.
 *
 * This replaces the zero-margin section + full-width table of the first cut. That construction
 * did bleed, but everything else about it was wrong: a section with no margins puts the running
 * header and footer hard against the paper's edge, where they are clipped, and a second section
 * is what made the Foundry editor stamp the body's header across the cover (§222). With one
 * section and ordinary margins, `titlePg` keeps page one clean the way it always did, and the
 * picture covers the margins that the text respects.
 */
export function bleedAnchor(relId: string, size: { width: number; height: number } = PAGE_EMU): string {
  return (
    `<w:r><w:drawing>` +
    `<wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="0"` +
    ` behindDoc="1" locked="0" layoutInCell="0" allowOverlap="1">` +
    `<wp:simplePos x="0" y="0"/>` +
    `<wp:positionH relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionH>` +
    `<wp:positionV relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionV>` +
    `<wp:extent cx="${size.width}" cy="${size.height}"/>` +
    `<wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/>` +
    `<wp:docPr id="2" name="Cover"/><wp:cNvGraphicFramePr/>` +
    `<a:graphic><a:graphicData uri="${NS_PIC}"><pic:pic>` +
    `<pic:nvPicPr><pic:cNvPr id="2" name="Cover"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${size.width}" cy="${size.height}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`
  );
}

export const REL = {
  headerDefault: "rIdHdrDefault",
  footerDefault: "rIdFtrDefault",
  mark: "rIdMark",
  cover: "rIdCover",
  headerFirst: "rIdHdrFirst",
  footerFirst: "rIdFtrFirst",
} as const;

/**
 * ONE section, ordinary margins, and `titlePg`.
 *
 * `titlePg` makes page one use the `first` header and footer, which are empty — so the cover
 * carries no running band, which is what it always needed. The first cut gave the cover its own
 * ZERO-margin section so a full-width table could bleed; that is what put the header and footer
 * hard against the paper's edge, where every renderer clipped them, and a second section is what
 * made the Foundry editor stamp the body's strapline across the cover (§222). The bleed is a
 * page-anchored picture now, which needs no section of its own.
 */
function sectPr(titlePage = true): string {
  return (
    `<w:sectPr>` +
    `<w:headerReference w:type="default" r:id="${REL.headerDefault}"/>` +
    `<w:footerReference w:type="default" r:id="${REL.footerDefault}"/>` +
    `<w:headerReference w:type="first" r:id="${REL.headerFirst}"/>` +
    `<w:footerReference w:type="first" r:id="${REL.footerFirst}"/>` +
    (titlePage ? `<w:titlePg/>` : "") +
    `<w:pgSz w:w="${PAGE.width}" w:h="${PAGE.height}"/>` +
    // `w:header` / `w:footer` are the distances from the paper's edge: what PINS the two bands.
    `<w:pgMar w:top="${BODY_MARGIN}" w:right="${BODY_MARGIN}" w:bottom="${BODY_MARGIN}"` +
    ` w:left="${BODY_MARGIN}" w:header="${HEADER_MARGIN}" w:footer="${HEADER_MARGIN}" w:gutter="0"/>` +
    `</w:sectPr>`
  );
}

/** An empty band — what page one uses, via `titlePg`. */
export function blankBand(tag: "hdr" | "ftr"): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:${tag} xmlns:w="${OOXML_W}" xmlns:r="${OOXML_R}"><w:p/></w:${tag}>`
  );
}

function headerPart(title: string, identity?: WorkspaceIdentity): string {
  // The document's name and the agency, split by a double slash. Mono, like the footer — the two
  // bands are one piece of furniture and reading as one face is the point.
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:hdr xmlns:w="${OOXML_W}" xmlns:r="${OOXML_R}">` +
    para(run(`${title.toUpperCase()} // ${agency(identity).upper}`, { font: MONO, size: 7, color: RULE_GREY }), {
      align: "right",
    }) +
    `</w:hdr>`
  );
}

function footerPart(identity?: WorkspaceIdentity, theme: DocTheme | null = null): string {
  const style: RunStyle = { font: MONO, size: 7, color: RULE_GREY };
  // One line, three things: where we are, who we are on the register, and where you are in the
  // document. The company number comes from `GITWORK` rather than being typed here — it is a
  // filed fact, and a second copy of it is a second thing to get wrong.
  // The page number sits at the FAR RIGHT, on a right tab stop at the text width — the facts on
  // one edge, where you are in the document on the other (§236). A tab stop rather than a table
  // or spaces: it holds at any page size, because it is measured from the margins Word is already
  // using. `mark` pins the paragraph mark to the same face, since a reader may format the field
  // result from the mark rather than from the field's own runs.
  const textWidth = PAGE.width - BODY_MARGIN * 2;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:ftr xmlns:w="${OOXML_W}" xmlns:r="${OOXML_R}">` +
    para(
      run(agency(identity, theme).footer, style) +
        tab(style) +
        pageNumberField(style),
      { tabRight: textWidth, mark: style },
    ) +
    `</w:ftr>`
  );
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
  const { title, clientName, cover = "dark", date = new Date() } = options;
  // Gitwork never has a theme, so this is exactly PALETTES[cover] for it (§423).
  const theme = effectiveTheme(options);
  const palette = themedPalette(cover, theme);

  const printed = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Default Extension="png" ContentType="image/png"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>` +
    `<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>` +
    `<Override PartName="/word/header2.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>` +
    `<Override PartName="/word/footer2.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>` +
    `</Types>`;

  const packageRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="${OOXML_R}/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;

  const documentRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="${REL.headerDefault}" Type="${OOXML_R}/header" Target="header1.xml"/>` +
    `<Relationship Id="${REL.footerDefault}" Type="${OOXML_R}/footer" Target="footer1.xml"/>` +
    `<Relationship Id="${REL.mark}" Type="${OOXML_R}/image" Target="media/mark.png"/>` +
    `<Relationship Id="${REL.cover}" Type="${OOXML_R}/image" Target="media/cover.png"/>` +
    `<Relationship Id="${REL.headerFirst}" Type="${OOXML_R}/header" Target="header2.xml"/>` +
    `<Relationship Id="${REL.footerFirst}" Type="${OOXML_R}/footer" Target="footer2.xml"/>` +
    `</Relationships>`;

  const document =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="${OOXML_W}" xmlns:r="${OOXML_R}" xmlns:wp="${NS_WP}"` +
    ` xmlns:a="${NS_A}" xmlns:pic="${NS_PIC}"><w:body>` +
    COVER_OPEN +
    (options.noCover
      ? ""
      : coverBody({ ...options, title, cover }, palette, REL.mark, printed, bleedAnchor(REL.cover)) +
        `<w:p><w:pPr><w:spacing w:after="0"/></w:pPr>` +
        `<w:r><w:br w:type="page"/></w:r></w:p>`) +
    COVER_CLOSE +
    `<w:p/>` +
    sectPr(!options.noCover) +
    `</w:body></w:document>`;

  const mark = markBytes(cover);

  const packed = zipSync({
    "[Content_Types].xml": strToU8(contentTypes),
    "_rels/.rels": strToU8(packageRels),
    "word/document.xml": strToU8(document),
    "word/_rels/document.xml.rels": strToU8(documentRels),
    "word/header1.xml": strToU8(headerPart(title, options.identity)),
    "word/footer1.xml": strToU8(footerPart(options.identity, theme)),
    "word/media/mark.png": new Uint8Array(mark) as Uint8Array<ArrayBuffer>,
    "word/media/cover.png": solidPng(palette.panel) as Uint8Array<ArrayBuffer>,
    "word/header2.xml": strToU8(blankBand("hdr")),
    "word/footer2.xml": strToU8(blankBand("ftr")),
  });

  return embedPressFonts(
    packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength) as ArrayBuffer,
  );
}
