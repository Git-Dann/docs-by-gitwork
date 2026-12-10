/**
 * Nothing in the client may call a model provider directly (§249).
 *
 * The Press editor shipped with a `DirectTransport` that did
 * `fetch('https://api.anthropic.com/v1/messages')` from the BROWSER, with a key the user pasted
 * into a dialog and `localStorage` kept. It was the default transport in any browser, which is to
 * say in Foundry. Nothing here ever enabled DocOps, so it never ran — but a route like that goes
 * around `ai.generate`, around the per-workspace provider and model settings, and around the AI
 * budget that reads Anthropic's own billing (§159). Spend through it is invisible and the key sits
 * in `localStorage`.
 *
 * This scans SOURCE, not the bundle: the vendored editor is built by its own toolchain, so a new
 * direct call would otherwise only show up in `dist/`, which is gitignored and never reviewed.
 *
 * Server code is exempt by construction — it is not in the directories scanned here. A server
 * route calling Anthropic is the correct shape; `src/server/ai-provider.ts` is where that lives.
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

/** Model-provider endpoints a browser must never reach. */
const PROVIDER_ENDPOINTS = [
  "api.anthropic.com",
  "api.openai.com",
  "generativelanguage.googleapis.com",
  "api.mistral.ai",
  "api.cohere.ai",
];

/** Client-side source: the vendored editor's React package, and Foundry's own components. */
function clientSources(): string[] {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  ) as NodeJS.ProcessEnv;
  return execFileSync(
    "git",
    [
      "ls-files",
      "vendor/docx-editor/packages/react/src/*.ts",
      "vendor/docx-editor/packages/react/src/*.tsx",
      "src/components/*.tsx",
      "src/components/*.ts",
      "src/hooks/*.ts",
    ],
    { encoding: "utf8", env },
  )
    .split("\n")
    .filter(Boolean);
}

describe("no client code calls a model provider directly", () => {
  it("finds files at all — a broken matcher would pass everything silently", () => {
    expect(clientSources().length).toBeGreaterThan(50);
  });

  it("names no provider endpoint outside a comment", () => {
    const offenders: string[] = [];
    for (const file of clientSources()) {
      const src = readFileSync(file, "utf8");
      for (const line of src.split("\n")) {
        // The removal note in `docops/transport.ts` quotes the old URL on purpose, so judge the
        // CODE, not the prose: skip comment lines rather than skipping whole files.
        const trimmed = line.trim();
        if (trimmed.startsWith("*") || trimmed.startsWith("//") || trimmed.startsWith("/*")) continue;
        for (const host of PROVIDER_ENDPOINTS) {
          if (line.includes(host)) offenders.push(`${file}: ${trimmed.slice(0, 100)}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("catches a real one, so the matcher is known to work", () => {
    const line = `    const resp = await fetch('https://api.anthropic.com/v1/messages', {`;
    expect(PROVIDER_ENDPOINTS.some((h) => line.includes(h))).toBe(true);
    expect(line.trim().startsWith("//")).toBe(false);
  });
});
