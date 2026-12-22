/**
 * A redirect in next.config.ts runs before any page, so a redirect whose source is also a real
 * page makes that page unreachable. §422 built /pricing while the 2026 agency-site redirect for
 * /pricing was still in the list, and the new page could never be opened. This test fails for
 * any literal redirect source that a page under src/app also serves.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import nextConfig from "../../next.config";

const APP = join(__dirname, "..", "app");

/** Every URL path a static page.tsx serves, with route groups `(x)` removed. Dynamic segments are skipped. */
function pagePaths(dir = APP, parts: string[] = []): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name.startsWith("[") || name.startsWith("@") || name.startsWith("_")) continue;
      out.push(...pagePaths(full, name.startsWith("(") ? parts : [...parts, name]));
    } else if (/^page\.(tsx|ts|jsx|js|mdx)$/.test(name)) {
      out.push("/" + parts.join("/"));
    }
  }
  return out;
}

describe("redirects never hide a page", () => {
  it("no literal redirect source is also a page", async () => {
    const rules = ((await nextConfig.redirects?.()) ?? []) as Array<{ source: string }>;
    const pages = new Set(pagePaths());
    const shadowed = rules.map((r) => r.source).filter((s) => !s.includes(":") && !s.includes("(") && pages.has(s));
    expect(shadowed).toEqual([]);
  });

  it("finds the pages it guards (so an empty walk can't pass)", () => {
    const pages = pagePaths();
    expect(pages).toContain("/pricing");
    expect(pages).toContain("/portal/login");
  });
});
