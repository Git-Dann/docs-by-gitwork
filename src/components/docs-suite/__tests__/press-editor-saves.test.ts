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

  it("withdrawing a signature lifts the lock, and never a conflict", () => {
    const unlock = source.slice(source.indexOf("const unlock"), source.indexOf("const unlock") + 260);
    expect(unlock).toContain('if (blockedKindRef.current !== "locked") return;');
    expect(unlock).toContain("blockedRef.current = false;");
    expect(source).toContain("onWithdrawn={unlock}");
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

  it("keeps a save that failed and tries it again, unless the server refused the file itself", () => {
    expect(source).toContain("unsavedRef.current = next");
    expect(source).toContain('window.addEventListener("online", retry)');
    expect(source).toContain("[400, 403, 404, 409, 413, 415, 423].includes(response.status)");
  });

  it("saves when typing pauses and when the page is left, not only every 30 seconds", () => {
    expect(source).toContain("onChange={documentId ? saveSoon : undefined}");
    const leave = source.slice(source.indexOf("useLayoutEffect(\n"));
    expect(leave).toContain("editorRef.current?.save()");
  });

  it("keys the crash snapshot and version history to the document, so one never lands in another", () => {
    expect(source).toContain("documentKey={documentId}");
    const banner = readFileSync(join(process.cwd(), "vendor/docx-editor/packages/react/src/components/AutosaveRestoreBanner.tsx"), "utf8");
    expect(banner).toContain("r.key !== documentKey");
  });
});
