/**
 * Press → Check style (§344): the house rules from the Gitwork design system, run over a document
 * before it goes out. Pure, so the same reading is tested here and run in the editor.
 *
 * The rules are the voice section's own: UK English with no em dashes; never "free" (say "at no
 * charge"); no `[placeholder]` left in a client-ready document; one tagline per document. They
 * are Gitwork's rules, so another business's documents may break them on purpose: the check reports,
 * it never changes the text.
 */

export type StyleIssueKind = "em-dash" | "free" | "placeholder" | "tagline" | "us-spelling";

export interface StyleIssue {
  kind: StyleIssueKind;
  /** Offset into the text the check was given. */
  index: number;
  length: number;
  /** What was found, as it reads in the document. */
  found: string;
  /** What to do about it. */
  advice: string;
}

/** The house taglines, from the design system. A document picks one; two is one too many. */
export const HOUSE_TAGLINES = [
  "From prompt to production",
  "Built in the AI era, shipped by humans",
  "AI got you to a prototype. We get you to production",
  "Fixed scope. Fixed price. Fixed timeline",
];

/** The American spellings that turn up most in agency writing, with the UK form. */
const US_SPELLINGS: Record<string, string> = {
  color: "colour",
  colors: "colours",
  organize: "organise",
  organization: "organisation",
  optimize: "optimise",
  optimization: "optimisation",
  analyze: "analyse",
  behavior: "behaviour",
  center: "centre",
  license: "licence",
  favorite: "favourite",
  prioritize: "prioritise",
  customize: "customise",
};

export function checkHouseStyle(text: string): StyleIssue[] {
  const issues: StyleIssue[] = [];
  const add = (kind: StyleIssueKind, m: RegExpMatchArray, advice: string) =>
    issues.push({ kind, index: m.index!, length: m[0].length, found: m[0], advice });

  for (const m of text.matchAll(/—/g)) add("em-dash", m, "Use a comma, a colon or a full stop instead of an em dash.");
  // "free" the price. Not "free of" / "free from" / "free to", "feel free", "royalty-free",
  // "free-text" or "freedom": contracts use those, and none of them is a price.
  for (const m of text.matchAll(/(?<!feel )(?<!-)\bfree\b(?! (?:of|from|to)\b)(?!-)/gi))
    add("free", m, "Say \"at no charge\" rather than \"free\".");
  // DocuSeal's own {{tags}} are signature fields, not placeholders; only single brackets count.
  for (const m of text.matchAll(/(?<!\[)\[[^\][\n]{1,80}\](?!\])/g)) add("placeholder", m, "Fill this in, or remove it, before the document goes out.");
  for (const m of text.matchAll(new RegExp(`\\b(${Object.keys(US_SPELLINGS).join("|")})\\b`, "gi"))) {
    const uk = US_SPELLINGS[m[0].toLowerCase()]!;
    add("us-spelling", m, `UK spelling: "${uk}".`);
  }
  // A tagline may repeat (a cover and a sign-off); a second, different one is the stacking the
  // house rules forbid. Every use after the first distinct tagline is flagged.
  const escape = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const taglines = HOUSE_TAGLINES.flatMap((t) =>
    [...text.matchAll(new RegExp(escape(t), "gi"))].map((m) => ({ m, t })),
  ).sort((a, b) => a.m.index! - b.m.index!);
  const first = taglines[0]?.t;
  for (const { m, t } of taglines) if (t !== first) add("tagline", m, "One tagline per document: this is a second one.");

  return issues.sort((a, b) => a.index - b.index);
}

/** The little of a ProseMirror node the check needs, so this file stays free of the editor. */
export interface TextNodeLike {
  isTextblock: boolean;
  isText: boolean;
  text?: string | null;
  nodeSize: number;
  descendants(f: (node: TextNodeLike, pos: number) => boolean | void): void;
  forEach(f: (node: TextNodeLike, offset: number) => void): void;
}

/**
 * The document's text, a line per paragraph, with the editor position of every character, so a
 * finding can be scrolled to. A non-text inline (a picture, a field) reads as one space.
 */
export function textWithPositions(doc: TextNodeLike): { text: string; positions: number[] } {
  let text = "";
  const positions: number[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    node.forEach((child, offset) => {
      if (child.isText && child.text) {
        for (let i = 0; i < child.text.length; i++) positions.push(pos + 1 + offset + i);
        text += child.text;
      } else {
        positions.push(pos + 1 + offset);
        text += " ";
      }
    });
    positions.push(pos + node.nodeSize - 1);
    text += "\n";
    return false;
  });
  return { text, positions };
}
