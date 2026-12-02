/**
 * The Page editor's Markdown seam (src/lib/wiki-pages/markdown-page.ts, §180): what the editor
 * saves must be what the wiki renderer draws, and a page written by hand (or through the MCP)
 * must survive being opened and saved unchanged.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { markdownToPage, pageSchema, pageToMarkdown, roundTripPage } from "../wiki-pages/markdown-page";
import { WikiMarkdown } from "../wiki-markdown";

const html = (md: string) => renderToStaticMarkup(createElement(WikiMarkdown, { content: md }));

describe("round trip: what's stored comes back the same", () => {
  const corpus: Array<[string, string]> = [
    ["headings", "# Title\n\n## Section\n\n### Sub"],
    ["marks", "Some **bold**, *italic*, `code` and a [link](https://example.com)."],
    ["bullets", "- One\n- Two\n  - Nested\n- Three"],
    ["ordered from 3", "3. Three\n4. Four"],
    ["quote", "> A quote"],
    ["code", "```ts\nconst a = 1;\n```"],
    ["rule", "Above\n\n---\n\nBelow"],
    ["table", "| Question | Answer |\n|---|---|\n| Who owns it? | **Campfire** |\n| Where? | [Docs](https://x.y) |"],
    ["faq", "## FAQs\n\n### How do I sign in?\n\nUse your work email.\n\n### Who do I ask?\n\n- Dan\n- Harry"],
  ];
  it.each(corpus)("%s", (_name, md) => {
    expect(roundTripPage(md)).toBe(md);
  });

  it("is stable: a second save changes nothing", () => {
    const md = "## A\n\nText\n\n> q1\n\n> q2\n\n| a | b |\n|---|---|\n| 1 | 2 |";
    expect(roundTripPage(roundTripPage(md))).toBe(roundTripPage(md));
  });
});

describe("the editor only writes what the renderer draws", () => {
  it("a heading deeper than ### becomes ###", () => {
    expect(roundTripPage("#### Deep")).toBe("### Deep");
  });

  it("a quote of two paragraphs is two `> ` lines, never a bare `>`", () => {
    const doc = markdownToPage("> one\n>\n> two");
    const md = pageToMarkdown(doc);
    expect(md).not.toMatch(/^>\s*$/m);
    expect(html(md).match(/<blockquote/g)).toHaveLength(2);
  });

  it("a pipe in a cell is escaped, and the renderer keeps it in that cell", () => {
    const md = roundTripPage("| a | b |\n|---|---|\n| x \\| y | z |");
    expect(md).toContain("x \\| y");
    const out = html(md);
    expect(out).toContain("x | y");
    expect(out.match(/<td/g)).toHaveLength(2);
  });

  it("a stored table without a header row gets its first row as the header", () => {
    expect(html(roundTripPage("| a | b |\n|---|---|\n| 1 | 2 |"))).toContain("<th");
  });

  it("a blank body row isn't saved; a blank header cell is kept", () => {
    expect(roundTripPage("| a |   |\n|---|---|\n| 1 | 2 |\n|   |   |")).toBe("| a |   |\n|---|---|\n| 1 | 2 |");
  });

  it("raw HTML stays text, never markup", () => {
    const md = roundTripPage("<script>alert(1)</script>");
    expect(html(md)).not.toContain("<script>");
  });

  it("an image is not a construct: its link text survives", () => {
    expect(roundTripPage("![logo](https://x.y/a.png)")).toContain("logo");
  });
});

describe("text that looks like Markdown is drawn as typed, with no stray backslash", () => {
  // The serializer escapes it (`2 \* 3`) so it can't turn into italics or a list; the wiki
  // renderer must read the escape the way CommonMark does, or the client sees `\*`.
  it.each([
    "2 * 3 = 6",
    "[draft] notes",
    "- not a list",
    "# not a heading",
    "1. not a list",
    "use `code` here",
    "C:\\path\\to",
  ])("%s", (typed) => {
    const doc = pageSchema.node("doc", null, [pageSchema.node("paragraph", null, [pageSchema.text(typed)])]);
    const md = pageToMarkdown(doc);
    const text = html(md).replace(/<[^>]+>/g, "").replace(/&gt;/g, ">");
    expect(text).toBe(typed);
    expect(html(md)).toMatch(/^<div><p /);
    // And it reopens as the same text.
    expect(markdownToPage(md).textContent).toBe(typed);
  });
});

