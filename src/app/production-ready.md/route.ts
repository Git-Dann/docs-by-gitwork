import { productionReadyMarkdown } from "../production-ready/formats";
import { PAGE_URL } from "../production-ready/content";

/**
 * /production-ready.md — the marketing page as Markdown, for LLMs and agents (§251).
 *
 * The llmstxt.org convention: a page with content worth reading has a Markdown twin at the
 * same URL plus `.md`, advertised from the HTML with `<link rel="alternate"
 * type="text/markdown">` (set in page.tsx's metadata). Most AI crawlers do not run
 * JavaScript, and this hands them the copy without the page chrome or the scanner.
 *
 * Built from the same content module as the page, so the two cannot say different things.
 * Static: prerendered at build, no database.
 *
 * `Link: rel="canonical"` points search engines at the HTML page, so the Markdown copy is
 * never treated as a competing duplicate of it.
 */
export const dynamic = "force-static";

export function GET() {
  return new Response(productionReadyMarkdown(), {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
      Link: `<${PAGE_URL}>; rel="canonical"`,
    },
  });
}
