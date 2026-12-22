"use client";

// Studio Canvas — the interactive artboard. Renders the artboard at true design size inside a CSS
// `scale()` wrapper so what you see equals what exports (the wrapped node is the export ref). Each
// layer is one positioned frame that is BOTH the pointer target and the exported element. Selection,
// drag, rotation-aware resize, rotate and inline text editing are driven by window pointer listeners
// (robust across the scaled transform); all transform maths lives in geometry.ts. Snap guides show
// while dragging. The overlay (border + handles) is drawn in display space so handles stay crisp.
// Several layers can be selected (Shift-click, or a marquee from empty space) and dragged as one;
// the view zooms (⌘=, ⌘−, ⌘0, ⌘-scroll, pinch) and pans (scroll, or Space-drag) (§293).

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ALL_HANDLES,
  CORNER_HANDLES,
  angleFromCentre,
  centreOf,
  clientToDesign,
  resizeBox,
  snapMove,
  type Box,
  type HandleId,
  type Point,
} from "./geometry";
import { MinusIcon, PlusIcon, Squares2X2Icon, ViewfinderCircleIcon } from "@heroicons/react/24/outline";
import { LayerVisual, layerFrameStyle, textStyle } from "./layer-view";
import { thirdsLines, visibleLayers } from "./tools";
import { layerBounds, marqueeHits, rectFromPoints, safeAreas, unionBox } from "./selection";
import { sizeById, type Layer, type TextLayer } from "./model";
import { resolveFill } from "../screenshots/config";
import type { CanvasApi } from "./use-canvas";

type Gesture =
  | { kind: "move"; ids: string[]; startPointer: Point; startBoxes: Record<string, Box>; startUnion: Box }
  | { kind: "resize"; id: string; handle: HandleId; startBox: Box; rotation: number; startFont: number; isText: boolean; isImage: boolean }
  | { kind: "rotate"; id: string; centre: Point; startRotation: number; startAngle: number }
  | { kind: "marquee"; start: Point; base: string[] }
  | { kind: "pan"; startClient: Point; startScroll: Point };

const boxOf = (l: Layer): Box => ({ x: l.x, y: l.y, w: l.w, h: l.h });

function snapAngle(deg: number): number {
  const nearest = Math.round(deg / 15) * 15;
  return Math.abs(deg - nearest) <= 4 ? nearest : Math.round(deg);
}

/** Zoom steps for the − / + buttons and ⌘= / ⌘−. "Fit" sits between them wherever it falls. */
const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 4;
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

export function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable === true);
}

/** True while a dialog is in front, or the key came from inside one. The canvas listens on the
 *  window, so without this a Delete, an arrow or ⌘Z pressed in an open Studio dialog (the shortcuts
 *  list, the template gallery) would quietly change the design hidden behind it. */
export function keyIsForDialog(t: EventTarget | null, doc: Document = document): boolean {
  const el = t as Element | null;
  if (el && typeof el.closest === "function" && el.closest('[role="dialog"], [role="alertdialog"]')) return true;
  return !!doc.querySelector('[aria-modal="true"]');
}

