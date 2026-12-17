// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WikiMarkdown, wikiHeadingTexts } from "@/lib/wiki-markdown";
import { anchorElementId, anchorsInOrder, headingAnchor } from "@/lib/wiki-pages/anchors";

/** A link can open on a heading of a Page (§399). */

describe("heading anchors", () => {
  it("are the heading's words, plain", () => {
    expect(headingAnchor("2. Which rounds are checked")).toBe("2-which-rounds-are-checked");
    expect(headingAnchor("**Handicaps** & `limits`?")).toBe("handicaps-and-limits");
    expect(headingAnchor("Café rules")).toBe("cafe-rules");
    expect(headingAnchor("???")).toBe("section");
    expect(headingAnchor("a ".repeat(80)).length).toBeLessThanOrEqual(60);
  });

  it("number a repeat, so two headings never share one", () => {
    expect(anchorsInOrder(["Summary", "Notes", "Summary"])).toEqual(["summary", "notes", "summary-2"]);
  });

  it("find the same headings the renderer draws, and skip a code block's", () => {
    const md = "# One\n\ntext\n\n```\n## not a heading\n```\n\n> ## quoted\n\n## Two\n### Three\n#### Four";
    expect(wikiHeadingTexts(md)).toEqual(["One", "Two", "Three"]);
  });

  it("go on the rendered headings with their link, in order", () => {
    const md = "## Summary\n\nWords.\n\n### Which rounds are checked";
    const texts = wikiHeadingTexts(md);
    const html = renderToStaticMarkup(
      createElement(WikiMarkdown, {
        content: md,
        anchors: {
          ids: anchorsInOrder(texts),
          elementId: anchorElementId,
          link: (id) => createElement("a", { "data-link": id }),
        },
      }),
    );
    const host = document.createElement("div");
    host.innerHTML = html;
    expect(host.querySelector("h2")?.id).toBe("wp-summary");
    expect(host.querySelector("h3")?.id).toBe("wp-which-rounds-are-checked");
    expect(host.querySelector("h3 [data-link]")?.getAttribute("data-link")).toBe("which-rounds-are-checked");
  });

  it("leave every other wiki page's headings as they were", () => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(createElement(WikiMarkdown, { content: "## Summary" }));
    expect(host.querySelector("h2")?.id).toBe("");
    expect(host.querySelector("h2")?.className).not.toContain("group/h");
  });
});
