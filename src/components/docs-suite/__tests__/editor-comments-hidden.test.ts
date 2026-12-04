/**
 * The three Grid Comments controls are hidden, and the ids the rule relies on still exist.
 *
 * Why they are hidden is in docs-suite.css (§226): `@casualoffice/sheets` loads comments from a
 * lazy group that imports `@univerjs/docs-mention-ui`, a package that is NOT PUBLISHED — so the
 * plugin is `undefined`, registration throws, and the button opens nothing.
 *
 * A `display:none` keyed on someone else's `data-testid` is a rule that can rot silently: if the
 * vendor renames an id, the selector stops matching and the dead button comes back with no
 * failure anywhere. So this asserts BOTH halves — the rule is present, and each id it names is
 * still produced by the vendor's source.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const CSS = path.join(process.cwd(), "src/components/docs-suite/docs-suite.css");
const SHEETS = path.join(process.cwd(), "node_modules/@casualoffice/sheets/src/chrome");

const HIDDEN = [
  // [testid in our CSS, the file that produces it, the literal id in that file]
  ["cs-menuitem-comments-panel", "MenuBar.tsx", "id: 'comments-panel'"],
  ["cs-menuitem-insert-comment", "MenuBar.tsx", "id: 'insert-comment'"],
  ["cs-panel-rail-comments", "panel-registry.ts", "id: 'comments'"],
] as const;

describe("Grid's unreachable Comments controls", () => {
  const css = readFileSync(CSS, "utf8");

  it.each(HIDDEN)("hides %s", (testid) => {
    expect(css).toContain(`[data-testid="${testid}"]`);
  });

  it.each(HIDDEN)("%s is still an id the vendor produces", (_testid, file, literal) => {
    // If this fails the vendor renamed it: the CSS above silently stops hiding a button that
    // still throws when clicked. Re-point the selector rather than deleting the test.
    const src = readFileSync(path.join(SHEETS, file), "utf8");
    expect(src).toContain(literal);
  });

  it("still has no published package behind the comments plugin", () => {
    // The moment this fails, the feature can come back — delete the CSS block and this file.
    const loaders = readFileSync(
      path.join(process.cwd(), "node_modules/@casualoffice/sheets/dist/index.js"),
      "utf8",
    );
    expect(loaders).toContain("@univerjs/docs-mention-ui");
    expect(() =>
      require.resolve("@univerjs/docs-mention-ui/package.json"),
    ).toThrow();
  });
});
