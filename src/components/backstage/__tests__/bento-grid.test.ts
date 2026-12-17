import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "@/testing/source";

/**
 * The Backstage bento rows must be exactly full at EVERY permission level, at every width.
 *
 * Three of its cards are gated (Me needs the business to have Staff, Expenses is Super Admin,
 * Handover is Admin), so a hard-coded column count leaves a hole for everybody else, which is
 * the gap the house card-grid rule exists to prevent. Since §401 the breakpoints are container
 * queries on the grid's own width: the grid sits beside the sidebar, and window breakpoints
 * gave six ~160px cards at a 1440px window. The layouts were measured at 480–1200px for every
 * unit count (§401); these assertions keep the class strings that produce them.
 *
 * Source assertions: this is a "use client" component whose imports drag a React tree into a
 * node test for no benefit, and the property under test is a class string, not behaviour.
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

const overview = stripComments(read("src/components/backstage/backstage-overview.tsx"));
const team = stripComments(read("src/components/backstage/team-card.tsx"));

/** The units formula, mirrored from the component so the arithmetic is testable. */
function units(opts: { showMe: boolean; canManageExpenses: boolean; isAdmin: boolean }): number {
  return (opts.showMe ? 1 : 0) + 1 + 2 + (opts.canManageExpenses ? 1 : 0) + (opts.isAdmin ? 1 : 0);
}

describe("backstage bento — the rows are exactly full", () => {
  it("every permission level has a single-row class for its units, written out in full", () => {
    const levels = [true, false].flatMap((showMe) => [
      { name: `super admin${showMe ? " + Me" : ""}`, showMe, canManageExpenses: true, isAdmin: true, expected: 5 + (showMe ? 1 : 0) },
      { name: `admin${showMe ? " + Me" : ""}`, showMe, canManageExpenses: false, isAdmin: true, expected: 4 + (showMe ? 1 : 0) },
      { name: `staff${showMe ? " + Me" : ""}`, showMe, canManageExpenses: false, isAdmin: false, expected: 3 + (showMe ? 1 : 0) },
    ]);
    // ⚠️ Tailwind only emits classes it can find as LITERAL TEXT: a computed class compiles
    // fine and produces no CSS, invisible to tsc and lint.
    const wide: Record<number, string> = { 3: "@3xl", 4: "@4xl", 5: "@5xl", 6: "@6xl" };
    for (const level of levels) {
      expect(units(level), level.name).toBe(level.expected);
      const cls = `${wide[level.expected]}:grid-cols-${level.expected}`;
      expect(overview, `${level.name} needs ${cls}`).toContain(cls);
    }
  });

  it("the component computes units the same way this test does", () => {
    expect(overview).toMatch(
      /const units = \(showMe \? 1 : 0\) \+ 1 \+ 2 \+ \(canManageExpenses \? 1 : 0\) \+ \(isAdmin \? 1 : 0\);/,
    );
  });

  it("answers to the grid's own width, not the window's", () => {
    expect(overview).toContain('className="@container"');
    expect(overview).not.toMatch(/(?<![@\w-])(sm|md|lg|xl):grid-cols-/);
    expect(overview).not.toContain("min-[1400px]");
    expect(overview).toContain("${row.cols}");
  });

  it("Team is last, and its span comes from the overview's table, not a fixed breakpoint", () => {
    expect(overview).toContain("className={row.teamSpan}");
    expect(team).not.toMatch(/(?<![@\w-])(sm|md|lg|xl):col-span-2/);
    // Last in the grid, so in two columns an odd card count gives it the whole last row.
    const grid = overview.slice(overview.indexOf("${row.cols}"));
    expect(grid.indexOf("<TeamCard")).toBeGreaterThan(grid.indexOf("<HandoverCard"));
    expect(grid.indexOf("<TeamCard")).toBeGreaterThan(grid.indexOf("<ExpensesCard"));
  });

  it("an odd number of cards fills its row, only below the single-row width", () => {
    expect(overview).toMatch(
      /const cardCount = \(showMe \? 1 : 0\) \+ 2 \+ \(canManageExpenses \? 1 : 0\) \+ \(isAdmin \? 1 : 0\);/,
    );
    // col-span-full, not col-span-2: on a one-column phone a span of two adds a column.
    for (const n of ["3xl", "4xl", "5xl"]) expect(overview).toContain(`@max-${n}:[&>*:last-child]:col-span-full`);
    expect(overview).not.toMatch(/last-child\]:col-span-2/);
    expect(overview).toContain("${fillOddRow}");
  });

  it("six units step through three columns before one row", () => {
    expect(overview).toContain('cols: "@3xl:grid-cols-3 @6xl:grid-cols-6"');
  });

  it("the grid still stacks on a phone and pairs from 512px", () => {
    expect(overview).toContain("grid-cols-1");
    expect(overview).toContain("@lg:grid-cols-2");
  });
});
