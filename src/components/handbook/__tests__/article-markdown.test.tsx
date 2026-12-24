import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ArticleMarkdown, parseBlocks } from "@/components/handbook/article-markdown";
import { HANDBOOK_BODIES } from "@/server/handbook-bodies";

/**
 * The Handbook's reader (§486). The editor re-parses on every keystroke for its live preview, so a
 * half-typed line must render as text: `:::` alone used to loop forever and freeze the tab.
 */
const html = (content: string) => renderToStaticMarkup(<ArticleMarkdown content={content} />);

describe("a line the grammar doesn't know", () => {
  it.each([":::", "::: note", ":::: steps", "```js title=\"a.ts\"", "```c++", "```a``` b", "| a | b |", ">", "#", "1.", "-"])(
    "%s finishes, and what follows it still renders",
    (line) => {
      expect(html(`${line}\n\nAfter`)).toBeTruthy();
      expect(html(`Before\n${line}`)).toContain("Before");
    },
  );

  it("shows an unfinished directive as text and leaves the article below it alone", () => {
    const blocks = parseBlocks("::: check THINGS\n- one\n\n## A section\n\nText");
    expect(blocks.map((b) => b.kind)).toEqual(["p", "ul", "heading", "p"]);
  });

  it("reads the language off a fence that carries more than one", () => {
    expect(parseBlocks('```ts title="a.ts"\nconst a = 1;\n```')).toEqual([
      { kind: "code", lang: "ts", lines: ["const a = 1;"] },
    ]);
  });
});

describe("nothing an author writes is dropped", () => {
  it("keeps code, numbered lists and tables inside a card, and text before the first title", () => {
    const out = html("::: grid\nIntro line\n### Card\n1. first\n\n```\nnpm test\n```\n\n| a | b |\n|---|---|\n| c | d |\n:::");
    for (const text of ["Intro line", "first", "npm test", "<td"]) expect(out).toContain(text);
  });

  it("joins a wrapped line onto its item", () => {
    expect(parseBlocks("::: check\n- one\n  and more\n- two\n:::")).toMatchObject([{ items: ["one and more", "two"] }]);
  });

  it("draws a list inside a callout", () => {
    expect(html("> [!TIP]\n> Do this:\n> - one")).toContain("<li");
  });

  it("carries a numbered list on across a gap", () => {
    const out = html("1. one\n\n2. two");
    expect(out).toContain(">01<");
    expect(out).toContain(">02<");
  });
});

describe("the reader keeps its own colours in dark mode", () => {
  it("never uses the app's text or surface tokens, which flip", () => {
    const classes = Object.values(HANDBOOK_BODIES).flatMap((b) => [...html(b).matchAll(/class="([^"]*)"/g)].map((m) => m[1]));
    expect(classes.length).toBeGreaterThan(1000);
    expect(classes.filter((c) => /var\(--(?:text|surface|brand)-/.test(c))).toEqual([]);
  });

  it("opens our own pages in this tab and other sites in a new one", () => {
    const out = html("[a](/app/handbook/x) and [b](https://example.com)");
    expect(out).toMatch(/<a href="\/app\/handbook\/x" class=/);
    expect(out).toMatch(/<a href="https:\/\/example\.com" target="_blank"/);
  });
});

it("every built-in article's blocks parse: no stray ::: left on the page", () => {
  for (const [slug, body] of Object.entries(HANDBOOK_BODIES)) {
    expect(html(body), slug).not.toContain(":::");
  }
});
