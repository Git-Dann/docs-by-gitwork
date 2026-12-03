/**
 * The Gitwork Press template — what a new Word-compatible document starts as.
 *
 * WHY THIS IS A .docx AND NOT CSS
 * Press renders a real Word document, and a client opens the file we send them. A cover, a running
 * header and a footer drawn in the editor's chrome would vanish the moment that file left Foundry.
 * So the branding has to live INSIDE the document — in its section properties, its header and
 * footer parts and its run formatting — which is what this module builds.
 *
 * It is built in code rather than committed as a binary so the branding is reviewable in a diff:
 * a checked-in .docx is a zip, and nobody can see what changed in one.
 *
 * Measurements are OOXML's own units, which are not forgiving:
 *   · twips for anything on the page — 1 inch = 1440, so a 1" margin is 1440.
 *   · HALF-points for font size — `fontSize: 22` is 11pt, not 22pt.
 *   · twentieths of a point for line spacing — 276 is single spacing at 11pt.
 */

import {
  createDocx,
  createEmptyDocument,
} from "@casualoffice/docs/headless";

/** 1 inch, in twips — the unit every page measurement below is in. */
const INCH = 1440;

/**
 * Gitwork's faces, by the names Word will look for.
 *
 * ⚠️ A .docx carries font NAMES, not fonts. On a machine without Inter installed Word substitutes,
 * so the document reads as Gitwork here and as something else on the client's screen. Embedding
 * the faces is the fix and is NOT done yet: Foundry gets its fonts from `@fontsource-variable/*`,
 * which ship WOFF2 only, and Word needs TTF — and Inter here is a variable font, which Word
 * handles poorly, so it also needs instancing to static weights. Until that lands, `BODY` is
 * deliberately paired with a Word-safe fallback chain in `fontFamily` so substitution lands
 * somewhere sensible rather than on Times New Roman.
 */
const DISPLAY = "DM Serif Display";
const BODY = "Inter";
const MONO = "JetBrains Mono";

/** Gitwork blue, as OOXML wants it: six hex digits, no `#`. */
const BRAND = "2563EB";
/** --text-3, for the quieter cover lines and the running header. */
const MUTED = "475569";

type Run = Record<string, unknown>;
type Block = Record<string, unknown>;

function run(text: string, formatting: Record<string, unknown> = {}): Run {
  return {
    type: "run",
    content: [{ type: "text", text }],
    formatting: {
      fontFamily: { ascii: BODY, hAnsi: BODY },
      fontSize: 22,
      ...formatting,
    },
  };
}

function paragraph(content: Run[], formatting: Record<string, unknown> = {}): Block {
  return { type: "paragraph", content, formatting: { lineSpacing: 276, ...formatting } };
}

/** An empty line. Used for cover spacing, because a cover is the one place vertical rhythm is set
 *  by hand rather than by a style. */
function spacer(): Block {
  return paragraph([]);
}

/**
 * The page-number field, as three runs.
 *
 * Word writes a field as begin / instruction / end rather than as a value, so this is not a
 * number — it is an instruction the reader evaluates, which is why the page number is right on
 * page 40 of a document we never opened.
 */
function pageNumberField(): Run[] {
  const formatting = { fontFamily: { ascii: MONO, hAnsi: MONO }, fontSize: 16, color: MUTED };
  return [
    { type: "run", content: [{ type: "fieldChar", charType: "begin" }], formatting },
    { type: "run", content: [{ type: "instrText", text: " PAGE " }], formatting },
    { type: "run", content: [{ type: "fieldChar", charType: "end" }], formatting },
  ];
}

export interface PressTemplateOptions {
  /** The document's title, on the cover and in the running header. */
  title: string;
  /** The client it is for, under the title. Omitted for an internal document. */
  clientName?: string;
  /** Foundry's document number (e.g. `PROP-2026-014`), in the cover eyebrow. */
  documentNumber?: string;
  /** Overrides today's date on the cover — only so tests can assert a fixed string. */
  date?: Date;
}

