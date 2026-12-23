/**
 * Dispatch's library (§245) and Gmail: what a file is (from its bytes), how it's read and cut into
 * passages, how a search ranks them, who a file is read for, and that Gmail is the asker's own
 * mailbox, for Admins only, never in a channel.
 */
import { describe, expect, it, vi } from "vitest";
import { strToU8, zipSync } from "fflate";

vi.mock("../scope", () => ({ assertStillAllowed: vi.fn(async () => undefined), openScope: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { dispatchSourceUse: { create: vi.fn(async () => ({})) } } }));
const searchLibrary = vi.fn(async () => []);
const readLibraryPassages = vi.fn(async () => null);
vi.mock("@/server/dispatch/library", () => ({
  searchLibrary: (...a: unknown[]) => searchLibrary(...(a as [])),
  readLibraryPassages: (...a: unknown[]) => readLibraryPassages(...(a as [])),
  libraryTitles: vi.fn(async () => []),
  noteCited: vi.fn(async () => undefined),
}));

import { runTool } from "../tools";
import {
  PASSAGE_CHARS,
  canReadForAudience,
  detectKind,
  scorePassage,
  searchWords,
  snippetAround,
  tidyText,
  titleFromFileName,
  toPassages,
} from "@/lib/dispatch/library";
import { KNOWLEDGE_SOURCES, PLANNED_SOURCES } from "@/lib/dispatch/sources";
import { gmailBody, gmailQuery, htmlToText, withoutQuotedReply } from "@/lib/dispatch/wide-search";
import { decodeXml, excelText, slidesText, wordText } from "@/server/dispatch/library-read";

const scope = (over: Record<string, unknown> = {}) =>
  ({
    user: { id: "u1", workspaceId: "w1", role: "DEVELOPER", name: "Nasir" },
    client: { id: "c1", name: "Wedge", slug: "wedge" },
    surface: "web",
    canSeeMoney: false,
    isAdmin: false,
    documentTypes: [],
    ...over,
  }) as never;
const ctx = { conversationId: "conv1", imagesLeft: 3, disabledSources: [] };
const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(16).fill(0x20)]);

describe("what a file is comes from its bytes", () => {
  it("knows PDFs and pictures whatever they're called", () => {
    expect(detectKind("notes.txt", bytes(0x25, 0x50, 0x44, 0x46))).toMatchObject({ kind: "pdf" });
    expect(detectKind("x", bytes(0x89, 0x50, 0x4e, 0x47))).toMatchObject({ kind: "image", mime: "image/png" });
    expect(detectKind("x.jpg", bytes(0xff, 0xd8, 0xff, 0xe0))).toMatchObject({ kind: "image", mime: "image/jpeg" });
  });

  it("uses the name only to tell Office zips apart, and refuses any other zip", () => {
    const zip = bytes(0x50, 0x4b, 0x03, 0x04);
    expect(detectKind("a.docx", zip)).toMatchObject({ kind: "word" });
    expect(detectKind("a.xlsx", zip)).toMatchObject({ kind: "excel" });
    expect(detectKind("a.pptx", zip)).toMatchObject({ kind: "slides" });
    expect(detectKind("a.zip", zip)).toHaveProperty("error");
  });

  it("refuses a binary renamed to .txt, HEIC, and old Office files, saying what to do", () => {
    expect(detectKind("evil.txt", new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03]))).toHaveProperty("error");
    const heic = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0]);
    expect(detectKind("IMG.heic", heic)).toEqual({ error: expect.stringMatching(/Export it as a JPG or PDF/) });
    expect(detectKind("old.doc", bytes(0xd0, 0xcf, 0x11, 0xe0))).toEqual({ error: expect.stringMatching(/\.docx/) });
  });

  it("reads plain text and CSV as text", () => {
    const t = new TextEncoder().encode("Name,Rate\nAli,450\n");
    expect(detectKind("rates.csv", t)).toMatchObject({ kind: "csv" });
    expect(detectKind("README.md", t)).toMatchObject({ kind: "text" });
  });
});

