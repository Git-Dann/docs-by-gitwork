/**
 * Press follows Foundry's theme, and the key it writes is the one the editor reads.
 *
 * The key is not a documented prop — it was read out of the vendor bundle — so the whole bridge
 * rests on a string that an upgrade could rename with nothing failing. This test looks in the
 * installed package for it, so the upgrade that renames it fails here instead of in the UI (§215).
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { EDITOR_THEME_KEY } from "@/components/docs-suite/press-editor";

const DIST = join(process.cwd(), "node_modules", "@casualoffice", "docs", "dist");

describe("the theme bridge", () => {
  it("writes the key the installed editor actually reads", () => {
    const bundles = readdirSync(DIST).filter((f) => f.endsWith(".mjs"));
    const reads = bundles.some((file) =>
      readFileSync(join(DIST, file), "utf8").includes(`localStorage.getItem("${EDITOR_THEME_KEY}"`),
    );

    expect(bundles.length).toBeGreaterThan(0);
    expect(reads, `no bundle reads ${EDITOR_THEME_KEY} — the editor renamed its theme key`).toBe(true);
  });
});
