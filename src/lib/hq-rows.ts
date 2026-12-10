/**
 * How tall a row of HQ tiles should be, so no tile is left mostly empty.
 *
 * Tiles in a row share one height. If that height comes from the TALLEST tile, every shorter
 * tile beside it is padded with empty space (Dan: "we absolutely cannot have large gaps"). So
 * the row takes the SHORTEST tile's natural height, never below a floor (so a tile with almost
 * nothing in it can't squash the row) and never above the band's cap. Taller tiles scroll
 * inside: nothing is hidden, and the only empty space left is the floor minus a nearly empty
 * tile's content.
 */
export function rowHeight(naturals: number[], floor: number, cap: number): number {
  const positive = naturals.filter((n) => Number.isFinite(n) && n > 0);
  if (positive.length === 0) return floor;
  return Math.max(floor, Math.min(cap, Math.min(...positive)));
}

/** Tile indexes per row for a band laid out `perRow` to a row. */
export function rowsOf(count: number, perRow: number): number[][] {
  const rows: number[][] = [];
  for (let i = 0; i < count; i += perRow) rows.push(Array.from({ length: Math.min(perRow, count - i) }, (_, k) => i + k));
  return rows;
}

/**
 * HQ's figure row (§275): how many columns it has at each width for a given number of tiles.
 * Every count must fill its rows at every width, so a row never ends in an empty cell. Kept
 * as data beside the literal class (Tailwind only emits classes it can see written out) so
 * the test can check the arithmetic the class encodes.
 */
export const TODAY_BAND_GRID: Record<number, { cols: { base: number; sm: number; lg: number; xl: number }; className: string }> = {
  1: { cols: { base: 1, sm: 1, lg: 1, xl: 1 }, className: "grid-cols-1" },
  2: { cols: { base: 1, sm: 2, lg: 2, xl: 2 }, className: "grid-cols-1 sm:grid-cols-2" },
  3: { cols: { base: 1, sm: 3, lg: 3, xl: 3 }, className: "grid-cols-1 sm:grid-cols-3" },
  // Two by two on a phone: four stacked tiles were ~450px of figures before anything else.
  4: { cols: { base: 2, sm: 2, lg: 2, xl: 4 }, className: "grid-cols-2 xl:grid-cols-4" },
  5: { cols: { base: 1, sm: 1, lg: 1, xl: 5 }, className: "grid-cols-1 xl:grid-cols-5" },
  6: { cols: { base: 2, sm: 2, lg: 3, xl: 6 }, className: "grid-cols-2 lg:grid-cols-3 xl:grid-cols-6" },
};

/**
 * Pages whose own Desk tab stands in for On Your Desk's collapsed dock bar: HQ and its demo
 * (§275, Dan: hide the dock on HQ). Only the bar is hidden there; ⌘J still opens the drawer.
 */
export function isDeskTabPage(pathname: string | null): boolean {
  return pathname === "/app" || pathname === "/demo/hq";
}
