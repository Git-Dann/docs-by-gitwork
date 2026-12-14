import { describe, expect, it } from "vitest";
import { resolveFill, spotlightCss } from "./config";
import { fillCss } from "./checks";

describe("spotlight", () => {
  it("layers over a solid fill without changing its colour", () => {
    const r = resolveFill({ kind: "solid", color: "#112233", spotlight: { x: 20, y: 80, strength: 50 } });
    expect(r.backgroundColor).toBe("#112233");
    expect(r.backgroundImage).toContain("circle at 20% 80%");
  });

  it("sits on top of a gradient", () => {
    const r = resolveFill({ kind: "linear", angle: 90, stops: [{ color: "#000000", at: 0 }, { color: "#ffffff", at: 100 }], spotlight: { x: 50, y: 50, strength: 40 } });
    expect(r.backgroundImage?.indexOf("radial-gradient")).toBe(0);
    expect(r.backgroundImage).toContain("linear-gradient(90deg");
  });

  it("is off when absent, and clamps strength", () => {
    expect(resolveFill({ kind: "solid", color: "#fff" }).backgroundImage).toBeUndefined();
    expect(spotlightCss({ x: 0, y: 0, strength: 500 })).toContain("rgba(255,255,255,0.55)");
  });

  it("paints nothing under a gradient, so see-through stops show what's behind (§349)", () => {
    const r = resolveFill({ kind: "linear", angle: 200, stops: [{ color: "#000000", at: 0 }, { color: "#00000000", at: 100 }] });
    expect(r.backgroundColor).toBe("transparent");
    expect(r.backgroundImage).toContain("#00000000 100%");
  });

  it("is left out of the contrast check", () => {
    expect(fillCss({ kind: "solid", color: "#112233", spotlight: { x: 50, y: 50, strength: 90 } })).not.toContain("rgba");
  });
});
