import { describe, expect, it } from "vitest";
import { angleFromCentre, centreOf, clamp, clientToDesign, resizeBox, rotatePoint, snap1d, snapMove, type Box } from "./geometry";

const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;

describe("rotatePoint", () => {
  it("rotates 90° clockwise about origin", () => {
    const p = rotatePoint({ x: 1, y: 0 }, { x: 0, y: 0 }, 90);
    expect(near(p.x, 0)).toBe(true);
    expect(near(p.y, 1)).toBe(true); // +y down, clockwise
  });
  it("is identity at 0°", () => {
    const p = rotatePoint({ x: 3, y: -2 }, { x: 1, y: 1 }, 0);
    expect(p).toEqual({ x: 3, y: -2 });
  });
});

describe("clientToDesign", () => {
  it("subtracts the stage origin and divides by scale", () => {
    const d = clientToDesign(260, 140, { left: 60, top: 40 }, 0.5);
    expect(d).toEqual({ x: 400, y: 200 });
  });
});

describe("resizeBox", () => {
  const box: Box = { x: 0, y: 0, w: 100, h: 100 };

  it("se corner drag grows from the nw anchor (unrotated)", () => {
    const out = resizeBox(box, "se", { x: 150, y: 150 }, 0, { keepAspect: true });
    expect(near(out.x, 0)).toBe(true);
    expect(near(out.y, 0)).toBe(true);
    expect(near(out.w, 150)).toBe(true);
    expect(near(out.h, 150)).toBe(true);
  });

  it("e edge drag resizes width only", () => {
    const out = resizeBox(box, "e", { x: 180, y: 9999 }, 0, {});
    expect(near(out.w, 180)).toBe(true);
    expect(near(out.h, 100)).toBe(true);
    expect(near(out.y, 0)).toBe(true);
  });

  it("keeps the opposite corner fixed in world space under rotation", () => {
    const rot = 37;
    const anchorBefore = rotatePoint({ x: box.x, y: box.y }, centreOf(box), rot); // nw corner world
    const out = resizeBox(box, "se", { x: 200, y: 160 }, rot, { keepAspect: false });
    const anchorAfter = rotatePoint({ x: out.x, y: out.y }, centreOf(out), rot);
    expect(near(anchorAfter.x, anchorBefore.x, 1e-4)).toBe(true);
    expect(near(anchorAfter.y, anchorBefore.y, 1e-4)).toBe(true);
  });

  it("floors each dimension at minSize", () => {
    const out = resizeBox(box, "se", { x: -500, y: -500 }, 0, { minSize: 20 });
    expect(out.w).toBeGreaterThanOrEqual(20);
    expect(out.h).toBeGreaterThanOrEqual(20);
  });
});

describe("angleFromCentre", () => {
  it("is 0 directly above, 90 to the right", () => {
    expect(near(angleFromCentre({ x: 0, y: 0 }, { x: 0, y: -10 }), 0)).toBe(true);
    expect(near(angleFromCentre({ x: 0, y: 0 }, { x: 10, y: 0 }), 90)).toBe(true);
  });
});

describe("snap1d", () => {
  it("snaps to the nearest candidate within threshold", () => {
    expect(snap1d(103, [100, 200], 8)).toEqual({ value: 100, line: 100 });
  });
  it("does not snap outside threshold", () => {
    expect(snap1d(140, [100, 200], 8)).toEqual({ value: 140, line: null });
  });
});

describe("snapMove", () => {
  it("snaps a box centre to the artboard centre and reports the guide", () => {
    const box: Box = { x: 503, y: 300, w: 100, h: 100 }; // centre x = 553, near 540 (half of 1080)
    const out = snapMove(box, { w: 1080, h: 1080 }, [], 16);
    expect(out.box.x).toBe(540 - 50); // centre pulled to 540
    expect(out.vLines).toEqual([540]);
  });

  it("snaps a box's left edge to another layer's left edge, not just centres", () => {
    // headline starts at x=120; the logo is dragged to x=126 (its centre is nowhere near anything)
    const headline: Box = { x: 120, y: 700, w: 700, h: 200 };
    const logo: Box = { x: 126, y: 100, w: 160, h: 64 };
    const out = snapMove(logo, { w: 1080, h: 1350 }, [headline], 10);
    expect(out.box.x).toBe(120);
    expect(out.vLines).toContain(120);
  });

  it("snaps an edge to the artboard edge", () => {
    const out = snapMove({ x: 1080 - 200 - 4, y: 400, w: 200, h: 100 }, { w: 1080, h: 1080 }, [], 10);
    expect(out.box.x).toBe(880);
    expect(out.vLines).toEqual([1080]);
  });

  it("shows every line the moved box sits on", () => {
    // same width and x as the other box: left, centre and right all line up → three guides
    const other: Box = { x: 100, y: 600, w: 300, h: 80 };
    const out = snapMove({ x: 104, y: 100, w: 300, h: 80 }, { w: 1080, h: 1080 }, [other], 10);
    expect(out.box.x).toBe(100);
    expect(out.vLines).toEqual([100, 250, 400]);
  });

  it("leaves a box alone, with no guides, when nothing is within reach", () => {
    const out = snapMove({ x: 300, y: 300, w: 77, h: 41 }, { w: 1080, h: 1080 }, [{ x: 700, y: 800, w: 50, h: 50 }], 8);
    expect(out.box).toEqual({ x: 300, y: 300, w: 77, h: 41 });
    expect(out.vLines).toEqual([]);
    expect(out.hLines).toEqual([]);
  });
});

describe("clamp", () => {
  it("bounds the value", () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-1, 0, 10)).toBe(0);
    expect(clamp(99, 0, 10)).toBe(10);
  });
});