/**
 * Build the starting .docx for a new Press document.
 *
 * Returns the bytes, ready to write to `Document.pressDoc`. The caller owns storage; this module
 * knows nothing about Prisma, which is what lets it be tested without a database.
 */
export async function buildGitworkPressTemplate(
  options: PressTemplateOptions,
): Promise<ArrayBuffer> {
  const { title, clientName, documentNumber, date = new Date() } = options;

  const doc = createEmptyDocument({
    marginTop: INCH,
    marginBottom: INCH,
    marginLeft: INCH,
    marginRight: INCH,
  });

  const packaged = doc.package as unknown as {
    document: { content: Block[]; finalSectionProperties: Record<string, unknown> };
    headers?: Map<string, unknown>;
    footers?: Map<string, unknown>;
  };

  const printed = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);

  // ── The cover ────────────────────────────────────────────────────────────────────────────
  // Mono eyebrow, serif title, then the quiet facts — the same order the Blocks cover uses, so a
  // Press document and a Blocks document read as the same house.
  packaged.document.content = [
    spacer(),
    spacer(),
    spacer(),
    paragraph([
      run(documentNumber ? `GITWORK // ${documentNumber}` : "GITWORK", {
        fontFamily: { ascii: MONO, hAnsi: MONO },
        fontSize: 18,
        bold: true,
        color: BRAND,
        characterSpacing: 40,
      }),
    ]),
    spacer(),
    paragraph([
      run(title, {
        fontFamily: { ascii: DISPLAY, hAnsi: DISPLAY },
        fontSize: 72, // 36pt
        color: "0F172A",
      }),
    ]),
    spacer(),
    ...(clientName
      ? [paragraph([run(`Prepared for ${clientName}`, { fontSize: 24, color: MUTED })])]
      : []),
    paragraph([run(printed, { fontSize: 20, color: MUTED })]),

    // Everything above is the cover; the document proper starts on page two.
    paragraph([{ type: "run", content: [{ type: "break", breakType: "page" }], formatting: {} }]),
    paragraph([run("")]),
  ];

  // ── Running header and footer ────────────────────────────────────────────────────────────
  // `titlePg` is what keeps them OFF the cover: it tells Word to use the `first` header and footer
  // on page one, and leaving those empty is how a cover page gets no running furniture. Without
  // it the title would be stamped across its own cover.
  const header = {
    type: "header",
    hdrFtrType: "default",
    content: [
      paragraph([run(title, { fontSize: 16, color: MUTED })], { alignment: "right" }),
    ],
  };
  const footer = {
    type: "footer",
    hdrFtrType: "default",
    content: [
      paragraph(
        [
          run("Gitwork", {
            fontFamily: { ascii: MONO, hAnsi: MONO },
            fontSize: 16,
            color: MUTED,
          }),
          { type: "run", content: [{ type: "tab" }], formatting: {} },
          ...pageNumberField(),
        ],
        { alignment: "right" },
      ),
    ],
  };
  const emptyFirst = (type: "header" | "footer") => ({
    type,
    hdrFtrType: "first",
    content: [paragraph([])],
  });

  packaged.headers = new Map<string, unknown>([
    ["rIdHeaderDefault", header],
    ["rIdHeaderFirst", emptyFirst("header")],
  ]);
  packaged.footers = new Map<string, unknown>([
    ["rIdFooterDefault", footer],
    ["rIdFooterFirst", emptyFirst("footer")],
  ]);

  packaged.document.finalSectionProperties = {
    ...packaged.document.finalSectionProperties,
    titlePg: true,
    headerReferences: [
      { type: "default", id: "rIdHeaderDefault" },
      { type: "first", id: "rIdHeaderFirst" },
    ],
    footerReferences: [
      { type: "default", id: "rIdFooterDefault" },
      { type: "first", id: "rIdFooterFirst" },
    ],
  };

  return createDocx(doc);
}