export function Stage({ api, exportRef }: { api: CanvasApi; exportRef: React.RefObject<HTMLDivElement | null> }) {
  const { doc, selected, selectedId, selection, editingId } = api;
  const size = sizeById(doc.sizeId);
  const wrapRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState({ w: 800, h: 600 });
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [guides, setGuides] = useState<{ v: number[]; h: number[] }>({ v: [], h: [] });
  const [marquee, setMarquee] = useState<Box | null>(null);
  // null = fit the artboard to the view; a number = a zoom the user chose
  const [zoom, setZoom] = useState<number | null>(null);
  const [showSafe, setShowSafe] = useState(false);
  const [showThirds, setShowThirds] = useState(false);
  const [spaceDown, setSpaceDown] = useState(false);
  const scaleRef = useRef(1);

  // Fit-to-view: never upscale past 1×.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAvail({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setAvail({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  // a new artboard size starts fitted again
  useEffect(() => setZoom(null), [size.id]);

  // fitted with room below for the zoom controls, so they never sit over the artboard
  const fit = Math.max(MIN_ZOOM, Math.min((avail.w - 48) / size.w, (avail.h - 112) / size.h, 1));
  const scale = zoom ?? fit;
  scaleRef.current = scale;

  // Zooming keeps the middle of the view where it was, rather than jumping to the top-left corner.
  const prevScale = useRef(scale);
  useLayoutEffect(() => {
    const el = wrapRef.current;
    const before = prevScale.current;
    prevScale.current = scale;
    if (!el || before === scale) return;
    const k = scale / before;
    el.scrollLeft = (el.scrollLeft + el.clientWidth / 2) * k - el.clientWidth / 2;
    el.scrollTop = (el.scrollTop + el.clientHeight / 2) * k - el.clientHeight / 2;
  }, [scale]);

  const zoomIn = useCallback(() => setZoom(clampZoom(ZOOM_STEPS.find((z) => z > scaleRef.current + 1e-3) ?? MAX_ZOOM)), []);
  const zoomOut = useCallback(() => setZoom(clampZoom([...ZOOM_STEPS].reverse().find((z) => z < scaleRef.current - 1e-3) ?? MIN_ZOOM)), []);

  // ⌘/Ctrl + scroll (and a trackpad pinch, which arrives as ctrl + wheel) zooms; a plain scroll pans.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      setZoom(clampZoom(scaleRef.current * Math.exp(-e.deltaY * 0.01)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // ⌘= / ⌘− / ⌘0 zoom; holding Space turns a drag into a pan.
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (isTyping(e.target) || keyIsForDialog(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        zoomIn();
      } else if (mod && e.key === "-") {
        e.preventDefault();
        zoomOut();
      } else if (mod && e.key === "0") {
        e.preventDefault();
        setZoom(null);
      } else if (e.key === " " && !e.repeat && (e.target as HTMLElement | null)?.tagName !== "BUTTON") {
        e.preventDefault();
        setSpaceDown(true);
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key === " ") setSpaceDown(false);
    };
    const onBlur = () => setSpaceDown(false);
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [zoomIn, zoomOut]);

  const pointerDesign = useCallback((e: PointerEvent | React.PointerEvent): Point => {
    const rect = stageRef.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
    return clientToDesign(e.clientX, e.clientY, { left: rect.left, top: rect.top }, scaleRef.current);
  }, []);

  // The undo snapshot for a move, resize or rotate is taken on the gesture's first real pointer
  // move, not on the press. Taken on the press, a plain click to select a layer pushed an undo step
  // that changed nothing and threw away the redo stack. Nothing has been written before that first
  // move, so the snapshot is still the state from before the drag.
  const pendingSnapshot = useRef<{ x: number; y: number } | null>(null);
  const armSnapshot = (e: React.PointerEvent) => {
    pendingSnapshot.current = { x: e.clientX, y: e.clientY };
  };

  // ── gesture lifecycle via window listeners ──
  useEffect(() => {
    if (!gesture) return;
    const onMove = (e: PointerEvent) => {
      if (gesture.kind === "move" || gesture.kind === "resize" || gesture.kind === "rotate") {
        const pending = pendingSnapshot.current;
        if (pending) {
          if (e.clientX === pending.x && e.clientY === pending.y) return; // not moved yet
          pendingSnapshot.current = null;
          api.beginGesture();
        }
      }
      if (gesture.kind === "pan") {
        const el = wrapRef.current;
        if (el) {
          el.scrollLeft = gesture.startScroll.x - (e.clientX - gesture.startClient.x);
          el.scrollTop = gesture.startScroll.y - (e.clientY - gesture.startClient.y);
        }
        return;
      }
      const p = pointerDesign(e);
      if (gesture.kind === "marquee") {
        const rect = rectFromPoints(gesture.start, p);
        setMarquee(rect);
        api.selectMany([...gesture.base, ...marqueeHits(doc.layers, rect)]);
      } else if (gesture.kind === "move") {
        // the whole selection moves as one box, and that box is what snaps
        const dx = p.x - gesture.startPointer.x;
        const dy = p.y - gesture.startPointer.y;
        const moved: Box = { ...gesture.startUnion, x: gesture.startUnion.x + dx, y: gesture.startUnion.y + dy };
        const others = doc.layers.filter((l) => !gesture.ids.includes(l.id)).map(boxOf);
        const snapped = e.shiftKey ? { box: moved, vLines: [], hLines: [] } : snapMove(moved, { w: size.w, h: size.h }, others, 10 / scaleRef.current);
        setGuides({ v: snapped.vLines, h: snapped.hLines });
        const ox = snapped.box.x - gesture.startUnion.x;
        const oy = snapped.box.y - gesture.startUnion.y;
        const patches: Record<string, Partial<Layer>> = {};
        for (const id of gesture.ids) {
          const b = gesture.startBoxes[id];
          patches[id] = { x: Math.round(b.x + ox), y: Math.round(b.y + oy) };
        }
        api.updateMany(patches, { history: false });
      } else if (gesture.kind === "resize") {
        const keepAspect = CORNER_HANDLES.includes(gesture.handle) && (gesture.isImage || gesture.isText) && !e.altKey;
        const nb = resizeBox(gesture.startBox, gesture.handle, p, gesture.rotation, { keepAspect, minSize: 16 });
        const patch: Partial<Layer> = { x: Math.round(nb.x), y: Math.round(nb.y), w: Math.round(nb.w), h: Math.round(nb.h) };
        if (gesture.isText && CORNER_HANDLES.includes(gesture.handle)) {
          (patch as Partial<TextLayer>).sizePx = Math.max(6, Math.round(gesture.startFont * (nb.w / gesture.startBox.w)));
        }
        api.update(gesture.id, patch, { history: false });
      } else {
        const raw = gesture.startRotation + (angleFromCentre(gesture.centre, p) - gesture.startAngle);
        api.update(gesture.id, { rotation: e.shiftKey ? Math.round(raw) : snapAngle(raw) }, { history: false });
      }
    };
    const onUp = () => {
      pendingSnapshot.current = null;
      setGesture(null);
      setGuides({ v: [], h: [] });
      setMarquee(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [gesture, api, doc.layers, size.w, size.h, pointerDesign]);

  const startPan = (e: React.PointerEvent) => {
    const el = wrapRef.current;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    setGesture({ kind: "pan", startClient: { x: e.clientX, y: e.clientY }, startScroll: { x: el.scrollLeft, y: el.scrollTop } });
  };

  const startMove = (e: React.PointerEvent, layer: Layer) => {
    if (editingId === layer.id || layer.locked || e.button !== 0) return; // a locked layer lets the press through, to start a marquee
    e.stopPropagation();
    if (e.shiftKey) {
      api.toggleSelect(layer.id);
      return;
    }
    // pressing a layer that is already part of a selection drags the whole selection
    const group = api.selectedIds.includes(layer.id) ? selection.filter((l) => !l.locked) : [layer];
    if (!api.selectedIds.includes(layer.id)) api.select(layer.id);
    const startBoxes: Record<string, Box> = {};
    for (const l of group) startBoxes[l.id] = boxOf(l);
    armSnapshot(e);
    setGesture({
      kind: "move",
      ids: group.map((l) => l.id),
      startPointer: pointerDesign(e),
      startBoxes,
      startUnion: unionBox(group.map(boxOf)) ?? boxOf(layer),
    });
  };
  // A press on the artboard's empty space, or the grey around it, starts a marquee. Without Shift it
  // clears the selection first, so a plain click there simply deselects.
  const startMarquee = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const el = wrapRef.current;
    // a press on the view's own scrollbar is not a click on the canvas
    if (el && e.target === el && (e.nativeEvent.offsetX >= el.clientWidth || e.nativeEvent.offsetY >= el.clientHeight)) return;
    const base = e.shiftKey ? api.selectedIds : [];
    if (!e.shiftKey) api.select(null);
    setGesture({ kind: "marquee", start: pointerDesign(e), base });
  };
  const startResize = (e: React.PointerEvent, handle: HandleId) => {
    if (!selected) return;
    e.stopPropagation();
    armSnapshot(e);
    setGesture({
      kind: "resize",
      id: selected.id,
      handle,
      startBox: boxOf(selected),
      rotation: selected.rotation,
      startFont: selected.type === "text" ? selected.sizePx : 0,
      isText: selected.type === "text",
      isImage: selected.type === "image",
    });
  };
  const startRotate = (e: React.PointerEvent) => {
    if (!selected) return;
    e.stopPropagation();
    armSnapshot(e);
    const c = centreOf(boxOf(selected));
    setGesture({ kind: "rotate", id: selected.id, centre: c, startRotation: selected.rotation, startAngle: angleFromCentre(c, pointerDesign(e)) });
  };

  const safe = showSafe ? safeAreas(size) : null;
  const thirds = showThirds ? thirdsLines(size) : null;
  const groupBox = selection.length > 1 ? unionBox(selection.map(layerBounds)) : null;

  return (
    <div className="relative h-full w-full">
      <div
        ref={wrapRef}
        onPointerDownCapture={(e) => {
          if (spaceDown) startPan(e);
        }}
        onPointerDown={startMarquee}
        className={"h-full w-full select-none overflow-auto bg-[var(--surface-canvas)] " + (spaceDown ? (gesture?.kind === "pan" ? "cursor-grabbing" : "cursor-grab") : "")}
      >
        <div className="flex min-h-full w-max min-w-full items-center justify-center p-6">
          <div
            ref={stageRef}
            className="relative shrink-0 rounded-[2px] shadow-[0_8px_40px_rgba(0,0,0,0.18)]"
            style={{ width: size.w * scale, height: size.h * scale }}
          >
            {/* scaled artboard = export node */}
            <div style={{ position: "absolute", top: 0, left: 0, width: size.w, height: size.h, transform: `scale(${scale})`, transformOrigin: "top left" }}>
              <div ref={exportRef} style={{ position: "relative", width: size.w, height: size.h, overflow: "hidden", ...resolveFill(doc.background) }}>
                {visibleLayers(doc.layers).map((layer) =>
                  editingId === layer.id && layer.type === "text" ? (
                    <InlineEditor key={layer.id} layer={layer} api={api} />
                  ) : (
                    <div
                      key={layer.id}
                      style={{ ...layerFrameStyle(layer), cursor: layer.locked || spaceDown ? undefined : "move" }}
                      onPointerDown={(e) => startMove(e, layer)}
                      onDoubleClick={(e) => {
                        if (layer.type === "text" && !layer.locked) {
                          e.stopPropagation();
                          api.select(layer.id);
                          api.setEditing(layer.id);
                        }
                      }}
                    >
                      <LayerVisual layer={layer} />
                    </div>
                  ),
                )}
              </div>
            </div>

            {/* Everything below is drawn over the artboard, outside the export node, so no download
                carries it: keep-clear areas, snap guides, the marquee and the selection. */}
            {safe
              ? safe.boxes.map((b, i) => (
                  <div
                    key={`safe${i}`}
                    data-safe-area
                    className="pointer-events-none absolute bg-[var(--danger-500)]/12"
                    style={{ left: b.x * scale, top: b.y * scale, width: b.w * scale, height: b.h * scale }}
                  />
                ))
              : null}

            {/* the rule of thirds (§332): a view aid like the safe area, never exported */}
            {thirds
              ? [
                  ...thirds.v.map((x) => <div key={`t-v${x}`} data-thirds className="pointer-events-none absolute top-0 bottom-0 w-px bg-[var(--brand-500)]/50" style={{ left: x * scale }} />),
                  ...thirds.h.map((y) => <div key={`t-h${y}`} data-thirds className="pointer-events-none absolute left-0 right-0 h-px bg-[var(--brand-500)]/50" style={{ top: y * scale }} />),
                ]
              : null}

            {/* snap guides: red, as in Figma. They run a little past the artboard so an edge guide stays visible. */}
            {guides.v.map((x) => (
              <div key={`v${x}`} data-snap-guide className="pointer-events-none absolute -top-3 -bottom-3 w-px bg-[var(--danger-500)]" style={{ left: x * scale }} />
            ))}
            {guides.h.map((y) => (
              <div key={`h${y}`} data-snap-guide className="pointer-events-none absolute -left-3 -right-3 h-px bg-[var(--danger-500)]" style={{ top: y * scale }} />
            ))}

            {marquee ? (
              <div
                className="pointer-events-none absolute border border-[var(--brand-500)] bg-[var(--brand-500)]/10"
                style={{ left: marquee.x * scale, top: marquee.y * scale, width: marquee.w * scale, height: marquee.h * scale }}
              />
            ) : null}

            {/* one layer: its frame and handles; several: each one outlined, and the box round them */}
            {selected && selectedId && editingId !== selectedId ? (
              <SelectionOverlay layer={selected} scale={scale} onResizeStart={startResize} onRotateStart={startRotate} />
            ) : null}
            {groupBox ? (
              <>
                {selection.map((l) => (
                  <div
                    key={`sel${l.id}`}
                    className="pointer-events-none absolute border border-[var(--brand-500)]/70"
                    style={{ left: l.x * scale, top: l.y * scale, width: l.w * scale, height: l.h * scale, transform: l.rotation ? `rotate(${l.rotation}deg)` : undefined }}
                  />
                ))}
                <div
                  className="pointer-events-none absolute border border-dashed border-[var(--brand-500)]"
                  style={{ left: groupBox.x * scale - 4, top: groupBox.y * scale - 4, width: groupBox.w * scale + 8, height: groupBox.h * scale + 8 }}
                />
              </>
            ) : null}
          </div>
        </div>
      </div>

      {/* zoom and the keep-clear toggle, pinned to the corner of the view rather than the artboard */}
      <div className="absolute bottom-3 right-3 flex items-center gap-0.5 rounded-[9px] border border-[var(--border-2)] bg-[var(--surface-1)] p-0.5 shadow-sm">
        <ViewBtn onClick={zoomOut} aria="Zoom out (⌘−)" disabled={scale <= MIN_ZOOM + 1e-3}>
          <MinusIcon className="h-3.5 w-3.5" />
        </ViewBtn>
        <button
          type="button"
          onClick={() => setZoom(null)}
          title="Fit to view (⌘0)"
          className="h-7 min-w-[52px] rounded-[6px] px-1.5 font-mono text-[11px] tabular-nums text-[var(--text-2)] transition hover:bg-[var(--surface-0)] hover:text-[var(--text-1)]"
        >
          {zoom === null ? "Fit" : `${Math.round(scale * 100)}%`}
        </button>
        <ViewBtn onClick={zoomIn} aria="Zoom in (⌘=)" disabled={scale >= MAX_ZOOM - 1e-3}>
          <PlusIcon className="h-3.5 w-3.5" />
        </ViewBtn>
        <span className="mx-0.5 h-4 w-px bg-[var(--border-2)]" />
        <ViewBtn onClick={() => setShowSafe((v) => !v)} aria={showSafe ? "Hide safe area" : `Show safe area: ${safeAreas(size).label.toLowerCase()}`} active={showSafe}>
          <ViewfinderCircleIcon className="h-3.5 w-3.5" />
        </ViewBtn>
        <ViewBtn onClick={() => setShowThirds((v) => !v)} aria={showThirds ? "Hide thirds grid" : "Show thirds grid"} active={showThirds}>
          <Squares2X2Icon className="h-3.5 w-3.5" />
        </ViewBtn>
      </div>
    </div>
  );
}

function ViewBtn({ onClick, aria, disabled, active, children }: { onClick: () => void; aria: string; disabled?: boolean; active?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={aria}
      aria-pressed={active}
      title={aria}
      className={
        "flex h-7 w-7 items-center justify-center rounded-[6px] transition disabled:opacity-35 " +
        (active ? "bg-[var(--surface-0)] text-[var(--danger-500)]" : "text-[var(--text-3)] enabled:hover:bg-[var(--surface-0)] enabled:hover:text-[var(--text-1)]")
      }
    >
      {children}
    </button>
  );
}

// ── Inline text editor ──
function InlineEditor({ layer, api }: { layer: TextLayer; api: CanvasApi }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) {
      el.focus();
      el.select();
    }
  }, []);
  return (
    <textarea
      ref={ref}
      value={layer.text}
      onChange={(e) => api.update(layer.id, { text: e.target.value }, { coalesce: `edit-${layer.id}` })}
      onBlur={() => api.setEditing(null)}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          ref.current?.blur();
        }
        e.stopPropagation();
      }}
      spellCheck={false}
      style={{
        ...layerFrameStyle(layer),
        ...textStyle(layer),
        margin: 0,
        padding: 0,
        border: "none",
        outline: "2px solid var(--brand-500)",
        background: "transparent",
        resize: "none",
        overflow: "hidden",
        caretColor: layer.color,
      }}
    />
  );
}

