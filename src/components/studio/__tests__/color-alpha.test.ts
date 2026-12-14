import { describe, expect, it } from "vitest";
import { joinHexAlpha, splitHexAlpha } from "../controls";

// A Studio colour carries its opacity as #rrggbbaa (§348).
describe("colour with opacity", () => {
  it("reads three, six and eight digit hex", () => {
    expect(splitHexAlpha("#f0a")).toEqual({ hex: "#ff00aa", alpha: 100 });
    expect(splitHexAlpha("#1A2B3C")).toEqual({ hex: "#1a2b3c", alpha: 100 });
    expect(splitHexAlpha("#00000080")).toEqual({ hex: "#000000", alpha: 50 });
    expect(splitHexAlpha("rgba(0,0,0,.5)")).toBeNull();
  });

  it("writes six digits when opaque and eight when not", () => {
    expect(joinHexAlpha("#123456", 100)).toBe("#123456");
    expect(joinHexAlpha("#123456", 0)).toBe("#12345600");
    expect(joinHexAlpha("#123456", 50)).toBe("#12345680");
    expect(splitHexAlpha(joinHexAlpha("#123456", 37))?.alpha).toBe(37);
  });
});
