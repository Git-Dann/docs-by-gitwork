/**
 * Grid's own plugin list has not drifted from the vendor's.
 *
 * `grid-plugins.ts` registers the Univer feature plugins itself (§229) instead of letting
 * `@casualoffice/sheets` do it through its lazy loader. That is a copy of someone else's list,
 * and a copy rots: the day the vendor adds a group, Grid silently loses that feature with no
 * error. So this parses the vendor's `LOADERS` map out of its source and compares.
 *
 * It reads OUR source rather than importing it: the Univer UI packages touch browser APIs
 * (`Path2D`) at import time, so a node test cannot load them — and parsing is the same
 * comparison either way.
 *
 * One omission is deliberate and asserted as such: the vendor's `threadComment` group imports
 * `@univerjs/docs-mention-ui`, which is NOT PUBLISHED (§226) — registering the group without it
 * is exactly why Comments works here and never could through the lazy path.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";


const LAZY = path.join(
  process.cwd(),
  "node_modules/@casualoffice/sheets/src/univer/lazy-plugins.ts",
);

/** The vendor's groups → the plugin export names each one registers. */
function vendorGroups(): Record<string, string[]> {
  const src = readFileSync(LAZY, "utf8");
  const block = /LOADERS[^=]*=\s*\{([\s\S]*?)\n\};/.exec(src);
  expect(block, "could not find the vendor's LOADERS map — re-check this test").toBeTruthy();
  const out: Record<string, string[]> = {};
  for (const m of block![1].matchAll(/(\w+):\s*async \(\) => \{([\s\S]*?)\n  \},/g)) {
    out[m[1]] = [...m[2].matchAll(/\.(Univer[A-Za-z]+Plugin)\b/g)].map((x) => x[1]);
  }
  return out;
}

/** Our groups → the plugin names each registers, read out of `grid-plugins.ts`. */
function ourGroups(): Record<string, string[]> {
  const src = readFileSync(
    path.join(process.cwd(), "src/components/docs-suite/grid-plugins.ts"),
    "utf8",
  );
  const block = /GRID_PLUGIN_GROUPS[^=]*=\s*\{([\s\S]*?)\n\};/.exec(src);
  expect(block, "could not find GRID_PLUGIN_GROUPS").toBeTruthy();
  const out: Record<string, string[]> = {};
  // `(?:\n|$)` because the captured block ends at the last `],` with no trailing newline — the
  // closing `};` was consumed by the outer match, which is how the final group got silently
  // dropped the first time this was written.
  for (const m of block![1].matchAll(/(\w+):\s*\[([\s\S]*?)\],?(?:\n|$)/g)) {
    // Skip commented-out entries — the deliberate omission is written as a comment.
    const body = m[2]
      .split("\n")
      .filter((l) => !l.trim().startsWith("//"))
      .join("\n");
    out[m[1]] = [...body.matchAll(/\b(Univer[A-Za-z]+Plugin)\b/g)].map((x) => x[1]);
  }
  return out;
}

const ours = ourGroups();

const UNPUBLISHED = "UniverDocsMentionUIPlugin";

describe("Grid's plugin registration", () => {
  const vendor = vendorGroups();

  it("covers every group the vendor loads", () => {
    expect(Object.keys(ours).sort()).toEqual(Object.keys(vendor).sort());
  });

  it.each(Object.keys(vendorGroups()))("registers the same plugins for %s", (group) => {
    const expected = vendor[group].filter((n) => n !== UNPUBLISHED);
    expect(ours[group]).toEqual(expected);
  });

  it("omits exactly one plugin, and only because its package does not exist", () => {
    const vendorAll = Object.values(vendor).flat();
    const oursAll = Object.values(ours).flat();
    const missing = vendorAll.filter((n) => !oursAll.includes(n));
    expect(missing).toEqual([UNPUBLISHED]);
    // The day it is published, register it and delete this expectation.
    expect(() => require.resolve("@univerjs/docs-mention-ui/package.json")).toThrow();
  });
});
