import { describe, expect, it } from "vitest";
import type { StudioBrand } from "../brand";
import { brandChecks } from "./brand-checks";
import { CANVAS_SIZES, makeImage, makeShape, makeText, sizeById, type CanvasDoc, type Layer } from "./model";
import { marqueeHits } from "./selection";
import { readPersistedDeck } from "./use-canvas";
import {
  SHORTCUTS,
  fillCanvasPatch,
  fitCanvasPatch,
  flipPatches,
  frameTransform,
  highlightStyle,
  matchSizePatches,
  parseStyle,
  pasteStylePatches,
  restack,
  styleOf,
  stylePatch,
  thirdsBoxes,
  thirdsLines,
  visibleLayers,
} from "./tools";

const ids = (ls: Layer[]) => ls.map((l) => l.id);

describe("flip (§326)", () => {
  it("adds a mirror after the rotation, and nothing when neither is set", () => {
    expect(frameTransform({ rotation: 0 })).toBeUndefined();
    expect(frameTransform({ rotation: 15 })).toBe("rotate(15deg)");
    expect(frameTransform({ rotation: 0, flipX: true })).toBe("scale(-1, 1)");
    expect(frameTransform({ rotation: 30, flipX: true, flipY: true })).toBe("rotate(30deg) scale(-1, -1)");
  });
  it("toggles each unlocked selected layer, leaving locked and unselected ones", () => {
    const a = makeShape({ id: "a" });
    const b = makeShape({ id: "b", flipX: true });
    const c = makeShape({ id: "c", locked: true });
    const d = makeShape({ id: "d" });
    expect(flipPatches([a, b, c, d], ["a", "b", "c"], "x")).toEqual({ a: { flipX: true }, b: { flipX: false } });
    expect(flipPatches([a], ["a"], "y")).toEqual({ a: { flipY: true } });
  });
});

describe("hide (§327)", () => {
  it("leaves hidden layers out of the drawing, the marquee and the brand checks", () => {
    const shown = makeShape({ id: "s", x: 0, y: 0, w: 100, h: 100 });
    const hid = makeShape({ id: "h", x: 0, y: 0, w: 100, h: 100, hidden: true });
    expect(ids(visibleLayers([shown, hid]))).toEqual(["s"]);
    expect(marqueeHits([shown, hid], { x: 0, y: 0, w: 50, h: 50 })).toEqual(["s"]);
    const off = makeText({ id: "t", x: 2000, text: "Off the edge", hidden: true });
    const doc: CanvasDoc = { sizeId: "square", background: { kind: "solid", color: "#0A1533" }, layers: [off] };
    expect(brandChecks(doc, sizeById("square"), BRAND)).toEqual([]);
    expect(brandChecks({ ...doc, layers: [{ ...off, hidden: false }] }, sizeById("square"), BRAND).length).toBeGreaterThan(0);
  });
});

describe("sizes (§328)", () => {
  it("has YouTube, Pinterest and Facebook sizes with unique ids, and designs in them load", () => {
    for (const id of ["yt-thumb", "pin", "fb-cover"]) expect(sizeById(id).id).toBe(id);
    expect(sizeById("yt-thumb")).toMatchObject({ w: 1280, h: 720 });
    expect(new Set(CANVAS_SIZES.map((s) => s.id)).size).toBe(CANVAS_SIZES.length);
    const doc: CanvasDoc = { sizeId: "pin", background: { kind: "solid", color: "#fff" }, layers: [] };
    expect(readPersistedDeck(JSON.stringify({ slides: [doc] }), { ...doc, sizeId: "square" }).slides[0].sizeId).toBe("pin");
  });
});

describe("same size (§329)", () => {
  it("matches the first selected layer, keeping each centre, skipping locked", () => {
    const ref = makeShape({ id: "r", x: 0, y: 0, w: 200, h: 100 });
    const o = makeShape({ id: "o", x: 500, y: 500, w: 100, h: 300 });
    const l = makeShape({ id: "l", locked: true });
    expect(matchSizePatches([o, ref, l], ["r", "o", "l"], "w")).toEqual({ o: { w: 200, x: 450 } });
    expect(matchSizePatches([o, ref], ["r", "o"], "h")).toEqual({ o: { h: 100, y: 600 } });
    expect(matchSizePatches([o, ref], ["r", "o"], "both")).toEqual({ o: { w: 200, x: 450, h: 100, y: 600 } });
    expect(matchSizePatches([o], ["missing", "o"], "both")).toEqual({});
  });
});

describe("copy and paste a style (§330)", () => {
  it("copies the look, not the content or place", () => {
    const t = makeText({ id: "t", text: "Hello", x: 9, color: "#ff0000", sizePx: 80, highlight: "#ffff00", opacity: 70 });
    const s = styleOf(t);
    expect(s.type).toBe("text");
    expect(s.props).toMatchObject({ color: "#ff0000", sizePx: 80, highlight: "#ffff00", opacity: 70 });
    expect(s.props).not.toHaveProperty("text");
    expect(s.props).not.toHaveProperty("x");
  });
  it("pastes the whole look onto the same kind, only opacity onto another kind, nothing onto locked", () => {
    const src = makeShape({ id: "a", fill: { kind: "solid", color: "#123456" }, opacity: 40, radius: 12 });
    const s = styleOf(src);
    const shape = makeShape({ id: "b" });
    const text = makeText({ id: "c" });
    const locked = makeShape({ id: "d", locked: true });
    expect(stylePatch(shape, s)).toMatchObject({ fill: { kind: "solid", color: "#123456" }, opacity: 40, radius: 12 });
    expect(stylePatch(text, s)).toEqual({ opacity: 40 });
    expect(stylePatch(locked, s)).toBeNull();
    expect(Object.keys(pasteStylePatches([shape, text, locked], ["b", "c", "d"], s))).toEqual(["b", "c"]);
  });
  it("a pasted style is a copy, not shared with the source", () => {
    const src = makeShape({ id: "a" });
    const p = stylePatch(makeShape({ id: "b" }), styleOf(src)) as { stroke: object };
    expect(p.stroke).toEqual(src.stroke);
    expect(p.stroke).not.toBe(src.stroke);
  });
  it("reads only a well-formed stored style", () => {
    expect(parseStyle(null)).toBeNull();
    expect(parseStyle("nope")).toBeNull();
    expect(parseStyle(JSON.stringify({ type: "video", props: {} }))).toBeNull();
    expect(parseStyle(JSON.stringify({ type: "image", props: { radius: 4 } }))).toEqual({ type: "image", props: { radius: 4 } });
  });
});

