/**
 * A legal document's Markdown to HTML (CLAUDE.md §425). Pure, and run at build time: the pages at
 * /foundry/legal/<slug> are static.
 *
 * markdown-it with `html: false`, so nothing in a document can inject markup: the only HTML on the
 * page is what the renderer itself writes. Tables are on (the sub-processor list and the cookie
 * table are tables). Then two touches of our own, both applied to text markdown-it has already
 * escaped:
 *   - `{{TOKEN}}` facts are filled in from src/lib/legal.ts before rendering;
 *   - `[[PLACEHOLDER]]`s Dan has still to fill are wrapped in <mark>, so they can't be missed.
 * And every table is wrapped in a scroller, because a table doesn't reflow on a phone.
 */

import MarkdownIt from "markdown-it";
import { PLACEHOLDER_RE, fillLegalTokens } from "@/lib/legal";
import { stripTags } from "@/lib/strip-tags";

const md = new MarkdownIt({ html: false, linkify: false, typographer: false });

export interface RenderedLegal {
  html: string;
  /** The document's own `# Title`, if it has one (the page prints its title itself). */
  title: string | null;
  headings: { id: string; text: string }[];
}

export function slugifyHeading(text: string): string {
  return stripTags(text.toLowerCase())
    .replace(/&[a-z]+;/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 80);
}

export function renderLegalMarkdown(source: string): RenderedLegal {
  let text = fillLegalTokens(source);
  let title: string | null = null;
  // The document's own title, if its first line is `# Title`: the page prints the title itself.
  const h1 = text.match(/^\s*# +([^\n]+?)\s*(?:\n|$)/);
  if (h1) {
    title = h1[1];
    text = text.slice(h1[0].length);
  }
  let html = md.render(text);
  const headings: { id: string; text: string }[] = [];
  const used = new Set<string>();
  html = html.replace(/<h2>([\s\S]*?)<\/h2>/g, (_whole, inner: string) => {
    const plain = stripTags(inner);
    let id = slugifyHeading(plain) || "section";
    for (let n = 2; used.has(id); n++) id = `${slugifyHeading(plain)}-${n}`;
    used.add(id);
    headings.push({ id, text: plain });
    return `<h2 id="${id}">${inner}</h2>`;
  });
  html = html.replace(/<table>/g, '<div class="legal-table-scroll"><table>').replace(/<\/table>/g, "</table></div>");
  html = html.replace(PLACEHOLDER_RE, (_whole, inner: string) => `<mark class="legal-placeholder">[[${inner}]]</mark>`);
  return { html, title, headings };
}
