/**
 * Unsaved Social planner drafts (§444), kept in the browser so nothing reaches the database until
 * someone presses Save. Only words: an image is redrawn from them.
 */

import type { SocialPostFields } from "@/types/social";
import { isSceneKind } from "./scenes";

export interface SocialDraft extends SocialPostFields {
  /** Only ever used on this device. */
  key: string;
}

export const MAX_DRAFTS = 30;

/** Read what was stored, dropping anything a later version can't use. */
export function parseDrafts(raw: string | null): SocialDraft[] {
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.filter(
      (d): d is SocialDraft =>
        !!d &&
        typeof d.key === "string" &&
        typeof d.text === "string" &&
        typeof d.comment === "string" &&
        Array.isArray(d.slides) &&
        d.slides.length > 0 &&
        d.slides.every((s: { kind?: unknown; head?: unknown; items?: unknown }) => isSceneKind(s?.kind) && typeof s.head === "string" && Array.isArray(s.items)),
    );
  } catch {
    return [];
  }
}

export function readDrafts(key: string): SocialDraft[] {
  try {
    return parseDrafts(localStorage.getItem(key));
  } catch {
    return [];
  }
}

/** False when the browser wouldn't keep them (full, or storage switched off). */
export function writeDrafts(key: string, drafts: SocialDraft[]): boolean {
  try {
    if (drafts.length) localStorage.setItem(key, JSON.stringify(drafts));
    else localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
