"use client";

// Studio — App Icons mode. Left: upload a transparent foreground (PNG/SVG), size it, set light +
// dark backgrounds (solid or gradient), toggle the tinted/monochrome layer + platforms. Right: the
// icon previewed in every shape (squircle / rounded / circle / square) across light, dark and
// tinted appearances. Download builds drop-in iOS + Android asset catalogs (see export-icons.ts).
// Hidden 1024px master nodes are the rasterization source. Client-side + autosaved to localStorage.

import { ArrowDownTrayIcon, CloudArrowUpIcon } from "@heroicons/react/24/outline";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackgroundEditor, Slider } from "../controls";
import { brandBackgroundSwatches, useStudioBrand } from "../brand";
import { clientKeyOf } from "../canvas/templates-store";
import { SavedDesignsButton } from "../saved-designs";
import { btnPrimary, btnSecondary, Field, RailTabs, Segmented, Toggle } from "../studio-ui";
import { buildIconZip, exportIcons } from "./export-icons";
import { useDriveSave } from "../drive-save";
import { pickedFile, useAutosave } from "../autosave";
import { useToast } from "@/components/ui/toast";
import { IconArt } from "./icon-art";
import { ShapePreview } from "./shape-preview";
import { HomeScreenPreview, SafeZoneOverlay, SmallSizes, type IconLook } from "./icon-previews";
import { MASKABLE_SAFE } from "./icon-formats";
import {
  DARK_ART_MODES,
  DEFAULT_ICON_STATE,
  ANDROID_SAFE_IN_VISIBLE,
  ICON_UPLOAD_HINT,
  MAX_ICON_UPLOAD_BYTES,
  MAX_ICON_UPLOAD_LABEL,
  RECOMMENDED_ICON_SIZE,
  SHAPES,
  STORAGE_KEY_ICONS,
  darkArtFilter,
  fillBase,
  type BackgroundTheme,
  type DarkArtMode,
  type IconState,
} from "./config";

/** Saved settings merged over the defaults, so a design saved by an older Studio still opens. */
export function normalizeIconState(parsed: Partial<IconState> | null | undefined): IconState {
  if (!parsed || typeof parsed !== "object") return DEFAULT_ICON_STATE;
  return {
    ...DEFAULT_ICON_STATE,
    ...parsed,
    light: parsed.light ?? DEFAULT_ICON_STATE.light,
    dark: parsed.dark ?? DEFAULT_ICON_STATE.dark,
    darkArt: { ...DEFAULT_ICON_STATE.darkArt, ...(parsed.darkArt ?? {}) },
    platforms: { ...DEFAULT_ICON_STATE.platforms, ...(parsed.platforms ?? {}) },
  };
}

function loadState(): IconState {
  if (typeof window === "undefined") return DEFAULT_ICON_STATE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_ICONS);
    return raw ? normalizeIconState(JSON.parse(raw) as Partial<IconState>) : DEFAULT_ICON_STATE;
  } catch {
    return DEFAULT_ICON_STATE;
  }
}

const CHECKER =
  "repeating-conic-gradient(#e6e6ea 0% 25%, #ffffff 0% 50%) 50% / 16px 16px";

const MASTER = 1024;
const MAX_PINNED = 3;
type PreviewView = "shapes" | "home" | "small" | "compare";
const PREVIEW_VIEWS: { value: PreviewView; label: string }[] = [
  { value: "shapes", label: "Shapes" },
  { value: "home", label: "Home screen" },
  { value: "small", label: "Small sizes" },
  { value: "compare", label: "Compare" },
];
type RailTab = "artwork" | "background" | "export";
const RAIL_TABS: { id: RailTab; label: string }[] = [
  { id: "artwork", label: "Artwork" },
  { id: "background", label: "Background" },
  { id: "export", label: "Export" },
];

