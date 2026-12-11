"use client";

// Studio Canvas — saved templates, stored per client in localStorage. "Save templates per client"
// (Dan): a saved template is just a frozen CanvasDoc under a name, filed by the selected client's
// slug (Gitwork default goes under a reserved key). Client-side only, like the rest of Studio —
// per-browser, bounded by the ~5MB localStorage budget (writes fail softly on quota).

import { useCallback, useEffect, useState } from "react";
import type { CanvasDoc } from "./model";

export interface SavedTemplate {
  id: string;
  name: string;
  createdAt: number;
  doc: CanvasDoc;
}

const KEY = "gitwork.studio.canvas.templates.v1";
const GITWORK_KEY = "__gitwork__";

type Store = Record<string, SavedTemplate[]>; // clientKey → templates (newest first)

export function clientKeyOf(slug: string | null): string {
  return slug ?? GITWORK_KEY;
}

function readStore(): Store {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Store) : {};
  } catch {
    return {};
  }
}

function writeStore(store: Store): boolean {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(store));
    return true;
  } catch {
    return false; // quota exceeded or storage unavailable
  }
}

export interface SavedTemplatesApi {
  items: SavedTemplate[];
  /** Returns false if the save couldn't be persisted (e.g. localStorage quota). */
  save: (name: string, doc: CanvasDoc) => boolean;
  remove: (id: string) => void;
  rename: (id: string, name: string) => void;
}

export function useSavedTemplates(clientKey: string): SavedTemplatesApi {
  const [items, setItems] = useState<SavedTemplate[]>([]);

  useEffect(() => {
    setItems(readStore()[clientKey] ?? []);
  }, [clientKey]);

  const persist = useCallback(
    (next: SavedTemplate[]): boolean => {
      const store = readStore();
      store[clientKey] = next;
      const ok = writeStore(store);
      if (ok) setItems(next);
      return ok;
    },
    [clientKey],
  );

  const save = useCallback(
    (name: string, doc: CanvasDoc): boolean => {
      const tpl: SavedTemplate = {
        id: `tpl-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e5)}`,
        name: name.trim() || "Untitled template",
        createdAt: Date.now(),
        doc,
      };
      return persist([tpl, ...items]);
    },
    [items, persist],
  );

  const remove = useCallback((id: string) => persist(items.filter((t) => t.id !== id)), [items, persist]);
  const rename = useCallback(
    (id: string, name: string) => persist(items.map((t) => (t.id === id ? { ...t, name: name.trim() || t.name } : t))),
    [items, persist],
  );

  return { items, save, remove, rename };
}
