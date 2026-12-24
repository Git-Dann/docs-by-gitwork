import { describe, expect, it } from "vitest";
import { CENTRED, cropFromFocus, cropSquare, cropStyle, dragCrop, settleCrop } from "@/lib/photo-crop";
import { photoProblem } from "@/lib/photo-prepare";
import { isOwnServedAvatar, largerGooglePhoto } from "@/lib/avatar";

describe("framing a profile photo (§472)", () => {
  it("starts on the largest centred square and never leaves the picture", () => {
    expect(cropSquare(1600, 1200, CENTRED)).toEqual({ size: 1200, left: 200, top: 0 });
    for (const c of [{ zoom: 1, x: 0, y: 0 }, { zoom: 3, x: 1, y: 1 }, { zoom: 99, x: -4, y: 9 }]) {
      const s = cropSquare(1600, 1200, c);
      expect(s.left).toBeGreaterThanOrEqual(0);
      expect(s.top).toBeGreaterThanOrEqual(0);
      expect(s.left + s.size).toBeLessThanOrEqual(1600);
      expect(s.top + s.size).toBeLessThanOrEqual(1200);
    }
  });

  it("follows the pointer, and dragging past the edge doesn't have to be undone", () => {
    const moved = dragCrop(1600, 1200, CENTRED, 30, 0, 300);
    expect(cropSquare(1600, 1200, moved).left).toBeCloseTo(200 - 120);
    const past = dragCrop(1600, 1200, CENTRED, 5000, 0, 300);
    expect(cropSquare(1600, 1200, dragCrop(1600, 1200, past, -10, 0, 300)).left).toBeCloseTo(40);
  });

  it("shows on screen the square it saves", () => {
    const style = cropStyle(1600, 1200, settleCrop(1600, 1200, { zoom: 2, x: 0.5, y: 0.5 }));
    expect(style).toEqual({ width: "266.667%", height: "200.000%", left: "-83.333%", top: "-50.000%" });
  });

  it("an older saved position frames the same part of the picture", () => {
    expect(cropSquare(1000, 1400, cropFromFocus(1000, 1400, { x: 0.5, y: 0 })).top).toBe(0);
    expect(cropSquare(1000, 1400, cropFromFocus(1000, 1400, { x: 0.5, y: 1 })).top).toBeCloseTo(400);
  });
});

describe("what can be a profile photo", () => {
  it("says no to an SVG, a document and something enormous, before reading them", () => {
    expect(photoProblem({ type: "image/svg+xml", name: "a.svg", size: 10 })).toMatch(/SVG/);
    expect(photoProblem({ type: "application/pdf", name: "a.pdf", size: 10 })).toMatch(/isn't a photo/);
    expect(photoProblem({ type: "image/jpeg", name: "a.jpg", size: 90 * 1024 * 1024 })).toMatch(/60MB/);
    expect(photoProblem({ type: "image/jpeg", name: "a.jpg", size: 22 * 1024 * 1024 })).toBeNull();
    expect(photoProblem({ type: "", name: "IMG_1.HEIC", size: 10 })).toBeNull();
  });

  it("⚠️ your own photo coming back is 'keep it', never a new address", () => {
    expect(isOwnServedAvatar("/api/avatars/u1?v=9", "u1")).toBe(true);
    expect(isOwnServedAvatar("/api/avatars/u2?v=9", "u1")).toBe(false);
  });

  it("asks Google for a photo big enough for a profile", () => {
    expect(largerGooglePhoto("https://lh3.googleusercontent.com/a/x=s96-c")).toBe("https://lh3.googleusercontent.com/a/x=s512-c");
    expect(largerGooglePhoto("https://example.com/a=s96-c")).toBe("https://example.com/a=s96-c");
  });
});
