import { describe, expect, it } from "vitest";
import type { PulseScanCheckInput } from "@/types/pulse";
import { computeGrades } from "../grades";

const row = (n: number, status: string) => ({ checkKey: `a${n}`, label: "x", category: "Accessibility", status }) as unknown as PulseScanCheckInput;
const a11y = (...status: string[]) => computeGrades(status.map((s, i) => row(i, s))).find((g) => g.key === "accessibility")!.grade;
const passes = Array.from({ length: 18 }, () => "PASS");

describe("a grade next to a failure", () => {
  it("is not an A while something is failing, however much passes", () => {
    expect(a11y(...passes, "FAIL")).toBe("B");
  });
  it("is still an A with only a small warning, and falls as more fails", () => {
    expect(a11y(...passes, "WARN", "WARN")).toBe("A");
    expect(a11y("PASS", "FAIL")).toBe("D");
  });
});
