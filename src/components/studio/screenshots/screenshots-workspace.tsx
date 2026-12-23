"use client";

// Studio — App Screenshots mode. Left: control rail (store targets · layout · background · device ·
// status bar · scenes with screen upload + text layers). Right: a live, zoomable grid of every
// scene × target + a single Download (PNG/JPEG, EXACT store size at 1×). All state is client-side,
// autosaved to localStorage; export reuses the shared html-to-image + fflate pipeline. Admin/Super-
// Admin gated at the route/nav/middleware layer (same `studio` permission as Social mode).

import { ArrowDownTrayIcon, CheckCircleIcon, CloudArrowUpIcon, ChevronDownIcon, ExclamationTriangleIcon, ChevronUpIcon, MinusIcon, PlusIcon, TrashIcon } from "@heroicons/react/24/outline";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { downloadZip, exportAllZip, exportOne, rasterizeAll } from "../export";
import { uploadsFrom, useDriveSave } from "../drive-save";
import { pickedFile, useAutosave } from "../autosave";
import { useToast } from "@/components/ui/toast";
import { AA_LARGE, ensureContrast, readableInkOnGradient } from "@/lib/contrast";
import { BackgroundEditor, ColorField, Slider } from "../controls";
import { brandBackgroundSwatches, ensureBrandFonts, useStudioBrand } from "../brand";
import { clientKeyOf } from "../canvas/templates-store";
import { SavedDesignsButton } from "../saved-designs";
import { btnPrimary, btnSecondary, Field, IconBtn, PanelHeader, SectionRule, Segmented, Toggle } from "../studio-ui";
import { Scene } from "./scene";
import { fillCss, storeChecks, worstContrast } from "./checks";
import { STORE_LANGUAGES, languageLabel, localize, localizePatch } from "./i18n";
import {
  CANVAS_PRESETS,
  DEFAULT_SCREENSHOT_STATE,
  DEVICES,
  FONT_OPTIONS,
  LAYOUT_PRESETS,
  STORAGE_KEY_SHOTS,
  STORE_LABEL,
  canvasById,
  fillBase,
  layoutById,
  newScene,
  newTextLayer,
  type Fill,
  type LogoBg,
  type DeviceId,
  type LayoutId,
  type ScreenshotState,
  type Scene as SceneModel,
  type TextLayer as TextLayerModel,
} from "./config";

/** Saved settings merged over the defaults, so a design saved by an older Studio still opens. */
export function normalizeScreenshotState(parsed: Partial<ScreenshotState> | null | undefined): ScreenshotState {
  if (!parsed || typeof parsed !== "object") return DEFAULT_SCREENSHOT_STATE;
  return {
    ...DEFAULT_SCREENSHOT_STATE,
    ...parsed,
    deviceConfig: { ...DEFAULT_SCREENSHOT_STATE.deviceConfig, ...(parsed.deviceConfig ?? {}), bodyColor: { ...DEFAULT_SCREENSHOT_STATE.deviceConfig.bodyColor, ...(parsed.deviceConfig?.bodyColor ?? {}) } },
    statusBar: { ...DEFAULT_SCREENSHOT_STATE.statusBar, ...(parsed.statusBar ?? {}) },
    logo: { ...DEFAULT_SCREENSHOT_STATE.logo, ...(parsed.logo ?? {}) },
    background: parsed.background ?? DEFAULT_SCREENSHOT_STATE.background,
    targets: Array.isArray(parsed.targets) && parsed.targets.length ? parsed.targets.filter((t) => CANVAS_PRESETS.some((c) => c.id === t)) : DEFAULT_SCREENSHOT_STATE.targets,
    scenes: Array.isArray(parsed.scenes) && parsed.scenes.length ? parsed.scenes : DEFAULT_SCREENSHOT_STATE.scenes,
    ...languagesOf(parsed),
  };
}

function languagesOf(parsed: Partial<ScreenshotState>): Pick<ScreenshotState, "languages" | "language"> {
  const languages = Array.isArray(parsed.languages) ? [...new Set(parsed.languages.filter((l): l is string => typeof l === "string" && l.length > 0))] : [];
  return { languages, language: typeof parsed.language === "string" && languages.includes(parsed.language) ? parsed.language : "" };
}

function loadState(): ScreenshotState {
  if (typeof window === "undefined") return DEFAULT_SCREENSHOT_STATE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_SHOTS);
    return raw ? normalizeScreenshotState(JSON.parse(raw) as Partial<ScreenshotState>) : DEFAULT_SCREENSHOT_STATE;
  } catch {
    return DEFAULT_SCREENSHOT_STATE;
  }
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "screenshot";
}

// ── contrast helpers (readable text on a scene's background) ──
interface SBoard {
  key: string;
  targetId: string;
  scene: SceneModel;
  sceneIndex: number;
}

