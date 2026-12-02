import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A block's options panel uses the shared form primitives, not hand-rolled markup.
 *
 * `_shared.tsx` had `FormInput` and `FormTextArea` but no select — so twelve blocks each wrote
 * their own, and they drifted exactly as you would expect: different wrapper classes, different
 * chevron padding, and an `as SomeData["style"]` cast at every call site because a raw
 * `<select>` hands back `string`.
 *
 * The missing primitive is WHY the copies existed, so this guards the primitive rather than the
 * copies: a new block that needs a dropdown should find `FormSelect` and not reach for `<select>`.
 *
 * The exceptions below are real and named. Keep the list short — each entry is a block a
 * developer has to read twice.
 */

const dir = join(__dirname, "..");

/**
 * Blocks whose dropdown is NOT a string-union picker, so `FormSelect` cannot express it:
 * all three choose a COLUMN COUNT and coerce with `Number(...)`, which is a different contract.
 */
const NUMERIC_SELECT = new Set(["category-checklist.tsx", "checklist.tsx", "principles-grid.tsx"]);

/**
 * Dropdowns that are not a labelled string-union picker at all:
 *  · `image.tsx` — its Size/Alignment pair sits in its own two-up grid, not a `<label>` wrapper.
 *  · `comparison-table.tsx` — a tri-state cell control whose onChange returns `true`, `false` OR
 *    a string, so its value is not a union of option values.
 */
const BESPOKE_LAYOUT = new Set(["image.tsx", "comparison-table.tsx"]);

function sectionFiles(): string[] {
  return readdirSync(dir).filter((name) => name.endsWith(".tsx") && !name.startsWith("_"));
}

describe("block options use the shared primitives", () => {
  it("finds the section modules (a broken walker would pass everything)", () => {
    expect(sectionFiles().length).toBeGreaterThan(30);
  });

  it("no block hand-rolls a <select>", () => {
    const offenders = sectionFiles().filter((name) => {
      if (NUMERIC_SELECT.has(name) || BESPOKE_LAYOUT.has(name)) return false;
      return readFileSync(join(dir, name), "utf8").includes("<select");
    });

    expect(offenders, "use FormSelect from _shared, or justify an entry in this test").toEqual([]);
  });

  it("the exception lists name blocks that still exist", () => {
    // An exception for a deleted block is a lie that quietly widens the rule.
    const present = new Set(sectionFiles());
    for (const name of [...NUMERIC_SELECT, ...BESPOKE_LAYOUT]) {
      expect(present.has(name), `${name} is listed as an exception but no longer exists`).toBe(true);
    }
  });

  it("FormSelect is generic, so a block keeps its own union", () => {
    // The casts the old call sites carried (`as HeadingSectionData["style"]`) were a symptom of
    // a raw select handing back `string`. A non-generic primitive would reintroduce every one.
    const shared = readFileSync(join(dir, "_shared.tsx"), "utf8");
    expect(shared).toMatch(/export function FormSelect<T extends string>/);
    expect(shared).toMatch(/onChange: \(value: T\) => void/);
  });
});
