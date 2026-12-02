import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The editing canvas defaults to CONTINUOUS FLOW, and that default is the performance fix.
 *
 * `PagedDocument` renders every block a SECOND time into a hidden off-screen measurer, reads
 * `offsetHeight` off each one and greedily packs A4 pages. On a 38-block document that is ~4,400
 * mounted DOM elements instead of ~2,200, and every keystroke schedules a pass that forces a
 * synchronous layout of the whole hidden tree.
 *
 * The regression this guards is a one-word edit — `pageMode="paged"` on the editor's canvas —
 * which would restore the cost invisibly: nothing would look wrong, the editor would just be slow
 * again. Asserted against the source because the cost is a property of which component mounts,
 * and jsdom has no layout engine to measure it with.
 */

const root = join(__dirname, "..", "..", "..");
const layout = readFileSync(join(root, "components", "proposals", "proposal-editor-layout.tsx"), "utf8");

describe("the editing canvas", () => {
  it("does not hard-code the paged renderer", () => {
    expect(layout).not.toContain('pageMode="paged"');
  });

  it("drives its canvas from the canvasMode state", () => {
    expect(layout).toContain("pageMode={canvasMode}");
  });

  it("defaults that state to flow", () => {
    expect(layout).toMatch(/useState<"flow" \| "paged">\("flow"\)/);
  });

  it("still offers paged as a toggle, rather than removing the capability", () => {
    // Seeing where a page breaks while writing a contract is a real need — it is just not the
    // right default. If this disappears, the toggle was deleted rather than re-defaulted.
    expect(layout).toContain('aria-label="Canvas mode"');
    expect(layout).toMatch(/localStorage\.setItem\(CANVAS_MODE_KEY/);
  });
});

describe("print, PDF and the public share stay paged", () => {
  // The whole argument for flow is that page boundaries do not matter WHILE WRITING. They matter
  // everywhere the document is actually delivered, so those call sites must not drift with it.
  const paths = [
    ["app", "(app)", "app", "docs", "[id]", "print", "page.tsx"],
    ["app", "docs", "[token]", "page.tsx"],
  ];

  for (const parts of paths) {
    it(`${parts.at(-2)} renders real A4 pages`, () => {
      expect(readFileSync(join(root, ...parts), "utf8")).toContain('pageMode="paged"');
    });
  }
});
