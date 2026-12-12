import { describe, expect, it } from "vitest";
import { makeImage, makeShape, makeText } from "./model";
import { adaptDoc, adaptLayers } from "./resize";

const square = { w: 1000, h: 1000 };

describe("adaptLayers", () => {
  it("does nothing at the same size", () => {
    const layers = [makeShape({ x: 1, y: 2, w: 3, h: 4 })];
    expect(adaptLayers(layers, square, square)).toBe(layers);
  });

  it("stretches a full-bleed layer to the new artboard", () => {
    const [bg] = adaptLayers([makeImage("x", { x: 0, y: 0, w: 1000, h: 1000 })], square, { w: 1000, h: 2000 });
    expect(bg).toMatchObject({ x: 0, y: 0, w: 1000, h: 2000 });
  });

  it("keeps an edge layer at its edge, with its margin scaled", () => {
    // a logo 50px in from the bottom-right of a square, onto a story (1000 × 2000): scale is 1
    const [logo] = adaptLayers([makeImage("x", { x: 850, y: 850, w: 100, h: 100 })], square, { w: 1000, h: 2000 });
    expect(logo).toMatchObject({ x: 850, y: 1850, w: 100, h: 100 });
    // and onto a wide banner (2000 × 500): scale is 0.5
    const [logo2] = adaptLayers([makeImage("x", { x: 850, y: 850, w: 100, h: 100 })], square, { w: 2000, h: 500 });
    expect(logo2).toMatchObject({ x: 1925, y: 425, w: 50, h: 50 });
  });

  it("keeps a centred layer centred", () => {
    const [t] = adaptLayers([makeText({ x: 300, y: 450, w: 400, h: 100, sizePx: 60 })], square, { w: 2000, h: 1000 });
    expect(t).toMatchObject({ x: 800, y: 450, w: 400, h: 100, sizePx: 60 });
  });

  it("scales type, corners and strokes by the smaller ratio, never below a floor", () => {
    const [t, sh] = adaptLayers(
      [
        makeText({ x: 0, y: 0, w: 200, h: 50, sizePx: 10 }),
        makeShape({ x: 400, y: 400, w: 200, h: 200, radius: 40, stroke: { on: true, color: "#fff", width: 1 } }),
      ],
      square,
      { w: 300, h: 300 },
    );
    expect(t).toMatchObject({ sizePx: 6 });
    expect(sh).toMatchObject({ radius: 12, stroke: { on: true, width: 1 } });
  });
});

describe("adaptDoc", () => {
  it("re-lays the design and records the new size", () => {
    const doc = { sizeId: "square", background: { kind: "solid", color: "#000" } as never, layers: [makeShape({ x: 0, y: 0, w: 1080, h: 1080 })] };
    const out = adaptDoc(doc, "story");
    expect(out.sizeId).toBe("story");
    expect(out.layers[0]).toMatchObject({ w: 1080, h: 1920 });
    expect(adaptDoc(doc, "square")).toBe(doc);
  });
});
