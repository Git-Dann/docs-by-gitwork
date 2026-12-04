/**
 * The generated chrome CSS matches the installed package, and leaks nothing at the root.
 *
 * `@casualoffice/docs/styles.css` declares 95 custom properties on a bare `:root`, 18 of which
 * are names Foundry and Tailwind already own — `--font-display` among them. Importing it as
 * shipped re-declares the design system's primitives at the document root, so every Foundry
 * heading loses its serif on any page where the editor's CSS is live. The fix is a generated,
 * rescoped copy; these tests are what stop an upgrade from quietly undoing it (§216).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { OUT, generate, scopeRootBlocks } from "../../../../scripts/build-press-chrome.mjs";

describe("the generated stylesheet", () => {
  it("is in step with the installed package", () => {
    // Regenerating from node_modules and comparing is the whole protection: upgrade the package
    // without re-running the script and this fails, rather than the fonts quietly changing.
    expect(readFileSync(OUT, "utf8")).toBe(generate().text);
  });

  it("leaves no bare :root selector behind", () => {
    const css = readFileSync(OUT, "utf8");
    const body = css.slice(css.indexOf("*/") + 2);

    // A `:root` that follows `}` or starts the sheet is a document-root declaration. One that is
    // part of a longer selector (`[data-app=docs]:root`) is already scoped and is left alone.
    expect(body).not.toMatch(/(^|\})\s*:root\s*\{/);
  });

  it("still carries the editor's tokens, on the editor's own root", () => {
    const css = readFileSync(OUT, "utf8");

    expect(css).toContain(".ep-root{--font-sans:");
    expect(css).toContain("--font-display:");
  });

  it("serves the chrome's own fonts from a path that survives the standalone build", () => {
    const css = readFileSync(OUT, "utf8");

    // Relative urls resolve against the SHEET, so a copy under src/ cannot find `fonts/…` and the
    // build fails outright. public/ is copied wholesale by the Dockerfile (§209).
    expect(css).not.toMatch(/url\((['"]?)fonts\//);
    expect(css).toContain("url(/fonts/press-chrome/");
  });
});

describe("scopeRootBlocks", () => {
  it("rescopes a bare :root and leaves a compound selector alone", () => {
    const { css, count } = scopeRootBlocks(":root{--a:1}[data-app=docs],[data-app=docs]:root{--b:2}");

    expect(css).toBe(".ep-root{--a:1}[data-app=docs],[data-app=docs]:root{--b:2}");
    expect(count).toBe(1);
  });
});