export function ScreenshotsWorkspace() {
  const [state, setState] = useState<ScreenshotState>(DEFAULT_SCREENSHOT_STATE);
  const [hydrated, setHydrated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [openScene, setOpenScene] = useState(0);
  // A text picked on the preview opens its card in the rail (§298).
  const [focusText, setFocusText] = useState<{ id: string; n: number } | null>(null);
  const [showChecks, setShowChecks] = useState(false);
  const nodeRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const { brand } = useStudioBrand();
  const brandSwatches = brand.source === "client" ? brandBackgroundSwatches(brand) : undefined;
  const defaultTextFont = brand.source === "client" ? brand.fontIds.display : "serif-dm";
  const defaultTextWeight = brand.source === "client" ? brand.fontWeights.display : 600;
  // The resolved logo-background image (data URI, export-safe): the client brand logo, or an upload.
  const logoImage = state.logo.source === "brand" ? (brand.source === "client" ? brand.logo.dataUrl : null) : state.logo.image;
  const brandLogoAvailable = brand.source === "client" && Boolean(brand.logo.dataUrl);

  useEffect(() => {
    setState(loadState());
    setHydrated(true);
  }, []);
  useAutosave(STORAGE_KEY_SHOTS, state, hydrated);
  const toast = useToast();
  const exportFailed = useCallback(
    (err: unknown) => toast.error("Couldn't export", err instanceof Error && err.message ? err.message : "Try again, or use smaller pictures."),
    [toast],
  );

  const patch = useCallback((p: Partial<ScreenshotState>) => setState((s) => ({ ...s, ...p })), []);
  const updateScene = useCallback(
    (id: string, p: Partial<SceneModel>) => setState((s) => ({ ...s, scenes: s.scenes.map((sc) => (sc.id === id ? { ...sc, ...p } : sc)) })),
    [],
  );
  const updateText = useCallback((sceneId: string, textId: string, p: Partial<TextLayerModel>) => {
    setState((s) => ({
      ...s,
      // With a language showing, new words are that language's translation (§299).
      scenes: s.scenes.map((sc) => (sc.id === sceneId ? { ...sc, texts: sc.texts.map((t) => (t.id === textId ? { ...t, ...localizePatch(t, s.language, p) } : t)) } : sc)),
    }));
  }, []);

  // Switching layout rearranges the whole scene: the device moves (Scene reads state.layout), and
  // every text layer is re-anchored to the new layout's text zone. Multiple layers stack downward
  // within the zone so they don't overlap. Fine-tune afterwards with the per-layer X/Y sliders.
  const setLayout = useCallback((layout: LayoutId) => {
    setState((s) => {
      const zone = layoutById(layout).textZone;
      return {
        ...s,
        layout,
        scenes: s.scenes.map((sc) => ({
          ...sc,
          texts: sc.texts.map((t, i) => ({
            ...t,
            xPct: zone.xPct,
            yPct: Math.min(92, Math.max(2, zone.yPct + i * 14)),
            align: zone.align,
            widthPct: zone.widthPct ?? t.widthPct,
          })),
        })),
      };
    });
  }, []);

  const toggleTarget = useCallback((id: string) => {
    setState((s) => {
      const next = s.targets.includes(id) ? s.targets.filter((t) => t !== id) : [...s.targets, id];
      return { ...s, targets: next.length ? next : s.targets };
    });
  }, []);

  const addScene = useCallback(() => {
    setState((s) => {
      const sc = newScene(s.layout);
      setOpenScene(s.scenes.length);
      return { ...s, scenes: [...s.scenes, sc] };
    });
  }, []);
  const removeScene = useCallback((id: string) => {
    setState((s) => (s.scenes.length <= 1 ? s : { ...s, scenes: s.scenes.filter((sc) => sc.id !== id) }));
  }, []);
  const onSceneImage = useCallback(
    (id: string, file: File | null) => {
      if (!file) return updateScene(id, { screenImage: null });
      const reader = new FileReader();
      reader.onload = () => updateScene(id, { screenImage: String(reader.result) });
      reader.readAsDataURL(file);
    },
    [updateScene],
  );
  const patchLogo = useCallback((p: Partial<LogoBg>) => setState((s) => ({ ...s, logo: { ...s.logo, ...p } })), []);
  const onLogoUpload = useCallback((file: File | null) => {
    if (!file) {
      setState((s) => ({ ...s, logo: { ...s.logo, image: null } }));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setState((s) => ({ ...s, logo: { ...s.logo, image: String(reader.result), source: "upload" } }));
    reader.readAsDataURL(file);
  }, []);

  const addText = useCallback(
    (sceneId: string) =>
      setState((s) => ({
        ...s,
        scenes: s.scenes.map((sc) => {
          if (sc.id !== sceneId) return sc;
          const color = readableInkOnGradient(fillCss((sc.bgOverride ?? s.background).fill));
          return { ...sc, texts: [...sc.texts, newTextLayer(s.layout, { text: "New text", font: defaultTextFont, weight: defaultTextWeight, color })] };
        }),
      })),
    [defaultTextFont, defaultTextWeight],
  );
  const removeText = useCallback(
    (sceneId: string, textId: string) => setState((s) => ({ ...s, scenes: s.scenes.map((sc) => (sc.id === sceneId ? { ...sc, texts: sc.texts.filter((t) => t.id !== textId) } : sc)) })),
    [],
  );
  const moveText = useCallback((sceneId: string, index: number, dir: -1 | 1) => {
    setState((s) => ({
      ...s,
      scenes: s.scenes.map((sc) => {
        if (sc.id !== sceneId) return sc;
        const j = index + dir;
        if (j < 0 || j >= sc.texts.length) return sc;
        const texts = [...sc.texts];
        [texts[index], texts[j]] = [texts[j], texts[index]];
        return { ...sc, texts };
      }),
    }));
  }, []);

  // What the previews, rail and export show: the design in the language that's showing.
  const view = useMemo(() => localize(state, state.language), [state]);
  const nodesSettled = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  const languageRef = useRef(state.language);
  languageRef.current = state.language;

  const selectedTargets = useMemo(() => state.targets.map((id) => canvasById(id)), [state.targets]);
  const devicesInPlay = useMemo(() => {
    const set = new Set<DeviceId>();
    for (const c of selectedTargets) if (c.framed && c.device) set.add(c.device);
    return [...set];
  }, [selectedTargets]);
  const anyFramed = devicesInPlay.length > 0;

  const boards = useMemo<SBoard[]>(() => {
    const out: SBoard[] = [];
    for (const targetId of state.targets) {
      view.scenes.forEach((scene, i) => out.push({ key: `${targetId}__${scene.id}`, targetId, scene, sceneIndex: i }));
    }
    return out;
  }, [state.targets, view.scenes]);

  const groups = useMemo(() => {
    const map = new Map<string, SBoard[]>();
    for (const b of boards) (map.get(b.targetId) ?? map.set(b.targetId, []).get(b.targetId)!).push(b);
    return [...map.entries()].map(([targetId, bs]) => ({ canvas: canvasById(targetId), boards: bs }));
  }, [boards]);

  const registerRef = useCallback((key: string, el: HTMLDivElement | null) => {
    if (el) nodeRefs.current.set(key, el);
    else nodeRefs.current.delete(key);
  }, []);

  const fileBase = useCallback(
    (b: SBoard) => {
      const c = canvasById(b.targetId);
      const base = slug(b.scene.texts[0]?.text || `app-${c.store}`);
      const lang = languageRef.current ? `__${languageRef.current}` : "";
      return `${base}__${c.store}__${c.id}-${c.w}x${c.h}__s${b.sceneIndex + 1}${lang}`;
    },
    [],
  );
  const bgOf = useCallback((b: SBoard) => fillBase((b.scene.bgOverride ?? state.background).fill), [state.background]);

  const doExportOne = useCallback(
    async (b: SBoard) => {
      const node = nodeRefs.current.get(b.key);
      if (!node) return;
      setBusy(true);
      try {
        await ensureBrandFonts(brand.fontLoadSpecs);
        await document.fonts.ready;
        await exportOne({ filename: fileBase(b), node, background: bgOf(b) }, state.format, 1);
      } catch (err) {
        exportFailed(err);
      } finally {
        setBusy(false);
      }
    },
    [fileBase, bgOf, state.format, brand.fontLoadSpecs, exportFailed],
  );

  const doDownload = useCallback(async () => {
    const targets = boards
      .map((b) => ({ filename: fileBase(b), node: nodeRefs.current.get(b.key), background: bgOf(b) }))
      .filter((t): t is { filename: string; node: HTMLDivElement; background: string } => Boolean(t.node));
    if (!targets.length) return;
    setBusy(true);
    try {
      await ensureBrandFonts(brand.fontLoadSpecs);
      await document.fonts.ready;
      if (targets.length === 1) {
        await exportOne(targets[0], state.format, 1);
      } else {
        setProgress({ done: 0, total: targets.length });
        await exportAllZip(targets, state.format, 1, "gitwork-studio-screenshots.zip", (done, total) => setProgress({ done, total }));
      }
    } catch (err) {
      exportFailed(err);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }, [boards, fileBase, bgOf, state.format, brand.fontLoadSpecs, exportFailed]);

  // §408: every image Download would make, saved to the client's Drive instead (the images, not a zip).
  const drive = useDriveSave();
  const doSaveToDrive = useCallback(async () => {
    const targets = boards
      .map((b) => ({ filename: fileBase(b), node: nodeRefs.current.get(b.key), background: bgOf(b) }))
      .filter((t): t is { filename: string; node: HTMLDivElement; background: string } => Boolean(t.node));
    if (!targets.length) return;
    setBusy(true);
    try {
      await ensureBrandFonts(brand.fontLoadSpecs);
      await document.fonts.ready;
      setProgress({ done: 0, total: targets.length });
      await drive.save(uploadsFrom(await rasterizeAll(targets, state.format, 1, (done) => setProgress({ done, total: targets.length }))));
    } catch (err) {
      exportFailed(err);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }, [boards, fileBase, bgOf, state.format, brand.fontLoadSpecs, drive, exportFailed]);

  const checks = useMemo(() => storeChecks(view), [view]);

  // Every language in one zip, a folder each: show each language in turn and rasterize it.
  const doDownloadLanguages = useCallback(async () => {
    const start = state.language;
    const langs = ["", ...state.languages];
    setBusy(true);
    setProgress({ done: 0, total: boards.length * langs.length });
    const files: Record<string, Uint8Array> = {};
    try {
      await ensureBrandFonts(brand.fontLoadSpecs);
      for (const [i, lang] of langs.entries()) {
        setState((s) => ({ ...s, language: lang }));
        await nodesSettled();
        await document.fonts.ready;
        const targets = boards
          .map((b) => ({ filename: `${lang || "default"}/${fileBase(b)}`, node: nodeRefs.current.get(b.key), background: bgOf(b) }))
          .filter((t): t is { filename: string; node: HTMLDivElement; background: string } => Boolean(t.node));
        Object.assign(files, await rasterizeAll(targets, state.format, 1, (done) => setProgress({ done: i * boards.length + done, total: boards.length * langs.length })));
      }
      downloadZip(files, "gitwork-studio-screenshots-languages.zip");
    } catch (err) {
      exportFailed(err);
    } finally {
      setState((s) => ({ ...s, language: start }));
      setBusy(false);
      setProgress(null);
    }
  }, [state.language, state.languages, state.format, boards, brand.fontLoadSpecs, fileBase, bgOf, exportFailed]);
  const errorCount = checks.filter((c) => c.level === "error").length;
  const pickText = useCallback(
    (sceneIndex: number, textId: string) => {
      setOpenScene(sceneIndex);
      setFocusText((f) => ({ id: textId, n: (f?.n ?? 0) + 1 }));
    },
    [],
  );

  const setZoomClamped = (v: number) => setZoom(Math.min(3, Math.max(0.5, Math.round(v * 100) / 100)));

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 lg:flex-row">
      {/* ── Control rail ── */}
      <aside className="widget-card flex w-full shrink-0 flex-col overflow-hidden lg:w-[380px]">
        <PanelHeader label="01 // CONTROLS" />
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          <Field label="Store targets" hint={`${state.targets.length} selected`}>
            <TargetPicker selected={state.targets} onToggle={toggleTarget} />
          </Field>

          <Field label="Layout" hint={anyFramed ? undefined : "feature graphic only"}>
            <select
              className="app-select w-full"
              value={state.layout}
              disabled={!anyFramed}
              onChange={(e) => setLayout(e.target.value as LayoutId)}
            >
              {LAYOUT_PRESETS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </Field>

          <SectionRule label="Background" />
          <BackgroundEditor theme={state.background} onChange={(t) => patch({ background: t })} swatches={brandSwatches} />
          <Toggle checked={state.panorama} onChange={(v) => patch({ panorama: v })} label="Run it across all scenes (panorama)" />

          {anyFramed ? (
            <>
              <SectionRule label="Device" />
              {devicesInPlay.map((d) => (
                <Field key={d} label={`${DEVICES[d].label} colour`}>
                  <div className="flex flex-wrap gap-2">
                    {DEVICES[d].bodyColors.map((c) => {
                      const active = state.deviceConfig.bodyColor[d] === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          title={c.label}
                          onClick={() => patch({ deviceConfig: { ...state.deviceConfig, bodyColor: { ...state.deviceConfig.bodyColor, [d]: c.id } } })}
                          className={"h-8 w-8 rounded-full border transition " + (active ? "ring-2 ring-[var(--brand-600)] ring-offset-1 ring-offset-[var(--surface-0)] border-transparent" : "border-[var(--border-1)] hover:border-[var(--text-4)]")}
                          style={{ backgroundColor: c.body }}
                        />
                      );
                    })}
                  </div>
                </Field>
              ))}
              <Slider label="Device scale" value={state.deviceConfig.scale} min={0.6} max={1.4} step={0.02} suffix="×" onChange={(v) => patch({ deviceConfig: { ...state.deviceConfig, scale: v } })} />
              <Slider label="Vertical nudge" value={state.deviceConfig.offsetY} min={-0.3} max={0.3} step={0.01} onChange={(v) => patch({ deviceConfig: { ...state.deviceConfig, offsetY: v } })} />
              <Slider label="Rotation" value={state.deviceConfig.rotation} min={-20} max={20} step={1} suffix="°" onChange={(v) => patch({ deviceConfig: { ...state.deviceConfig, rotation: v } })} />

              <SectionRule label="Status bar" />
              <Toggle checked={state.statusBar.on} onChange={(v) => patch({ statusBar: { ...state.statusBar, on: v } })} label="Show status bar" />
              {state.statusBar.on ? (
                <div className="flex flex-wrap gap-2">
                  <Segmented value={state.statusBar.style} options={[{ value: "ios", label: "iOS" }, { value: "android", label: "Android" }]} onChange={(v) => patch({ statusBar: { ...state.statusBar, style: v } })} />
                  <Segmented value={state.statusBar.tint} options={[{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }]} onChange={(v) => patch({ statusBar: { ...state.statusBar, tint: v } })} />
                </div>
              ) : null}
            </>
          ) : null}

          <SectionRule label="Logo background" />
          <Toggle checked={state.logo.enabled} onChange={(v) => patchLogo({ enabled: v })} label="Show a brand logo" />
          {state.logo.enabled ? (
            <div className="space-y-3">
              <Field label="Source">
                <Segmented
                  full
                  value={state.logo.source}
                  options={[{ value: "brand", label: brandLogoAvailable ? `${brand.name} logo` : "Brand" }, { value: "upload", label: "Upload" }]}
                  onChange={(v) => patchLogo({ source: v })}
                />
              </Field>
              {state.logo.source === "brand" && !brandLogoAvailable ? (
                <p className="text-[11px] text-[var(--text-4)]">No client logo available — pick a client with a design system, or upload one.</p>
              ) : null}
              {state.logo.source === "upload" ? (
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-1)]">
                    {state.logo.image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={state.logo.image} alt="" className="h-full w-full object-contain p-1" />
                    ) : (
                      <ArrowDownTrayIcon className="h-4 w-4 rotate-180 text-[var(--text-4)]" />
                    )}
                  </div>
                  <label className={btnSecondary + " cursor-pointer"}>
                    {state.logo.image ? "Replace" : "Upload"}
                    <input type="file" accept="image/*" className="hidden" onChange={(e) => onLogoUpload(pickedFile(e))} />
                  </label>
                  {state.logo.image ? (
                    <button type="button" className="text-[12px] font-medium text-[var(--danger-500)]" onClick={() => onLogoUpload(null)}>
                      Remove
                    </button>
                  ) : null}
                </div>
              ) : null}
              <Field label="Style">
                <Segmented full value={state.logo.mode} options={[{ value: "watermark", label: "Watermark" }, { value: "lockup", label: "Lockup" }]} onChange={(v) => patchLogo({ mode: v })} />
              </Field>
              <Slider label="Opacity" value={state.logo.opacity} min={2} max={100} step={1} suffix="%" onChange={(v) => patchLogo({ opacity: v })} />
              <Slider label="Size" value={state.logo.scale} min={15} max={120} step={1} suffix="%" onChange={(v) => patchLogo({ scale: v })} />
              <div className="grid grid-cols-2 gap-3">
                <Slider label="X" value={state.logo.xPct} min={0} max={100} step={1} suffix="%" onChange={(v) => patchLogo({ xPct: v })} />
                <Slider label="Y" value={state.logo.yPct} min={0} max={100} step={1} suffix="%" onChange={(v) => patchLogo({ yPct: v })} />
              </div>
            </div>
          ) : null}

          <SectionRule label="Languages" />
          <div className="space-y-2.5">
            <div className="flex flex-wrap gap-1.5">
              {["", ...state.languages].map((code) => {
                const active = state.language === code;
                return (
                  <span
                    key={code || "default"}
                    className={
                      "inline-flex items-center rounded-[8px] border text-[12px] font-medium transition " +
                      (active ? "border-[var(--brand-300)] bg-[var(--surface-0)] text-[var(--text-1)] shadow-sm" : "border-[var(--border-2)] bg-[var(--surface-1)] text-[var(--text-3)]")
                    }
                  >
                    <button type="button" aria-pressed={active} className="px-2.5 py-1" onClick={() => patch({ language: code })}>
                      {languageLabel(code)}
                    </button>
                    {code ? (
                      <button
                        type="button"
                        aria-label={`Remove ${languageLabel(code)}`}
                        className="pr-2 text-[var(--text-4)] hover:text-[var(--danger-500)]"
                        onClick={() => setState((s) => ({ ...s, languages: s.languages.filter((l) => l !== code), language: s.language === code ? "" : s.language }))}
                      >
                        ×
                      </button>
                    ) : null}
                  </span>
                );
              })}
            </div>
            <select
              className="app-select w-full"
              value=""
              aria-label="Add a language"
              onChange={(e) => {
                const code = e.target.value;
                if (code) setState((s) => ({ ...s, languages: [...s.languages, code], language: code }));
              }}
            >
              <option value="">Add a language…</option>
              {STORE_LANGUAGES.filter((l) => !state.languages.includes(l.code)).map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
            {state.language ? (
              <p className="text-[11px] text-[var(--text-4)]">Editing the {languageLabel(state.language)} headlines. Layout, colours and sizes are shared by every language.</p>
            ) : null}
          </div>

          <SectionRule label="Scenes" />
          <div className="space-y-2">
            {view.scenes.map((sc, i) => (
              <SceneCard
                key={sc.id}
                index={i}
                scene={sc}
                language={state.language}
                open={openScene === i}
                canRemove={state.scenes.length > 1}
                onToggle={() => setOpenScene(openScene === i ? -1 : i)}
                onImage={(f) => onSceneImage(sc.id, f)}
                onChange={(p) => updateScene(sc.id, p)}
                onRemove={() => removeScene(sc.id)}
                onAddText={() => addText(sc.id)}
                onUpdateText={(tid, p) => updateText(sc.id, tid, p)}
                onRemoveText={(tid) => removeText(sc.id, tid)}
                onMoveText={(idx, dir) => moveText(sc.id, idx, dir)}
                swatches={brandSwatches}
                bgCss={fillCss((sc.bgOverride ?? state.background).fill)}
                focusText={focusText && sc.texts.some((t) => t.id === focusText.id) ? focusText : null}
              />
            ))}
            <button type="button" className={btnSecondary + " w-full"} onClick={addScene}>
              <PlusIcon className="h-4 w-4" /> Add scene
            </button>
          </div>
        </div>
      </aside>

      {/* ── Preview + export ── */}
      <section className="widget-card flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-2)] px-5 py-3">
          <div className="flex items-center gap-3">
            <span className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--text-3)]">
              02 // PREVIEW · {boards.length} {boards.length === 1 ? "IMAGE" : "IMAGES"}
            </span>
            <div className="flex items-center gap-0.5 rounded-[7px] border border-[var(--border-2)] bg-[var(--surface-1)] p-0.5">
              <IconBtn onClick={() => setZoomClamped(zoom - 0.25)} aria="Zoom out">
                <MinusIcon className="h-3.5 w-3.5" />
              </IconBtn>
              <span className="w-11 text-center font-mono text-[11px] tabular-nums text-[var(--text-2)]">{Math.round(zoom * 100)}%</span>
              <IconBtn onClick={() => setZoomClamped(zoom + 0.25)} aria="Zoom in">
                <PlusIcon className="h-3.5 w-3.5" />
              </IconBtn>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SavedDesignsButton
              kind="screenshots"
              clientKey={clientKeyOf(brand.slug)}
              clientLabel={brand.source === "client" ? brand.name : "Gitwork"}
              current={state}
              onOpen={(d) => {
                const before = state;
                setState(normalizeScreenshotState(d));
                toast.undo("Design opened", () => setState(before));
              }}
            />
            <button
              type="button"
              aria-expanded={showChecks}
              onClick={() => setShowChecks((v) => !v)}
              className={
                "app-button app-button-sm " +
                (checks.length === 0 ? "app-button-secondary" : errorCount ? "border-[var(--danger-500)] text-[var(--danger-500)]" : "border-[#B45309] text-[#B45309]")
              }
            >
              {checks.length === 0 ? <CheckCircleIcon className="h-4 w-4" /> : <ExclamationTriangleIcon className="h-4 w-4" />}
              {checks.length === 0 ? "Store-ready" : `${checks.length} to check`}
            </button>
            <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--text-4)]">exact 1×</span>
            <Segmented value={state.format} options={[{ value: "png", label: "PNG" }, { value: "jpeg", label: "JPEG" }]} onChange={(v) => patch({ format: v })} />
            {state.languages.length ? (
              <button type="button" className={btnSecondary} disabled={busy || !boards.length} onClick={doDownloadLanguages}>
                All languages
              </button>
            ) : null}
            {drive.available ? (
              <button
                type="button"
                className={btnSecondary}
                disabled={busy || !boards.length}
                onClick={() => void doSaveToDrive()}
                title={`Save ${boards.length === 1 ? "this image" : `these ${boards.length} images`} to ${brand.name}'s Drive, in Creatives / Social`}
              >
                <CloudArrowUpIcon className="h-4 w-4" />
                {drive.progress ? `Saving ${drive.progress}` : "Save to Drive"}
              </button>
            ) : null}
            <button type="button" className={btnPrimary} disabled={busy || !boards.length} onClick={doDownload}>
              <ArrowDownTrayIcon className="h-4 w-4" />
              {busy && progress ? `${progress.done}/${progress.total}…` : boards.length > 1 ? `Download ${boards.length}` : "Download"}
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-auto bg-[var(--surface-canvas)] p-5">
          {showChecks ? (
            <div className="mb-5 rounded-[12px] border border-[var(--border-2)] bg-[var(--surface-0)] p-4">
              <div className="mb-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--text-4)]">Store checks</div>
              {checks.length === 0 ? (
                <p className="text-[13px] text-[var(--text-2)]">Nothing the stores will reject, and nothing that will read badly in a listing.</p>
              ) : (
                <ul className="space-y-1.5">
                  {checks.map((c, i) => (
                    <li key={i} className="flex gap-2 text-[13px] text-[var(--text-2)]">
                      <span className="mt-[3px] shrink-0 font-mono text-[10px] font-semibold uppercase" style={{ color: c.level === "error" ? "var(--danger-500)" : "#B45309" }}>
                        {c.level === "error" ? "Fix" : "Check"}
                      </span>
                      <span>{c.text}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
          {groups.length === 0 ? (
            <p className="text-[13px] text-[var(--text-4)]">Select at least one store target to preview.</p>
          ) : (
            groups.map(({ canvas, boards: gb }) => (
              <div key={canvas.id} className="mb-8">
                <div className="mb-3 flex items-center gap-2">
                  <span className="font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--text-4)]">
                    {STORE_LABEL[canvas.store]} · {canvas.label} · {canvas.w}×{canvas.h}
                  </span>
                  {gb.length > canvas.maxShots ? (
                    <span className="font-mono text-[10px] text-[var(--danger-500)]">exceeds {canvas.maxShots}-shot max</span>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-5">
                  {gb.map((b) => (
                    <SceneCardPreview
                      key={b.key}
                      board={b}
                      state={view}
                      logoImage={logoImage}
                      zoom={zoom}
                      registerRef={registerRef}
                      onDownload={() => doExportOne(b)}
                      onUpload={(f) => onSceneImage(b.scene.id, f)}
                      onUpdateText={(tid, p) => updateText(b.scene.id, tid, p)}
                      onPickText={(tid) => pickText(b.sceneIndex, tid)}
                      busy={busy}
                    />
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}

// ── Preview card ──
function SceneCardPreview({
  board,
  state,
  logoImage,
  zoom,
  registerRef,
  onDownload,
  onUpload,
  onUpdateText,
  onPickText,
  busy,
}: {
  board: SBoard;
  state: ScreenshotState;
  logoImage: string | null;
  zoom: number;
  registerRef: (key: string, el: HTMLDivElement | null) => void;
  onDownload: () => void;
  onUpload: (f: File | null) => void;
  onUpdateText: (textId: string, p: Partial<TextLayerModel>) => void;
  onPickText: (textId: string) => void;
  busy: boolean;
}) {
  const canvas = canvasById(board.targetId);
  const maxW = 300 * zoom;
  const maxH = 560 * zoom;
  const scale = Math.min(maxW / canvas.w, maxH / canvas.h);
  const layout = layoutById(state.layout);
  const needsImage = canvas.framed && (layout.hasDevice || layout.fullBleed);
  const [editing, setEditing] = useState<string | null>(null);
  const drag = useRef<{ id: string; x: number; y: number; xPct: number; yPct: number; moved: boolean } | null>(null);

  // Drag a headline to move it; click picks it in the rail; double-click edits it in place (§298).
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-text-id]");
    const id = el?.dataset.textId;
    const layer = id ? board.scene.texts.find((t) => t.id === id) : undefined;
    if (!layer || editing === layer.id) return;
    e.preventDefault();
    drag.current = { id: layer.id, x: e.clientX, y: e.clientY, xPct: layer.xPct, yPct: layer.yPct, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    // Capture only once it is a drag: captured, a double-click would land on the card, not the text.
    if (!d.moved) e.currentTarget.setPointerCapture(e.pointerId);
    d.moved = true;
    const r1 = (v: number) => Math.round(v * 10) / 10;
    onUpdateText(d.id, { xPct: r1(d.xPct + (dx / (canvas.w * scale)) * 100), yPct: r1(d.yPct + (dy / (canvas.h * scale)) * 100) });
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved) onPickText(d.id);
  };
  return (
    <div className="flex flex-col gap-2">
      <div
        className="group relative touch-none select-none overflow-hidden rounded-[12px] border border-[var(--border-2)] shadow-sm transition hover:border-[var(--border-1)] [&_[data-text-id]]:cursor-move"
        style={{ width: canvas.w * scale, height: canvas.h * scale }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (drag.current = null)}
        onDoubleClick={(e) => {
          const id = (e.target as HTMLElement).closest<HTMLElement>("[data-text-id]")?.dataset.textId;
          if (id) setEditing(id);
        }}
      >
        <div style={{ transform: `scale(${scale})`, transformOrigin: "top left", width: canvas.w, height: canvas.h }}>
          <div ref={(el) => registerRef(board.key, el)} style={{ width: canvas.w, height: canvas.h }}>
            <Scene
              state={state}
              scene={board.scene}
              canvasId={board.targetId}
              logoImage={logoImage}
              sceneIndex={board.sceneIndex}
              editingTextId={editing}
              onCommitText={(id, text) => {
                setEditing(null);
                if (text !== null) onUpdateText(id, { text });
              }}
            />
          </div>
        </div>
        {!board.scene.screenImage && needsImage ? (
          <label className="absolute bottom-2.5 left-1/2 flex -translate-x-1/2 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-black/10 bg-white/90 px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-1)] opacity-0 shadow-sm backdrop-blur transition group-hover:opacity-100 hover:bg-white">
            <ArrowDownTrayIcon className="h-3.5 w-3.5 rotate-180" />
            Upload screenshot
            <input type="file" accept="image/*" className="hidden" onChange={(e) => onUpload(pickedFile(e))} />
          </label>
        ) : null}
        <button
          type="button"
          onClick={onDownload}
          disabled={busy}
          title="Download this image"
          className="absolute right-2.5 top-2.5 flex h-8 w-8 items-center justify-center rounded-[8px] border border-black/10 bg-white/90 text-[var(--text-1)] opacity-0 shadow-sm backdrop-blur transition group-hover:opacity-100 hover:bg-white disabled:opacity-0"
        >
          <ArrowDownTrayIcon className="h-4 w-4" />
        </button>
      </div>
      <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-[var(--text-4)]">Scene {board.sceneIndex + 1}</span>
    </div>
  );
}

// ── Scene control card ──
function SceneCard({
  index,
  scene,
  language,
  open,
  canRemove,
  onToggle,
  onImage,
  onChange,
  onRemove,
  onAddText,
  onUpdateText,
  onRemoveText,
  onMoveText,
  swatches,
  bgCss,
  focusText,
}: {
  index: number;
  scene: SceneModel;
  /** The store language showing, or "" for the default. */
  language: string;
  open: boolean;
  canRemove: boolean;
  onToggle: () => void;
  onImage: (f: File | null) => void;
  onChange: (p: Partial<SceneModel>) => void;
  onRemove: () => void;
  onAddText: () => void;
  onUpdateText: (textId: string, p: Partial<TextLayerModel>) => void;
  onRemoveText: (textId: string) => void;
  onMoveText: (index: number, dir: -1 | 1) => void;
  swatches?: { label: string; fill: Fill }[];
  bgCss: string;
  focusText?: { id: string; n: number } | null;
}) {
  const [openText, setOpenText] = useState<string | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusText) return;
    setOpenText(focusText.id);
    requestAnimationFrame(() => cardRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  }, [focusText]);
  return (
    <div ref={cardRef} className={"overflow-hidden rounded-[12px] border bg-[var(--surface-0)] transition " + (open ? "border-[var(--brand-300)]" : "border-[var(--border-2)] hover:border-[var(--border-1)]")}>
      <button type="button" onClick={onToggle} className="flex w-full items-center gap-3 px-3 py-2.5 text-left">
        <span className="shrink-0 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)]">S{index + 1}</span>
        <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--text-1)]">{scene.texts[0]?.text?.split("\n")[0] || "Untitled scene"}</span>
        <span className="shrink-0 font-mono text-[10px] text-[var(--text-4)]">{scene.screenImage ? "IMG" : "no img"}</span>
        <ChevronDownIcon className={"h-4 w-4 shrink-0 text-[var(--text-4)] transition " + (open ? "rotate-180" : "")} />
      </button>
      {open ? (
        <div className="space-y-4 border-t border-[var(--border-2)] p-3">
          <Field label="Screenshot" hint="drops into the frame">
            <div className="flex items-center gap-3">
              {scene.screenImage ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={scene.screenImage} alt="" className="h-12 w-12 shrink-0 rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] object-cover" />
              ) : (
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[8px] border border-dashed border-[var(--border-1)] text-[var(--text-4)]">
                  <ArrowDownTrayIcon className="h-4 w-4 rotate-180" />
                </div>
              )}
              <label className={btnSecondary + " cursor-pointer"}>
                {scene.screenImage ? "Replace" : "Upload"}
                <input type="file" accept="image/*" className="hidden" onChange={(e) => onImage(pickedFile(e))} />
              </label>
              {scene.screenImage ? (
                <button type="button" className="text-[12px] font-medium text-[var(--danger-500)]" onClick={() => onImage(null)}>
                  Remove
                </button>
              ) : null}
            </div>
          </Field>

          <Field label="Text layers" hint={`${scene.texts.length}`}>
            <div className="space-y-2">
              {scene.texts.map((t, ti) => (
                <TextLayerCard
                  key={t.id}
                  layer={t}
                  words={language ? t.i18n?.[language] ?? t.text : t.text}
                  index={ti}
                  count={scene.texts.length}
                  open={openText === t.id}
                  onToggle={() => setOpenText(openText === t.id ? null : t.id)}
                  onChange={(p) => onUpdateText(t.id, p)}
                  onRemove={() => onRemoveText(t.id)}
                  onMove={(dir) => onMoveText(ti, dir)}
                  bgCss={bgCss}
                />
              ))}
              <button type="button" className={btnSecondary + " w-full"} onClick={onAddText}>
                <PlusIcon className="h-4 w-4" /> Add text
              </button>
            </div>
          </Field>

          <Toggle
            checked={Boolean(scene.bgOverride)}
            onChange={(v) => onChange({ bgOverride: v ? { fill: { kind: "solid", color: "#0A1533" } } : null })}
            label="Override background for this scene"
          />
          {scene.bgOverride ? <BackgroundEditor theme={scene.bgOverride} onChange={(t) => onChange({ bgOverride: t })} swatches={swatches} /> : null}

          {canRemove ? (
            <button type="button" onClick={onRemove} className="text-[11px] font-medium text-[var(--danger-500)] hover:underline">
              Remove scene
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ── Text layer editor ──
function TextLayerCard({
  layer,
  words,
  index,
  count,
  open,
  onToggle,
  onChange,
  onRemove,
  onMove,
  bgCss,
}: {
  layer: TextLayerModel;
  /** What the box holds: the translation as typed, so it can be emptied and written again (§469). */
  words: string;
  index: number;
  count: number;
  open: boolean;
  onToggle: () => void;
  onChange: (p: Partial<TextLayerModel>) => void;
  onRemove: () => void;
  onMove: (dir: -1 | 1) => void;
  bgCss: string;
}) {
  const contrast = worstContrast(layer.color, bgCss);
  const lowContrast = contrast !== null && contrast.ratio < AA_LARGE;
  return (
    <div className={"overflow-hidden rounded-[10px] border bg-[var(--surface-1)] transition " + (open ? "border-[var(--brand-300)]" : "border-[var(--border-2)]")}>
      <div className="flex items-center gap-2 px-2.5 py-2">
        <button type="button" onClick={onToggle} className="min-w-0 flex-1 truncate text-left text-[12px] text-[var(--text-1)]">
          {layer.text.split("\n")[0] || "Empty"}
        </button>
        <IconBtn onClick={() => onMove(-1)} aria="Move up">
          <ChevronUpIcon className={"h-3.5 w-3.5 " + (index === 0 ? "opacity-30" : "")} />
        </IconBtn>
        <IconBtn onClick={() => onMove(1)} aria="Move down">
          <ChevronDownIcon className={"h-3.5 w-3.5 " + (index === count - 1 ? "opacity-30" : "")} />
        </IconBtn>
        <IconBtn onClick={onRemove} aria="Remove text">
          <TrashIcon className="h-3.5 w-3.5 text-[var(--danger-500)]" />
        </IconBtn>
      </div>
      {open ? (
        <div className="space-y-3 border-t border-[var(--border-2)] p-3">
          <textarea className="app-input min-h-[64px] w-full resize-y" value={words} onChange={(e) => onChange({ text: e.target.value })} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Font">
              <select className="app-select w-full" value={layer.font} onChange={(e) => onChange({ font: e.target.value })}>
                {FONT_OPTIONS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Align">
              <Segmented full value={layer.align} options={[{ value: "left", label: "L" }, { value: "center", label: "C" }, { value: "right", label: "R" }]} onChange={(v) => onChange({ align: v })} />
            </Field>
          </div>
          <Slider label="Size" value={layer.sizePx} min={24} max={160} step={2} onChange={(v) => onChange({ sizePx: v })} />
          <Slider label="Weight" value={layer.weight} min={300} max={800} step={100} onChange={(v) => onChange({ weight: v })} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Colour">
              <ColorField value={layer.color} onChange={(c) => onChange({ color: c })} />
            </Field>
            <Field label="Width">
              <Slider value={layer.widthPct} min={30} max={100} step={2} suffix="%" onChange={(v) => onChange({ widthPct: v })} />
            </Field>
          </div>
          {lowContrast && contrast ? (
            <div className="flex items-center justify-between gap-2 rounded-[8px] border border-amber-200 bg-amber-50 px-2.5 py-1.5">
              <span className="text-[11px] text-amber-700">Low contrast on this background ({contrast.ratio.toFixed(1)}:1)</span>
              <button
                type="button"
                className="shrink-0 text-[11px] font-semibold text-amber-800 hover:underline"
                onClick={() => onChange({ color: ensureContrast(layer.color, contrast.stop, AA_LARGE) })}
              >
                Fix
              </button>
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <Slider label="X" value={layer.xPct} min={0} max={100} step={1} suffix="%" onChange={(v) => onChange({ xPct: v })} />
            <Slider label="Y" value={layer.yPct} min={0} max={100} step={1} suffix="%" onChange={(v) => onChange({ yPct: v })} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Slider label="Rotation" value={layer.rotation} min={-45} max={45} step={1} suffix="°" onChange={(v) => onChange({ rotation: v })} />
            <Slider label="Opacity" value={layer.opacity ?? 100} min={0} max={100} step={1} suffix="%" onChange={(v) => onChange({ opacity: v })} />
          </div>

          <Toggle checked={layer.shadow.on} onChange={(v) => onChange({ shadow: { ...layer.shadow, on: v } })} label="Drop shadow" />
          {layer.shadow.on ? (
            <div className="grid grid-cols-3 gap-2">
              <Slider label="X" value={layer.shadow.x} min={-40} max={40} step={1} onChange={(v) => onChange({ shadow: { ...layer.shadow, x: v } })} />
              <Slider label="Y" value={layer.shadow.y} min={-40} max={40} step={1} onChange={(v) => onChange({ shadow: { ...layer.shadow, y: v } })} />
              <Slider label="Blur" value={layer.shadow.blur} min={0} max={80} step={1} onChange={(v) => onChange({ shadow: { ...layer.shadow, blur: v } })} />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ── Store-target multi-select ──
function TargetPicker({ selected, onToggle }: { selected: string[]; onToggle: (id: string) => void }) {
  const byStore = useMemo(() => {
    const m = new Map<string, typeof CANVAS_PRESETS>();
    for (const c of CANVAS_PRESETS) {
      const list = m.get(c.store) ?? [];
      list.push(c);
      m.set(c.store, list);
    }
    return [...m.entries()];
  }, []);
  return (
    <div className="space-y-3">
      {byStore.map(([store, list]) => (
        <div key={store}>
          <div className="mb-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--text-4)]">{STORE_LABEL[store as "appstore" | "play"]}</div>
          <div className="overflow-hidden rounded-[10px] border border-[var(--border-2)]">
            {list.map((c) => {
              const active = selected.includes(c.id);
              return (
                <button key={c.id} type="button" onClick={() => onToggle(c.id)} className="flex w-full items-center gap-3 px-3 py-2 text-left transition hover:bg-[var(--surface-1)]">
                  <span className={"flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border " + (active ? "border-[var(--brand-700)] bg-[var(--brand-700)] text-white" : "border-[var(--border-1)]")}>
                    {active ? <span className="text-[10px] leading-none">✓</span> : null}
                  </span>
                  <span className="flex-1 text-[13px] text-[var(--text-1)]">{c.label}</span>
                  <span className="font-mono text-[10px] text-[var(--text-4)]">{c.sub}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