describe("Office files are opened as the zips they are", () => {
  it("Word: one paragraph per line, entities decoded, table cells kept apart", () => {
    const xml =
      '<w:document><w:body><w:p><w:r><w:t>Holiday &amp; leave</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t xml:space="preserve">Everyone gets </w:t></w:r><w:r><w:t>25 days.</w:t></w:r></w:p>' +
      "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Role</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Days</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>";
    const text = wordText(Buffer.from(zipSync({ "word/document.xml": strToU8(xml) })));
    expect(text).toContain("Holiday & leave");
    expect(text).toContain("Everyone gets 25 days.");
    expect(text).toMatch(/Role[\s|]+Days/);
  });

  it("Excel: sheets by name, shared and inline strings, blank cells keep their column", () => {
    const zip = zipSync({
      "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="Rates" sheetId="1"/></sheets></workbook>'),
      "xl/sharedStrings.xml": strToU8("<sst><si><t>Name</t></si><si><t>Day rate</t></si><si><t>Ali</t></si></sst>"),
      "xl/worksheets/sheet1.xml": strToU8(
        '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>' +
          '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" t="inlineStr"><is><t>iOS</t></is></c><c r="C2"><v>450</v></c></row></sheetData></worksheet>',
      ),
    });
    const text = excelText(Buffer.from(zip));
    expect(text).toContain("## Rates");
    expect(text).toContain("Name |  | Day rate");
    expect(text).toContain("Ali | iOS | 450");
  });

  it("Excel: dates read as dates, and ordinary numbers stay numbers", () => {
    const zip = zipSync({
      "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="Dates" sheetId="1"/></sheets></workbook>'),
      "xl/styles.xml": strToU8(
        '<styleSheet><numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy;@"/><numFmt numFmtId="165" formatCode="[Red]&quot;days &quot;0"/></numFmts>' +
          '<cellStyleXfs count="1"><xf numFmtId="14"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>',
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        '<worksheet><sheetData><row r="1"><c r="A1" s="1"><v>46387</v></c><c r="B1" s="2"><v>46387.5</v></c><c r="C1" s="3"><v>46387</v></c><c r="D1"><v>46387</v></c></row></sheetData></worksheet>',
      ),
    });
    expect(excelText(Buffer.from(zip))).toContain("31/12/2026 | 31/12/2026 12:00 | 46387 | 46387");
  });

  it("PowerPoint: slides in order, with their notes", () => {
    const zip = zipSync({
      "ppt/slides/slide2.xml": strToU8("<p:sld><a:p><a:r><a:t>Second</a:t></a:r></a:p></p:sld>"),
      "ppt/slides/slide10.xml": strToU8("<p:sld><a:p><a:r><a:t>Tenth</a:t></a:r></a:p></p:sld>"),
      "ppt/slides/slide1.xml": strToU8("<p:sld><a:p><a:r><a:t>First</a:t></a:r></a:p></p:sld>"),
      "ppt/notesSlides/notesSlide1.xml": strToU8("<p:notes><a:t>Say hello</a:t></p:notes>"),
    });
    const text = slidesText(Buffer.from(zip));
    expect(text.indexOf("First")).toBeLessThan(text.indexOf("Second"));
    expect(text.indexOf("Second")).toBeLessThan(text.indexOf("Tenth"));
    expect(text).toContain("Notes: Say hello");
  });

  it("decodes numeric entities too", () => {
    expect(decodeXml("&#163;450 &#x2014; day")).toBe("£450 — day");
  });
});

describe("passages and search", () => {
  it("cuts text into passages no longer than a page, losing nothing", () => {
    const text = Array.from({ length: 40 }, (_, i) => `Paragraph ${i}. ${"Words go here. ".repeat(12)}`).join("\n\n");
    const passages = toPassages(text);
    expect(passages.length).toBeGreaterThan(5);
    for (const p of passages) expect(p.length).toBeLessThanOrEqual(PASSAGE_CHARS);
    expect(passages.join(" ").replace(/\s+/g, " ").trim()).toBe(text.replace(/\s+/g, " ").trim());
  });

  it("cuts one huge paragraph too", () => {
    const passages = toPassages("x".repeat(PASSAGE_CHARS * 3 + 5));
    expect(passages.length).toBe(4);
  });

  it("a passage with every word beats one that mentions a word more often", () => {
    const words = searchWords("What is the holiday carry over rule?");
    expect(words).toEqual(["holiday", "carry", "over", "rule?"].map((w) => w.replace("?", "")));
    const all = scorePassage("You can carry over five days of holiday. The rule is simple.", words);
    const some = scorePassage("Holiday holiday holiday holiday holiday holiday.", words);
    expect(all).toBeGreaterThan(some);
    expect(scorePassage("Nothing relevant", words)).toBe(0);
  });

  it("quotes around the first match", () => {
    const text = `${"a ".repeat(500)}the day rate is £450 ${"b ".repeat(500)}`;
    const s = snippetAround(text, ["rate"], 100);
    expect(s).toContain("day rate is £450");
    expect(s.startsWith("…")).toBe(true);
  });

  it("tidies and titles", () => {
    expect(tidyText("a  \n\n\n\nb").text).toBe("a\n\nb");
    expect(titleFromFileName("swift-labour_tariff-2025.xlsx")).toBe("Swift labour tariff 2025");
  });
});

