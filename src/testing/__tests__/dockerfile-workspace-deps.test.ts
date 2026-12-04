/**
 * The image's builder stage carries the vendored editor's NESTED node_modules.
 *
 * `npm ci` installs a dependency whose version conflicts with the root's INSIDE the workspace
 * that asked for it. The editor's React package pins Tailwind v3 while Foundry is on v4, so
 * `vendor/docx-editor/packages/react/node_modules/tailwindcss` is a real, load-bearing directory.
 *
 * The builder stage used to copy only `/app/node_modules`. The nested tree never arrived, PostCSS
 * resolved `tailwindcss` to the root v4, and `build:editor` died with "trying to use tailwindcss
 * directly as a PostCSS plugin" — which **failed the production deploy** (§227). Nothing caught
 * it: `npm run verify` and CI build from a full local install where the nested tree is already
 * there, and no job builds the image.
 *
 * This is a static assertion because there is no Docker daemon in CI or in a Claude Code sandbox.
 * It cannot prove the image builds; it can only stop the one line that fixed it being dropped.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const dockerfile = readFileSync(path.join(root, "Dockerfile"), "utf8");

function major(range: string): string {
  return (/(\d+)/.exec(range)?.[1] ?? "").toString();
}

describe("the image's builder stage", () => {
  it("copies the vendored workspace tree out of the deps stage", () => {
    expect(dockerfile).toMatch(/COPY --from=deps \/app\/vendor \.\/vendor/);
  });

  it("copies it BEFORE the source copy, so real sources win over the package.json stubs", () => {
    // Line-anchored: the comment above the fix quotes `COPY . .` verbatim, and a plain indexOf
    // finds that prose before the directive — which is how this assertion first failed on a
    // correct Dockerfile.
    const directive = (re: RegExp) => {
      const line = dockerfile.split("\n").findIndex((l) => re.test(l.trim()));
      return line;
    };
    const vendor = directive(/^COPY --from=deps \/app\/vendor \.\/vendor$/);
    const sources = directive(/^COPY \. \.$/);
    expect(vendor).toBeGreaterThan(-1);
    expect(sources).toBeGreaterThan(-1);
    expect(vendor).toBeLessThan(sources);
  });

  it("still needs to, because the editor and Foundry are on different Tailwind majors", () => {
    // The moment these agree, npm stops nesting and the copy above becomes dead weight rather
    // than load-bearing — at which point this whole file can go.
    const rootPkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    const editorPkg = JSON.parse(
      readFileSync(path.join(root, "vendor/docx-editor/packages/react/package.json"), "utf8"),
    );
    const rootTw = rootPkg.devDependencies?.tailwindcss ?? rootPkg.dependencies?.tailwindcss;
    const editorTw =
      editorPkg.devDependencies?.tailwindcss ?? editorPkg.dependencies?.tailwindcss;
    expect(rootTw, "root declares tailwindcss").toBeTruthy();
    expect(editorTw, "the editor workspace declares tailwindcss").toBeTruthy();
    expect(major(rootTw)).not.toEqual(major(editorTw));
  });

  it("copies each workspace's package.json before `npm ci`, or the install cannot link them", () => {
    for (const pkg of ["core", "docops", "react"]) {
      expect(dockerfile).toContain(`vendor/docx-editor/packages/${pkg}/package.json`);
    }
  });
});
