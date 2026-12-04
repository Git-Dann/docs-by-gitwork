/**
 * Every icon name the vendored editor's menus ASK for has a drawing behind it.
 *
 * `MaterialSymbol` renders a blank, correctly-sized slot for a name that is not in `iconMap`,
 * and only console-warns in dev — so a missing icon ships as an empty gutter beside rows that
 * have one, which is exactly how sixteen of them accumulated (§225). Adding a name to a menu is
 * cheap; noticing it draws nothing is not.
 *
 * This reads the vendored SOURCE rather than the built bundle: it is a fact about the code we
 * own, and it should fail the moment someone adds `icon: 'whatever'` to a menu.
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

function mappedNames(): Set<string> {
  const src = readFileSync(path.join(PKG, "components/ui/Icons.tsx"), "utf8");
  const map = /const iconMap: Record<string, React\.ComponentType<IconProps>> = \{([\s\S]*?)\n\};/.exec(
    src,
  );
  expect(map, "iconMap could not be found in Icons.tsx").toBeTruthy();
  return new Set([...(map![1].matchAll(/^\s{2}([a-z_0-9]+):/gm))].map((m) => m[1]));
}

describe("the editor's menu icons", () => {
  it("has a drawing for every icon name the menus use", () => {
    const mapped = mappedNames();
    const used = new Map<string, string>();
    for (const file of sources(PKG)) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/icon:\s*'([a-z_0-9]+)'/g)) {
        if (!used.has(m[1])) used.set(m[1], path.relative(PKG, file));
      }
      for (const m of text.matchAll(/MaterialSymbol\s+name=['"]([a-z_0-9]+)['"]/g)) {
        if (!used.has(m[1])) used.set(m[1], path.relative(PKG, file));
      }
    }
    // Sanity: if the scan finds nothing the assertion below passes for the wrong reason.
    expect(used.size).toBeGreaterThan(50);

    const missing = [...used].filter(([name]) => !mapped.has(name)).map(([n, f]) => `${n} (${f})`);
    expect(missing.sort(), "icon names with no entry in iconMap — they render a blank slot").toEqual(
      [],
    );
  });
});