export function IconsWorkspace() {
  const [state, setState] = useState<IconState>(DEFAULT_ICON_STATE);
  const [hydrated, setHydrated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [uploadNote, setUploadNote] = useState<{ kind: "error" | "warn"; text: string } | null>(null);
  const nodeRefs = useRef<Map<string, HTMLElement>>(new Map());
  const [view, setView] = useState<PreviewView>("shapes");
  const [safeZone, setSafeZone] = useState(false);
  const [railTab, setRailTab] = useState<RailTab>("artwork");
  const [bgSide, setBgSide] = useState<"light" | "dark">("light");
  // Versions pinned to compare side by side. Kept in memory only: each holds its own artwork, and
  // a few of those would fill the browser's storage. Save one in Foundry to keep it.
  const [pinned, setPinned] = useState<{ id: number; state: IconState }[]>([]);
  const { brand } = useStudioBrand();
  const brandSwatches = brand.source === "client" ? brandBackgroundSwatches(brand) : undefined;

  // Dark background reuses the light artwork (optionally recoloured), or a separately-uploaded one.
  const darkImage = state.darkArt.mode === "upload" ? state.darkArt.image ?? state.foreground : state.foreground;
  const darkFilter = state.darkArt.mode === "upload" ? undefined : darkArtFilter(state.darkArt.mode);

  useEffect(() => {
    setState(loadState());
    setHydrated(true);
  }, []);
  useAutosave(STORAGE_KEY_ICONS, state, hydrated);
  const toast = useToast();
  const exportFailed = useCallback(
    (err: unknown) => toast.error("Couldn't export", err instanceof Error && err.message ? err.message : "Try again, or use smaller pictures."),
    [toast],
  );
  /** Replace the design with another one, with a way back. */
  const openDesign = (next: IconState) => {
    const before = state;
    setState(next);
    toast.undo("Design opened", () => setState(before));
  };

  const patch = useCallback((p: Partial<IconState>) => setState((s) => ({ ...s, ...p })), []);

  // Shared upload: enforce the max size, then read as a data URL and (for raster art) warn if it's
  // below the recommended resolution. `target` routes to the light or the separate dark artwork.
  const onUpload = useCallback((file: File | null, target: "light" | "dark") => {
    if (!file) {
      setUploadNote(null);
      return setState((s) => (target === "dark" ? { ...s, darkArt: { ...s.darkArt, image: null } } : { ...s, foreground: null }));
    }
    if (file.size > MAX_ICON_UPLOAD_BYTES) {
      setUploadNote({ kind: "error", text: `That file is ${(file.size / 1024 / 1024).toFixed(1)} MB — keep it under ${MAX_ICON_UPLOAD_LABEL}.` });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      setState((s) => (target === "dark" ? { ...s, darkArt: { ...s.darkArt, image: dataUrl } } : { ...s, foreground: dataUrl }));
      setUploadNote(null);
      if (file.type !== "image/svg+xml") {
        const probe = new Image();
        probe.onload = () => {
          if (Math.min(probe.naturalWidth, probe.naturalHeight) < RECOMMENDED_ICON_SIZE) {
            setUploadNote({ kind: "warn", text: `Artwork is ${probe.naturalWidth}×${probe.naturalHeight}. For crisp icons use ${RECOMMENDED_ICON_SIZE}×${RECOMMENDED_ICON_SIZE} or larger (or an SVG).` });
          }
        };
        probe.src = dataUrl;
      }
    };
    reader.readAsDataURL(file);
  }, []);

  const register = useCallback((key: string, el: HTMLElement | null) => {
    if (el) nodeRefs.current.set(key, el);
    else nodeRefs.current.delete(key);
  }, []);

  const appearances = useMemo(() => {
    const rows: { key: string; label: string; fill: BackgroundTheme["fill"]; image: string | null; imageFilter?: string; grayscale?: boolean }[] = [
      { key: "light", label: "Light", fill: state.light.fill, image: state.foreground },
      { key: "dark", label: "Dark", fill: state.dark.fill, image: darkImage, imageFilter: darkFilter },
    ];
    if (state.tinted) rows.push({ key: "tinted", label: "Tinted", fill: state.light.fill, image: state.foreground, grayscale: true });
    return rows;
  }, [state.light.fill, state.dark.fill, state.tinted, state.foreground, darkImage, darkFilter]);

  // Download, or (§408) Save to Drive: the same catalog zip either way.
  const drive = useDriveSave();
  const doDownload = useCallback(async (to: "download" | "drive" = "download") => {
    if (!state.foreground) return;
    const nodes: Record<string, HTMLElement> = {};
    for (const [k, el] of nodeRefs.current.entries()) nodes[k] = el;
    setBusy(true);
    setProgress({ done: 0, total: 1 });
    try {
      await document.fonts.ready;
      const base = fillBase(state.light.fill);
      const opts = { tinted: state.tinted, platforms: state.platforms, web: { appName: state.appName, themeColor: base, backgroundColor: base } };
      const onProgress = (done: number, total: number) => setProgress({ done, total });
      if (to === "drive") {
        const name = `${(state.appName || "app").trim().replace(/[^\w .-]+/g, "").slice(0, 60) || "app"} icons.zip`;
        await drive.save([{ name, bytes: await buildIconZip(nodes, opts, onProgress), type: "application/zip" }]);
      } else await exportIcons(nodes, opts, onProgress);
    } catch (err) {
      exportFailed(err);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }, [state.foreground, state.tinted, state.platforms, state.appName, state.light.fill, drive, exportFailed]);

  const anyPlatform = Object.values(state.platforms).some(Boolean);
  const lookOf = (st: IconState, which: "light" | "dark"): IconLook => {
    const dImg = st.darkArt.mode === "upload" ? st.darkArt.image ?? st.foreground : st.foreground;
    return which === "light"
      ? { fill: st.light.fill, image: st.foreground, fgScale: st.fgScale }
      : { fill: st.dark.fill, image: dImg, fgScale: st.fgScale, imageFilter: st.darkArt.mode === "upload" ? undefined : darkArtFilter(st.darkArt.mode) };
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 lg:flex-row">
      {/* ── Control rail ── */}
      <aside className="widget-card flex w-full shrink-0 flex-col overflow-hidden lg:w-[380px]">
        <RailTabs label="Icon controls" value={railTab} onChange={setRailTab} tabs={RAIL_TABS} />
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          {railTab === "artwork" ? (
            <>
              <Field label="App icon artwork" hint={ICON_UPLOAD_HINT}>
                <div className="flex items-center gap-3">
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-[12px] border border-[var(--border-2)]" style={{ background: CHECKER }}>
                    {state.foreground ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={state.foreground} alt="" className="h-full w-full object-contain p-1.5" />
                    ) : (
                      <ArrowDownTrayIcon className="h-5 w-5 rotate-180 text-[var(--text-4)]" />
                    )}
                  </div>
                  <label className={btnSecondary + " cursor-pointer"}>
                    {state.foreground ? "Replace" : "Upload"}
                    <input type="file" accept="image/png,image/svg+xml,image/*" className="hidden" onChange={(e) => onUpload(pickedFile(e), "light")} />
                  </label>
                  {state.foreground ? (
                    <button type="button" className="text-[12px] font-medium text-[var(--danger-500)]" onClick={() => onUpload(null, "light")}>
                      Remove
                    </button>
                  ) : null}
                </div>
                {uploadNote ? (
                  <p className="mt-2 text-[11px]" style={{ color: uploadNote.kind === "error" ? "var(--danger-500)" : "#B45309" }}>
                    {uploadNote.text}
                  </p>
                ) : null}
              </Field>

              <Field label="App name" hint="under the icon, and in the web manifest">
                <input className="app-input w-full" value={state.appName} maxLength={40} onChange={(e) => patch({ appName: e.target.value })} />
              </Field>

              <Slider label="Artwork size" value={state.fgScale} min={30} max={100} step={1} suffix="%" onChange={(v) => patch({ fgScale: v })} />

              <Field label="Dark-mode artwork" hint="on the dark background">
                <Segmented full value={state.darkArt.mode} options={DARK_ART_MODES.map((m) => ({ value: m.id, label: m.label }))} onChange={(mode) => patch({ darkArt: { ...state.darkArt, mode: mode as DarkArtMode } })} />
                {state.darkArt.mode === "upload" ? (
                  <div className="mt-3 flex items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-[var(--border-2)]" style={{ background: "#0A0A0E" }}>
                      {state.darkArt.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={state.darkArt.image} alt="" className="h-full w-full object-contain p-1" />
                      ) : (
                        <ArrowDownTrayIcon className="h-4 w-4 rotate-180 text-[var(--text-4)]" />
                      )}
                    </div>
                    <label className={btnSecondary + " cursor-pointer"}>
                      {state.darkArt.image ? "Replace" : "Upload dark"}
                      <input type="file" accept="image/png,image/svg+xml,image/*" className="hidden" onChange={(e) => onUpload(pickedFile(e), "dark")} />
                    </label>
                    {state.darkArt.image ? (
                      <button type="button" className="text-[12px] font-medium text-[var(--danger-500)]" onClick={() => onUpload(null, "dark")}>
                        Remove
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </Field>
            </>
          ) : railTab === "background" ? (
            <>
              <Segmented full value={bgSide} options={[{ value: "light", label: "Light mode" }, { value: "dark", label: "Dark mode" }]} onChange={setBgSide} />
              <BackgroundEditor key={bgSide} theme={state[bgSide]} onChange={(t) => patch({ [bgSide]: t })} swatches={brandSwatches} />
            </>
          ) : (
            <>
              <Field label="Platforms" hint="what the download includes">
                <div className="space-y-2.5">
                  <Toggle checked={state.platforms.ios} onChange={(v) => patch({ platforms: { ...state.platforms, ios: v } })} label="iOS (AppIcon.appiconset)" />
                  <Toggle checked={state.platforms.android} onChange={(v) => patch({ platforms: { ...state.platforms, android: v } })} label="Android (adaptive + legacy)" />
                  <Toggle checked={state.platforms.web} onChange={(v) => patch({ platforms: { ...state.platforms, web: v } })} label="Web (favicon, PWA manifest)" />
                  <Toggle checked={state.platforms.macos} onChange={(v) => patch({ platforms: { ...state.platforms, macos: v } })} label="macOS (AppIcon.appiconset)" />
                  <Toggle checked={state.platforms.watchos} onChange={(v) => patch({ platforms: { ...state.platforms, watchos: v } })} label="watchOS (AppIcon.appiconset)" />
                </div>
              </Field>

              <Toggle checked={state.tinted} onChange={(v) => patch({ tinted: v })} label="Tinted / monochrome layer" />
            </>
          )}
        </div>
      </aside>

      {/* ── Preview + export ── */}
      <section className="widget-card flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-2)] px-5 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--text-3)]">02 // PREVIEW</span>
            <Segmented value={view} options={PREVIEW_VIEWS} onChange={setView} />
          </div>
          <div className="flex items-center gap-2">
            <SavedDesignsButton
              kind="icons"
              clientKey={clientKeyOf(brand.slug)}
              clientLabel={brand.source === "client" ? brand.name : "Gitwork"}
              current={state}
              onOpen={(d) => openDesign(normalizeIconState(d))}
            />
            {drive.available ? (
              <button
                type="button"
                className={btnSecondary}
                disabled={busy || !state.foreground || !anyPlatform}
                onClick={() => void doDownload("drive")}
                title={`Save the catalogs to ${brand.name}'s Drive, in Creatives / Social`}
              >
                <CloudArrowUpIcon className="h-4 w-4" />
                {drive.progress ? `Saving ${drive.progress}` : "Save to Drive"}
              </button>
            ) : null}
            <button type="button" className={btnPrimary} disabled={busy || !state.foreground || !anyPlatform} onClick={() => void doDownload()}>
              <ArrowDownTrayIcon className="h-4 w-4" />
              {busy && progress ? `${progress.done}/${progress.total}…` : "Download catalogs"}
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-auto bg-[var(--surface-canvas)] p-6">
          {!state.foreground ? (
            <p className="text-[13px] text-[var(--text-4)]">Upload a transparent app-icon artwork to preview it.</p>
          ) : view === "shapes" ? (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Toggle checked={safeZone} onChange={setSafeZone} label="Show Android safe zone" />
                {safeZone && state.platforms.android && state.fgScale > ANDROID_SAFE_IN_VISIBLE * 100 ? (
                  <span className="text-[12px] text-[#B45309]">The artwork is wider than the safe circle; some launchers will clip it.</span>
                ) : null}
              </div>
              {appearances.map((ap) => (
                <div key={ap.key}>
                  <div className="mb-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--text-4)]">{ap.label}</div>
                  <div className="flex flex-wrap gap-4">
                    {SHAPES.map((shape) => (
                      <div key={shape.id} className="flex flex-col items-center gap-1.5">
                        <div className="relative">
                          <ShapePreview size={104} fill={ap.fill} image={ap.image} fgScale={state.fgScale} shape={shape.id} grayscale={ap.grayscale} imageFilter={ap.imageFilter} />
                          {safeZone ? <SafeZoneOverlay size={104} /> : null}
                        </div>
                        <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-[var(--text-4)]">{shape.label}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : view === "home" ? (
            <div className="flex flex-wrap gap-6">
              {appearances.map((ap) => (
                <div key={ap.key} className="flex flex-col gap-2">
                  <span className="font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--text-4)]">{ap.label}</span>
                  <HomeScreenPreview look={{ fill: ap.fill, image: ap.image, fgScale: state.fgScale, imageFilter: ap.imageFilter, grayscale: ap.grayscale }} appName={state.appName} dark={ap.key !== "light"} />
                </div>
              ))}
            </div>
          ) : view === "small" ? (
            <div className="space-y-8">
              <p className="text-[12px] text-[var(--text-3)]">Actual size. Fine detail and thin strokes vanish first; if it stops reading at 29px, simplify the artwork.</p>
              {appearances.map((ap) => (
                <div key={ap.key}>
                  <div className="mb-3 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--text-4)]">{ap.label}</div>
                  <SmallSizes look={{ fill: ap.fill, image: ap.image, fgScale: state.fgScale, imageFilter: ap.imageFilter, grayscale: ap.grayscale }} />
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" className={btnSecondary} disabled={pinned.length >= MAX_PINNED} onClick={() => setPinned((p) => [...p, { id: Date.now(), state }])}>
                  Pin this version
                </button>
                <span className="text-[12px] text-[var(--text-4)]">
                  {pinned.length >= MAX_PINNED ? `Up to ${MAX_PINNED} at once.` : "Pin a version, change the design, pin again. Pins last until you leave; use Saved to keep one."}
                </span>
              </div>
              <div className="flex flex-wrap gap-6">
                {[{ id: 0, state }, ...pinned].map((v, i) => (
                  <div key={v.id} className="flex flex-col gap-2">
                    <div className="flex h-5 items-center justify-between gap-2">
                      <span className="font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--text-4)]">{i === 0 ? "Current" : `Pinned ${i}`}</span>
                      {i > 0 ? (
                        <span className="flex gap-3 text-[12px] font-medium">
                          <button type="button" className="text-[var(--brand-600)]" onClick={() => openDesign(v.state)}>
                            Use this
                          </button>
                          <button type="button" className="text-[var(--danger-500)]" onClick={() => setPinned((p) => p.filter((x) => x.id !== v.id))}>
                            Remove
                          </button>
                        </span>
                      ) : null}
                    </div>
                    <HomeScreenPreview look={lookOf(v.state, "light")} appName={v.state.appName} dark={false} />
                    <HomeScreenPreview look={lookOf(v.state, "dark")} appName={v.state.appName} dark />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Off-screen 1024px master render nodes — the rasterization source for export. Positioned
          far off-screen (not opacity:0, which html-to-image can otherwise bake into the capture). */}
      <div style={{ position: "fixed", left: -99999, top: 0, width: MASTER, height: MASTER, pointerEvents: "none" }} aria-hidden>
        <div ref={(el) => register("light", el)} style={{ width: MASTER, height: MASTER }}>
          <IconArt size={MASTER} fill={state.light.fill} image={state.foreground} fgScale={state.fgScale} layer="composite" />
        </div>
        <div ref={(el) => register("dark", el)} style={{ width: MASTER, height: MASTER }}>
          <IconArt size={MASTER} fill={state.dark.fill} image={darkImage} fgScale={state.fgScale} layer="composite" imageFilter={darkFilter} />
        </div>
        <div ref={(el) => register("tinted", el)} style={{ width: MASTER, height: MASTER }}>
          <IconArt size={MASTER} fill={state.light.fill} image={state.foreground} fgScale={state.fgScale} layer="composite" grayscale />
        </div>
        <div ref={(el) => register("fg", el)} style={{ width: MASTER, height: MASTER }}>
          <IconArt size={MASTER} image={state.foreground} fgScale={state.fgScale} layer="foreground" />
        </div>
        <div ref={(el) => register("bg", el)} style={{ width: MASTER, height: MASTER }}>
          <IconArt size={MASTER} fill={state.light.fill} image={state.foreground} fgScale={state.fgScale} layer="background" />
        </div>
        <div ref={(el) => register("maskable", el)} style={{ width: MASTER, height: MASTER }}>
          <IconArt size={MASTER} fill={state.light.fill} image={state.foreground} fgScale={state.fgScale * MASKABLE_SAFE} layer="composite" />
        </div>
        <div ref={(el) => register("mono", el)} style={{ width: MASTER, height: MASTER }}>
          <IconArt size={MASTER} image={state.foreground} fgScale={state.fgScale} layer="mono" />
        </div>
      </div>
    </div>
  );
}
