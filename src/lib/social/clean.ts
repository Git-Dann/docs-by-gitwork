/**
 * Tidying what the writer returned (§444). The prompt asks for all of this; none of it is trusted
 * to have happened. Pure, so each rule is tested without a model.
 */

import type { SocialArt, SocialPostFields } from "@/types/social";
import { isSceneKind, MAX_HEAD, MAX_ITEMS, MAX_SLIDES, scene, type SceneKind } from "./scenes";

export const MAX_TEXT = 3000;

/** House style: no em or en dashes. Leading arrows and line breaks are kept. */
export function noDashes(v: unknown): string {
  return String(v ?? "")
    .replace(/[ \t]{0,4}[—–][ \t]{0,4}/g, ", ")
    .trim();
}

const PLACEHOLDER = /[[<{(]\s*(?:insert\s+|your\s+)?(?:link|url|website)[^\])}>]*[\])}>]/gi;

/** "[link]" becomes the person's real link, or goes away when they haven't set one. */
export function fillLink(s: string, link: string): string {
  return s.replace(PLACEHOLDER, link).replace(/[ \t]{2,}/g, " ").trim();
}

export interface CleanOptions {
  covers: SceneKind[];
  brands: string[];
  link: string;
  /** A photo for the kinds that need one. */
  photo: string | null;
  carousel: boolean;
  /** Gitwork's "from" prices. */
  price?: (s: string) => string;
  /** Client names to flag if the post says one. */
  clientNames?: string[];
  /** Shorter than this isn't a post. A new one the writer sent back shorter went wrong. */
  minText?: number;
}

function cleanArt(raw: unknown, o: CleanOptions): SocialArt {
  const a = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const kind: SceneKind = isSceneKind(a.kind) && o.covers.includes(a.kind) ? a.kind : "say";
  const price = o.price ?? ((s: string) => s);
  const items = (Array.isArray(a.items) ? a.items : [])
    .map((s) => (kind === "code" ? String(s).replace(/[—–]/g, "-").trimEnd() : price(noDashes(s))))
    .filter(Boolean)
    .slice(0, MAX_ITEMS)
    .map((s) => s.slice(0, 120));
  const head = price(noDashes(a.head)).slice(0, MAX_HEAD);
  // The big number is the picture; as the headline too, it says "80%" twice.
  const twice = kind === "eighty" && head.replace(/[*.\s]/g, "") === (items[0] ?? "").replace(/[*.\s]/g, "");
  return {
    kind,
    brand: typeof a.brand === "string" && o.brands.includes(a.brand) ? a.brand : "house",
    tone: Math.abs(Math.trunc(Number(a.tone) || 0)) % 3,
    head: twice ? "What's *still missing*?" : head,
    items,
    ...(scene(kind).ownPhoto ? { photo: o.photo } : {}),
  };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The client names a post says out loud, as whole words, spelt the way the client is. */
export function namesIn(text: string, names: string[]): string[] {
  return names.filter((n) => n.trim().length > 2 && new RegExp(`(?<![\\p{L}\\p{N}])${escape(n.trim())}(?![\\p{L}\\p{N}])`, "u").test(text));
}

/** Capitalised words anyone may use without it being about someone in particular. */
const EVERYDAY = new Set(
  ("i monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december " +
    "christmas easter britain british england english scotland scottish wales welsh ireland irish europe european linkedin google excel whatsapp saas").split(" "),
);
const words = (s: string) => s.match(/[\p{L}\p{N}][\p{L}\p{N}&]*/gu) ?? [];

/**
 * Names in a post that nothing it was given mentions (§446): asked for a caravan post, the model
 * has offered a real manufacturer from its own knowledge. A capital in the middle of a sentence is
 * the sign of one. A name that starts a sentence can't be told from any other word, so it isn't
 * caught here, and short all-capitals (AI, DMS, PDF) are left alone.
 */
export function strangersIn(text: string, vouched: string): string[] {
  const known = new Set(words(vouched).map((w) => w.toLowerCase()));
  const found = [...text.matchAll(/(?<=[\p{Ll}\p{N},;][*]? [*"“‘(]?)\p{Lu}[\p{L}\p{N}&]*/gu)].map((m) => m[0]);
  return [...new Set(found)].filter((w) => !known.has(w.toLowerCase()) && !EVERYDAY.has(w.toLowerCase()) && !/^\p{Lu}{1,5}$/u.test(w));
}

/** Everything a post says, in the words and on the images. */
export function saidIn(p: Pick<SocialPostFields, "text" | "comment" | "slides">): string {
  return [p.text, p.comment, ...p.slides.flatMap((s) => [s.head, ...(s.kind === "code" ? [] : s.items)])].join("\n");
}

/** One post from the writer's JSON, or null when there is nothing usable in it. */
export function cleanPost(raw: unknown, o: CleanOptions): Omit<SocialPostFields, "date"> | null {
  const p = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const text = noDashes(p.text).slice(0, MAX_TEXT);
  if (text.length < (o.minText ?? 40) || !p.art) return null;
  const cover = cleanArt(p.art, o);
  const price = o.price ?? ((s: string) => s);
  const page = (kind: "point" | "close", head: unknown, body: unknown): SocialArt => ({
    kind,
    brand: cover.brand,
    tone: cover.tone,
    head: price(noDashes(head)).slice(0, MAX_HEAD),
    items: noDashes(body) ? [price(noDashes(body)).slice(0, 170)] : [],
  });
  const points = o.carousel
    ? (Array.isArray(p.pages) ? p.pages : [])
        .map((x) => (x && typeof x === "object" ? (x as Record<string, unknown>) : {}))
        .filter((x) => noDashes(x.head))
        .slice(0, MAX_SLIDES - 2)
        .map((x) => page("point", x.head, x.body))
    : [];
  const slides = points.length ? [cover, ...points, page("close", p.close || "What would you add?", "Tell me in the comments.")] : [cover];

  const said = [text, ...slides.flatMap((s) => [s.head, ...s.items])].join("\n");
  const named = namesIn(said, o.clientNames ?? []);
  const check = named.length
    ? `This names ${named.slice(0, 3).join(", ")}. Are they happy to be in a post?`
    : cover.kind === "launches"
      ? "The picture shows clients' apps. Are they happy to be in a post?"
      : "";

  return {
    about: noDashes(p.about).slice(0, 60),
    strength: noDashes(p.strength).slice(0, 60),
    text,
    comment: fillLink(noDashes(p.comment), o.link).slice(0, 600),
    check,
    carousel: slides.length > 1,
    slides,
  };
}
