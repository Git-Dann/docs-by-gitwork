/**
 * Grid mounts the editor in its OWN React root, with a fresh container per mount.
 *
 * `@casualoffice/sheets` defers teardown with `queueMicrotask(() => univer.dispose())`. React
 * StrictMode re-runs effects ON THE SAME DOM NODES, so as an ordinary child the sequence was:
 * mount 1 builds Univer into the container → cleanup queues its disposal → mount 2 builds a
 * second Univer into that same container → the microtask disposes the first and takes the
 * container with it. Chrome survived, canvas did not, nothing threw (§229).
 *
 * Creating the element per effect run is what makes that safe: the deferred disposal can only
 * reach the element its own instance owned. It is the difference between StrictMode on and off
 * for the whole app, so it is worth a test that says so — the code reads like an indirection
 * someone would happily "simplify" back into `<CasualSheets />`.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const editor = readFileSync(
  path.join(root, "src/components/docs-suite/grid-editor.tsx"),
  "utf8",
);

describe("Grid's editor host", () => {
  it("creates a NEW element for each mount", () => {
    expect(editor).toMatch(/document\.createElement\(["']div["']\)/);
    // …and tears that same element down, rather than clearing a shared one.
    expect(editor).toMatch(/mountPoint\.remove\(\)/);
  });

  it("renders the editor through its own root, not as a child of this tree", () => {
    expect(editor).toMatch(/import\(["']react-dom\/client["']\)/);
    expect(editor).toMatch(/createRoot\(mountPoint\)/);
    expect(editor).not.toMatch(/<CasualSheets[\s\S]{0,80}\/>\s*\n\s*<\/div>/);
  });

  it("does not disable StrictMode to get there", () => {
    const config = readFileSync(path.join(root, "next.config.ts"), "utf8");
    expect(
      /reactStrictMode:\s*false/.test(config),
      "StrictMode was turned off again — Grid's own root is supposed to make that unnecessary",
    ).toBe(false);
  });

  it("still needs to, while the vendor defers disposal", () => {
    // If upstream stops deferring, the indirection can go — but check Grid in dev first.
    const vendor = readFileSync(
      path.join(root, "node_modules/@casualoffice/sheets/src/sheets/CasualSheets.tsx"),
      "utf8",
    );
    expect(/queueMicrotask\(\s*\(\)\s*=>\s*\w+\.dispose\(\)\s*\)/.test(vendor)).toBe(true);
  });
});
