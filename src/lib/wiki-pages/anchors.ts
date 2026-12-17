/**
 * Anchors for the headings on a Page (§399), so a link can open on one: "2. Which rounds are
 * checked" becomes `2-which-rounds-are-checked`. Worked out from the words alone, so the same
 * heading gets the same anchor on the team's wiki and the client's, and an old link still lands
 * after the page around it is edited. Two headings with the same words get `-2`, `-3`.
 */

import { plainQuestion } from "./faq-accordion";

const MAX = 60;

export function headingAnchor(text: string): string {
  const slug = plainQuestion(text)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const cut = slug.length > MAX ? slug.slice(0, MAX).replace(/-+[^-]*$/, "") || slug.slice(0, MAX) : slug;
  return cut.replace(/-+$/g, "") || "section";
}

/** Anchors for headings in reading order, the repeats numbered. */
export function anchorsInOrder(texts: string[]): string[] {
  const seen = new Map<string, number>();
  return texts.map((t) => {
    const base = headingAnchor(t);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}-${n}`;
  });
}

/** The element id a heading's anchor is given on the page (prefixed, so it can't clash with the app's own ids). */
export function anchorElementId(anchor: string): string {
  return `wp-${anchor}`;
}
