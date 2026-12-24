/**
 * Things a post says as fact that its facts don't (§473). A real run promised "4 weeks" for work
 * that takes "4 to 6 weeks", and said "heard that a lot lately" on behalf of someone who hadn't
 * said so. The prompt forbids both; this is what notices when it happens anyway. Pure.
 */

import type { SocialPostFields } from "@/types/social";

export interface Claim {
  said: string;
  /** What the facts say instead, when they say something. */
  facts?: string;
  /** Something the person is made to say happened, rather than a figure. */
  story?: boolean;
}

const NUMBERS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const TIME = "(?:minute|hour|day|week|month|year)s?";
const COUNTED = "(?:client|customer|founder|compan(?:y|ie)|business(?:e)?|app|project|product|launch(?:e)?|user|dealer|team)s?";
const digits = (s: string) => s.toLowerCase().replace(new RegExp(`\\b(${NUMBERS.join("|")})\\b`, "g"), (w) => String(NUMBERS.indexOf(w) + 1));

const STORY = /\b(?:heard (?:that|this|it)|hear (?:that|this|it) (?:a lot|all the time|often|every \w+)|(?:told|asked|messaged) (?:me|us)|(?:we|i)['’]ve (?:seen|heard|watched))\b/gi;

/** The post's own claims. An invented phone alert, a line of code and the "80%" picture aren't any. */
function spoken(p: Pick<SocialPostFields, "text" | "comment" | "slides">): string {
  const shown = p.slides.flatMap((s) => [s.head, ...(s.kind === "code" || s.kind === "alerts" ? [] : s.kind === "eighty" ? s.items.slice(1) : s.items)]);
  return [p.text, p.comment, ...shown].join("\n").replace(/\*/g, "");
}

export function claimsIn(p: Pick<SocialPostFields, "text" | "comment" | "slides">, vouched: string): Claim[] {
  const raw = spoken(p);
  const said = digits(raw);
  const facts = digits(vouched);
  const out: Claim[] = [];

  for (const [m] of said.matchAll(/£\d[\d,.]*\d ?[km]?\b|£\d\b/g)) if (!facts.includes(m.trim())) out.push({ said: m.trim() });
  for (const [m, n] of said.matchAll(/(\d+(?:\.\d+)?)%/g)) {
    // "The last 20%" vouches for the first 80%.
    if (Number(n) !== 100 && !facts.includes(m) && !facts.includes(`${100 - Number(n)}%`)) out.push({ said: m });
  }
  for (const [m, n] of said.matchAll(new RegExp(`\\b(\\d[\\d,]*)\\+? ${COUNTED}\\b`, "g"))) if (n !== "1" && !facts.includes(m)) out.push({ said: m });

  // The short end of a range, on its own, is a promise nobody made.
  const ranges = [...facts.matchAll(new RegExp(`\\b(\\d+) ?(?:to|-|–) ?(\\d+) (${TIME})\\b`, "g"))];
  for (const m of said.matchAll(new RegExp(`(from |to |-|–)?\\b(\\d+) (${TIME})\\b`, "g"))) {
    if (m[1]) continue;
    const range = ranges.find((r) => r[1] === m[2] && r[3].replace(/s$/, "") === m[3].replace(/s$/, ""));
    if (range) out.push({ said: `${m[2]} ${m[3]}`, facts: range[0] });
  }

  for (const [m] of raw.matchAll(STORY)) if (!vouched.toLowerCase().includes(m.toLowerCase())) out.push({ said: m, story: true });
  return out.filter((c, i) => out.findIndex((x) => x.said === c.said) === i);
}

/** For the writer, asked to try again. */
export const fixClaim = (c: Claim) =>
  c.facts ? `Write "${c.facts}", never "${c.said}" on its own.` : c.story ? `Drop "${c.said}": nobody said that happened.` : `Drop "${c.said}": it isn't in the facts.`;

/** For the person, when it is still there. */
export const askAbout = (c: Claim) =>
  c.facts ? `It says "${c.said}", but the facts say "${c.facts}".` : c.story ? `It says "${c.said}". Did that happen?` : `It says "${c.said}", which isn't in the facts.`;
