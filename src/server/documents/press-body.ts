/**
 * Writing a Press document's TEXT, without disturbing anything around it.
 *
 * Press documents could be created over MCP (§213) and then only edited by a person in the Press
 * editor. An agent asked to "write the handover doc" could produce the cover and nothing else —
 * which is a shell, not a document (§238).
 *
 * The approach is deliberately narrow: this REPLACES the body between the cover and the section
 * properties, and touches nothing else in the package. The cover block (fenced by `COVER_OPEN` /
 * `COVER_CLOSE`), the `sectPr`, the headers and footers, the embedded fonts, the relationships
 * and the media all survive byte-for-byte, because they are never unpacked and rebuilt — only the
 * middle of `word/document.xml` is cut out and a new middle put in its place.
 *
 * Markdown in, OOXML out, and only the subset that maps cleanly onto what the house style already
 * has: headings, paragraphs, bullets, and bold/italic inside a line. Anything richer — tables,
 * images, numbering that Word itself maintains — needs parts this does not own, so it is NOT
 * silently approximated: the tool says what it supports and the rest comes through as text.
 */

import { strToU8, unzipSync, zipSync } from "fflate";

import {
  BODY,
  COVER_CLOSE,
  DISPLAY,
  MONO,
  type RunStyle,
  para,
  run,
} from "@/server/documents/press-template";

export class PressBodyRefused extends Error {}

/**
 * The ceiling on a stored .docx, in bytes. A .docx carries its images inside the file, so this is
 * the whole document, not a text body. 25MB is generous and still far below what would make
 * `bytea` a problem — see the note on `Document.pressDoc` about object storage. Imported by BOTH
 * writers, the file route and `set_press_content`, so neither can write what the other refuses.
 */
export const MAX_PRESS_BYTES = 25 * 1024 * 1024;

/** Body ink on white paper — not the cover palette, which is ink ON a panel. */
const INK = "0C0C18";
const QUIET = "3D3A35";

/** Heading sizes, in points. One step per level, and nothing below level 3. */
const HEADING = [
  { size: 20, after: 8, line: 110 },
  { size: 14, after: 6, line: 115 },
  { size: 11, after: 5, line: 120 },
];

/**
 * `**bold**`, `*italic*` and `` `code` `` inside a line.
 *
 * Split rather than replace: a run carries its own formatting in OOXML, so emphasis is a run
 * boundary, not a tag around text. Unmatched markers stay as literal characters, which is what a
 * reader of the source would expect — `2 * 3 * 4` is arithmetic, not an italic 3.
 */
/**
 * Links found while a body is being written (§338). `bodyXml` is synchronous, so a module-level
 * collector is safe: it is set for the length of one call. A link becomes `<w:hyperlink>` with a
 * placeholder relationship id that `setPressBody` swaps for a real one in the package's rels.
 */
let linkSink: string[] | null = null;
const LINK = /^\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)$/;
export const LINK_ID_PREFIX = "rIdPressLink";
const linkToken = (i: number) => `__PRESS_LINK_${i}__`;
/** Link colour on white paper: the house blue, dark enough for body text. */
const LINK_INK = "1D4ED8";

export function inlineRuns(text: string, base: RunStyle): string {
  const pattern = /(\[[^\]\n]+\]\((?:https?:\/\/|mailto:)[^\s)]+\)|\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g;
  const pieces = text.split(pattern).filter((piece) => piece !== "");
  return pieces
    .map((piece) => {
      const link = LINK.exec(piece);
      if (link) {
        // `[text](url)`: a real hyperlink when the body is being written into a package, plain
        // text otherwise. Square brackets alone stay literal, so `[Sort code]` is a placeholder.
        const label = inlineRuns(link[1], { ...base, color: LINK_INK, underline: true });
        if (!linkSink) return label;
        const id = linkToken(linkSink.push(link[2]) - 1);
        return `<w:hyperlink r:id="${id}" w:history="1">${label}</w:hyperlink>`;
      }
      if (piece.startsWith("**") && piece.endsWith("**") && piece.length > 4) {
        return run(piece.slice(2, -2), { ...base, bold: true });
      }
      if (piece.startsWith("*") && piece.endsWith("*") && piece.length > 2) {
        return run(piece.slice(1, -1), { ...base, italic: true });
      }
      if (piece.startsWith("`") && piece.endsWith("`") && piece.length > 2) {
        return run(piece.slice(1, -1), { ...base, font: MONO, size: base.size - 1 });
      }
      return run(piece, base);
    })
    .join("");
}