describe("who a file is read for", () => {
  it("Admins-only files: Admins and Super Admins, never in a channel", () => {
    expect(canReadForAudience("admins", { isAdmin: true, inChannel: false })).toBe(true);
    expect(canReadForAudience("admins", { isAdmin: true, inChannel: true })).toBe(false);
    expect(canReadForAudience("admins", { isAdmin: false, inChannel: false })).toBe(false);
    expect(canReadForAudience("everyone", { isAdmin: false, inChannel: true })).toBe(true);
  });

  it.each([
    ["a developer", { isAdmin: false }, false],
    ["an admin in a channel", { isAdmin: true, inChannel: true }, false],
    ["an admin in the app", { isAdmin: true }, true],
  ])("library_search for %s reaches admin-only files: %s", async (_who, over, expected) => {
    searchLibrary.mockClear();
    await runTool(scope(over), "library_search", { query: "rate card" }, ctx);
    expect(searchLibrary).toHaveBeenCalledWith("w1", "rate card", expect.objectContaining({ allowAdmins: expected, clientId: "c1" }));
  });

  it("library_read asks with the same rule", async () => {
    readLibraryPassages.mockClear();
    const out = await runTool(scope(), "library_read", { id: "f1" }, ctx);
    expect(readLibraryPassages).toHaveBeenCalledWith("w1", "f1", expect.objectContaining({ allowAdmins: false }), 0);
    expect(out.isError).toBe(true);
  });
});

describe("Gmail is the asker's own, for full access only", () => {
  it.each(["gmail_search", "gmail_read"])("%s refuses a developer", async (name) => {
    const out = await runTool(scope(), name, name === "gmail_read" ? { id: "18c0abc123" } : { query: "invoice" }, ctx);
    expect(out.text).toMatch(/Only Admins and Super Admins/);
  });

  it("and refuses in a channel, even for an admin", async () => {
    const out = await runTool(scope({ isAdmin: true, inChannel: true }), "gmail_search", { query: "invoice" }, ctx);
    expect(out.text).toMatch(/Not in a channel/);
  });

  it("keeps Gmail's search syntax and strips the rest", () => {
    expect(gmailQuery('from:harry@gitwork.co.uk subject:"renewal" newer_than:30d')).toBe('from:harry@gitwork.co.uk subject:"renewal" newer_than:30d');
    expect(gmailQuery("<script>")).toBe("script");
    expect(gmailQuery("   ")).toBe("newer_than:30d");
  });

  it("reads the plain part, else the HTML as text, and names attachments", () => {
    const b64 = (s: string) => Buffer.from(s).toString("base64url");
    const html = { mimeType: "multipart/alternative", parts: [{ mimeType: "text/html", body: { data: b64("<p>Hi&nbsp;Dan</p><style>x{}</style><p>See you</p>") } }, { filename: "quote.pdf", body: {} }] };
    expect(gmailBody(html)).toEqual({ text: "Hi Dan\nSee you", attachments: ["quote.pdf"] });
    expect(gmailBody({ mimeType: "text/plain", body: { data: b64("Plain wins") } }).text).toBe("Plain wins");
    expect(htmlToText("a<br>b")).toBe("a\nb");
  });

  it("decodes entities once, so an escaped entity stays text (§435)", () => {
    expect(htmlToText("<p>Use &amp;lt;b&amp;gt; for bold</p>")).toBe("Use &lt;b&gt; for bold");
    expect(htmlToText("Tom &amp; Jerry &lt;3 &quot;hi&quot; it&#39;s")).toBe("Tom & Jerry <3 \"hi\" it's");
    expect(htmlToText("<scr<b>ipt>x")).toBe("x");
  });

  it("cuts the quoted reply so a thread isn't read twice", () => {
    expect(withoutQuotedReply("Thanks, sounds good.\n\nOn Tue, 8 Dec 2026 at 10:00, Harry <h@x.co> wrote:\n> earlier")).toBe("Thanks, sounds good.");
  });
});

describe("the sources list", () => {
  it("has the library and Gmail, with their tools", () => {
    expect(KNOWLEDGE_SOURCES.find((s) => s.id === "library")?.tools).toEqual(["library_search", "library_read"]);
    expect(KNOWLEDGE_SOURCES.find((s) => s.id === "gmail")?.tools).toEqual(["gmail_search", "gmail_read"]);
  });

  it("never lists a built source as 'to be built'", () => {
    const built = new Set(KNOWLEDGE_SOURCES.map((s) => s.label.toLowerCase()));
    for (const p of PLANNED_SOURCES) expect(built.has(p.label.toLowerCase()), p.label).toBe(false);
    expect(new Set(PLANNED_SOURCES.map((p) => p.id)).size).toBe(PLANNED_SOURCES.length);
  });
});
