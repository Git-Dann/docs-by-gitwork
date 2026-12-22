/**
 * Adding a Gitwork cover to a Press document that already exists.
 *
 * The template builds a cover when a document is CREATED (`press-template.ts`). There was no way
 * to put one on a document already in the library, or on a client's own .docx opened in Press —
 * Dan asked for it on the Insert menu (§224).
 *
 * This works on the PACKED file rather than through the editor's document model, for the same
 * reason the template does: the model cannot express a page-anchored picture or `titlePg`, which
 * are exactly what the cover is made of. Everything here is zip and string surgery on parts whose
 * shape we already own.
 *
 * ⚠️ It is idempotent by design. The cover's drawing carries `name="GitworkCover"`, and inserting
 * again REPLACES the block between the markers rather than stacking a second cover on the first —
 * which is what a menu item invites someone to do.
 */

import { strToU8, unzipSync, zipSync } from "fflate";

import {
  COVER_CLOSE,
  COVER_OPEN,
  NS_A,
  NS_PIC,
  NS_WP,
  OOXML_R,
  OOXML_W,
  PAGE,
  effectiveTheme,
  themedPalette,
  type PressCover,
  type PressTemplateOptions,
  blankBand,
  bleedAnchor,
  coverBody,
  markBytes,
  solidPng,
} from "@/server/documents/press-template";

/** Wraps the inserted block so a second insert can find and replace it. */
// Shared with the template, which fences the cover it builds the same way — see COVER_OPEN there.
const OPEN = COVER_OPEN;
const CLOSE = COVER_CLOSE;

const REL = {
  cover: "rIdGwCover",
  mark: "rIdGwMark",
  headerFirst: "rIdGwHdrFirst",
  footerFirst: "rIdGwFtrFirst",
} as const;

export class CoverRefused extends Error {}

/** The sheet this document is actually set up for — a client's .docx may not be our A4. */
function pageSize(documentXml: string): { width: number; height: number } {
  const m = /<w:pgSz [^>]*w:w="(\d+)"[^>]*w:h="(\d+)"/.exec(documentXml);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : PAGE;
}

function emu(twips: number): number {
  return Math.round((twips / 1440) * 914400);
}

/** Add an entry to a relationships part, if it is not already there. */
function withRelationship(rels: string, id: string, type: string, target: string): string {
  if (rels.includes(`Id="${id}"`)) return rels;
  return rels.replace(
    "</Relationships>",
    `<Relationship Id="${id}" Type="${OOXML_R}/${type}" Target="${target}"/></Relationships>`,
  );
}

/**
 * Make page one carry no running band.
 *
 * `titlePg` sends page one to the `first` header and footer; those parts are empty. Without this
 * the body's strapline prints across the cover — which is the whole reason the template has it.
 */
function quietFirstPage(documentXml: string): string {
  const sect = /<w:sectPr(?:\s[^>]*)?>[\s\S]*?<\/w:sectPr>/.exec(documentXml);
  if (!sect) throw new CoverRefused("This document has no section properties to attach a cover to.");

  let updated = sect[0];
  if (!updated.includes("<w:titlePg/>")) {
    // `titlePg` must precede `pgSz` in the schema's order; inserting before it is the safe spot.
    updated = updated.includes("<w:pgSz")
      ? updated.replace("<w:pgSz", "<w:titlePg/><w:pgSz")
      : updated.replace("</w:sectPr>", "<w:titlePg/></w:sectPr>");
  }
  if (!updated.includes(`r:id="${REL.headerFirst}"`)) {
    const refs =
      `<w:headerReference w:type="first" r:id="${REL.headerFirst}"/>` +
      `<w:footerReference w:type="first" r:id="${REL.footerFirst}"/>`;
    // References come FIRST inside sectPr, before titlePg and pgSz.
    updated = updated.replace(/^(<w:sectPr(?:\s[^>]*)?>)/, `$1${refs}`);
  }
  return documentXml.replace(sect[0], updated);
}

/** Options the caller gives; the title is required, the rest optional as on the template. */
export type InsertCoverOptions = PressTemplateOptions & { cover?: PressCover };

/**
 * Put a cover on the front of an existing .docx, or replace the one already there.
 */
