"use client";

// Studio Canvas — editor state: the document, the current selection + inline-edit target, and an
// undo/redo history. History is snapshot-based (whole-doc), which is simple and correct; the cost is
// bounded by capping depth and by coalescing: a drag/resize gesture snapshots ONCE at begin() and
// then mutates live with no further history, and rapid inspector edits of the same control collapse
// into one entry via a coalesce key. All state is client-side and autosaved to localStorage.

import { useCallback, useEffect, useRef, useState } from "react";
import type { CanvasDoc, Layer, TextLayer } from "./model";
import { buildDoc } from "./build";
import { CANVAS_SIZES, STORAGE_KEY_CANVAS, newLayerId, reskinDoc, sizeById } from "./model";
import { adaptDoc } from "./resize";
import { cloneLayers } from "./selection";
import { restack } from "./tools";
import type { StudioBrand } from "../brand";
import type { Fill } from "../screenshots/config";

const MAX_HISTORY = 60;
const COALESCE_MS = 600;

/** The slides of a carousel (one slide for a single post) and which one is open (§295). */
export interface Deck {
  slides: CanvasDoc[];
  index: number;
}

// Saved as { slides, index }; designs saved before carousels were { doc }, and still load.
interface Persisted {
  doc?: CanvasDoc;
  slides?: CanvasDoc[];
  index?: number;
}

const isDoc = (d: unknown): d is CanvasDoc =>
  !!d && typeof d === "object" && Array.isArray((d as CanvasDoc).layers) && CANVAS_SIZES.some((s) => s.id === (d as CanvasDoc).sizeId);

export function readPersistedDeck(raw: string | null, fallback: CanvasDoc): Deck {
  try {
    if (!raw) return { slides: [fallback], index: 0 };
    const parsed = JSON.parse(raw) as Persisted;
    const slides = Array.isArray(parsed.slides) ? parsed.slides.filter(isDoc) : isDoc(parsed.doc) ? [parsed.doc] : [];
    if (!slides.length) return { slides: [fallback], index: 0 };
    // every slide of a carousel shares the first one's size
    const sized = slides.map((d) => (d.sizeId === slides[0].sizeId ? d : { ...d, sizeId: slides[0].sizeId }));
    const index = Number.isInteger(parsed.index) ? Math.min(Math.max(0, parsed.index as number), sized.length - 1) : 0;
    return { slides: sized, index };
  } catch {
    return { slides: [fallback], index: 0 };
  }
}

function loadPersistedDeck(fallback: CanvasDoc): Deck {
  if (typeof window === "undefined") return { slides: [fallback], index: 0 };
  try {
    return readPersistedDeck(window.localStorage.getItem(STORAGE_KEY_CANVAS), fallback);
  } catch {
    return { slides: [fallback], index: 0 };
  }
}

/** A slide's copy, with fresh layer ids so the two never share a selection. */
function copySlide(d: CanvasDoc): CanvasDoc {
  return { ...d, layers: d.layers.map((l) => ({ ...l, id: newLayerId(l.type) }) as Layer) };
}

export interface CanvasApi {
  /** The open slide. */
  doc: CanvasDoc;
  slides: CanvasDoc[];
  slideIndex: number;
  goToSlide: (i: number) => void;
  /** A new slide after the open one, with its background and no layers. */
  addSlide: () => void;
  duplicateSlide: (i: number) => void;
  removeSlide: (i: number) => void;
  moveSlide: (i: number, dir: -1 | 1) => void;
  /** Every selected layer's id, in the order they were picked. */
  selectedIds: string[];
  /** The selected layers, in paint order. */
  selection: Layer[];
  /** The one selected layer's id, or null when none or several are selected. */
  selectedId: string | null;
  selected: Layer | null;
  editingId: string | null;
  hydrated: boolean;
  canUndo: boolean;
  canRedo: boolean;

  select: (id: string | null) => void;
  /** Shift-click: add a layer to the selection, or take it out. */
  toggleSelect: (id: string) => void;
  selectMany: (ids: string[]) => void;
  setEditing: (id: string | null) => void;

  setSizeId: (id: string) => void;
  setBackground: (fill: Fill) => void;
  loadTemplate: (templateId: string) => void;
  loadDoc: (doc: CanvasDoc) => void;
  alignAllText: (align: TextLayer["align"]) => void;
  reskin: (from: StudioBrand, to: StudioBrand) => void;

