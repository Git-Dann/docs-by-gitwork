"use client";

// Studio Canvas — editor state: the document, the current selection + inline-edit target, and an
// undo/redo history. History is snapshot-based (whole-doc), which is simple and correct; the cost is
// bounded by capping depth and by coalescing: a drag/resize gesture snapshots ONCE at begin() and
// then mutates live with no further history, and rapid inspector edits of the same control collapse
// into one entry via a coalesce key. All state is client-side and autosaved to localStorage.

import { useCallback, useEffect, useRef, useState } from "react";
import type { CanvasDoc, Layer, TextLayer } from "./model";
import { CANVAS_SIZES, STORAGE_KEY_CANVAS, buildDoc, reskinDoc, sizeById } from "./model";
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
  selectedId: string | null;
  selected: Layer | null;
  editingId: string | null;
  hydrated: boolean;
  canUndo: boolean;
  canRedo: boolean;

  select: (id: string | null) => void;
  setEditing: (id: string | null) => void;

  setSizeId: (id: string) => void;
  setBackground: (fill: Fill) => void;
  loadTemplate: (templateId: string) => void;
  loadDoc: (doc: CanvasDoc) => void;
  alignAllText: (align: TextLayer["align"]) => void;
  reskin: (from: StudioBrand, to: StudioBrand) => void;

  addLayer: (layer: Layer, opts?: { select?: boolean }) => void;
  update: (id: string, patch: Partial<Layer>, opts?: { history?: boolean; coalesce?: string }) => void;
  remove: (id: string) => void;
  duplicate: (id: string) => void;
  reorder: (id: string, dir: -1 | 1) => void;
  toFront: (id: string) => void;
  toBack: (id: string) => void;

  beginGesture: () => void;
  undo: () => void;
  redo: () => void;
}

export function useCanvas(initial: CanvasDoc, brand: Parameters<typeof buildDoc>[2]): CanvasApi {
  const [doc, setDocState] = useState<CanvasDoc>(initial);
  const [selectedId, setSelectedId] = useState<string | null>(null);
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
    setSelectedId(id);
    setEditingId((e) => (e && e !== id ? null : e));
  }, []);

  const setSizeId = useCallback(
    (id: string) => setDoc({ ...doc, sizeId: id }),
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
      setSelectedId(null);
      setEditingId(null);
    },
    [doc.sizeId, brand, setDoc],
  );
  const loadDoc = useCallback(
    (next: CanvasDoc) => {
      // keep the current artboard size — a saved template carries its own, but the user's chosen
      // canvas size should win so the template drops onto the size they're working at.
      setDoc({ ...next, sizeId: doc.sizeId || next.sizeId });
      setSelectedId(null);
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
        setSelectedId(layer.id);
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

  const remove = useCallback(
    (id: string) => {
      setDoc({ ...doc, layers: doc.layers.filter((l) => l.id !== id) });
      setSelectedId((s) => (s === id ? null : s));
      setEditingId((e) => (e === id ? null : e));
    },
    [doc, setDoc],
  );

  const duplicate = useCallback(
    (id: string) => {
      const src = doc.layers.find((l) => l.id === id);
      if (!src) return;
      const copy = { ...src, id: `${src.type}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e5)}`, x: src.x + 24, y: src.y + 24 } as Layer;
      setDoc({ ...doc, layers: [...doc.layers, copy] });
      setSelectedId(copy.id);
    },
    [doc, setDoc],
  );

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

  const selected = doc.layers.find((l) => l.id === selectedId) ?? null;

  // histVersion is referenced so can-undo/redo recompute; eslint sees the read below.
  void histVersion;
  return {
    doc,
    selectedId,
    selected,
    editingId,
    hydrated,
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
    select,
    setEditing: setEditingId,
    setSizeId,
    setBackground,
    loadTemplate,
    loadDoc,
    alignAllText,
    reskin,
    addLayer,
    update,
    remove,
    duplicate,
    reorder,
    toFront,
    toBack,
    beginGesture,
    undo,
    redo,
  };
}
