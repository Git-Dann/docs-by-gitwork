"use client";

// Studio Canvas — the free-form, Canva-style editor. Templates to start from, then push and pull:
// a centre artboard you edit directly (stage.tsx), a roomy property inspector (inspector.tsx), and a
// toolbar to add text / image / shape and export. One artboard at a time; same brand baseline, same
// html-to-image export pipeline as the other Studio modes. All state client-side, autosaved.

import { ArrowDownTrayIcon, ArrowUpTrayIcon, ChevronDownIcon, CloudArrowUpIcon, ArrowUturnLeftIcon, ArrowUturnRightIcon, CommandLineIcon, PhotoIcon, PlusIcon, RectangleStackIcon } from "@heroicons/react/24/outline";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { menuItem, menuPanel } from "../../ui/menu-styles";
import { brandBackgroundSwatches, ensureBrandFonts, useStudioBrand } from "../brand";
import { btnPrimary, btnSecondary, Segmented } from "../studio-ui";
import { exportAllZip, exportOne, rasterizeAll, rasterizeOne } from "../export";
import { uploadType, uploadsFrom, useDriveSave } from "../drive-save";
import { pickedFile } from "../autosave";
import { useToast } from "@/components/ui/toast";
import { fillBase } from "../screenshots/config";
import type { ExportFormat, ExportScale } from "../config";
import { Inspector } from "./inspector";
import { SlideStrip } from "./slide-strip";
import { Stage, isTyping, keyIsForDialog } from "./stage";
import { TemplateGallery } from "./template-gallery";
import { clientKeyOf } from "./templates-store";
import { ArtboardView } from "./layer-view";
import { CANVAS_SIZES, STORAGE_KEY_CANVAS, brandLogoOptions, makeImage, makeShape, makeText, sizeById, type CanvasDoc } from "./model";
import { buildDoc } from "./build";
import { adaptDoc } from "./resize";
import { brandChecks } from "./brand-checks";
import { BrandChecksButton, type SlideCheck } from "./brand-checks-button";
import { cloneLayers, parseClipboard } from "./selection";
import type { Layer } from "./model";
import { useCanvas } from "./use-canvas";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { copyStyle, readCopiedStyle } from "./style-clipboard";
import { flipPatches, pasteStylePatches } from "./tools";

// Copy and paste between designs, tabs and Studio sessions: the copied layers are kept in this
// browser's storage, not the system clipboard, so nothing else on the computer is overwritten.
const CLIPBOARD_KEY = "gitwork.studio.canvas.clipboard.v1";
// a copy too big for the browser's storage (large photos) still pastes within this page
let memoryClipboard: { layers: Layer[]; at: string } = { layers: [], at: "" };
function writeClipboard(layers: Layer[]) {
  memoryClipboard = { layers, at: String(Date.now()) };
  try {
    window.localStorage.setItem(CLIPBOARD_KEY, JSON.stringify(layers));
    window.localStorage.setItem(CLIPBOARD_KEY + ".at", memoryClipboard.at);
  } catch {
    // too big or blocked: clear the stored copy so an older one can't paste instead of this one
    try {
      window.localStorage.removeItem(CLIPBOARD_KEY);
      window.localStorage.removeItem(CLIPBOARD_KEY + ".at");
    } catch {
      /* storage unavailable: the in-page copy above still works */
    }
  }
}
function storedAt(): string {
  try {
    return window.localStorage.getItem(CLIPBOARD_KEY + ".at") ?? "";
  } catch {
    return "";
  }
}
/** The newest copy: this page's own, or one stored by another tab. */
function readClipboard(): Layer[] {
  const at = storedAt();
  if (at && at > memoryClipboard.at) {
    try {
      return parseClipboard(window.localStorage.getItem(CLIPBOARD_KEY));
    } catch {
      return memoryClipboard.layers;
    }
  }
  return memoryClipboard.layers;
}
function clipboardVersion(): string {
  const at = storedAt();
  return at > memoryClipboard.at ? at : memoryClipboard.at;
}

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

