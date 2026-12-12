import { describe, expect, it } from "vitest";
import { makeShape, type Layer } from "./model";
import { alignPatches, cloneLayers, distributePatches, marqueeHits, parseClipboard, rectFromPoints, safeAreas, unionBox } from "./selection";

const box = (id: string, x: number, y: number, w = 100, h = 100, extra: Partial<Layer> = {}) => makeShape({ id, x, y, w, h, ...extra } as never);

describe("unionBox / rectFromPoints", () => {
  it("wraps several boxes", () => {
    expect(unionBox([{ x: 10, y: 20, w: 30, h: 40 }, { x: 100, y: 5, w: 10, h: 10 }])).toEqual({ x: 10, y: 5, w: 100, h: 55 });
    expect(unionBox([])).toBeNull();
  });
  it("is the same rectangle whichever way it was dragged", () => {
    expect(rectFromPoints({ x: 50, y: 80 }, { x: 10, y: 20 })).toEqual({ x: 10, y: 20, w: 40, h: 60 });
  });
});

describe("marqueeHits", () => {
  const layers = [box("a", 0, 0), box("b", 300, 300), box("c", 120, 0, 100, 100, { locked: true })];
  it("catches every layer it touches, not only ones it fully covers", () => {
    expect(marqueeHits(layers, { x: 90, y: 90, w: 230, h: 230 })).toEqual(["a", "b"]);
  });
  it("leaves locked layers out", () => {
    expect(marqueeHits(layers, { x: 110, y: 0, w: 50, h: 50 })).toEqual([]);
  });
  it("counts a rotated layer by what it covers", () => {
    // a 100×10 bar turned 90° about its centre (50,5) covers x 45–55, y -45–55
    const bar = box("r", 0, 0, 100, 10, { rotation: 90 });
    expect(marqueeHits([bar], { x: 46, y: 40, w: 4, h: 4 })).toEqual(["r"]);
    expect(marqueeHits([bar], { x: 80, y: 0, w: 10, h: 8 })).toEqual([]);
  });
});

describe("alignPatches", () => {
  const layers = [box("a", 10, 0, 100), box("b", 200, 50, 50), box("lk", 500, 0, 10, 10, { locked: true })];
  it("lines several layers up with the box round them, moving only what moves", () => {
    expect(alignPatches(layers, ["a", "b"], "left")).toEqual({ b: { x: 10 } });
    expect(alignPatches(layers, ["a", "b"], "right")).toEqual({ a: { x: 150 } });
    expect(alignPatches(layers, ["a", "b"], "center")).toEqual({ a: { x: 80 }, b: { x: 105 } });
    expect(alignPatches(layers, ["a", "b"], "bottom")).toEqual({ a: { y: 50 } });
  });
  it("aligns to the canvas when asked", () => {
    expect(alignPatches(layers, ["a", "b"], "right", { w: 1080, h: 1080 })).toEqual({ a: { x: 980 }, b: { x: 1030 } });
  });
  it("never moves a locked layer", () => {
    expect(alignPatches(layers, ["a", "lk"], "left")).toEqual({});
  });
});

describe("distributePatches", () => {
  it("makes the gaps equal and keeps the outer two in place", () => {
    const layers = [box("a", 0, 0, 100), box("b", 130, 0, 50), box("c", 400, 0, 100)];
    // span 0–500, widths 250, so each of the two gaps is 125: b starts at 225
    expect(distributePatches(layers, ["c", "a", "b"], "x")).toEqual({ b: { x: 225 } });
  });
  it("needs three layers", () => {
    expect(distributePatches([box("a", 0, 0), box("b", 300, 0)], ["a", "b"], "x")).toEqual({});
  });
});

describe("cloneLayers / parseClipboard", () => {
  it("gives copies fresh ids, offsets them and unlocks them", () => {
    const [c] = cloneLayers([box("a", 10, 20, 100, 100, { locked: true })], 24);
    expect(c.id).not.toBe("a");
    expect(c).toMatchObject({ x: 34, y: 44, locked: false });
  });
  it("only accepts well-formed layers", () => {
    const good = box("a", 1, 2);
    expect(parseClipboard(JSON.stringify([good, { type: "text" }, null, 5]))).toEqual([good]);
    expect(parseClipboard("not json")).toEqual([]);
    expect(parseClipboard(null)).toEqual([]);
  });
});

describe("safeAreas", () => {
  it("keeps a story's top and bottom clear of the app's controls", () => {
    const s = safeAreas({ id: "story", w: 1080, h: 1920 });
    expect(s.boxes).toEqual([
      { x: 0, y: 0, w: 1080, h: 250 },
      { x: 0, y: 1580, w: 1080, h: 340 },
    ]);
  });
  it("gives other sizes a 5% margin on every side", () => {
    const s = safeAreas({ id: "square", w: 1080, h: 1080 });
    expect(s.boxes).toHaveLength(4);
    expect(s.boxes[0]).toEqual({ x: 0, y: 0, w: 1080, h: 54 });
  });
});
