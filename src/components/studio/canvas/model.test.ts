import { describe, expect, it } from "vitest";
import type { StudioBrand } from "../brand";
import { makeImage, makeShape, makeText, reskinDoc, type CanvasDoc } from "./model";

// Two distinct brands. A is dark/navy with a serif display; B is dark-green with an Archivo-800
// display and a different accent + logo. onDark is white in both (muted tint therefore shared).
const BRAND_A: StudioBrand = {
  source: "client",
  name: "Alpha",
  slug: "alpha",
  colors: { primary: "#0A1533", accent: "#3B82F6", ink: "#1A1A1E", onDark: "#FFFFFF", neutralLight: "#F2EDE4", neutralDark: "#0A1533", palette: [] },
  fontIds: { display: "brand-serif-a", body: "brand-body-a", mono: "mono" },
  fontWeights: { display: 400, body: 400 },
  fontLoadSpecs: [],
  logo: { dataUrl: "data:image/png;base64,LOGO_A", assets: [] },
};
const BRAND_B: StudioBrand = {
  source: "client",
  name: "Beta",
  slug: "beta",
  colors: { primary: "#12361F", accent: "#FF8A00", ink: "#101010", onDark: "#FFFFFF", neutralLight: "#EDEDED", neutralDark: "#12361F", palette: [] },
  fontIds: { display: "brand-archivo-b", body: "brand-inter-b", mono: "mono" },
  fontWeights: { display: 800, body: 400 },
  fontLoadSpecs: [],
  logo: { dataUrl: "data:image/png;base64,LOGO_B", assets: [] },
};
const BRAND_B_NOLOGO: StudioBrand = { ...BRAND_B, logo: { dataUrl: null, assets: [] } };

function docForA(): CanvasDoc {
  return {
    sizeId: "li-portrait",
    background: { kind: "solid", color: BRAND_A.colors.primary },
    layers: [
      makeImage(BRAND_A.logo.dataUrl!, { name: "Logo", brandLogo: true }),
      makeText({ name: "Headline", text: "Hi", font: BRAND_A.fontIds.display, weight: BRAND_A.fontWeights.display, color: BRAND_A.colors.onDark }),
      makeText({ name: "Eyebrow", text: "EY", font: "mono", weight: 600, color: BRAND_A.colors.accent }),
      makeText({ name: "Custom", text: "x", font: "sans", weight: 500, color: "#123456" }),
      makeShape({ name: "Button", shape: "rect", fill: { kind: "solid", color: BRAND_A.colors.accent } }),
    ],
  };
}

describe("reskinDoc", () => {
  it("moves background, brand colours, display font + weight to the new brand", () => {
    const out = reskinDoc(docForA(), BRAND_A, BRAND_B);
    expect(out.background).toEqual({ kind: "solid", color: BRAND_B.colors.primary });
    const headline = out.layers[1];
    expect(headline.type === "text" && headline.color).toBe(BRAND_B.colors.onDark);
    expect(headline.type === "text" && headline.font).toBe(BRAND_B.fontIds.display);
    expect(headline.type === "text" && headline.weight).toBe(BRAND_B.fontWeights.display);
    const eyebrow = out.layers[2];
    expect(eyebrow.type === "text" && eyebrow.color).toBe(BRAND_B.colors.accent);
    const button = out.layers[4];
    expect(button.type === "shape" && button.fill.kind === "solid" && button.fill.color).toBe(BRAND_B.colors.accent);
  });

  it("swaps the brand logo", () => {
    const out = reskinDoc(docForA(), BRAND_A, BRAND_B);
    const logo = out.layers[0];
    expect(logo.type === "image" && logo.src).toBe(BRAND_B.logo.dataUrl);
  });

  it("leaves the user's own custom colour alone", () => {
    const out = reskinDoc(docForA(), BRAND_A, BRAND_B);
    const custom = out.layers[3];
    expect(custom.type === "text" && custom.color).toBe("#123456");
  });

  it("is a no-op (same reference) when from === to", () => {
    const doc = docForA();
    expect(reskinDoc(doc, BRAND_A, BRAND_A)).toBe(doc);
  });

  it("carries a late-loading logo: colours first, logo on the next settle", () => {
    const step1 = reskinDoc(docForA(), BRAND_A, BRAND_B_NOLOGO);
    // colours moved, but the logo stays (new brand's logo not loaded yet) — tag retained
    const logo1 = step1.layers[0];
    expect(logo1.type === "image" && logo1.src).toBe(BRAND_A.logo.dataUrl);
    expect(logo1.type === "image" && logo1.brandLogo).toBe(true);
    // when the logo arrives, the next settle swaps it in via the tag (no old-brand ref needed)
    const step2 = reskinDoc(step1, BRAND_B_NOLOGO, BRAND_B);
    const logo2 = step2.layers[0];
    expect(logo2.type === "image" && logo2.src).toBe(BRAND_B.logo.dataUrl);
  });
});
