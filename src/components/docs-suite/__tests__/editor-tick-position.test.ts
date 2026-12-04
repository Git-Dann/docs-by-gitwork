/**
 * The tick on an active menu item sits at the END of the label, in the editor's own source.
 *
 * Foundry's house style puts it there (§216). Until the editor was ours (§225) that could only be
 * done from outside, by a `MutationObserver` that found a leading "✓ " in the rendered DOM and
 * moved the node — which ran on every menu open, guessed at markup it did not own, and is now
 * deleted along with its test.
 *
 * This replaces it with the check that is actually worth having: no leading tick in the source.
 * The old test could only prove the mover worked on a DOM it built itself; this proves there is
 * nothing left to move.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const PKG = path.join(process.cwd(), "vendor/docx-editor/packages/react/src");

function sources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) sources(full, out);
    else if (/\.tsx?$/.test(entry) && !/\.test\./.test(entry)) out.push(full);
  }
  return out;
}

describe("the editor's menu ticks", () => {
  it("marks the active item with a TRAILING tick, never a leading one", () => {
    const offenders: string[] = [];
    let trailing = 0;
    for (const file of sources(PKG)) {
      const text = readFileSync(file, "utf8");
      trailing += [...text.matchAll(/' ✓'/g)].length;
      text.split("\n").forEach((line, i) => {
        if (line.includes("'✓ '")) offenders.push(`${path.relative(PKG, file)}:${i + 1}`);
      });
    }
    // Sanity: if nothing matched at all, the assertion below would pass for the wrong reason.
    expect(trailing).toBeGreaterThan(20);
    expect(offenders, "labels still built with a LEADING '✓ '").toEqual([]);
  });
});
