/**
 * Links as sources of truth in Dispatch's library (§303). Pure: what a fetched response is, and a
 * web page's readable text. The fetching (SSRF-guarded) is in src/server/dispatch/library-web.ts.
 *
 * Regex, not a DOM: the page is never run, and nothing here needs more than the text a reader
 * would see. A page that only draws itself with JavaScript comes back nearly empty, and says so.
 */

import type { LibraryKind } from "./library";
import { stripTags } from "@/lib/strip-tags";

/** A fetched page is capped at 5 MB; a docs page is a few hundred KB. */
export const WEB_MAX_BYTES = 5 * 1024 * 1024;
/** Under this many characters of text, the page most likely needs JavaScript to show anything. */
export const WEB_THIN_CHARS = 200;
/** Links are fetched again when their copy is older than this. */
export const WEB_REFRESH_DAYS = 7;

/** A kind, "read the bytes to tell" (detectKind), or why it can't be read. */
export type WebKind = { kind: LibraryKind; mime: string } | { detect: true } | { error: string };

/**
 * What a response is, from its Content-Type (and the path's extension for the Office formats a
 * server labels as octet-stream). The bytes are checked again by detectKind for anything but HTML.
 */
export function kindForResponse(contentType: string | null, path: string): WebKind {
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (type === "text/html" || type === "application/xhtml+xml") return { kind: "web", mime: "text/html" };
  if (type === "application/pdf") return { kind: "pdf", mime: "application/pdf" };
  if (type === "text/csv") return { kind: "csv", mime: "text/csv" };
  if (type === "text/plain" || type === "text/markdown" || type === "text/x-markdown" || type === "application/json" || type.endsWith("+json")) {
    return { kind: "text", mime: type === "application/json" || type.endsWith("+json") ? "application/json" : "text/plain" };
  }
  const ext = path.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
  if (["docx", "xlsx", "pptx", "pdf", "md", "txt", "csv"].includes(ext)) return { detect: true };
  return { error: `Dispatch can read web pages, PDFs, text and Office files, not ${type || "that kind of link"}.` };
}

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", copy: "©", reg: "®", trade: "™", pound: "£", euro: "€", middot: "·", bull: "•",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole;
    }
    return NAMED[e.toLowerCase()] ?? whole;
  });
}

/** The page's own title: og:title, else <title>, else the first <h1>. */
export function pageTitle(html: string): string | null {
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']+)["']/i) ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:title["']/i);
  const title = og?.[1] ?? html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
  if (!title) return null;
  const clean = decodeEntities(title.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, 200) : null;
}

const DROP = ["script", "style", "noscript", "template", "svg", "iframe", "canvas", "select", "button", "form", "head"];
const CHROME = ["nav", "footer", "aside"];

function stripElements(html: string, tags: readonly string[]): string {
  let out = html;
  for (const t of tags) out = out.replace(new RegExp(`<${t}\\b[\\s\\S]*?<\\/${t}\\s*>`, "gi"), " ");
  return out;
}

/** The largest <main> or <article>, when it holds the page's text; else null. */
function mainContent(html: string): string | null {
  const blocks = [...html.matchAll(/<(main|article)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)].map((m) => m[2]);
  if (!blocks.length) return null;
  return blocks.sort((a, b) => b.length - a.length)[0];
}

/**
 * A web page's readable text, as light Markdown: headings keep their #, list items their dash,
 * table cells a bar, so a passage quoted back still reads like the page. Scripts, styles, forms
 * and the site's navigation are dropped; the page's <main> or <article> is preferred when it has one.
 */
export function htmlToText(html: string): string {
  let body = html.replace(/<!--[\s\S]*?-->/g, " ");
  body = stripElements(body, DROP);
  const main = mainContent(body);
  body = main && stripTags(main).trim().length > 400 ? main : stripElements(body.replace(/<header\b[\s\S]*?<\/header\s*>/gi, " "), CHROME);
  // Each table row becomes one line of cells, whatever markup the cells wrap their text in.
  body = body.replace(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi, (_, row: string) => {
    const cells = [...row.matchAll(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)].map((c) => c[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
    const kept = cells.filter(Boolean);
    return kept.length ? `\n| ${kept.join(" | ")} |\n` : "\n";
  });
  const text = stripTags(body
    .replace(/<h([1-6])\b[^>]*>/gi, (_, n: string) => `\n\n${"#".repeat(Number(n))} `)
    .replace(/<\/h[1-6]\s*>/gi, "\n\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<pre\b[^>]*>/gi, "\n\n```\n")
    .replace(/<\/pre\s*>/gi, "\n```\n\n")
    .replace(/<\/?(p|div|section|ul|ol|table|tbody|thead|blockquote|dl|dt|dd|figure|figcaption|hr|main|article|body|html)\b[^>]*>/gi, "\n\n"));
  return decodeEntities(text)
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    // An empty list item or cell (an icon-only link, say) says nothing.
    .filter((l) => !/^[-|#]+$/.test(l))
    .join("\n")
    .replace(/\n{2,}(?=- |\| )/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A readable name for a link: "docs.stripe.com/payments/checkout". */
export function linkName(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/\/+$/, "");
    return `${u.hostname.replace(/^www\./, "")}${path}`.slice(0, 200);
  } catch {
    return url.slice(0, 200);
  }
}