/** The text width of an A4 page between the house margins, in twips (11906 − 2 × 1080). */
export const TEXT_WIDTH = 9746;
/** Hairlines and fills for tables and callouts: warm greys that sit on white paper. */
const HAIRLINE = "D9D5CC";
const HEAD_FILL = "F4F2EE";
const CALLOUT_FILL = "F4F2EE";
/** The house accent, for eyebrows. A business's own is passed in through `BodyOptions`. */
const ACCENT = "6B52FF";

export interface BodyOptions {
  /** Hex without `#`: the eyebrow colour. */
  accent?: string;
  /** A business's heading face (§423, `pressBodyOptions`). Unset: the house display face. */
  headingFont?: string;
  /** A business's body face (§423). Unset: the house body face. */
  bodyFont?: string;
}

type Align = "left" | "right" | "center";

/** `| a | b |` → ["a", "b"]. Escaped pipes (`\|`) stay in the cell. */
function cells(line: string): string[] {
  const inner = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return inner.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|").trim());
}

const SEPARATOR = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/**
 * A table (§337). With a separator row it is a ruled table with a header — line items, a schedule,
 * a rate card. Without one it is a borderless layout grid — a letterhead, the "billed to / invoice
 * details" pair, a signature block. Column widths follow the separator's dash counts, so
 * `|----------|---:|` gives a wide first column and a narrow right-aligned second one; with no
 * separator they share the width evenly. `<br>` inside a cell is a line break. A row whose first
 * cell is bold is a total row and is ruled above in ink.
 */
function tableXml(rows: string[][], header: string[] | null, aligns: Align[], weights: number[], text: RunStyle, accent = ACCENT): string {
  const cols = Math.max(header?.length ?? 0, ...rows.map((r) => r.length));
  const w = Array.from({ length: cols }, (_, i) => weights[i] ?? 1);
  const sum = w.reduce((a, b) => a + b, 0);
  const widths = w.map((x) => Math.floor((x / sum) * TEXT_WIDTH));
  const ruled = header !== null;
  const none = `w:val="nil"`;
  const line = (c: string, sz = 4) => `w:val="single" w:sz="${sz}" w:space="0" w:color="${c}"`;
  const tblPr =
    `<w:tblPr><w:tblW w:w="${TEXT_WIDTH}" w:type="dxa"/>` +
    `<w:tblBorders><w:top ${none}/><w:left ${none}/><w:bottom ${ruled ? line(HAIRLINE) : none}/><w:right ${none}/>` +
    `<w:insideH ${ruled ? line(HAIRLINE) : none}/><w:insideV ${none}/></w:tblBorders>` +
    `<w:tblLayout w:type="fixed"/>` +
    `<w:tblCellMar><w:top w:w="${ruled ? 90 : 0}" w:type="dxa"/><w:left w:w="${ruled ? 100 : 0}" w:type="dxa"/>` +
    `<w:bottom w:w="${ruled ? 90 : 0}" w:type="dxa"/><w:right w:w="${ruled ? 100 : 160}" w:type="dxa"/></w:tblCellMar>` +
    `</w:tblPr>`;
  const grid = `<w:tblGrid>${widths.map((x) => `<w:gridCol w:w="${x}"/>`).join("")}</w:tblGrid>`;
  const cell = (content: string, i: number, opts: { head?: boolean; total?: boolean }) => {
    const align = aligns[i] ?? "left";
    const style: RunStyle = opts.head ? { font: MONO, size: 7.5, color: QUIET } : text;
    const lines = content.split(/<br\s*\/?>/i);
    const paras = lines
      .map((l) => {
        const pPr = { after: 0, line: 125, align: align === "left" ? undefined : align } as const;
        // `#### Label` inside a cell is the same eyebrow as outside one: a letterhead's "FROM / TO".
        const eyebrow = /^####\s+(.*)$/.exec(l);
        if (eyebrow) return para(run(eyebrow[1].toUpperCase(), { font: MONO, size: 7.5, color: accent }), { ...pPr, after: 3 });
        return para(inlineRuns(opts.head ? l.toUpperCase() : l, style), pPr);
      })
      .join("");
    const tcPr =
      `<w:tcPr><w:tcW w:w="${widths[i]}" w:type="dxa"/>` +
      (opts.total ? `<w:tcBorders><w:top ${line(INK, 8)}/></w:tcBorders>` : "") +
      (opts.head ? `<w:shd w:val="clear" w:color="auto" w:fill="${HEAD_FILL}"/>` : "") +
      `</w:tcPr>`;
    return `<w:tc>${tcPr}${paras || "<w:p/>"}</w:tc>`;
  };
  const row = (r: string[], opts: { head?: boolean }) => {
    const total = !opts.head && ruled && /^\*\*.+\*\*$/.test(r[0] ?? "");
    const trPr = opts.head ? `<w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>` : `<w:trPr><w:cantSplit/></w:trPr>`;
    return `<w:tr>${trPr}${Array.from({ length: cols }, (_, i) => cell(r[i] ?? "", i, { ...opts, total })).join("")}</w:tr>`;
  };
  return `<w:tbl>${tblPr}${grid}${header ? row(header, { head: true }) : ""}${rows.map((r) => row(r, {})).join("")}</w:tbl>`;
}

