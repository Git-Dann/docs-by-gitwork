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

export interface DraftStore {
  get: () => SocialDraft[];
  set: (change: (d: SocialDraft[]) => SocialDraft[]) => void;
  subscribe: (heard: () => void) => () => void;
  /** Write now, rather than in a moment. */
  flush: () => void;
  /** Another tab changed them. A change of this tab's still to be written wins. */
  reload: () => void;
  /** The browser wouldn't keep the last change. */
  lost: () => boolean;
}

const stores = new Map<string, DraftStore>();

/**
 * One list per planner, outside the page (§451): a post that finishes being written, or an Undo
 * pressed, after someone has moved to another planner still lands in the right one.
 */
export function draftStore(key: string): DraftStore {
  const had = stores.get(key);
  if (had) return had;
  let drafts = readDrafts(key);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let failed = false;
  const heard = new Set<() => void>();
  const tell = () => heard.forEach((f) => f());
  const flush = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
    const now = !writeDrafts(key, drafts);
    if (now === failed) return;
    failed = now;
    tell();
  };
  const store: DraftStore = {
    get: () => drafts,
    set: (change) => {
      drafts = change(drafts);
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(flush, 250);
      tell();
    },
    subscribe: (f) => {
      heard.add(f);
      return () => heard.delete(f);
    },
    flush,
    reload: () => {
      if (timer !== null) return;
      drafts = readDrafts(key);
      tell();
    },
    lost: () => failed,
  };
  stores.set(key, store);
  return store;
}