  addLayer: (layer: Layer, opts?: { select?: boolean }) => void;
  update: (id: string, patch: Partial<Layer>, opts?: { history?: boolean; coalesce?: string }) => void;
  /** Patch several layers as one step (one undo). */
  updateMany: (patches: Record<string, Partial<Layer>>, opts?: { history?: boolean; coalesce?: string }) => void;
  remove: (id: string) => void;
  removeMany: (ids: string[]) => void;
  duplicate: (id: string) => void;
  /** Copies of these layers, a little down and right, selected. */
  duplicateMany: (ids: string[]) => void;
  /** Add layers from the clipboard (already given fresh ids), selected. */
  pasteLayers: (layers: Layer[]) => void;
  reorder: (id: string, dir: -1 | 1) => void;
  toFront: (id: string) => void;
  toBack: (id: string) => void;
  /** Move the selection one step, or all the way, through the stack, as one step (§333). */
  restackMany: (ids: string[], dir: "forward" | "back" | "front" | "bottom") => void;

  beginGesture: () => void;
  undo: () => void;
  redo: () => void;
}

export function useCanvas(initial: CanvasDoc, brand: Parameters<typeof buildDoc>[2]): CanvasApi {
  const [deck, setDeck] = useState<Deck>({ slides: [initial], index: 0 });
  const doc = deck.slides[deck.index] ?? deck.slides[0];
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const past = useRef<Deck[]>([]);
  const future = useRef<Deck[]>([]);
  const [histVersion, setHistVersion] = useState(0); // force re-render of can-undo/redo
  const coalesce = useRef<{ key: string; at: number } | null>(null);

  useEffect(() => {
    setDeck(loadPersistedDeck(initial));
    setHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY_CANVAS, JSON.stringify({ slides: deck.slides, index: deck.index } satisfies Persisted));
    } catch {
      /* storage full or blocked: the design stays on screen, it just isn't kept for next time */
    }
  }, [deck, hydrated]);

  const pushHistory = useCallback((snapshot: Deck) => {
    past.current.push(snapshot);
    if (past.current.length > MAX_HISTORY) past.current.shift();
    future.current = [];
    setHistVersion((v) => v + 1);
  }, []);

  // Mutate the doc, snapshotting history unless told not to (live gesture) or coalesced.
  const setDoc = useCallback(
    (next: CanvasDoc, opts?: { history?: boolean; coalesce?: string }) => {
      const history = opts?.history ?? true;
      if (history) {
        const now = Date.now();
        const key = opts?.coalesce;
        const coalesced = key && coalesce.current && coalesce.current.key === key && now - coalesce.current.at < COALESCE_MS;
        if (!coalesced) pushHistory(deck);
        coalesce.current = key ? { key, at: now } : null;
      }
      setDeck({ ...deck, slides: deck.slides.map((s, i) => (i === deck.index ? next : s)) });
    },
    [deck, pushHistory],
  );

  // Change the whole deck (sizes, slides) as one undoable step.
  const setDeckH = useCallback(
    (next: Deck) => {
      pushHistory(deck);
      coalesce.current = null;
      setDeck(next);
    },
    [deck, pushHistory],
  );
  const clearSelection = useCallback(() => {
    setSelectedIds([]);
    setEditingId(null);
  }, []);
  const goToSlide = useCallback(
    (i: number) => {
      if (i === deck.index || i < 0 || i >= deck.slides.length) return;
      setDeck({ ...deck, index: i });
      clearSelection();
    },
    [deck, clearSelection],
  );
  const addSlide = useCallback(() => {
    const blank: CanvasDoc = { sizeId: doc.sizeId, background: doc.background, layers: [] };
    const slides = [...deck.slides];
    slides.splice(deck.index + 1, 0, blank);
    setDeckH({ slides, index: deck.index + 1 });
    clearSelection();
  }, [deck, doc, setDeckH, clearSelection]);
  const duplicateSlide = useCallback(
    (i: number) => {
      const src = deck.slides[i];
      if (!src) return;
      const slides = [...deck.slides];
      slides.splice(i + 1, 0, copySlide(src));
      setDeckH({ slides, index: i + 1 });
      clearSelection();
    },
    [deck, setDeckH, clearSelection],
  );
  const removeSlide = useCallback(
    (i: number) => {
      if (deck.slides.length < 2 || !deck.slides[i]) return;
      const slides = deck.slides.filter((_, j) => j !== i);
      const index = deck.index > i || deck.index === slides.length ? deck.index - 1 : deck.index;
      setDeckH({ slides, index: Math.max(0, index) });
      clearSelection();
    },
    [deck, setDeckH, clearSelection],
  );
  const moveSlide = useCallback(
    (i: number, dir: -1 | 1) => {
      const j = i + dir;
      if (!deck.slides[i] || j < 0 || j >= deck.slides.length) return;
      const slides = [...deck.slides];
      [slides[i], slides[j]] = [slides[j], slides[i]];
      // the open slide follows itself
      const index = deck.index === i ? j : deck.index === j ? i : deck.index;
      setDeckH({ slides, index });
    },
    [deck, setDeckH],
  );

  const select = useCallback((id: string | null) => {
    setSelectedIds(id ? [id] : []);
    setEditingId((e) => (e && e !== id ? null : e));
  }, []);
  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
    setEditingId(null);
  }, []);
  const selectMany = useCallback((ids: string[]) => {
    setSelectedIds([...new Set(ids)]);
    setEditingId(null);
  }, []);

  const setSizeId = useCallback(
    // a new size re-lays the design to fit it (one undo puts it back)
    // every slide of a carousel shares one size, so they all re-lay together
    (id: string) => {
      if (id !== doc.sizeId) setDeckH({ ...deck, slides: deck.slides.map((s) => adaptDoc(s, id)) });
    },
    [deck, doc.sizeId, setDeckH],
  );
  const setBackground = useCallback(
    (fill: Fill) => setDoc({ ...doc, background: fill }, { coalesce: "bg" }),
    [doc, setDoc],
  );
  const loadTemplate = useCallback(
    (templateId: string) => {
      const next = buildDoc(templateId, doc.sizeId || sizeById("").id, brand);
      setDoc(next);
      setSelectedIds([]);
      setEditingId(null);
    },
    [doc.sizeId, brand, setDoc],
  );
  const loadDoc = useCallback(
    (next: CanvasDoc) => {
      // keep the current artboard size — a saved template carries its own, but the user's chosen
      // canvas size should win so the template drops onto the size they're working at, re-laid to fit.
      setDoc(adaptDoc(next, doc.sizeId || next.sizeId));
      setSelectedIds([]);
      setEditingId(null);
    },
    [doc.sizeId, setDoc],
  );
  const alignAllText = useCallback(
    (align: TextLayer["align"]) => {
      // Unify every text layer's alignment in one step (so one undo reverts the lot). No-op — and no
      // history entry — when nothing would change.
      if (!doc.layers.some((l) => l.type === "text" && l.align !== align)) return;
      setDoc({ ...doc, layers: doc.layers.map((l) => (l.type === "text" ? { ...l, align } : l)) });
    },
    [doc, setDoc],
  );
  const reskin = useCallback(
    (from: StudioBrand, to: StudioBrand) => {
      const slides = deck.slides.map((s) => reskinDoc(s, from, to));
      if (slides.some((s, i) => s !== deck.slides[i])) setDeckH({ ...deck, slides });
    },
    [deck, setDeckH],
  );

  const addLayer = useCallback(
    (layer: Layer, opts?: { select?: boolean }) => {
      setDoc({ ...doc, layers: [...doc.layers, layer] });
      if (opts?.select ?? true) {
        setSelectedIds([layer.id]);
        setEditingId(null);
      }
    },
    [doc, setDoc],
  );

  const update = useCallback(
    (id: string, patch: Partial<Layer>, opts?: { history?: boolean; coalesce?: string }) => {
      setDoc(
        { ...doc, layers: doc.layers.map((l) => (l.id === id ? ({ ...l, ...patch } as Layer) : l)) },
        opts,
      );
    },
    [doc, setDoc],
  );

  const updateMany = useCallback(
    (patches: Record<string, Partial<Layer>>, opts?: { history?: boolean; coalesce?: string }) => {
      if (!Object.keys(patches).length) return;
      setDoc({ ...doc, layers: doc.layers.map((l) => (patches[l.id] ? ({ ...l, ...patches[l.id] } as Layer) : l)) }, opts);
    },
    [doc, setDoc],
  );

  const removeMany = useCallback(
    (ids: string[]) => {
      if (!ids.length) return;
      setDoc({ ...doc, layers: doc.layers.filter((l) => !ids.includes(l.id)) });
      setSelectedIds((cur) => cur.filter((x) => !ids.includes(x)));
      setEditingId((e) => (e && ids.includes(e) ? null : e));
    },
    [doc, setDoc],
  );
  const remove = useCallback((id: string) => removeMany([id]), [removeMany]);

  const pasteLayers = useCallback(
    (layers: Layer[]) => {
      if (!layers.length) return;
      setDoc({ ...doc, layers: [...doc.layers, ...layers] });
      setSelectedIds(layers.map((l) => l.id));
      setEditingId(null);
    },
    [doc, setDoc],
  );
  const duplicateMany = useCallback(
    // copies keep their paint order and land on top, in the order they sat in the doc
    (ids: string[]) => pasteLayers(cloneLayers(doc.layers.filter((l) => ids.includes(l.id)), 24)),
    [doc.layers, pasteLayers],
  );
  const duplicate = useCallback((id: string) => duplicateMany([id]), [duplicateMany]);

  const reorder = useCallback(
    (id: string, dir: -1 | 1) => {
      const i = doc.layers.findIndex((l) => l.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= doc.layers.length) return;
      const layers = [...doc.layers];
      [layers[i], layers[j]] = [layers[j], layers[i]];
      setDoc({ ...doc, layers });
    },
    [doc, setDoc],
  );
  const toFront = useCallback(
    (id: string) => {
      const l = doc.layers.find((x) => x.id === id);
      if (!l) return;
      setDoc({ ...doc, layers: [...doc.layers.filter((x) => x.id !== id), l] });
    },
    [doc, setDoc],
  );
  const toBack = useCallback(
    (id: string) => {
      const l = doc.layers.find((x) => x.id === id);
      if (!l) return;
      setDoc({ ...doc, layers: [l, ...doc.layers.filter((x) => x.id !== id)] });
    },
    [doc, setDoc],
  );

  const restackMany = useCallback(
    (ids: string[], dir: "forward" | "back" | "front" | "bottom") => {
      const layers = restack(doc.layers, ids, dir);
      if (layers.every((l, i) => l === doc.layers[i])) return;
      setDoc({ ...doc, layers });
    },
    [doc, setDoc],
  );

  const beginGesture = useCallback(() => {
    pushHistory(deck);
    coalesce.current = null;
  }, [deck, pushHistory]);

  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (!prev) return;
    future.current.push(deck);
    coalesce.current = null;
    setDeck(prev);
    setHistVersion((v) => v + 1);
  }, [deck]);
  const redo = useCallback(() => {
    const next = future.current.pop();
    if (!next) return;
    past.current.push(deck);
    coalesce.current = null;
    setDeck(next);
    setHistVersion((v) => v + 1);
  }, [deck]);

  // a selected id whose layer has gone (undo, a template load) is simply not selected
  const selection = doc.layers.filter((l) => selectedIds.includes(l.id));
  const selected = selection.length === 1 ? selection[0] : null;
  const selectedId = selected?.id ?? null;

  // histVersion is referenced so can-undo/redo recompute; eslint sees the read below.
  void histVersion;
  return {
    doc,
    slides: deck.slides,
    slideIndex: deck.index,
    goToSlide,
    addSlide,
    duplicateSlide,
    removeSlide,
    moveSlide,
    selectedIds: selection.map((l) => l.id),
    selection,
    selectedId,
    selected,
    editingId,
    hydrated,
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
    select,
    toggleSelect,
    selectMany,
    setEditing: setEditingId,
    setSizeId,
    setBackground,
    loadTemplate,
    loadDoc,
    alignAllText,
    reskin,
    addLayer,
    update,
    updateMany,
    remove,
    removeMany,
    duplicate,
    duplicateMany,
    pasteLayers,
    reorder,
    toFront,
    toBack,
    restackMany,
    beginGesture,
    undo,
    redo,
  };
}
