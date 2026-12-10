import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isDeskTabPage, TODAY_BAND_GRID } from "../hq-rows";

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

describe("On Your Desk's dock bar on HQ", () => {
  it("is hidden on HQ and its demo only, where the Desk tab repeats it", () => {
    expect(isDeskTabPage("/app")).toBe(true);
    expect(isDeskTabPage("/demo/hq")).toBe(true);
    for (const p of ["/app/portal", "/app/pulse", "/app/", "/demo/dev", null]) {
      expect(isDeskTabPage(p), String(p)).toBe(false);
    }
  });

  it("hides only the bar: the drawer and its \u2318J shortcut stay on HQ", () => {
    const src = readFileSync(join(__dirname, "../../components/desk/desk-drawer.tsx"), "utf8");
    expect(src).toMatch(/const showBar = !open && !isDeskTabPage\(pathname\)/);
    expect(src).toMatch(/\{showBar && \(/);
    // The panel and the phone sheet are still driven by `open` alone.
    expect(src).toMatch(/const showPanel = open && isDesktop;/);
    expect(src).toMatch(/const showSheet = open && !isDesktop;/);
  });
});