describe("fill and fit the canvas (§331)", () => {
  it("fills edge to edge, straightened", () => {
    expect(fillCanvasPatch({ w: 1080, h: 1350 })).toEqual({ x: 0, y: 0, w: 1080, h: 1350, rotation: 0 });
  });
  it("fits at the layer's own shape, centred", () => {
    expect(fitCanvasPatch({ w: 200, h: 100 }, { w: 1080, h: 1080 })).toEqual({ x: 0, y: 270, w: 1080, h: 540, rotation: 0 });
    expect(fitCanvasPatch({ w: 100, h: 400 }, { w: 1600, h: 900 })).toEqual({ x: 688, y: 0, w: 225, h: 900, rotation: 0 });
  });
});

describe("thirds grid (§332)", () => {
  it("puts two lines each way at a third and two thirds", () => {
    expect(thirdsLines({ w: 1080, h: 1350 })).toEqual({ v: [360, 720], h: [450, 900] });
    expect(thirdsBoxes({ w: 900, h: 300 })).toHaveLength(4);
  });
});

describe("restack (§333)", () => {
  const [a, b, c, d] = ["a", "b", "c", "d"].map((id) => makeShape({ id }));
  const L = [a, b, c, d];
  it("steps forward and back by one, keeping a selection together", () => {
    expect(ids(restack(L, ["b"], "forward"))).toEqual(["a", "c", "b", "d"]);
    expect(ids(restack(L, ["c"], "back"))).toEqual(["a", "c", "b", "d"]);
    expect(ids(restack(L, ["a", "b"], "forward"))).toEqual(["c", "a", "b", "d"]);
    expect(ids(restack(L, ["d"], "forward"))).toEqual(["a", "b", "c", "d"]);
    expect(ids(restack(L, ["a"], "back"))).toEqual(["a", "b", "c", "d"]);
  });
  it("goes all the way to the front or the bottom, keeping their order", () => {
    expect(ids(restack(L, ["a", "c"], "front"))).toEqual(["b", "d", "a", "c"]);
    expect(ids(restack(L, ["b", "d"], "bottom"))).toEqual(["b", "d", "a", "c"]);
    expect(restack(L, [], "front")).toBe(L);
  });
});

describe("highlight (§334)", () => {
  it("is a band behind each line, scaled to the type, or nothing", () => {
    expect(highlightStyle({ highlight: null, sizePx: 60 })).toBeNull();
    expect(highlightStyle({ highlight: "#ff0", sizePx: 100 })).toMatchObject({ backgroundColor: "#ff0", padding: "0 18px", boxDecorationBreak: "clone" });
  });
  it("brand checks read text against its highlight, not what is behind it", () => {
    const dark = makeText({ id: "t", x: 100, y: 100, w: 600, h: 120, text: "Hi", font: "serif-dm", color: "#0A1533", sizePx: 64 });
    const doc: CanvasDoc = { sizeId: "square", background: { kind: "solid", color: "#0A1533" }, layers: [dark] };
    expect(brandChecks(doc, sizeById("square"), BRAND).some((c) => /hard to read/.test(c.text))).toBe(true);
    expect(brandChecks({ ...doc, layers: [{ ...dark, highlight: "#FFFFFF" }] }, sizeById("square"), BRAND)).toEqual([]);
  });
});

describe("shortcuts (§335)", () => {
  it("lists each key once, in a known group", () => {
    expect(new Set(SHORTCUTS.map((s) => s.keys)).size).toBe(SHORTCUTS.length);
    for (const s of SHORTCUTS) expect(["Edit", "Arrange", "View"]).toContain(s.group);
    expect(SHORTCUTS.map((s) => s.does).join(" ")).toMatch(/Flip.*Hide/);
  });
  it("an image keeps its crop when only its frame is flipped", () => {
    const img = makeImage("data:image/png;base64,x", { id: "i", focusX: 20 });
    expect(flipPatches([img], ["i"], "x")).toEqual({ i: { flipX: true } });
  });
});

const BRAND: StudioBrand = {
  source: "client",
  name: "Acme",
  slug: "acme",
  colors: { primary: "#0A1533", accent: "#3B82F6", ink: "#1A1A1E", onDark: "#FFFFFF", neutralLight: "#F2EDE4", neutralDark: "#0A1533", palette: ["#0A1533", "#3B82F6"] },
  fontIds: { display: "serif-dm", body: "sans", mono: "mono" },
  fontWeights: { display: 400, body: 400 },
  fontLoadSpecs: [],
  logo: { dataUrl: null, assets: [] },
};
