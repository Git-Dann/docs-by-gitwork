"use client";

// Studio Canvas — the interactive artboard. Renders the artboard at true design size inside a CSS
// `scale()` wrapper so what you see equals what exports (the wrapped node is the export ref). Each
// layer is one positioned frame that is BOTH the pointer target and the exported element. Selection,
// drag, rotation-aware resize, rotate and inline text editing are driven by window pointer listeners
// (robust across the scaled transform); all transform maths lives in geometry.ts. Snap guides show
// while dragging. The overlay (border + handles) is drawn in display space so handles stay crisp.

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
import { LayerVisual, layerFrameStyle, textStyle } from "./layer-view";
import { sizeById, type Layer, type TextLayer } from "./model";
import { resolveFill } from "../screenshots/config";
import type { CanvasApi } from "./use-canvas";

type Gesture =
  | { kind: "move"; id: string; startPointer: Point; startBox: Box }
  | { kind: "resize"; id: string; handle: HandleId; startBox: Box; rotation: number; startFont: number; isText: boolean; isImage: boolean }
  | { kind: "rotate"; id: string; centre: Point; startRotation: number; startAngle: number };

const boxOf = (l: Layer): Box => ({ x: l.x, y: l.y, w: l.w, h: l.h });

function snapAngle(deg: number): number {
  const nearest = Math.round(deg / 15) * 15;
  return Math.abs(deg - nearest) <= 4 ? nearest : Math.round(deg);
}

export function Stage({ api, exportRef }: { api: CanvasApi; exportRef: React.RefObject<HTMLDivElement | null> }) {
  const { doc, selected, selectedId, editingId } = api;
  const size = sizeById(doc.sizeId);
  const wrapRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState({ w: 800, h: 600 });
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [guides, setGuides] = useState<{ v: number[]; h: number[] }>({ v: [], h: [] });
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

  const pad = 48;
  const scale = Math.max(0.05, Math.min((avail.w - pad) / size.w, (avail.h - pad) / size.h, 1));
  scaleRef.current = scale;

  const pointerDesign = useCallback((e: PointerEvent | React.PointerEvent): Point => {
    const rect = stageRef.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
    return clientToDesign(e.clientX, e.clientY, { left: rect.left, top: rect.top }, scaleRef.current);
  }, []);

  // ── gesture lifecycle via window listeners ──
  useEffect(() => {
    if (!gesture) return;
    const onMove = (e: PointerEvent) => {
      const p = pointerDesign(e);
      if (gesture.kind === "move") {
        const dx = p.x - gesture.startPointer.x;
        const dy = p.y - gesture.startPointer.y;
        const moved: Box = { ...gesture.startBox, x: gesture.startBox.x + dx, y: gesture.startBox.y + dy };
        const others = doc.layers.filter((l) => l.id !== gesture.id).map(boxOf);
        const snapped = e.shiftKey ? { box: moved, vLines: [], hLines: [] } : snapMove(moved, { w: size.w, h: size.h }, others, 10 / scaleRef.current);
        setGuides({ v: snapped.vLines, h: snapped.hLines });
        api.update(gesture.id, { x: Math.round(snapped.box.x), y: Math.round(snapped.box.y) }, { history: false });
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
      setGesture(null);
      setGuides({ v: [], h: [] });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [gesture, api, doc.layers, size.w, size.h, pointerDesign]);

  const startMove = (e: React.PointerEvent, layer: Layer) => {
    if (editingId === layer.id || layer.locked) return;
    e.stopPropagation();
    api.select(layer.id);
    api.beginGesture();
    setGesture({ kind: "move", id: layer.id, startPointer: pointerDesign(e), startBox: boxOf(layer) });
  };
  const startResize = (e: React.PointerEvent, handle: HandleId) => {
    if (!selected) return;
    e.stopPropagation();
    api.beginGesture();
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
    api.beginGesture();
    const c = centreOf(boxOf(selected));
    setGesture({ kind: "rotate", id: selected.id, centre: c, startRotation: selected.rotation, startAngle: angleFromCentre(c, pointerDesign(e)) });
  };

  return (
    <div
      ref={wrapRef}
      // A click on the grey area around the artboard deselects, like a click on the artboard
      // itself. Only a press on this element: handles and layers stop their own events.
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) api.select(null);
      }}
      className="flex h-full w-full items-center justify-center overflow-hidden bg-[var(--surface-canvas)] p-6"
    >
      <div
        ref={stageRef}
        className="relative shrink-0 rounded-[2px] shadow-[0_8px_40px_rgba(0,0,0,0.18)]"
        style={{ width: size.w * scale, height: size.h * scale }}
      >
        {/* scaled artboard = export node */}
        <div style={{ position: "absolute", top: 0, left: 0, width: size.w, height: size.h, transform: `scale(${scale})`, transformOrigin: "top left" }}>
          <div
            ref={exportRef}
            onPointerDown={() => api.select(null)}
            style={{ position: "relative", width: size.w, height: size.h, overflow: "hidden", ...resolveFill(doc.background) }}
          >
            {doc.layers.map((layer) =>
              editingId === layer.id && layer.type === "text" ? (
                <InlineEditor key={layer.id} layer={layer} api={api} />
              ) : (
                <div
                  key={layer.id}
                  style={{ ...layerFrameStyle(layer), cursor: layer.locked ? "default" : "move" }}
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

        {/* snap guides (display space): red, as in Figma, and outside the export node so a download
            never carries them. They run a little past the artboard so an edge guide stays visible. */}
        {guides.v.map((x) => (
          <div key={`v${x}`} data-snap-guide className="pointer-events-none absolute -top-3 -bottom-3 w-px bg-[var(--danger-500)]" style={{ left: x * scale }} />
        ))}
        {guides.h.map((y) => (
          <div key={`h${y}`} data-snap-guide className="pointer-events-none absolute -left-3 -right-3 h-px bg-[var(--danger-500)]" style={{ top: y * scale }} />
        ))}

        {/* selection overlay (display space) */}
        {selected && selectedId && editingId !== selectedId ? (
          <SelectionOverlay layer={selected} scale={scale} onResizeStart={startResize} onRotateStart={startRotate} />
        ) : null}
      </div>
    </div>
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
