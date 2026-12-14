/**
 * The vendored editor keeps the colour of pasted text (§344). The browser gives parseDOM its
 * normalised value, `rgb(…)`, never the `#hex` that was written, and the rule used to accept hex
 * alone, so Insert → Signature / House blocks, and colour pasted from any web page, came out black.
 */
import { describe, expect, it } from "vitest";

import { TextColorExtension } from "../../../../vendor/docx-editor/packages/core/src/prosemirror/extensions/marks/TextColorExtension";

type Rule = { style?: string; getAttrs?: (v: string) => unknown };
const rule = (TextColorExtension() as unknown as { config: { markSpec: { parseDOM: Rule[] } } }).config.markSpec.parseDOM.find(
  (r) => r.style === "color",
)!;

describe("pasted text colour", () => {
  it("reads hex, rgb() and rgba(), and leaves a transparent colour alone", () => {
    expect(rule.getAttrs!("#6b52ff")).toEqual({ rgb: "6B52FF" });
    expect(rule.getAttrs!("rgb(107, 82, 255)")).toEqual({ rgb: "6B52FF" });
    expect(rule.getAttrs!("rgba(12, 12, 24, 1)")).toEqual({ rgb: "0C0C18" });
    expect(rule.getAttrs!("rgba(0, 0, 0, 0)")).toBe(false);
    expect(rule.getAttrs!("inherit")).toBe(false);
  });
});
