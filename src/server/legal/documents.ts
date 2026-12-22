/**
 * Reads a legal document's Markdown from docs/legal (CLAUDE.md §425). Called only by the static
 * pages under /foundry/legal, at build time, where the repo's docs/ folder is present. The
 * standalone build also traces docs/legal/*.md into those pages (next.config.ts
 * outputFileTracingIncludes), so a re-render at runtime still finds them.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { findLegalDocument } from "@/lib/legal";
import { renderLegalMarkdown, type RenderedLegal } from "@/lib/legal-render";

export const LEGAL_DOCS_DIR = join(process.cwd(), "docs", "legal");

export function readLegalMarkdown(slug: string): string | null {
  if (!findLegalDocument(slug)) return null;
  try {
    return readFileSync(join(LEGAL_DOCS_DIR, `${slug}.md`), "utf8");
  } catch {
    return null;
  }
}

export function loadLegalDocument(slug: string): RenderedLegal | null {
  const source = readLegalMarkdown(slug);
  return source === null ? null : renderLegalMarkdown(source);
}
