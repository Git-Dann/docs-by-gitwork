// Studio — App Screenshots: the store's rules, checked before export (§298). Pure, so it is
// tested. Errors are what a store will reject; warnings are what will look wrong in a listing.

import { AA_LARGE, contrastRatio, extractColorStops } from "@/lib/contrast";
import { languageLabel, missingTranslations } from "./i18n";
import { canvasById, layoutById, resolveFill, type Fill, type ScreenshotState, type TextLayer } from "./config";

export interface StoreCheck {
  level: "error" | "warn";
  text: string;
}

export function fillCss(fill: Fill): string {
  // Without the spotlight: its white stops are see-through, so they'd read as a white background.
  const r = resolveFill({ ...fill, spotlight: undefined });
  return [r.backgroundColor, r.backgroundImage].filter(Boolean).join(" ");
}

/** The background stop a text colour contrasts WORST against, + that ratio — null if unreadable css. */
export function worstContrast(color: string, bgCss: string): { ratio: number; stop: string } | null {
  const stops = extractColorStops(bgCss);
  if (!stops.length) return null;
  let out = { ratio: Infinity, stop: stops[0] };
  for (const s of stops) {
    const r = contrastRatio(color, s);
    if (r < out.ratio) out = { ratio: r, stop: s };
  }
  return out;
}

/** Google Play needs at least two phone screenshots to publish a listing. */
export const PLAY_MIN_SHOTS = 2;
/** Under this (design px on a 1080-wide canvas) a headline is hard to read in a store thumbnail. */
export const MIN_TEXT_PX = 44;
/** A headline longer than this rarely reads at thumbnail size. */
export const MAX_HEADLINE_CHARS = 60;

/**
 * Roughly where the words sit across the canvas, in %. The box is `widthPct` wide, but a short
 * line only fills part of it, so estimate the longest line (~0.55em a character) and place it by
 * the alignment: a short headline in a box that overhangs the edge is not itself off the edge.
 */
export function textSpan(t: Pick<TextLayer, "text" | "sizePx" | "xPct" | "widthPct" | "align">): [number, number] {
  const longest = Math.max(0, ...t.text.split("\n").map((l) => l.trim().length));
  const w = Math.min(t.widthPct, ((longest * t.sizePx * 0.55) / 1080) * 100);
  const boxLeft = t.xPct - t.widthPct / 2;
  const boxRight = t.xPct + t.widthPct / 2;
  if (t.align === "left") return [boxLeft, boxLeft + w];
  if (t.align === "right") return [boxRight - w, boxRight];
  return [t.xPct - w / 2, t.xPct + w / 2];
}

export function storeChecks(state: ScreenshotState): StoreCheck[] {
  const out: StoreCheck[] = [];
  const n = state.scenes.length;
  const targets = state.targets.map(canvasById);

  for (const c of targets) {
    if (n > c.maxShots) out.push({ level: "error", text: `${c.label}: ${n} screenshots, over the store's maximum of ${c.maxShots}.` });
    if (c.store === "play" && c.framed && n < PLAY_MIN_SHOTS) out.push({ level: "error", text: `${c.label}: Google Play needs at least ${PLAY_MIN_SHOTS} phone screenshots.` });
  }
  if (targets.some((c) => c.store === "play" && c.framed) && !targets.some((c) => c.store === "play" && !c.framed)) {
    out.push({ level: "warn", text: "Google Play listings also need a 1024×500 feature graphic. Add it under Store targets." });
  }

  const framedTargets = targets.filter((c) => c.framed);
  const layout = layoutById(state.layout);
  const needsScreen = framedTargets.length > 0 && (layout.hasDevice || layout.fullBleed);
  state.scenes.forEach((sc, i) => {
    const label = `Scene ${i + 1}`;
    if (needsScreen && !sc.screenImage) out.push({ level: "warn", text: `${label} has no app screenshot.` });
    const bg = fillCss((sc.bgOverride ?? state.background).fill);
    for (const t of sc.texts) {
      const copy = t.text.trim();
      if (!copy) continue;
      if (copy.replace(/\s+/g, " ").length > MAX_HEADLINE_CHARS) out.push({ level: "warn", text: `${label}: "${copy.slice(0, 24)}…" is long for a store thumbnail; keep it to a short line or two.` });
      if (t.sizePx < MIN_TEXT_PX) out.push({ level: "warn", text: `${label}: text at ${t.sizePx}px will be hard to read in the store.` });
      const [left, right] = textSpan(t);
      if (left < -1 || right > 101 || t.yPct < 0 || t.yPct > 98) out.push({ level: "warn", text: `${label}: "${copy.slice(0, 24)}" runs off the edge.` });
      const c = worstContrast(t.color, bg);
      if (c && c.ratio < AA_LARGE) out.push({ level: "warn", text: `${label}: "${copy.slice(0, 24)}" is hard to read on its background (${c.ratio.toFixed(1)}:1).` });
    }
  });

  for (const lang of state.languages ?? []) {
    const missing = missingTranslations(state, lang);
    if (missing.length) out.push({ level: "warn", text: `${languageLabel(lang)}: ${missing.join(", ")} still ${missing.length === 1 ? "shows" : "show"} the default headline.` });
  }
  return out;
}