/** Simple logo mark for the rail: a hexagon, matching the 24px outline icons beside it. */
function LogoIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className={className} aria-hidden>
      <path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9L12 3z" strokeLinejoin="round" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

/**
 * Add a brand logo. Every press adds another layer, so a design can carry several logos.
 * One logo in the design system: the button adds it. Several: it opens a list to pick from.
 * None: the button is off and says why.
 */
function LogoRailButton({ options, onAdd }: { options: { label: string; dataUrl: string }[]; onAdd: (src: string) => void }) {
  if (options.length === 0) {
    return (
      <button type="button" disabled title="This brand has no logo in its design system" className={railBtnCls + " cursor-not-allowed opacity-50"}>
        <LogoIcon className="h-5 w-5" />
        Logo
      </button>
    );
  }
  if (options.length === 1) return <RailButton onClick={() => onAdd(options[0].dataUrl)} icon={<LogoIcon className="h-5 w-5" />} label="Logo" title="Add the logo" />;
  return (
    <Menu>
      <MenuButton title="Add a logo" className={railBtnCls}>
        <LogoIcon className="h-5 w-5" />
        Logo
      </MenuButton>
      <MenuItems anchor="right start" className={menuPanel + " ml-2 w-[220px]"}>
        {options.map((o) => (
          <MenuItem key={o.dataUrl}>
            <button type="button" className={menuItem + " gap-2.5"} onClick={() => onAdd(o.dataUrl)}>
              <span className="flex h-8 w-12 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-1)] p-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={o.dataUrl} alt="" className="max-h-full max-w-full object-contain" />
              </span>
              <span className="min-w-0 truncate" title={o.label}>{o.label}</span>
            </button>
          </MenuItem>
        ))}
      </MenuItems>
    </Menu>
  );
}

/** Which client's brand the design kept in this browser is styled for. */
const SKIN_KEY = `${STORAGE_KEY_CANVAS}.brand`;
function readSkin(): string | null {
  try {
    return window.localStorage.getItem(SKIN_KEY);
  } catch {
    return null;
  }
}
function writeSkin(key: string) {
  try {
    window.localStorage.setItem(SKIN_KEY, key);
  } catch {
    /* blocked or full: the design is just restyled again next time */
  }
}

