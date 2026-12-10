import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TODAY_BAND_GRID } from "../hq-rows";

// §275: Dan, "there is so much it just doesn't become useful". HQ's figure row was redone as
// plain tiles; these hold the two rules it was rebuilt on.
describe("HQ figure row", () => {
  it("never leaves an empty cell at any width", () => {
    for (const [n, { cols }] of Object.entries(TODAY_BAND_GRID)) {
      for (const [bp, c] of Object.entries(cols)) {
        expect(Number(n) % c, `${n} tiles at ${bp} (${c} columns)`).toBe(0);
      }
    }
  });

  it("covers every tile count HQ can draw (up to six figures)", () => {
    expect(Object.keys(TODAY_BAND_GRID).map(Number)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("writes each column count into the class it applies", () => {
    for (const { cols, className } of Object.values(TODAY_BAND_GRID)) {
      expect(className).toContain(`grid-cols-${cols.base}`);
      for (const bp of ["sm", "lg", "xl"] as const) {
        const prev = bp === "sm" ? cols.base : bp === "lg" ? cols.sm : cols.lg;
        if (cols[bp] !== prev) expect(className).toContain(`${bp}:grid-cols-${cols[bp]}`);
      }
    }
  });

  it("draws no coloured side stroke on a figure tile", () => {
    const src = readFileSync(join(__dirname, "../../components/dashboard/hq-today-band.tsx"), "utf8");
    expect(src).not.toMatch(/border-l-\[/);
  });
});