/** A shaded panel holding one or more paragraphs: a note the reader should not miss (§337). */
function calloutXml(lines: string[], text: RunStyle): string {
  const paras = lines.map((l) => para(inlineRuns(l, text), { after: 4, line: 135 })).join("");
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${TEXT_WIDTH}" w:type="dxa"/>` +
    `<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>` +
    `<w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="200" w:type="dxa"/><w:left w:w="240" w:type="dxa"/><w:bottom w:w="140" w:type="dxa"/><w:right w:w="240" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    `<w:tblGrid><w:gridCol w:w="${TEXT_WIDTH}"/></w:tblGrid>` +
    `<w:tr><w:trPr><w:cantSplit/></w:trPr><w:tc><w:tcPr><w:tcW w:w="${TEXT_WIDTH}" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="${CALLOUT_FILL}"/></w:tcPr>${paras}</w:tc></w:tr></w:tbl>` +
    // A gap after the panel: spacing-after on a table does not exist, so an empty small paragraph does it.
    para("", { after: 6, line: 100 })
  );
}

/**
 * Markdown → the paragraphs that go between the cover and the section properties.
 *
 * The house subset, and what each line means:
 *  · `#`, `##`, `###` headings; `####` an eyebrow (small mono capitals in the accent).
 *  · `-` / `*` bullets; `1.` numbered lines; `1.1` / `2.3.1` a contract clause, its number hanging;
 *    `(a)` a sub-clause, indented under it.
 *  · `| … |` tables (see `tableXml`); `>` a shaded callout; `^` small print; `---` a rule;
 *    `\pagebreak` a new page.
 */
export function bodyXml(markdown: string, options: BodyOptions = {}): string {
  const bodyFace = options.bodyFont ?? BODY;
  const text: RunStyle = { font: bodyFace, size: 10.5, color: INK };
  const accent = options.accent ?? ACCENT;
  const out: string[] = [];
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd();

    // A blank line is a gap, not a paragraph: spacing after each paragraph already does that work,
    // and an empty `<w:p/>` per blank line would double every gap in the document.
    if (line.trim() === "") continue;

    if (line.trim() === "\\pagebreak") {
      out.push(`<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr><w:r><w:br w:type="page"/></w:r></w:p>`);
      continue;
    }

    if (/^-{3,}$/.test(line.trim())) {
      out.push(para("", { after: 10, line: 100, borderBottom: HAIRLINE }));
      continue;
    }

    if (line.trimStart().startsWith("|")) {
      const block: string[] = [];
      while (i < lines.length && lines[i].trimStart().startsWith("|")) block.push(lines[i++].trim());
      i--;
      const sepAt = block.findIndex((l) => SEPARATOR.test(l));
      let header: string[] | null = null;
      let aligns: Align[] = [];
      let weights: number[] = [];
      let body = block;
      if (sepAt === 1) {
        header = cells(block[0]);
        const seps = cells(block[1]);
        aligns = seps.map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "left"));
        weights = seps.map((c) => c.replace(/:/g, "").length);
        body = block.slice(2);
      }
      out.push(tableXml(body.map(cells), header, aligns, weights, text, accent));
      out.push(para("", { after: 8, line: 100 }));
      continue;
    }

    if (line.startsWith(">")) {
      const block: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) block.push(lines[i++].replace(/^>\s?/, ""));
      i--;
      out.push(calloutXml(block.filter((l) => l.trim() !== ""), text));
      continue;
    }

    const eyebrow = /^####\s+(.*)$/.exec(line);
    if (eyebrow) {
      out.push(
        para(run(eyebrow[1].toUpperCase(), { font: MONO, size: 7.5, color: accent }), { before: 6, after: 4, line: 100, keepNext: true }),
      );
      continue;
    }

    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length - 1;
      const { size, after, line: lineHeight } = HEADING[level];
      out.push(
        para(inlineRuns(heading[2], { font: options.headingFont ?? DISPLAY, size, color: INK, bold: true }), {
          before: out.length === 0 ? 0 : [16, 14, 8][level],
          after,
          line: lineHeight,
          keepNext: true,
        }),
      );
      continue;
    }

    const small = /^\^\s?(.*)$/.exec(line);
    if (small) {
      out.push(para(inlineRuns(small[1], { font: bodyFace, size: 8.5, color: QUIET }), { after: 4, line: 135 }));
      continue;
    }

    const clause = /^\s*(\d+(?:\.\d+)+)\s+(.*)$/.exec(line);
    if (clause) {
      out.push(
        para(run(`${clause[1]}\t`, { ...text, color: QUIET }) + inlineRuns(clause[2], text), {
          after: 6,
          line: 135,
          indent: { left: 720, hanging: 720 },
        }),
      );
      continue;
    }

    const subClause = /^\s*(\([a-z]{1,4}\))\s+(.*)$/.exec(line);
    if (subClause) {
      out.push(
        para(run(`${subClause[1]}\t`, { ...text, color: QUIET }) + inlineRuns(subClause[2], text), {
          after: 4,
          line: 135,
          indent: { left: 1440, hanging: 720 },
        }),
      );
      continue;
    }

    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      // A literal bullet and a tab, not Word's own list numbering: that lives in `numbering.xml`,
      // a part this package does not have and that cannot be added without rebuilding the
      // relationships. The glyph is the same one the house style uses.
      out.push(
        para(run("•\t", { ...text, color: QUIET }) + inlineRuns(bullet[1], text), {
          after: 4,
          line: 135,
          indent: { left: 360, hanging: 360 },
        }),
      );
      continue;
    }

    const numbered = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
    if (numbered) {
      out.push(
        para(
          run(`${numbered[1]}.\t`, { ...text, color: QUIET }) + inlineRuns(numbered[2], text),
          { after: 4, line: 135, indent: { left: 360, hanging: 360 } },
        ),
      );
      continue;
    }

    out.push(para(inlineRuns(line, text), { after: 8, line: 135 }));
  }

  // A document with no body at all still needs one paragraph, or Word has nowhere to put the
  // cursor on page two.
  return out.length > 0 ? out.join("") : "<w:p/>";
}