export function CanvasWorkspace() {
  const { brand, brandReady } = useStudioBrand();
  const brandSwatches = brand.source === "client" ? brandBackgroundSwatches(brand) : undefined;
  const initial = useMemo(() => buildDoc("title", "ig-portrait", brand), []); // eslint-disable-line react-hooks/exhaustive-deps
  const api = useCanvas(initial, brand);
  const exportRef = useRef<HTMLDivElement>(null);
  const [format, setFormat] = useState<ExportFormat>("png");
  const [scale, setScale] = useState<ExportScale>(2);
  const [busy, setBusy] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const pasteCount = useRef(0);
  // "Download all sizes": the design re-laid for every size, drawn off-screen while it exports
  const [batch, setBatch] = useState<CanvasDoc[] | null>(null);
  const batchRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const clipboardStamp = useRef("");
  // The api as of the latest render. A picture is added after it has loaded, which can be a beat
  // later; the api captured when the load started holds the design as it was then, so adding through
  // it would write that old design back and drop any edit (or slide change) made in between.
  const apiRef = useRef(api);
  apiRef.current = api;

  const size = sizeById(api.doc.sizeId);
  const checks = useMemo<SlideCheck[]>(() => api.slides.flatMap((d, slide) => brandChecks(d, size, brand).map((c) => ({ ...c, slide }))), [api.slides, size, brand]);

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
  // A design is only restyled when the brand CHANGES. Reopening the page with the same client
  // picked used to count as a change from the house brand, and undid the person's own colours and
  // fonts wherever they matched it (§469).
  const skinnedFor = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!api.hydrated || !brandReady) return;
    const key = clientKeyOf(brand.slug) ?? "";
    if (skinnedFor.current === undefined) skinnedFor.current = readSkin();
    const reopened = skinnedFor.current === key && prevBrandRef.current.slug !== brand.slug;
    const prev = prevBrandRef.current;
    prevBrandRef.current = brand;
    skinnedFor.current = key;
    writeSkin(key);
    if (!reopened) api.reskin(prev, brand);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brandSig, api.hydrated, brandReady]);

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

  // Add a brand logo as its own layer (brand-tagged, so a brand switch re-skins it). Sized to the
  // logo's own shape; each one lands a little lower-right of the last so they don't stack exactly.
  const logoOptions = useMemo(() => brandLogoOptions(brand), [brand]);
  const addLogo = useCallback(
    (src: string) => {
      const place = (aspect: number) => {
        const w = Math.round(size.w * 0.24);
        const h = Math.round(w * aspect);
        const live = apiRef.current;
        const nth = live.doc.layers.filter((l) => l.type === "image" && l.brandLogo).length % 6;
        const step = Math.round(size.w * 0.03);
        live.addLayer(
          makeImage(src, {
            name: "Logo",
            brandLogo: true,
            fit: "contain",
            x: Math.round((size.w - w) / 2) + nth * step,
            y: Math.round((size.h - h) / 2) + nth * step,
            w,
            h,
          }),
        );
      };
      const probe = new Image();
      probe.onload = () => place(probe.naturalWidth && probe.naturalHeight ? probe.naturalHeight / probe.naturalWidth : 0.4);
      probe.onerror = () => place(0.4);
      probe.src = src;
    },
    [size.w, size.h],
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
          apiRef.current.addLayer(makeImage(src, { x: Math.round((size.w - w) / 2), y: Math.round((size.h - h) / 2), w, h, fit: "contain" }));
        };
        probe.onerror = () => {
          const w = Math.round(size.w * 0.5);
          apiRef.current.addLayer(makeImage(src, { x: Math.round(size.w * 0.25), y: Math.round(size.h * 0.3), w, h: w }));
        };
        probe.src = src;
      };
      r.readAsDataURL(file);
    },
    [size.w, size.h],
  );

  // ── keyboard ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A key pressed in a dialog (or while one is open) belongs to the dialog, not the design behind it.
      if (keyIsForDialog(e.target)) return;
      // isTyping includes SELECT, so arrows in a dropdown change the option, not nudge the layer.
      const typing = isTyping(e.target);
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
      const ids = api.selectedIds;
      const key = e.key.toLowerCase();
      if (e.key === "?") {
        e.preventDefault();
        setKeysOpen(true);
        return;
      }
      // copy / paste a style (§330): by key code, since ⌥ changes the character on a Mac
      if (mod && e.altKey && e.code === "KeyC" && api.selection.length === 1) {
        e.preventDefault();
        copyStyle(api.selection[0]);
        return;
      }
      if (mod && e.altKey && e.code === "KeyV" && ids.length) {
        const style = readCopiedStyle();
        if (!style) return;
        e.preventDefault();
        api.updateMany(pasteStylePatches(api.doc.layers, ids, style));
        return;
      }
      // stepping through the stack (§333)
      if (mod && (e.code === "BracketRight" || e.code === "BracketLeft") && ids.length) {
        e.preventDefault();
        const up = e.code === "BracketRight";
        api.restackMany(ids, e.shiftKey ? (up ? "front" : "bottom") : up ? "forward" : "back");
        return;
      }
      // hide or show (§327)
      if (mod && e.shiftKey && key === "h" && ids.length) {
        e.preventDefault();
        const hide = api.selection.some((l) => !l.hidden);
        const patches: Record<string, { hidden: boolean }> = {};
        for (const id of ids) patches[id] = { hidden: hide };
        api.updateMany(patches);
        return;
      }
      // flip (§326)
      if (!mod && e.shiftKey && (key === "h" || key === "v") && ids.length) {
        e.preventDefault();
        api.updateMany(flipPatches(api.doc.layers, ids, key === "h" ? "x" : "y"));
        return;
      }
      if (mod && key === "a") {
        e.preventDefault();
        api.selectMany(api.doc.layers.filter((l) => !l.locked).map((l) => l.id));
        return;
      }
      if (mod && (key === "c" || key === "x") && ids.length) {
        e.preventDefault();
        writeClipboard(api.selection);
        if (key === "x") api.removeMany(ids);
        return;
      }
      if (mod && key === "v") {
        const copied = readClipboard();
        if (!copied.length) return;
        e.preventDefault();
        // each paste of the same copy lands a step further down and right, so they don't stack
        pasteCount.current = clipboardStamp.current === clipboardVersion() ? pasteCount.current + 1 : 1;
        clipboardStamp.current = clipboardVersion();
        api.pasteLayers(cloneLayers(copied, 24 * pasteCount.current));
        return;
      }
      if (mod && key === "d" && ids.length) {
        e.preventDefault();
        api.duplicateMany(ids);
        return;
      }
      if ((e.key === "Backspace" || e.key === "Delete") && ids.length) {
        e.preventDefault();
        api.removeMany(ids);
        return;
      }
      if (e.key === "Escape") {
        api.select(null);
        return;
      }
      if (ids.length && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        const patches: Record<string, { x: number; y: number }> = {};
        for (const l of api.selection) if (!l.locked) patches[l.id] = { x: l.x + dx, y: l.y + dy };
        api.updateMany(patches, { coalesce: "nudge" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [api]);

  // ── export ──
  const baseName = useCallback(() => {
    const firstText = api.doc.layers.find((l) => l.type === "text");
    return slug(firstText && firstText.type === "text" ? firstText.text : brand.name);
  }, [api.doc.layers, brand.name]);

  // Fonts and pictures must be ready before a node is rasterised, or they export missing.
  const settle = useCallback(
    async (nodes: HTMLElement[]) => {
      await ensureBrandFonts(brand.fontLoadSpecs);
      await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null))));
      await Promise.all(nodes.flatMap((n) => [...n.querySelectorAll("img")].map((img) => img.decode().catch(() => undefined))));
    },
    [brand.fontLoadSpecs],
  );

  // Download, or (§408) Save to Drive: the same files either way.
  const drive = useDriveSave();
  const toast = useToast();
  const exportFailed = useCallback(
    (err: unknown) => toast.error("Couldn't export", err instanceof Error && err.message ? err.message : "Try again, or use smaller pictures."),
    [toast],
  );
  type To = "download" | "drive";

  const download = useCallback(async (to: To = "download") => {
    const node = exportRef.current;
    if (!node) return;
    api.setEditing(null);
    api.select(null);
    setBusy(true);
    try {
      await settle([node]);
      const target = { filename: `${baseName()}__${size.w}x${size.h}`, node, background: fillBase(api.doc.background) };
      if (to === "drive") {
        const file = await rasterizeOne(target, format, scale);
        await drive.save([{ ...file, type: uploadType(file.name) }]);
      } else await exportOne(target, format, scale);
    } catch (err) {
      exportFailed(err);
    } finally {
      setBusy(false);
    }
  }, [api, baseName, settle, size.w, size.h, format, scale, drive, exportFailed]);

  // Several artboards in one zip, drawn off-screen at true size.
  const exportBatch = useCallback(
    async (docs: CanvasDoc[], names: string[], zipName: string, to: To = "download") => {
      api.setEditing(null);
      api.select(null);
      setBusy(true);
      batchRefs.current = [];
      setBatch(docs);
      try {
        // wait for the off-screen artboards to mount
        for (let i = 0; i < 20 && batchRefs.current.filter(Boolean).length < docs.length; i++) {
          await new Promise((r) => requestAnimationFrame(() => r(null)));
        }
        const nodes = batchRefs.current.slice(0, docs.length).filter((n): n is HTMLDivElement => !!n);
        if (nodes.length !== docs.length) throw new Error("The designs could not be drawn for export.");
        await settle(nodes);
        const targets = docs.map((d, i) => ({ filename: names[i], node: nodes[i], background: fillBase(d.background) }));
        if (to === "drive") {
          // Drive gets the images themselves, not a zip, so they can be opened and shared there.
          await drive.save(uploadsFrom(await rasterizeAll(targets, format, scale, (done) => setProgress(`${done}/${targets.length}`))));
        } else await exportAllZip(targets, format, scale, zipName, (done, total) => setProgress(`${done}/${total}`));
      } catch (err) {
        exportFailed(err);
      } finally {
        setBatch(null);
        setProgress(null);
        setBusy(false);
      }
    },
    [api, settle, format, scale, drive, exportFailed],
  );

  const downloadAll = useCallback((to: To = "download") => {
    const docs = CANVAS_SIZES.map((s) => adaptDoc(api.doc, s.id));
    const base = baseName();
    return exportBatch(
      docs,
      docs.map((d) => `${base}__${sizeById(d.sizeId).w}x${sizeById(d.sizeId).h}`),
      `${base}__all-sizes.zip`,
      to,
    );
  }, [api.doc, baseName, exportBatch]);

  // A carousel: every slide, numbered in order, at this size.
  const downloadSlides = useCallback((to: To = "download") => {
    const base = baseName();
    const pad = String(api.slides.length).length < 2 ? 2 : String(api.slides.length).length;
    return exportBatch(
      api.slides,
      api.slides.map((_, i) => `${base}__${String(i + 1).padStart(pad, "0")}__${size.w}x${size.h}`),
      `${base}__carousel.zip`,
      to,
    );
  }, [api.slides, baseName, exportBatch, size.w, size.h]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2.5">
      {/* top bar — template + history on the left, size + export on the right. One slim row, no card. */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 px-0.5">
        <div className="flex items-center gap-1.5">
          <button type="button" className={btnSecondary} onClick={() => setGalleryOpen(true)}>
            <RectangleStackIcon className="h-4 w-4" /> Templates
          </button>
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
          <BrandChecksButton
            checks={checks}
            slides={api.slides.length}
            onPick={(c) => {
              if (c.slide !== api.slideIndex) api.goToSlide(c.slide);
              api.select(c.layerId);
            }}
          />
          <span className="font-mono text-[11px] tabular-nums text-[var(--text-4)]">
            {size.w} × {size.h}
          </span>
          <Segmented value={format} options={[{ value: "png", label: "PNG" }, { value: "jpeg", label: "JPEG" }]} onChange={setFormat} />
          <Segmented value={scale} options={[{ value: 1, label: "1×" }, { value: 2, label: "2×" }]} onChange={setScale} />
          {drive.available ? (
            <Menu>
              <MenuButton className={btnSecondary} disabled={busy} title={`Save to ${brand.name}'s Drive, in Creatives / Social`}>
                <CloudArrowUpIcon className="h-4 w-4" />
                {drive.progress ? `Saving ${drive.progress}` : "Save to Drive"}
                <ChevronDownIcon className="h-3.5 w-3.5 opacity-80" />
              </MenuButton>
              <MenuItems anchor="bottom end" className={menuPanel + " mt-1.5 w-[260px]"}>
                <MenuItem>
                  <button type="button" className={menuItem + " flex-col items-start gap-0.5"} onClick={() => void download("drive")}>
                    <span>{api.slides.length > 1 ? "This slide" : "This size"}</span>
                    <span className="text-[11px] text-[var(--text-4)]">
                      {size.label} · {size.w} × {size.h}
                    </span>
                  </button>
                </MenuItem>
                {api.slides.length > 1 ? (
                  <MenuItem>
                    <button type="button" className={menuItem + " flex-col items-start gap-0.5"} onClick={() => void downloadSlides("drive")}>
                      <span>All slides</span>
                      <span className="text-[11px] text-[var(--text-4)]">{api.slides.length} images, numbered in order</span>
                    </button>
                  </MenuItem>
                ) : null}
                <MenuItem>
                  <button type="button" className={menuItem + " flex-col items-start gap-0.5"} onClick={() => void downloadAll("drive")}>
                    <span>All sizes</span>
                    <span className="text-[11px] text-[var(--text-4)]">{CANVAS_SIZES.length} images, each re-laid to fit</span>
                  </button>
                </MenuItem>
              </MenuItems>
            </Menu>
          ) : null}
          <Menu>
            <MenuButton className={btnPrimary} disabled={busy}>
              {busy ? <ArrowUpTrayIcon className="h-4 w-4 animate-pulse" /> : <ArrowDownTrayIcon className="h-4 w-4" />}
              {busy ? (progress ? `Exporting ${progress}…` : "Exporting…") : "Download"}
              <ChevronDownIcon className="h-3.5 w-3.5 opacity-80" />
            </MenuButton>
            <MenuItems anchor="bottom end" className={menuPanel + " mt-1.5 w-[260px]"}>
              <MenuItem>
                <button type="button" className={menuItem + " flex-col items-start gap-0.5"} onClick={() => void download()}>
                  <span>{api.slides.length > 1 ? "This slide" : "This size"}</span>
                  <span className="text-[11px] text-[var(--text-4)]">
                    {size.label} · {size.w} × {size.h}
                  </span>
                </button>
              </MenuItem>
              {api.slides.length > 1 ? (
                <MenuItem>
                  <button type="button" className={menuItem + " flex-col items-start gap-0.5"} onClick={() => void downloadSlides()}>
                    <span>All slides (.zip)</span>
                    <span className="text-[11px] text-[var(--text-4)]">{api.slides.length} slides, numbered in order</span>
                  </button>
                </MenuItem>
              ) : null}
              <MenuItem>
                <button type="button" className={menuItem + " flex-col items-start gap-0.5"} onClick={() => void downloadAll()}>
                  <span>All sizes (.zip)</span>
                  <span className="text-[11px] text-[var(--text-4)]">
                    {api.slides.length > 1 ? "This slide, " : ""}
                    {CANVAS_SIZES.length} sizes, each re-laid to fit
                  </span>
                </button>
              </MenuItem>
            </MenuItems>
          </Menu>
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
                onChange={(e) => onImageFile(pickedFile(e))}
              />
            </label>
            <LogoRailButton options={logoOptions} onAdd={addLogo} />
            {/* Drawn as the shapes themselves: a grid of squares read as "rectangle" to nobody, and a
                rounded StopIcon looked like a rectangle, so people picked the wrong one. */}
            <RailButton
              onClick={() => addShape("rect")}
              icon={
                <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden>
                  <rect x="2.75" y="5.25" width="14.5" height="9.5" rx="1" />
                </svg>
              }
              label="Rect"
              title="Add rectangle"
            />
            <RailButton
              onClick={() => addShape("ellipse")}
              icon={
                <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden>
                  <circle cx="10" cy="10" r="7.25" />
                </svg>
              }
              label="Circle"
              title="Add circle or ellipse"
            />
            <span className="mx-1.5 my-1 h-px bg-[var(--border-2)]" />
            <RailButton onClick={() => setKeysOpen(true)} icon={<CommandLineIcon className="h-5 w-5" />} label="Keys" title="Keyboard shortcuts (?)" />
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-2.5">
            <section className="widget-card min-h-[420px] min-w-0 flex-1 overflow-hidden">
              <Stage api={api} exportRef={exportRef} />
            </section>
            <SlideStrip api={api} />
          </div>
        </div>
        <Inspector api={api} brand={brand} brandSwatches={brandSwatches} />
      </div>

      {/* off-screen artboards for "All sizes": real size, out of view, never interactive */}
      {batch ? (
        <div aria-hidden className="pointer-events-none fixed left-[-100000px] top-0">
          {batch.map((d, i) => (
            <ArtboardView key={i} doc={d} nodeRef={(n) => void (batchRefs.current[i] = n)} />
          ))}
        </div>
      ) : null}

      <ShortcutsDialog open={keysOpen} onClose={() => setKeysOpen(false)} />
      <TemplateGallery open={galleryOpen} onClose={() => setGalleryOpen(false)} api={api} brand={brand} clientKey={clientKeyOf(brand.slug)} />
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
