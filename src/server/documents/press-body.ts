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
export function inlineRuns(text: string, base: RunStyle): string {
  const pattern = /(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g;
  const pieces = text.split(pattern).filter((piece) => piece !== "");
  return pieces
    .map((piece) => {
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

/** Markdown → the paragraphs that go between the cover and the section properties. */
export function bodyXml(markdown: string): string {
  const text: RunStyle = { font: BODY, size: 10.5, color: INK };
  const out: string[] = [];

  for (const raw of markdown.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trimEnd();

    // A blank line is a gap, not a paragraph: spacing after each paragraph already does that work,
    // and an empty `<w:p/>` per blank line would double every gap in the document.
    if (line.trim() === "") continue;

    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length - 1;
      const { size, after, line: lineHeight } = HEADING[level];
      out.push(
        para(inlineRuns(heading[2], { font: DISPLAY, size, color: INK, bold: true }), {
          after,
          line: lineHeight,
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
        }),
      );
      continue;
    }

    const numbered = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
    if (numbered) {
      out.push(
        para(
          run(`${numbered[1]}.\t`, { ...text, color: QUIET }) + inlineRuns(numbered[2], text),
          { after: 4, line: 135 },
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
export function setPressBody(docx: Uint8Array, markdown: string): Uint8Array {
  const files = unzipSync(docx);
  const documentPart = files["word/document.xml"];
  if (!documentPart) throw new PressBodyRefused("That file is not a Word document.");

  const xml = new TextDecoder().decode(documentPart);

  const bodyStart = xml.indexOf("<w:body>");
  const sectStart = xml.indexOf("<w:sectPr");
  if (bodyStart === -1 || sectStart === -1) {
    throw new PressBodyRefused(
      "That document has no section properties — it was not made from the Gitwork template, so its body cannot be replaced safely.",
    );
  }

  // After the cover if there is one, after `<w:body>` if there is not. A document created here
  // always has the fence; one a person made with Insert → Cover does too (§224).
  const coverEnd = xml.indexOf(COVER_CLOSE);
  const start = coverEnd === -1 ? bodyStart + "<w:body>".length : coverEnd + COVER_CLOSE.length;
  if (start > sectStart) {
    throw new PressBodyRefused("That document's cover and section properties are out of order.");
  }

  const replaced = xml.slice(0, start) + bodyXml(markdown) + xml.slice(sectStart);

  files["word/document.xml"] = strToU8(replaced);
  return zipSync(files);
}