/**
 * Replace a Press document's body text, keeping everything else.
 *
 * Takes the .docx as it is stored and returns new bytes. Refuses rather than guesses when the
 * document is not one this understands — a client's own .docx opened in Press has no `sectPr`
 * we wrote and no cover fence, and cutting a body out of it on those assumptions would destroy
 * their document.
 */
const escAttr = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function setPressBody(docx: Uint8Array, markdown: string, options: BodyOptions = {}): Uint8Array {
  const files = unzipSync(docx);
  const documentPart = files["word/document.xml"];
  if (!documentPart) throw new PressBodyRefused("That file is not a Word document.");

  const xml = new TextDecoder().decode(documentPart);

  const bodyStart = xml.indexOf("<w:body>");
  const sectStart = xml.indexOf("<w:sectPr");
  if (bodyStart === -1 || sectStart === -1) {
    throw new PressBodyRefused(
      "That document has no section properties — it was not made from a Press template, so its body cannot be replaced safely.",
    );
  }

  // After the cover if there is one, after `<w:body>` if there is not. A document created here
  // always has the fence; one a person made with Insert → Cover does too (§224).
  const coverEnd = xml.indexOf(COVER_CLOSE);
  const start = coverEnd === -1 ? bodyStart + "<w:body>".length : coverEnd + COVER_CLOSE.length;
  if (start > sectStart) {
    throw new PressBodyRefused("That document's cover and section properties are out of order.");
  }

  const body = renderBody(files, markdown, options, { replaceLinks: true });
  const replaced = xml.slice(0, start) + body + xml.slice(sectStart);

  files["word/document.xml"] = strToU8(replaced);
  return zipSync(files);
}

