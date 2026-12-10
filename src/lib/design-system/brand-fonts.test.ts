import { describe, expect, it } from "vitest";
import { brandFontStylesheets, primaryFamily, stretchPercent } from "./brand-fonts";
import type { DesignTokens } from "@/types/design-tokens";

/**
 * The design system page now loads the brand's fonts (§279). Before, it only named them, so
 * Leisure Tech's Archivo rendered as the system fallback on any machine without it installed.
 */
const tokens = (typography: Partial<DesignTokens["typography"]>) =>
  ({ typography: { displayFont: "", bodyFont: "", systemFallback: "system-ui, sans-serif", scale: [], ...typography } }) as unknown as DesignTokens;

describe("brandFontStylesheets", () => {
  it("asks Google for the brand family at the weights the scale uses", () => {
    const urls = brandFontStylesheets(
      tokens({
        displayFont: "Archivo",
        bodyFont: "Archivo",
        scale: [
          { role: "Display", fontFamily: "Archivo", fontWeight: 800, fontSize: "72px", lineHeight: 1 },
          { role: "Body", fontFamily: "'Archivo', system-ui", fontWeight: 400, fontSize: "16px", lineHeight: 1.5 },
        ],
      }),
    );
    expect(urls).toEqual(["https://fonts.googleapis.com/css2?family=Archivo:wght@400;800&display=swap"]);
  });

  it("adds the width axis when a role is stretched, so font-stretch actually renders", () => {
    const urls = brandFontStylesheets(
      tokens({
        displayFont: "Archivo",
        scale: [{ role: "Display", fontFamily: "Archivo", fontWeight: 800, fontSize: "72px", lineHeight: 1, fontStretch: "122%" }],
      }),
    );
    expect(urls).toContain("https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@100..122,800&display=swap");
    // The plain request stays, so a family without a width axis still loads.
    expect(urls).toContain("https://fonts.googleapis.com/css2?family=Archivo:wght@800&display=swap");
  });

  it("one request per family, so an unknown font can't take a real one down", () => {
    const urls = brandFontStylesheets(tokens({ displayFont: "Proprietary Sans", bodyFont: "Open Sans" }));
    expect(urls).toHaveLength(2);
    expect(urls[1]).toContain("family=Open+Sans:");
  });

  it("skips system fonts and anything that isn't a plain family name", () => {
    expect(brandFontStylesheets(tokens({ displayFont: "system-ui", bodyFont: "-apple-system, Segoe UI" }))).toEqual([]);
    expect(primaryFamily("Archivo (variable, width 122)")).toBeNull();
    expect(primaryFamily('"Inter", sans-serif')).toBe("Inter");
  });

  it("reads a stretch only as a sane percentage", () => {
    expect(stretchPercent("122%")).toBe(122);
    expect(stretchPercent("expanded")).toBeNull();
    expect(stretchPercent("9000%")).toBeNull();
  });
});
