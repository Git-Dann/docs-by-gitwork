/**
 * Press doesn't lose or overwrite work (§430). Asserted against the source: the editor is a
 * dynamic import of a browser-only package and can't be mounted in jsdom.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(join(process.cwd(), "src/components/docs-suite/press-editor.tsx"), "utf8");

describe("the Press editor", () => {
  it("is not remounted on a theme change, which reloaded the opening file", () => {
    expect(source).not.toMatch(/key=\{resolved\}/);
  });

  it("sends the version it loaded, and stops saving on a conflict or a lock", () => {
    expect(source).toContain('headers["If-Match"] = versionRef.current');
    expect(source).toContain("response.status === 409");
    expect(source).toContain("response.status === 423");
    expect(source).toContain("if (blockedRef.current) return;");
  });

  it("does not mount the editor until the file has loaded, and offers Retry", () => {
    expect(source).toContain('if (load !== "ready")');
    expect(source).toContain("Retry");
  });

  it("saves what is on screen before putting a cover on the stored file", () => {
    const cover = source.slice(source.indexOf("const applyCover"));
    expect(cover.indexOf("await flush()")).toBeGreaterThan(-1);
    expect(cover.indexOf("await flush()")).toBeLessThan(cover.indexOf("/cover`"));
  });
});