export function insertCover(docx: ArrayBuffer, options: InsertCoverOptions): ArrayBuffer {
  const { title, cover = "dark", date = new Date() } = options;
  // A business's colours on its cover (§423); exactly PALETTES[cover] for Gitwork.
  const palette = themedPalette(cover, effectiveTheme(options));
  const zip = unzipSync(new Uint8Array(docx));

  const path = "word/document.xml";
  const original = zip[path];
  if (!original) throw new CoverRefused("This file is not a Word document we can add a cover to.");
  let documentXml = new TextDecoder().decode(original);

  const printed = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);

  const sheet = pageSize(documentXml);
  const body = coverBody(
    { ...options, title, cover },
    palette,
    REL.mark,
    printed,
    bleedAnchor(REL.cover, { width: emu(sheet.width), height: emu(sheet.height) }),
  );
  // A page break so the document's own first paragraph starts on page two.
  const block =
    `${OPEN}${body}<w:p><w:pPr><w:spacing w:after="0"/></w:pPr>` +
    `<w:r><w:br w:type="page"/></w:r></w:p>${CLOSE}`;

  // Replace an existing Gitwork cover rather than stacking a second one on top of it.
  const existing = documentXml.indexOf(OPEN);
  if (existing >= 0) {
    const end = documentXml.indexOf(CLOSE, existing);
    if (end < 0) throw new CoverRefused("The existing cover is damaged; remove it by hand first.");
    documentXml = documentXml.slice(0, existing) + block + documentXml.slice(end + CLOSE.length);
  } else {
    const open = /<w:body(?:\s[^>]*)?>/.exec(documentXml);
    if (!open) throw new CoverRefused("This file is not a Word document we can add a cover to.");
    const at = open.index + open[0].length;
    documentXml = documentXml.slice(0, at) + block + documentXml.slice(at);
  }

  // The namespaces the drawing uses must be declared on w:document, or the file will not open.
  documentXml = documentXml.replace(/<w:document(\s[^>]*)?>/, (whole) => {
    let tag = whole;
    for (const [prefix, uri] of [["wp", NS_WP], ["a", NS_A], ["pic", NS_PIC], ["r", OOXML_R]]) {
      if (!tag.includes(`xmlns:${prefix}=`)) tag = tag.replace(/>$/, ` xmlns:${prefix}="${uri}">`);
    }
    return tag;
  });

  zip[path] = strToU8(quietFirstPage(documentXml));
  zip["word/media/gitwork-cover.png"] = solidPng(palette.panel) as Uint8Array<ArrayBuffer>;
  zip["word/media/gitwork-mark.png"] = markBytes(cover) as Uint8Array<ArrayBuffer>;
  zip["word/headerGitworkFirst.xml"] = strToU8(blankBand("hdr"));
  zip["word/footerGitworkFirst.xml"] = strToU8(blankBand("ftr"));

  const relsPath = "word/_rels/document.xml.rels";
  let rels = new TextDecoder().decode(
    zip[relsPath] ??
      strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`,
      ),
  );
  rels = withRelationship(rels, REL.cover, "image", "media/gitwork-cover.png");
  rels = withRelationship(rels, REL.mark, "image", "media/gitwork-mark.png");
  rels = withRelationship(rels, REL.headerFirst, "header", "headerGitworkFirst.xml");
  rels = withRelationship(rels, REL.footerFirst, "footer", "footerGitworkFirst.xml");
  zip[relsPath] = strToU8(rels);

  const typesPath = "[Content_Types].xml";
  let types = new TextDecoder().decode(zip[typesPath]!);
  if (!types.includes('Extension="png"')) {
    types = types.replace("</Types>", `<Default Extension="png" ContentType="image/png"/></Types>`);
  }
  for (const [part, kind] of [
    ["/word/headerGitworkFirst.xml", "header"],
    ["/word/footerGitworkFirst.xml", "footer"],
  ] as const) {
    if (!types.includes(`PartName="${part}"`)) {
      types = types.replace(
        "</Types>",
        `<Override PartName="${part}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml"/></Types>`,
      );
    }
  }
  zip[typesPath] = strToU8(types);

  const out = zipSync(zip);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}

export { OPEN as COVER_OPEN, CLOSE as COVER_CLOSE };
