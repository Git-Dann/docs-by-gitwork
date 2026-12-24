import { describe, expect, it } from "vitest";
import { marketResult, marketTone } from "../pulse-market";

describe("a market's result", () => {
  it("says how many checks passed, never a percentage", () => {
    expect(marketResult({ passing: 5, requiredChecks: 5 })).toBe("5 of 5 checks passed");
    expect(marketResult({ passing: 0, requiredChecks: 1 })).toBe("0 of 1 check passed");
  });
  it("is only green when nothing is missing", () => {
    expect(marketTone({ passing: 5, requiredChecks: 5 })).toBe("good");
    expect(marketTone({ passing: 9, requiredChecks: 10 })).toBe("fair");
    expect(marketTone({ passing: 1, requiredChecks: 4 })).toBe("poor");
  });
});
