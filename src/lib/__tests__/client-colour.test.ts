import { describe, expect, it } from "vitest";
import { brandColourFromTokens, clientColour, nameColour } from "../client-colour";

describe("a client's card colour (§396)", () => {
  it("takes the first primary colour that is a colour", () => {
    const tokens = { colours: { primary: [{ hex: "#FFFFFF" }, { hex: "#000" }, { hex: "#14B8A6" }], secondary: [{ hex: "#ff0000" }] } };
    expect(brandColourFromTokens(tokens)).toBe("#14b8a6");
  });

  it("falls back to secondary, expands short hex, and ignores junk", () => {
    expect(brandColourFromTokens({ colours: { primary: [{ hex: "nope" }], secondary: [{ hex: "#f60" }] } })).toBe("#ff6600");
    expect(brandColourFromTokens(null)).toBeNull();
    expect(brandColourFromTokens({ colours: { primary: [{ hex: "#fafafa" }] } })).toBeNull();
    expect(brandColourFromTokens("garbage")).toBeNull();
  });

  it("gives every client a steady colour from the name when there's no brand", () => {
    expect(nameColour("Wedge")).toBe(nameColour(" wedge "));
    expect(nameColour("Wedge")).toMatch(/^hsl\(\d+ 55% 55%\)$/);
    expect(clientColour("Wedge", null)).toBe(nameColour("Wedge"));
    expect(clientColour("Wedge", "#123456")).toBe("#123456");
  });
});
