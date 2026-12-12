"use client";

// Studio Canvas — editor state: the document, the current selection + inline-edit target, and an
// undo/redo history. History is snapshot-based (whole-doc), which is simple and correct; the cost is
// bounded by capping depth and by coalescing: a drag/resize gesture snapshots ONCE at begin() and
// then mutates live with no further history, and rapid inspector edits of the same control collapse
// into one entry via a coalesce key. All state is client-side and autosaved to localStorage.

import { useCallback, useEffect, useRef, useState } from "react";
import type { CanvasDoc, Layer, TextLayer } from "./model";
import { CANVAS_SIZES, STORAGE_KEY_CANVAS, buildDoc, reskinDoc, sizeById } from "./model";
import { adaptDoc } from "./resize";
import { cloneLayers } from "./selection";
import type { StudioBrand } from "../brand";
import type { Fill } from "../screenshots/config";

const MAX_HISTORY = 60;
const COALESCE_MS = 600;

interface Persisted {
  doc: CanvasDoc;
}

function loadPersistedDoc(fallback: CanvasDoc): CanvasDoc {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_CANVAS);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<Persisted>;
    const doc = parsed.doc;
    if (!doc || !Array.isArray(doc.layers) || !doc.sizeId) return fallback;
    if (!CANVAS_SIZES.some((s) => s.id === doc.sizeId)) return fallback;
    return doc;
  } catch {
    return fallback;
  }
}

export interface CanvasApi {
  doc: CanvasDoc;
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

  beginGesture: () => void;
  undo: () => void;
  redo: () => void;
}

export function useCanvas(initial: CanvasDoc, brand: Parameters<typeof buildDoc>[2]): CanvasApi {
  const [doc, setDocState] = useState<CanvasDoc>(initial);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const past = useRef<CanvasDoc[]>([]);
  const future = useRef<CanvasDoc[]>([]);
  const [histVersion, setHistVersion] = useState(0); // force re-render of can-undo/redo
  const coalesce = useRef<{ key: string; at: number } | null>(null);

  useEffect(() => {
    setDocState(loadPersistedDoc(initial));
    setHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY_CANVAS, JSON.stringify({ doc } satisfies Persisted));
    } catch {
      /* ignore */
    }
  }, [doc, hydrated]);

  const pushHistory = useCallback((snapshot: CanvasDoc) => {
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
        if (!coalesced) pushHistory(doc);
        coalesce.current = key ? { key, at: now } : null;
      }
      setDocState(next);
    },
    [doc, pushHistory],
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
    (id: string) => {
      if (id !== doc.sizeId) setDoc(adaptDoc(doc, id));
    },
    [doc, setDoc],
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
      const next = reskinDoc(doc, from, to);
      if (next !== doc) setDoc(next);
    },
    [doc, setDoc],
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

  const beginGesture = useCallback(() => {
    pushHistory(doc);
    coalesce.current = null;
  }, [doc, pushHistory]);

  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (!prev) return;
    future.current.push(doc);
    coalesce.current = null;
    setDocState(prev);
    setHistVersion((v) => v + 1);
  }, [doc]);
  const redo = useCallback(() => {
    const next = future.current.pop();
    if (!next) return;
    past.current.push(doc);
    coalesce.current = null;
    setDocState(next);
    setHistVersion((v) => v + 1);
  }, [doc]);

  // a selected id whose layer has gone (undo, a template load) is simply not selected
  const selection = doc.layers.filter((l) => selectedIds.includes(l.id));
  const selected = selection.length === 1 ? selection[0] : null;
  const selectedId = selected?.id ?? null;

  // histVersion is referenced so can-undo/redo recompute; eslint sees the read below.
  void histVersion;
  return {
    doc,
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
    beginGesture,
    undo,
    redo,
  };
}
