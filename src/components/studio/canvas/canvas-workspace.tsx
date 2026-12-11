"use client";

// Studio Canvas — the free-form, Canva-style editor. Templates to start from, then push and pull:
// a centre artboard you edit directly (stage.tsx), a roomy property inspector (inspector.tsx), and a
// toolbar to add text / image / shape and export. One artboard at a time; same brand baseline, same
// html-to-image export pipeline as the other Studio modes. All state client-side, autosaved.

import { ArrowDownTrayIcon, ArrowUpTrayIcon, ArrowUturnLeftIcon, ArrowUturnRightIcon, PhotoIcon, PlusIcon, Squares2X2Icon, StopIcon } from "@heroicons/react/24/outline";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { brandBackgroundSwatches, ensureBrandFonts, useStudioBrand } from "../brand";
import { btnPrimary, Segmented } from "../studio-ui";
import { exportOne } from "../export";
import { fillBase } from "../screenshots/config";
import type { ExportFormat, ExportScale } from "../config";
import { Inspector } from "./inspector";
import { Stage } from "./stage";
import { buildDoc, CANVAS_TEMPLATES, makeImage, makeShape, makeText, sizeById } from "./model";
import { useCanvas } from "./use-canvas";

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "canvas";
}

// One vertical tool on the left rail: icon over a small label, quiet until hovered. Shared class so
// the file-upload <label> for Image reads identically to the <button> tools beside it.
const railBtnCls =
  "flex w-full flex-col items-center gap-1 rounded-[9px] px-1 py-2.5 text-[11px] font-medium leading-none text-[var(--text-3)] transition hover:bg-[var(--surface-0)] hover:text-[var(--text-1)]";

function RailButton({ onClick, icon, label, title }: { onClick: () => void; icon: ReactNode; label: string; title?: string }) {
  return (
    <button type="button" onClick={onClick} title={title ?? label} className={railBtnCls}>
      {icon}
      {label}
    </button>
  );
}

