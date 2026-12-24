/**
 * Read a checkout for a review: the files worth opening, redacted, and who imports whom.
 * Nothing in the checkout is run; it is read as text (code-health/clone.ts has the rules).
 */

import { readFileSync } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { EXTENSION_LANGUAGE } from "@/server/code-health/languages";
import { buildImportConfig, extractImports, resolveImports } from "@/server/code-health/structure";
import type { CodeLanguage } from "@/types/code-health";
import { classifyReviewPath, looksGeneratedText, type PathVerdict } from "./rank";
import { redactSecrets } from "./redact";
import type { SkippedPaths, SourceFile } from "./select";

const MAX_FILE_BYTES = 256 * 1024;
const MAX_FILES = 6_000;
const CONFIG_BYTES = 512 * 1024;

export interface LoadedRepo {
  files: SourceFile[];
  /** Importing file to imported files. */
  edges: Map<string, Set<string>>;
  skipped: SkippedPaths;
  redactions: number;
  /** True when the repository has more source files than are opened. */
  truncated: boolean;
}

const languageOfPath = (path: string): CodeLanguage | undefined =>
  /\.(vue|svelte|astro)$/i.test(path) ? "typescript" : EXTENSION_LANGUAGE[path.slice(path.lastIndexOf(".")).toLowerCase()];

export async function loadRepo(dir: string, tracked: string[]): Promise<LoadedRepo> {
  const skipped: SkippedPaths = {};
  const files: SourceFile[] = [];
  const imports = new Map<string, string[]>();
  const languageOf = new Map<string, CodeLanguage>();
  let redactions = 0;
  let truncated = false;
  const skip = (why: Exclude<PathVerdict, "read">, path: string) => (skipped[why] ??= []).push(path);

  for (const path of [...tracked].sort()) {
    // A file name reaches the prompt unnumbered, so one that could fake a line of ours is left out.
    if (/[\u0000-\u001f\u007f]/.test(path)) continue;
    const manifest = /(^|\/)package\.json$/.test(path) && !/node_modules\//.test(path);
    const verdict = manifest ? "read" : classifyReviewPath(path);
    if (verdict !== "read") {
      if (verdict !== "other") skip(verdict, path);
      continue;
    }
    if (files.length >= MAX_FILES) {
      truncated = true;
      break;
    }
    const abs = join(dir, path);
    const st = await lstat(abs).catch(() => null);
    if (!st?.isFile()) continue; // symlinks and submodules
    const raw = st.size > MAX_FILE_BYTES ? null : await readFile(abs, "utf8").catch(() => null);
    if (raw === null || (!manifest && looksGeneratedText(raw))) {
      skip("generated", path);
      continue;
    }
    const clean = redactSecrets(raw.replace(/\r\n?/g, "\n"));
    redactions += clean.count;
    files.push({ path, text: clean.text });
    const language = languageOfPath(path);
    if (language) {
      languageOf.set(path, language);
      imports.set(path, extractImports(path, language, raw));
    }
  }
  return { files, edges: importGraph(dir, tracked, imports, languageOf), skipped, redactions, truncated };
}

function importGraph(dir: string, tracked: string[], imports: Map<string, string[]>, languageOf: Map<string, CodeLanguage>): Map<string, Set<string>> {
  const read = (path: string): string | null => {
    try {
      const text = readFileSync(join(dir, path), "utf8");
      return text.length <= CONFIG_BYTES ? text : null;
    } catch {
      return null;
    }
  };
  try {
    return resolveImports({ files: tracked, imports, languageOf, config: buildImportConfig(read, tracked) }).edges;
  } catch (e) {
    // Without the graph the review still runs; the reviewer just sees fewer helpers.
    console.warn(`[pulse-review] import graph unavailable: ${(e as Error).message.slice(0, 200)}`);
    return new Map();
  }
}
