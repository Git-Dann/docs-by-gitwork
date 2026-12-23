/**
 * Turning a post into a carousel (§444) without asking an AI: the post already has a hook, its
 * points and a closing question, so the pages are cut from it. Free, instant, and in the
 * person's own words. Every page can be edited after.
 */

import type { SocialArt } from "@/types/social";
import { MAX_HEAD, MAX_SLIDES } from "./scenes";

const LIST_LINE = /^\s*(?:→|✓|✔|•|-|\*|\d+[.)])\s+/;
const HASHTAGS = /^\s*(?:#[\p{L}\p{N}_]+\s*)+$/u;

const trimTo = (s: string, max: number): string => {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 20)).replace(/[,;:.\s]+$/, "")}…`;
};

export interface PostParts {
  points: { head: string; body: string }[];
  close: string;
}

/** The points and the closing question of a post. Pure, so it can be tested on its own. */
export function partsOfPost(text: string): PostParts {
  const blocks = text
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter((b) => b && !HASHTAGS.test(b));
  // The first block is the hook, and the cover already says it.
  const rest = blocks.slice(1);
  let close = "";
  for (let i = rest.length - 1; i >= 0; i--) {
    if (rest[i].endsWith("?") && !LIST_LINE.test(rest[i])) {
      close = rest.splice(i, 1)[0].replace(/\s*\n\s*/g, " ");
      break;
    }
  }

  const listed = rest.flatMap((b) => b.split("\n").filter((l) => LIST_LINE.test(l)).map((l) => l.replace(LIST_LINE, "").trim()));
  const points =
    listed.length >= 3
      ? listed.map((l) => {
          // "Keep what's solid, which is usually most of it" reads better as a heading and a line.
          const m = /^(.{8,60}?)(?:[:.]|,(?= (?:which|and|so|not|because)\b))\s+(.{8,})$/.exec(l);
          return m ? { head: m[1], body: m[2].charAt(0).toUpperCase() + m[2].slice(1) } : { head: l, body: "" };
        })
      : rest
          .filter((b) => !LIST_LINE.test(b))
          .map((b) => {
            const lines = b.replace(/\s*\n\s*/g, " ");
            const m = /^(.{4,90}?[.!?])\s+(.+)$/.exec(lines);
            return m ? { head: m[1].replace(/\.$/, ""), body: m[2] } : { head: lines.replace(/\.$/, ""), body: "" };
          });

  return {
    points: points.slice(0, MAX_SLIDES - 2).map((p) => ({ head: trimTo(p.head, MAX_HEAD), body: trimTo(p.body, 170) })),
    close: trimTo(close, MAX_HEAD),
  };
}

/** A carousel from a cover and a post's text: cover, one page per point, a last page. */
export function carouselFrom(cover: SocialArt, text: string): SocialArt[] {
  const { points, close } = partsOfPost(text);
  const page = (kind: "point" | "close", head: string, items: string[]): SocialArt => ({ kind, brand: cover.brand, tone: cover.tone, head, items });
  const pages = points.map((p) => page("point", p.head, p.body ? [p.body] : []));
  if (pages.length === 0) pages.push(page("point", "Your first point", ["Say it in one sentence."]));
  return [cover, ...pages, page("close", close || "What would you add?", ["Tell me in the comments."])];
}
