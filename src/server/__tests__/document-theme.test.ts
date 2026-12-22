/**
 * A business's document theme (CLAUDE.md §423): what is stored, what renderers read, and that
 * Gitwork never gets one whatever is stored.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  DOC_FONTS,
  docAccentHex,
  docThemeFontCss,
  parseLetterhead,
  pressCoverFor,
  resolveDocTheme,
  LETTERHEAD_MAX_LINES,
} from "@/lib/doc-theme";
import { docColourWarnings } from "@/lib/doc-theme-warnings";
import { parseWorkspaceBranding } from "@/lib/workspace-branding";
import { GITWORK_IDENTITY, letterheadFooterFor, workspaceIdentity } from "@/lib/workspace-identity";
import { FACES } from "@/server/documents/press-fonts";
import {
  buildGitworkPressTemplate,
  PALETTES,
  pressBodyOptions,
  themedPalette,
} from "@/server/documents/press-template";
import { documentPageCssFor } from "@/server/workspace-identity";

const STORED = {
  companyName: "Acme Studio Ltd",
  accentHex: "#0E7C66",
  docHeadingFont: "dm-serif-display",
  docBodyFont: "fraunces",
  docPrimaryHex: "#7a1f5c",
  docSecondaryHex: "#102030",
  coverStyle: "light",
  coverImageUrl: "/uploads/cover.jpg",
  letterhead: { logoPosition: "right", addressLines: ["1 Forge Lane", "Leeds"], footerLines: ["Registered in England"] },
};
const branding = parseWorkspaceBranding(STORED);
const acme = workspaceIdentity({ slug: "acme", name: "Acme", branding });
const theme = resolveDocTheme(acme, branding)!;

describe("what is stored", () => {
  it("keeps valid choices and drops the rest", () => {
    expect(branding.docHeadingFont).toBe("dm-serif-display");
    expect(branding.coverStyle).toBe("light");
    const bad = parseWorkspaceBranding({
      docHeadingFont: "comic-sans",
      docBodyFont: "dm-serif-display", // a display face is not offered for body copy
      docPrimaryHex: "red",
      coverStyle: "neon",
      letterhead: { logoPosition: "top", addressLines: ["a", 3, "", "b", "c", "d", "e"] },
    });
    expect(bad.docHeadingFont).toBeUndefined();
    expect(bad.docBodyFont).toBeUndefined();
    expect(bad.docPrimaryHex).toBeUndefined();
    expect(bad.coverStyle).toBeUndefined();
    expect(bad.letterhead).toEqual({ addressLines: ["a", "b", "c", "d"] });
    expect(parseLetterhead({ footerLines: Array(9).fill("x") })?.footerLines).toHaveLength(LETTERHEAD_MAX_LINES);
  });

  it("offers only faces Press can embed", () => {
    const embedded = new Set(FACES.map((f) => f.family));
    for (const font of DOC_FONTS) expect(embedded.has(font.family), font.family).toBe(true);
  });
});

describe("Gitwork never has a theme", () => {
  it("whatever is stored", () => {
    expect(resolveDocTheme(GITWORK_IDENTITY, branding)).toBeNull();
    expect(docAccentHex(GITWORK_IDENTITY, theme)).toBeNull();
    expect(documentPageCssFor(GITWORK_IDENTITY, theme)).toBeNull();
    expect(pressBodyOptions(GITWORK_IDENTITY, theme)).toEqual({});
  });

  it("its Press template hashes as before even when a theme is passed", async () => {
    const golden = JSON.parse(
      readFileSync(join(__dirname, "fixtures", "press-template.gitwork.sha256.json"), "utf8"),
    ) as Record<string, string>;
    const out: Record<string, string> = {};
    for (const cover of ["dark", "light", "simple"] as const) {
      const bytes = await buildGitworkPressTemplate({
        title: "Proposal for Acme",
        clientName: "Acme",
        documentNumber: "PROP-1",
        cover,
        accentClause: "converting more",
        standfirst: "A plan.",
        preparedBy: "Harry",
        date: new Date("2026-12-01T00:00:00Z"),
        identity: GITWORK_IDENTITY,
        theme,
      });
      for (const [name, data] of Object.entries(unzipSync(new Uint8Array(bytes)))) {
        const text = name.endsWith(".xml") || name.endsWith(".rels");
        out[`${cover}:${name}`] = createHash("sha256").update(text ? strFromU8(data) : data).digest("hex");
      }
    }
    expect(out).toEqual(golden);
  });
});

describe("another business's theme", () => {
  it("resolves its choices, upper-casing colours", () => {
    expect(theme.headingFont.family).toBe("DM Serif Display");
    expect(theme.bodyFont.family).toBe("Fraunces");
    expect(theme.primaryHex).toBe("#7A1F5C");
    expect(theme.letterhead.logoPosition).toBe("right");
  });

  it("with nothing chosen: house faces and its accent as the primary", () => {
    const plain = workspaceIdentity({ slug: "p", name: "P", branding: parseWorkspaceBranding({ accentHex: "#0E7C66" }) });
    const t = resolveDocTheme(plain, parseWorkspaceBranding({ accentHex: "#0E7C66" }))!;
    expect(t.headingFont.id).toBe("fraunces");
    expect(t.bodyFont.id).toBe("inter");
    expect(t.primaryHex).toBe("#0E7C66");
    expect(docThemeFontCss(t)).toBeNull();
  });

  it("puts its faces on the page, scoped to its document", () => {
    const css = docThemeFontCss(theme)!;
    expect(css).toContain("[data-business-theme] :is(h1,h2,h3,h4){font-family:\"DM Serif Display\"");
    expect(css).toContain("Fraunces");
    expect(css).not.toContain(":root");
    expect(documentPageCssFor(acme, theme)).toContain("--brand-700");
  });

  it("picks the Press cover unless the person chose one", () => {
    expect(pressCoverFor(undefined, theme)).toBe("light");
    expect(pressCoverFor("dark", theme)).toBe("dark");
    expect(pressCoverFor(undefined, null, "simple")).toBe("simple");
  });

  it("recolours the Press palette, and leaves the house one alone without a theme", () => {
    expect(themedPalette("dark", theme).accent).toBe("7A1F5C");
    expect(themedPalette("dark", theme).panel).toBe("102030");
    expect(themedPalette("light", theme).panel).toBe(PALETTES.light.panel);
    expect(themedPalette("dark", null)).toBe(PALETTES.dark);
  });

  it("builds its Press template in its colour, faces and letterhead", async () => {
    const bytes = await buildGitworkPressTemplate({
      title: "Proposal",
      cover: "dark",
      date: new Date("2026-12-01T00:00:00Z"),
      identity: acme,
      theme,
    });
    const files = unzipSync(new Uint8Array(bytes));
    const doc = strFromU8(files["word/document.xml"]!);
    expect(doc).toContain('w:val="7A1F5C"');
    expect(doc).toContain('w:ascii="DM Serif Display"');
    expect(doc).toContain("1 FORGE LANE");
    expect(doc).toContain('<w:jc w:val="right"/>');
    const footer = Object.entries(files)
      .filter(([n]) => /word\/footer\d*\.xml/.test(n))
      .map(([, d]) => strFromU8(d))
      .join("");
    expect(footer).toContain("REGISTERED IN ENGLAND");
  });

  it("puts its letterhead on the Blocks cover strip", () => {
    const strip = letterheadFooterFor(acme, branding);
    expect(strip.left).toContain("1 FORGE LANE");
    expect(strip.right).toEqual(["REGISTERED IN ENGLAND"]);
  });

  it("warns about colours that will be hard to read, and not about ones that will not", () => {
    expect(docColourWarnings("#FFE066", "#F0F0F0")).toHaveLength(2);
    expect(docColourWarnings("#7A1F5C", "#102030")).toEqual([]);
  });
});