/**
 * The body's XML for `markdown`, with its links written into the rels part. `replaceLinks` drops
 * the links an earlier body wrote (the body is being replaced whole); without it the new links are
 * numbered after the ones already there, so appending never breaks an existing link (§345).
 */
function renderBody(files: Record<string, Uint8Array>, markdown: string, options: BodyOptions, { replaceLinks }: { replaceLinks: boolean }): string {
  const links: string[] = [];
  linkSink = links;
  let body: string;
  try {
    body = bodyXml(markdown, options);
  } finally {
    linkSink = null;
  }

  const relsName = "word/_rels/document.xml.rels";
  if (files[relsName]) {
    let rels = new TextDecoder().decode(files[relsName]);
    if (replaceLinks) rels = rels.replace(new RegExp(`<Relationship Id="${LINK_ID_PREFIX}\\d+"[^>]*/>`, "g"), "");
    const used = [...rels.matchAll(new RegExp(`Id="${LINK_ID_PREFIX}(\\d+)"`, "g"))].map((m) => Number(m[1]));
    const first = (used.length ? Math.max(...used) : 0) + 1;
    rels = rels.replace(
      "</Relationships>",
      links
        .map(
          (href, i) =>
            `<Relationship Id="${LINK_ID_PREFIX}${first + i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escAttr(href)}" TargetMode="External"/>`,
        )
        .join("") + "</Relationships>",
    );
    files[relsName] = strToU8(rels);
    links.forEach((_, i) => {
      body = body.split(linkToken(i)).join(`${LINK_ID_PREFIX}${first + i}`);
    });
  } else if (links.length) {
    // No rels part to hold them: keep the text, drop the links.
    body = body.replace(/<w:hyperlink r:id="__PRESS_LINK_\d+__" w:history="1">|<\/w:hyperlink>/g, "");
  }
  return body;
}

/**
 * Add `markdown` to the END of a Press document, keeping everything already in it (§345).
 *
 * Unlike setPressBody this works on any Word document, a client's own .docx opened in Press
 * included: the new paragraphs go just before the body's closing section properties, or before
 * `</w:body>` when there are none.
 */
export function appendPressBody(docx: Uint8Array, markdown: string, options: BodyOptions = {}): Uint8Array {
  const files = unzipSync(docx);
  const documentPart = files["word/document.xml"];
  if (!documentPart) throw new PressBodyRefused("That file is not a Word document.");
  const xml = new TextDecoder().decode(documentPart);

  const bodyEnd = xml.lastIndexOf("</w:body>");
  if (bodyEnd === -1) throw new PressBodyRefused("That document has no body to add to.");
  // The body-level sectPr is the body's last child: nothing closes a paragraph after it. One
  // inside a paragraph's properties (a section break) is followed by that paragraph's `</w:p>`.
  const sect = xml.lastIndexOf("<w:sectPr", bodyEnd);
  const at = sect !== -1 && xml.indexOf("</w:p>", sect) === -1 ? sect : bodyEnd;

  const body = renderBody(files, markdown, options, { replaceLinks: false });
  files["word/document.xml"] = strToU8(xml.slice(0, at) + body + xml.slice(at));
  return zipSync(files);
}
