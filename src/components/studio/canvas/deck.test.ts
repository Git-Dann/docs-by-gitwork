import { describe, expect, it } from "vitest";
import { makeShape, type CanvasDoc } from "./model";
import { readPersistedDeck } from "./use-canvas";

const doc = (sizeId = "square", n = 1): CanvasDoc => ({
  sizeId,
  background: { kind: "solid", color: "#000" } as CanvasDoc["background"],
  layers: Array.from({ length: n }, () => makeShape()),
});
const fallback = doc("ig-portrait", 0);

describe("readPersistedDeck", () => {
  it("starts from the fallback when nothing is saved, or it can't be read", () => {
    expect(readPersistedDeck(null, fallback)).toEqual({ slides: [fallback], index: 0 });
    expect(readPersistedDeck("{nope", fallback)).toEqual({ slides: [fallback], index: 0 });
    expect(readPersistedDeck(JSON.stringify({ slides: [{ sizeId: "made-up", layers: [] }] }), fallback)).toEqual({ slides: [fallback], index: 0 });
  });

  it("loads a design saved before carousels as one slide", () => {
    const d = doc();
    expect(readPersistedDeck(JSON.stringify({ doc: d }), fallback)).toEqual({ slides: [d], index: 0 });
  });

  it("loads a carousel, keeps the open slide, and holds every slide to the first one's size", () => {
    const a = doc("square", 1);
    const b = doc("story", 2);
    const out = readPersistedDeck(JSON.stringify({ slides: [a, b], index: 1 }), fallback);
    expect(out.index).toBe(1);
    expect(out.slides.map((s) => s.sizeId)).toEqual(["square", "square"]);
    expect(out.slides[1].layers).toHaveLength(2);
  });

  it("keeps the open slide in range", () => {
    expect(readPersistedDeck(JSON.stringify({ slides: [doc()], index: 7 }), fallback).index).toBe(0);
    expect(readPersistedDeck(JSON.stringify({ slides: [doc(), doc()], index: -3 }), fallback).index).toBe(0);
  });
});
