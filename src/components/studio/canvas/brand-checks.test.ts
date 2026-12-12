import { describe, expect, it } from "vitest";
import type { StudioBrand } from "../brand";
import { brandChecks, onPalette } from "./brand-checks";
import { makeImage, makeShape, makeText, sizeById, type CanvasDoc } from "./model";

const brand: StudioBrand = {
  source: "client",
  name: "Acme",
  slug: "acme",
  colors: { primary: "#0A1533", accent: "#3B82F6", ink: "#1A1A1E", onDark: "#FFFFFF", neutralLight: "#F2EDE4", neutralDark: "#0A1533", palette: ["#0A1533", "#3B82F6"] },
  fontIds: { display: "serif-dm", body: "sans", mono: "mono" },
  fontWeights: { display: 400, body: 400 },
  fontLoadSpecs: [],
  logo: { dataUrl: null, assets: [] },
};
const square = sizeById("square");
const doc = (layers: CanvasDoc["layers"], background: CanvasDoc["background"] = { kind: "solid", color: "#0A1533" }): CanvasDoc => ({ sizeId: "square", background, layers });
const ok = (over = {}) => makeText({ x: 100, y: 100, w: 600, h: 120, text: "Hello", font: "serif-dm", color: "#FFFFFF", sizePx: 64, ...over });

describe("brandChecks", () => {
  it("passes on-brand, readable text inside the margins", () => {
    expect(brandChecks(doc([ok()]), square, brand)).toEqual([]);
  });

  it("flags font, off-palette colour, low contrast, off-canvas and safe area", () => {
    const r = brandChecks(
      doc([
        ok({ id: "f", font: "sans-serif-other" }),
        ok({ id: "c", color: "#FF00AA" }),
        ok({ id: "low", color: "#1A1A1E", sizePx: 20 }),
        ok({ id: "off", x: 900 }),
        ok({ id: "edge", x: 10 }),
      ]),
      square,
      brand,
    );
    const by = (id: string) => r.filter((c) => c.layerId === id).map((c) => c.text).join(" | ");
    expect(by("f")).toMatch(/isn't in one of the brand's fonts/);
    expect(by("c")).toMatch(/outside the brand palette/);
    expect(by("low")).toMatch(/hard to read .*needs 4.5:1/);
    expect(by("off")).toMatch(/runs off the canvas/);
    expect(by("edge")).toMatch(/safe area/);
  });

  it("judges contrast against the shape behind, and not against a picture", () => {
    const panel = makeShape({ x: 0, y: 0, w: 1080, h: 400, fill: { kind: "solid", color: "#F2EDE4" } });
    expect(brandChecks(doc([panel, ok({ id: "t" })]), square, brand).map((c) => c.text).join()).toMatch(/hard to read/);
    expect(brandChecks(doc([panel, ok({ id: "t", color: "#1A1A1E" })]), square, brand)).toEqual([]);
    const pic = makeImage("data:x", { x: 0, y: 0, w: 1080, h: 1080 });
    expect(brandChecks(doc([pic, ok({ color: "#0A1533" })]), square, brand)).toEqual([]);
  });

  it("checks the background and shape colours, with a little tolerance", () => {
    expect(onPalette("#0B1634", ["#0A1533"])).toBe(true);
    expect(onPalette("rgba(0,0,0,0.4)", ["#0A1533"])).toBe(true);
    const r = brandChecks(doc([makeShape({ id: "s", fill: { kind: "solid", color: "#22C55E" } })], { kind: "solid", color: "#FF0000" }), square, brand);
    expect(r.map((c) => c.layerId)).toEqual([null, "s"]);
  });
});