export function CanvasWorkspace() {
  const { brand } = useStudioBrand();
  const brandSwatches = brand.source === "client" ? brandBackgroundSwatches(brand) : undefined;
  const initial = useMemo(() => buildDoc("title", "ig-portrait", brand), []); // eslint-disable-line react-hooks/exhaustive-deps
  const api = useCanvas(initial, brand);
  const exportRef = useRef<HTMLDivElement>(null);
  const [format, setFormat] = useState<ExportFormat>("png");
  const [scale, setScale] = useState<ExportScale>(2);
  const [busy, setBusy] = useState(false);

  const size = sizeById(api.doc.sizeId);

  // ── re-skin on brand change ──
  // Switching the brand restyles the canvas — colour, fonts, logo — the way the other Studio modes
  // already restyle live. Keyed on the brand's visual signature so a logo that loads a beat after its
  // colours still lands; prevBrandRef holds the brand the doc is currently skinned for.
  const prevBrandRef = useRef(brand);
  const brandSig = [
    brand.source,
    brand.name,
    brand.colors.primary,
    brand.colors.accent,
    brand.colors.onDark,
    brand.colors.neutralLight,
    brand.fontIds.display,
    brand.fontIds.body,
    brand.fontIds.mono,
    brand.fontWeights.display,
    brand.logo.dataUrl ? `logo:${brand.logo.dataUrl.length}` : "nologo",
  ].join("|");
  useEffect(() => {
    const prev = prevBrandRef.current;
    prevBrandRef.current = brand;
    if (!api.hydrated) return;
    api.reskin(prev, brand);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brandSig, api.hydrated]);

  // ── add tools ──
  const addText = useCallback(() => {
    const defFont = brand.source === "client" ? brand.fontIds.display : "sans";
    const defWeight = brand.source === "client" ? brand.fontWeights.display : 600;
    const t = makeText({
      text: "New text",
      font: defFont,
      weight: defWeight,
      color: brand.colors.onDark,
      sizePx: Math.round(size.w * 0.06),
      x: Math.round(size.w * 0.12),
      y: Math.round(size.h * 0.42),
      w: Math.round(size.w * 0.76),
      h: Math.round(size.h * 0.14),
    });
    api.addLayer(t);
    api.setEditing(t.id);
  }, [api, brand, size.w, size.h]);

  const addShape = useCallback(
    (shape: "rect" | "ellipse") => {
      const s = Math.round(size.w * 0.3);
      api.addLayer(
        makeShape({
          shape,
          fill: { kind: "solid", color: brand.colors.accent },
          x: Math.round((size.w - s) / 2),
          y: Math.round((size.h - s) / 2),
          w: s,
          h: s,
        }),
      );
    },
    [api, brand, size.w, size.h],
  );

  const onImageFile = useCallback(
    (file: File | null) => {
      if (!file) return;
      const r = new FileReader();
      r.onload = () => {
        const src = String(r.result);
        const probe = new Image();
        probe.onload = () => {
          const aspect = probe.naturalHeight && probe.naturalWidth ? probe.naturalHeight / probe.naturalWidth : 1;
          const w = Math.round(size.w * 0.5);
          const h = Math.round(w * aspect);
          api.addLayer(makeImage(src, { x: Math.round((size.w - w) / 2), y: Math.round((size.h - h) / 2), w, h, fit: "contain" }));
        };
        probe.onerror = () => {
          const w = Math.round(size.w * 0.5);
          api.addLayer(makeImage(src, { x: Math.round(size.w * 0.25), y: Math.round(size.h * 0.3), w, h: w }));
        };
        probe.src = src;
      };
      r.readAsDataURL(file);
    },
    [api, size.w, size.h],
  );

  // ── keyboard ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) api.redo();
        else api.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        api.redo();
        return;
      }
      if (typing) return; // let the inline editor / inputs handle their own keys
      if (mod && e.key.toLowerCase() === "d" && api.selectedId) {
        e.preventDefault();
        api.duplicate(api.selectedId);
        return;
      }
      if ((e.key === "Backspace" || e.key === "Delete") && api.selectedId) {
        e.preventDefault();
        api.remove(api.selectedId);
        return;
      }
      if (e.key === "Escape") {
        api.select(null);
        return;
      }
      if (api.selected && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const l = api.selected;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        api.update(l.id, { x: l.x + dx, y: l.y + dy }, { coalesce: "nudge" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [api]);

  // ── export ──
  const download = useCallback(async () => {
    const node = exportRef.current;
    if (!node) return;
    api.setEditing(null);
    api.select(null);
    setBusy(true);
    try {
      await ensureBrandFonts(brand.fontLoadSpecs);
      await document.fonts.ready;
      // let the deselect paint before rasterising
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const firstText = api.doc.layers.find((l) => l.type === "text");
      const base = `${slug(firstText && firstText.type === "text" ? firstText.text : brand.name)}__${size.w}x${size.h}`;
      await exportOne({ filename: base, node, background: fillBase(api.doc.background) }, format, scale);
    } finally {
      setBusy(false);
    }
  }, [api, brand, size.w, size.h, format, scale]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2.5">
      {/* top bar — template + history on the left, size + export on the right. One slim row, no card. */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 px-0.5">
        <div className="flex items-center gap-1.5">
          {/* explicit width: .app-select-compact is width:100%, which would stretch it full-row as a
              direct flex child (the brand picker escapes this only via its wrapper div). */}
          <select
            className="app-select-compact !w-[164px]"
            value=""
            aria-label="Start from a template"
            onChange={(e) => e.target.value && api.loadTemplate(e.target.value)}
          >
            <option value="">Start from…</option>
            {CANVAS_TEMPLATES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label} — {t.hint}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-0.5 rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] p-0.5">
            <HistoryBtn onClick={api.undo} disabled={!api.canUndo} aria="Undo">
              <ArrowUturnLeftIcon className="h-4 w-4" />
            </HistoryBtn>
            <HistoryBtn onClick={api.redo} disabled={!api.canRedo} aria="Redo">
              <ArrowUturnRightIcon className="h-4 w-4" />
            </HistoryBtn>
          </div>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="font-mono text-[11px] tabular-nums text-[var(--text-4)]">
            {size.w} × {size.h}
          </span>
          <Segmented value={format} options={[{ value: "png", label: "PNG" }, { value: "jpeg", label: "JPEG" }]} onChange={setFormat} />
          <Segmented value={scale} options={[{ value: 1, label: "1×" }, { value: 2, label: "2×" }]} onChange={setScale} />
          <button type="button" className={btnPrimary} disabled={busy} onClick={download}>
            {busy ? <ArrowUpTrayIcon className="h-4 w-4 animate-pulse" /> : <ArrowDownTrayIcon className="h-4 w-4" />}
            {busy ? "Exporting…" : "Download"}
          </button>
        </div>
      </div>

      {/* editor — thin left tool-rail · canvas · inspector */}
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 lg:flex-row">
        <div className="flex min-h-0 min-w-0 flex-1 gap-2.5">
          {/* tool rail — adding layers lives here, off the top bar */}
          <div className="flex w-[68px] shrink-0 flex-col gap-0.5 self-start rounded-[12px] border border-[var(--border-2)] bg-[var(--surface-1)] p-1.5">
            <RailButton onClick={addText} icon={<PlusIcon className="h-5 w-5" />} label="Text" />
            <label className={railBtnCls + " cursor-pointer"} title="Add image">
              <PhotoIcon className="h-5 w-5" /> Image
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                className="hidden"
                onChange={(e) => onImageFile(e.target.files?.[0] ?? null)}
              />
            </label>
            <RailButton onClick={() => addShape("rect")} icon={<Squares2X2Icon className="h-5 w-5" />} label="Rect" title="Add rectangle" />
            <RailButton onClick={() => addShape("ellipse")} icon={<StopIcon className="h-5 w-5 rounded-full" />} label="Ellipse" title="Add ellipse" />
          </div>

          <section className="widget-card min-h-[420px] min-w-0 flex-1 overflow-hidden">
            <Stage api={api} exportRef={exportRef} />
          </section>
        </div>
        <Inspector api={api} brand={brand} brandSwatches={brandSwatches} />
      </div>
    </div>
  );
}

// Undo / redo on the top bar: quiet, with a real disabled state (IconBtn has none).
function HistoryBtn({ onClick, disabled, aria, children }: { onClick: () => void; disabled: boolean; aria: string; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={aria}
      title={aria}
      className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-3)] transition enabled:hover:bg-[var(--surface-0)] enabled:hover:text-[var(--text-1)] disabled:opacity-35"
    >
      {children}
    </button>
  );
}
