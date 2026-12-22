// @vitest-environment node
/**
 * The default "gitwork" cover theme prints a wordmark and a round mark (§427). For Gitwork they
 * read "Gitwork." and Gitwork's G, unchanged; for any other business they carry its own name and
 * logo, never Gitwork's.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DocumentCover } from "@/components/document-cover";

const base = {
  eyebrow: "PROPOSAL",
  title: "Website rebuild",
  dated: "22 December 2026",
  coverStyle: "light" as const,
  docTheme: "gitwork" as const,
  variant: "screen" as const,
  companyFooter: { left: ["Demo Co Ltd"], right: ["demo-co.example"] },
};

describe("DocumentCover brand on the gitwork theme", () => {
  it("prints Gitwork's wordmark and mark when no business is named", () => {
    const html = renderToStaticMarkup(<DocumentCover {...base} />);
    expect(html).toMatch(/Gitwork<span[^>]*>\.<\/span>/);
  });

  it("prints the business's own name and never Gitwork's", () => {
    const html = renderToStaticMarkup(<DocumentCover {...base} brandName="Demo Co" />);
    expect(html).toMatch(/Demo Co<span[^>]*>\.<\/span>/);
    expect(html).not.toMatch(/gitwork/i);
  });

  it("puts the business's logo in the mark when it has one", () => {
    const html = renderToStaticMarkup(
      <DocumentCover {...base} brandName="Demo Co" logoUrl="https://cdn.example/demo-logo.png" />,
    );
    expect(html).toContain('src="https://cdn.example/demo-logo.png"');
    expect(html).not.toMatch(/gitwork/i);
  });

  it("names the business on a client co-brand too", () => {
    const html = renderToStaticMarkup(
      <DocumentCover {...base} brandName="Demo Co" coBrand={{ clientName: "Fairway Nine" }} />,
    );
    expect(html).toContain("Fairway Nine");
    expect(html).not.toMatch(/gitwork/i);
  });
});