// ── Selection overlay ──
const HANDLE_POS: Record<HandleId, { left: string; top: string; cursor: string }> = {
  nw: { left: "0%", top: "0%", cursor: "nwse-resize" },
  n: { left: "50%", top: "0%", cursor: "ns-resize" },
  ne: { left: "100%", top: "0%", cursor: "nesw-resize" },
  e: { left: "100%", top: "50%", cursor: "ew-resize" },
  se: { left: "100%", top: "100%", cursor: "nwse-resize" },
  s: { left: "50%", top: "100%", cursor: "ns-resize" },
  sw: { left: "0%", top: "100%", cursor: "nesw-resize" },
  w: { left: "0%", top: "50%", cursor: "ew-resize" },
};

function SelectionOverlay({
  layer,
  scale,
  onResizeStart,
  onRotateStart,
}: {
  layer: Layer;
  scale: number;
  onResizeStart: (e: React.PointerEvent, h: HandleId) => void;
  onRotateStart: (e: React.PointerEvent) => void;
}) {
  const w = layer.w * scale;
  const h = layer.h * scale;
  return (
    <div
      className="pointer-events-none absolute"
      style={{ left: layer.x * scale, top: layer.y * scale, width: w, height: h, transform: layer.rotation ? `rotate(${layer.rotation}deg)` : undefined, transformOrigin: "center center" }}
    >
      <div className="absolute inset-0 border border-[var(--brand-500)]" />
      {/* rotate handle */}
      <div
        className="pointer-events-auto absolute flex h-4 w-4 -translate-x-1/2 cursor-grab items-center justify-center rounded-full border border-[var(--brand-500)] bg-white shadow-sm"
        style={{ left: "50%", top: -26 }}
        onPointerDown={onRotateStart}
        title="Rotate"
      >
        <div className="h-1.5 w-1.5 rounded-full bg-[var(--brand-500)]" />
      </div>
      <div className="pointer-events-none absolute left-1/2 top-[-26px] h-[26px] w-px -translate-x-1/2 bg-[var(--brand-500)]" />
      {/* resize handles */}
      {ALL_HANDLES.map((hid) => {
        const pos = HANDLE_POS[hid];
        return (
          <div
            key={hid}
            onPointerDown={(e) => onResizeStart(e, hid)}
            className="pointer-events-auto absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-[2px] border border-[var(--brand-500)] bg-white shadow-sm"
            style={{ left: pos.left, top: pos.top, cursor: pos.cursor }}
          />
        );
      })}
    </div>
  );
}
