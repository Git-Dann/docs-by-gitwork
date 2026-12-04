/**
 * React StrictMode is off, and this is the thing that says when it can go back on.
 *
 * `@casualoffice/sheets` keeps a module-level `loaded` set in its lazy-plugin loader. It is only
 * ever added to — dispose clears the Univer pointer (`setUniverForLazyLoad(null)`) but not the
 * set — so StrictMode's second mount is told every plugin is already registered, registers none
 * on the new Univer instance, and the grid draws no canvas (§228). Measured: chrome present,
 * `univerContainers: 0`, no error anywhere.
 *
 * A disabled safety net tends to stay disabled long after its reason has gone, so this asserts
 * the reason still holds. When the vendor clears that cache, this fails — delete the
 * `reactStrictMode: false` line in next.config.ts and this file with it.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const LAZY = path.join(root, "node_modules/@casualoffice/sheets/src/univer/lazy-plugins.ts");

describe("Grid under StrictMode", () => {
  it("still has StrictMode off, because the vendor cache is still never cleared", () => {
    const src = readFileSync(LAZY, "utf8");

    // The cache exists and is still add-only. `loaded.clear()` / `loaded.delete(` appearing is
    // the fix landing upstream.
    expect(src, "the lazy-plugin cache is gone — re-check this whole note").toMatch(
      /loaded\.(has|add)\(/,
    );
    expect(
      /loaded\.clear\(|loaded\.delete\(/.test(src),
      "the vendor now clears its lazy-plugin cache — turn reactStrictMode back on in next.config.ts and delete this test",
    ).toBe(false);

    const config = readFileSync(path.join(root, "next.config.ts"), "utf8");
    expect(config).toMatch(/reactStrictMode:\s*false/);
  });

  it("records WHY it is off, next to the switch", () => {
    // Without the reason beside it, the next person reads it as a preference and either keeps it
    // forever or flips it back and loses an afternoon to a blank Grid.
    const config = readFileSync(path.join(root, "next.config.ts"), "utf8");
    expect(config).toContain("§228");
    expect(config).toMatch(/lazy-plugin|loaded/i);
  });
});
