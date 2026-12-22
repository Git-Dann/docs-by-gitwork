import { describe, expect, it } from "vitest";
import { renderLegalMarkdown, slugifyHeading } from "@/lib/legal-render";
import { LEGAL_TOKENS } from "@/lib/legal";

/** The legal pages' renderer (§425): no injected markup, placeholders can't be missed, tables scroll. */

describe("renderLegalMarkdown", () => {
  it("escapes HTML in a document rather than rendering it", () => {
    const { html } = renderLegalMarkdown("# T\n\nHello <script>alert(1)</script> <b>x</b>");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("takes the first-line title off the body and returns it", () => {
    const r = renderLegalMarkdown("# Privacy notice\n\nBody");
    expect(r.title).toBe("Privacy notice");
    expect(r.html).not.toContain("<h1>");
    expect(renderLegalMarkdown("Body only").title).toBeNull();
  });

  it("highlights every placeholder", () => {
    const { html } = renderLegalMarkdown("Cap is [[LIABILITY CAP]], notice [[30]] days.");
    expect(html).toContain('<mark class="legal-placeholder">[[LIABILITY CAP]]</mark>');
    expect(html).toContain('<mark class="legal-placeholder">[[30]]</mark>');
  });

  it("fills tokens before rendering", () => {
    expect(renderLegalMarkdown("Company {{COMPANY_NUMBER}}").html).toContain(LEGAL_TOKENS.COMPANY_NUMBER);
  });

  it("wraps tables in a scroller so they don't break a phone layout", () => {
    const { html } = renderLegalMarkdown("| a | b |\n| --- | --- |\n| 1 | 2 |");
    expect(html).toMatch(/^<div class="legal-table-scroll"><table>/);
    expect(html.trim()).toMatch(/<\/table><\/div>$/);
  });

  it("gives each h2 a unique id for the contents list", () => {
    const r = renderLegalMarkdown("## Your rights\n\n## Your rights\n\n## Who we are");
    expect(r.headings.map((h) => h.id)).toEqual(["your-rights", "your-rights-2", "who-we-are"]);
    expect(r.html).toContain('<h2 id="your-rights-2">');
  });
});

describe("slugifyHeading", () => {
  it("keeps letters, numbers and hyphens", () => {
    expect(slugifyHeading("1. Who Foundry is for")).toBe("1-who-foundry-is-for");
    expect(slugifyHeading("California &amp; others")).toBe("california-others");
  });
});
