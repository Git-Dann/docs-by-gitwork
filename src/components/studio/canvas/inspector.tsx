"use client";

// Studio Canvas — the inspector (right rail). This is the "get the options out of the cramped bar"
// surface: document settings (size + background) when nothing is selected, the full property set for
// the selected layer otherwise, and a layers list. Reuses the design-system control primitives so it
// matches the rest of Foundry. All edits go through the CanvasApi (so they're undoable).

import {
  ArrowsPointingInIcon,
  ArrowsRightLeftIcon,
  ArrowsUpDownIcon,
  ChevronDoubleDownIcon,
  ChevronDoubleUpIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ClipboardDocumentIcon,
  EyeIcon,
  EyeSlashIcon,
  LockClosedIcon,
  LockOpenIcon,
  PaintBrushIcon,
  Square2StackIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { useMemo, useState, type ReactNode } from "react";
import { BackgroundEditor, ColorField, Slider } from "../controls";
import {
  Field,
  FieldInput,
  HoverTip,
  IconBtn,
  RailTabs,
  Segmented,
  Toggle,
  btnSecondary,
} from "../studio-ui";
import { FONT_OPTIONS } from "../screenshots/config";
import type { StudioBrand } from "../brand";
import type { Fill } from "../screenshots/config";
import {
  CANVAS_SIZES,
  brandLogoOptions,
  fontStack,
  imageLook,
  sizeById,
  type ImageLayer,
  type Layer,
  type ShapeLayer,
  type TextLayer,
} from "./model";
import { alignPatches, distributePatches, type AlignMode } from "./selection";
import type { CanvasApi } from "./use-canvas";
import {
  fillCanvasPatch,
  fitCanvasPatch,
  flipPatches,
  matchSizePatches,
  pasteStylePatches,
} from "./tools";
import { copyStyle, readCopiedStyle } from "./style-clipboard";

function readFileAsDataUrl(file: File, cb: (url: string) => void) {
  const r = new FileReader();
  r.onload = () => cb(String(r.result));
  r.readAsDataURL(file);
}

// ── Fit a layer's box to its visible content ──
// Text: measure the text as it wraps at the current width, then tighten the box to the longest line
// and the real height (so the bounds hug the glyphs). Image: use the image's natural aspect to drop
// the `contain` letterbox (re-centring so it stays put), or square the box up under `cover`.
function measureTextBox(layer: TextLayer): { w: number; h: number } | null {
  if (typeof document === "undefined") return null;
  const el = document.createElement("div");
  const s = el.style;
  s.position = "absolute";
  s.left = "-99999px";
  s.top = "0";
  s.visibility = "hidden";
  s.width = `${layer.w}px`;
  s.fontFamily = fontStack(layer.font);
  s.fontSize = `${layer.sizePx}px`;
  s.fontWeight = String(layer.weight);
  s.lineHeight = String(layer.lineHeight);
  s.letterSpacing = `${layer.letterSpacing}em`;
  s.textTransform = layer.uppercase ? "uppercase" : "none";
  s.whiteSpace = "pre-wrap";
  s.wordBreak = "break-word";
  el.textContent = layer.text || " ";
  document.body.appendChild(el);
  const range = document.createRange();
  range.selectNodeContents(el);
  let maxLine = 0;
  for (const r of Array.from(range.getClientRects()))
    maxLine = Math.max(maxLine, r.width);
  const height = el.getBoundingClientRect().height;
  document.body.removeChild(el);
  return {
    w: Math.max(4, Math.ceil(maxLine) + 2),
    h: Math.max(4, Math.ceil(height)),
  };
}

function fitToContent(layer: Layer, api: CanvasApi) {
  if (layer.type === "text") {
    const box = measureTextBox(layer);
    if (box) api.update(layer.id, box);
    return;
  }
  if (layer.type === "image") {
    const img = new Image();
    img.onload = () => {
      const natW = img.naturalWidth;
      const natH = img.naturalHeight;
      if (!natW || !natH) return; // e.g. an SVG with no intrinsic size — leave it be
      if (layer.fit === "contain") {
        const scale = Math.min(layer.w / natW, layer.h / natH);
        const vw = natW * scale;
        const vh = natH * scale;
        api.update(layer.id, {
          w: Math.round(vw),
          h: Math.round(vh),
          x: Math.round(layer.x + (layer.w - vw) / 2),
          y: Math.round(layer.y + (layer.h - vh) / 2),
        });
      } else {
        api.update(layer.id, { h: Math.round(layer.w * (natH / natW)) });
      }
    };
    img.src = layer.src;
  }
}

/**
 * The right-hand rail, in two tabs so it is never one long scroll: Design (the selected layer's
 * properties, or the canvas's when nothing is selected) and Layers (the stack). Design is split
 * into blocks with full-width dividers, each with its own heading, so the layer's own settings,
 * its placement and its order read as separate things.
 */
export function Inspector({
  api,
  brand,
  brandSwatches,
}: {
  api: CanvasApi;
  brand: StudioBrand;
  brandSwatches?: { label: string; fill: Fill }[];
}) {
  const { selected, selection } = api;
  const [tab, setTab] = useState<"design" | "layers">("design");
  const count = api.doc.layers.length;
  return (
    <aside className="widget-card flex w-full shrink-0 flex-col overflow-hidden lg:w-[320px]">
      <RailTabs
        label="Inspector"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "design", label: selection.length ? "Design" : "Canvas" },
          { id: "layers", label: "Layers", count },
        ]}
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "layers" ? (
          <div className="p-3">
            <LayersList api={api} />
          </div>
        ) : selection.length > 1 ? (
          <MultiPanel api={api} />
        ) : selected ? (
          <LayerPanel
            api={api}
            layer={selected}
            brand={brand}
            brandSwatches={brandSwatches}
          />
        ) : (
          <div className="p-4">
            <DocPanel api={api} brandSwatches={brandSwatches} />
          </div>
        )}
      </div>
    </aside>
  );
}

/** One block of the Design tab: a heading (with optional controls on its right) over its fields. */
function Block({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3 border-b border-[var(--border-2)] px-4 py-4 last:border-b-0">
      <div className="flex min-h-6 items-center justify-between gap-2">
        <h3 className="text-[12px] font-semibold text-[var(--text-1)]">
          {title}
        </h3>
        {actions ? (
          <div className="flex items-center gap-0.5">{actions}</div>
        ) : null}
      </div>
      {children}
    </section>
  );
}

const TEXT_ALIGNS: { value: TextLayer["align"]; label: string }[] = [
  { value: "left", label: "L" },
  { value: "center", label: "C" },
  { value: "right", label: "R" },
  { value: "justify", label: "J" },
];

function DocPanel({
  api,
  brandSwatches,
}: {
  api: CanvasApi;
  brandSwatches?: { label: string; fill: Fill }[];
}) {
  const textCount = api.doc.layers.filter((l) => l.type === "text").length;
  return (
    <div className="space-y-3.5">
      <Field plain label="Size">
        <select
          className="app-select w-full"
          value={api.doc.sizeId}
          onChange={(e) => api.setSizeId(e.target.value)}
        >
          {CANVAS_SIZES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label} · {s.sub}
            </option>
          ))}
        </select>
      </Field>
      <Field plain label="Background">
        <BackgroundEditor
          theme={{ fill: api.doc.background }}
          onChange={(t) => api.setBackground(t.fill)}
          swatches={brandSwatches}
        />
      </Field>
      {textCount > 0 ? (
        <Field
          plain
          label="Align all text"
          hint={`${textCount} text layer${textCount === 1 ? "" : "s"}`}
        >
          {/* a document-wide action, not a toggle: unify every text layer's alignment in one click */}
          <div className="grid grid-cols-4 gap-1.5">
            {TEXT_ALIGNS.map((a) => (
              <button
                key={a.value}
                type="button"
                onClick={() => api.alignAllText(a.value)}
                title={`Align all text ${a.value}`}
                className="rounded-[7px] border border-[var(--border-2)] py-1.5 text-[12px] font-medium text-[var(--text-2)] transition hover:border-[var(--border-1)] hover:bg-[var(--surface-0)] hover:text-[var(--text-1)]"
              >
                {a.label}
              </button>
            ))}
          </div>
        </Field>
      ) : null}
      <p className="text-[11px] text-[var(--text-4)]">
        Select a layer on the canvas to edit it. Double-click text to type.
      </p>
    </div>
  );
}

function LayerPanel({
  api,
  layer,
  brand,
  brandSwatches,
}: {
  api: CanvasApi;
  layer: Layer;
  brand: StudioBrand;
  brandSwatches?: { label: string; fill: Fill }[];
}) {
  const u = (patch: Partial<Layer>, coalesce?: string) =>
    api.update(
      layer.id,
      patch,
      coalesce ? { coalesce: `${coalesce}-${layer.id}` } : undefined,
    );
  const size = sizeById(api.doc.sizeId);
  const alignX = (m: "left" | "center" | "right") =>
    u({
      x:
        m === "left"
          ? 0
          : m === "center"
            ? Math.round((size.w - layer.w) / 2)
            : Math.round(size.w - layer.w),
    });
  const alignY = (m: "top" | "middle" | "bottom") =>
    u({
      y:
        m === "top"
          ? 0
          : m === "middle"
            ? Math.round((size.h - layer.h) / 2)
            : Math.round(size.h - layer.h),
    });
  const kind =
    layer.type === "text" ? "Text" : layer.type === "image" ? "Image" : "Shape";
  return (
    <div>
      {/* which layer this is, and what can be done to it as a whole */}
      <div className="flex items-center gap-2 border-b border-[var(--border-2)] px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="font-mono text-[9.5px] uppercase tracking-[0.12em] text-[var(--text-4)]">
            {kind}
          </p>
          <p className="truncate text-[13px] font-medium text-[var(--text-1)]">
            {layerLabel(layer)}
          </p>
        </div>
        <IconBtn onClick={() => api.duplicate(layer.id)} aria="Duplicate">
          <Square2StackIcon className="h-4 w-4" />
        </IconBtn>
        {layer.type === "text" || layer.type === "image" ? (
          <IconBtn
            onClick={() => fitToContent(layer, api)}
            aria="Fit bounds to content"
          >
            <ArrowsPointingInIcon className="h-4 w-4" />
          </IconBtn>
        ) : null}
        <IconBtn
          onClick={() => api.update(layer.id, { locked: !layer.locked })}
          aria={layer.locked ? "Unlock" : "Lock"}
        >
          {layer.locked ? (
            <LockClosedIcon className="h-4 w-4" />
          ) : (
            <LockOpenIcon className="h-4 w-4" />
          )}
        </IconBtn>
        <IconBtn onClick={() => api.remove(layer.id)} aria="Delete">
          <TrashIcon className="h-4 w-4 text-[var(--danger-500)]" />
        </IconBtn>
      </div>

      <Block title={kind}>
        {layer.type === "text" ? (
          <TextProps layer={layer} u={u} brand={brand} />
        ) : null}
        {layer.type === "image" ? (
          <ImageProps layer={layer} api={api} u={u} brand={brand} />
        ) : null}
        {layer.type === "shape" ? (
          <ShapeProps layer={layer} u={u} brandSwatches={brandSwatches} />
        ) : null}
      </Block>
      {layer.type === "image" ? (
        <ImageLookBlocks layer={layer} u={u} brand={brand} />
      ) : null}

      <Block title="Align to canvas">
        <div className="flex items-center gap-1">
          <AlignBtn
            onClick={() => alignX("left")}
            aria="Align left"
            bar={{ x: 2.5, y: 4, w: 3.5, h: 8 }}
          />
          <AlignBtn
            onClick={() => alignX("center")}
            aria="Align centre horizontally"
            bar={{ x: 6.25, y: 4, w: 3.5, h: 8 }}
          />
          <AlignBtn
            onClick={() => alignX("right")}
            aria="Align right"
            bar={{ x: 10, y: 4, w: 3.5, h: 8 }}
          />
          <span className="mx-1 h-5 w-px bg-[var(--border-2)]" />
          <AlignBtn
            onClick={() => alignY("top")}
            aria="Align top"
            bar={{ x: 4, y: 2.5, w: 8, h: 3.5 }}
          />
          <AlignBtn
            onClick={() => alignY("middle")}
            aria="Align middle vertically"
            bar={{ x: 4, y: 6.25, w: 8, h: 3.5 }}
          />
          <AlignBtn
            onClick={() => alignY("bottom")}
            aria="Align bottom"
            bar={{ x: 4, y: 10, w: 8, h: 3.5 }}
          />
          {layer.type === "text" || layer.locked ? null : (
            <>
              <span className="mx-1 h-5 w-px bg-[var(--border-2)]" />
              <AlignBtn
                onClick={() => u(fillCanvasPatch(size))}
                aria="Fill canvas: stretch edge to edge"
                bar={{ x: 2.5, y: 2.5, w: 11, h: 11 }}
              />
              <AlignBtn
                onClick={() => u(fitCanvasPatch(layer, size))}
                aria="Fit canvas: as large as fits, keeping its shape"
                bar={{ x: 2.5, y: 5, w: 11, h: 6 }}
              />
            </>
          )}
        </div>
      </Block>

      {/* the letter inside each box is its label, so the fields carry no second label above */}
      <Block title="Position & size">
        <div className="grid grid-cols-2 gap-2">
          <FieldInput
            icon={<span className="font-mono text-[11px]">X</span>}
            value={Math.round(layer.x)}
            min={-5000}
            max={10000}
            onChange={(n) => u({ x: n }, "x")}
          />
          <FieldInput
            icon={<span className="font-mono text-[11px]">Y</span>}
            value={Math.round(layer.y)}
            min={-5000}
            max={10000}
            onChange={(n) => u({ y: n }, "y")}
          />
          <FieldInput
            icon={<span className="font-mono text-[11px]">W</span>}
            value={Math.round(layer.w)}
            min={4}
            max={10000}
            onChange={(n) => u({ w: n }, "w")}
          />
          <FieldInput
            icon={<span className="font-mono text-[11px]">H</span>}
            value={Math.round(layer.h)}
            min={4}
            max={10000}
            onChange={(n) => u({ h: n }, "h")}
          />
        </div>
      </Block>

      <Block
        title="Layer"
        actions={
          <>
            <FlipIcons api={api} ids={[layer.id]} disabled={layer.locked} />
            <span className="mx-0.5 h-4 w-px bg-[var(--border-2)]" />
            <StyleIcons api={api} />
            <span className="mx-0.5 h-4 w-px bg-[var(--border-2)]" />
            <IconBtn onClick={() => api.toBack(layer.id)} aria="Send to back">
              <ChevronDoubleDownIcon className="h-4 w-4" />
            </IconBtn>
            <IconBtn
              onClick={() => api.toFront(layer.id)}
              aria="Bring to front"
            >
              <ChevronDoubleUpIcon className="h-4 w-4" />
            </IconBtn>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-2.5">
          <Field plain label="Rotation">
            <FieldInput
              value={Math.round(layer.rotation)}
              min={-180}
              max={180}
              suffix="°"
              onChange={(n) => u({ rotation: n }, "rot")}
            />
          </Field>
          <Field plain label="Opacity">
            <FieldInput
              value={layer.opacity}
              min={0}
              max={100}
              suffix="%"
              onChange={(n) => u({ opacity: n }, "op")}
            />
          </Field>
        </div>
      </Block>
    </div>
  );
}

/** A small header icon with a real disabled and pressed state (IconBtn has neither). */
function HeadIcon({
  onClick,
  aria,
  disabled,
  pressed,
  children,
}: {
  onClick: () => void;
  aria: string;
  disabled?: boolean;
  pressed?: boolean;
  children: ReactNode;
}) {
  return (
    <HoverTip label={aria}>
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={aria}
        aria-pressed={pressed}
        className={
          "flex h-7 w-7 items-center justify-center rounded-[6px] transition enabled:hover:bg-[var(--surface-2)] enabled:hover:text-[var(--text-1)] focus-visible:bg-[var(--surface-2)] disabled:opacity-35 " +
          (pressed
            ? "bg-[var(--surface-2)] text-[var(--text-1)]"
            : "text-[var(--text-3)]")
        }
      >
        {children}
      </button>
    </HoverTip>
  );
}

/** Flip horizontally / vertically (§326): one undo step for the whole selection. */
function FlipIcons({
  api,
  ids,
  disabled,
}: {
  api: CanvasApi;
  ids: string[];
  disabled?: boolean;
}) {
  const flipped = (a: "flipX" | "flipY") => api.selection.some((l) => l[a]);
  return (
    <>
      <HeadIcon
        aria="Flip horizontally (⇧H)"
        pressed={flipped("flipX")}
        disabled={disabled}
        onClick={() => api.updateMany(flipPatches(api.doc.layers, ids, "x"))}
      >
        <ArrowsRightLeftIcon className="h-4 w-4" />
      </HeadIcon>
      <HeadIcon
        aria="Flip vertically (⇧V)"
        pressed={flipped("flipY")}
        disabled={disabled}
        onClick={() => api.updateMany(flipPatches(api.doc.layers, ids, "y"))}
      >
        <ArrowsUpDownIcon className="h-4 w-4" />
      </HeadIcon>
    </>
  );
}

/** Copy one layer's look and paste it onto the selection (§330). */
function StyleIcons({ api }: { api: CanvasApi }) {
  const [, setTick] = useState(0);
  const copied = readCopiedStyle();
  const one = api.selection.length === 1 ? api.selection[0] : null;
  return (
    <>
      {one ? (
        <HeadIcon
          aria="Copy style (⌥⌘C)"
          onClick={() => {
            copyStyle(one);
            setTick((n) => n + 1);
          }}
        >
          <PaintBrushIcon className="h-4 w-4" />
        </HeadIcon>
      ) : null}
      <HeadIcon
        aria={
          copied
            ? `Paste ${copied.type} style (⌥⌘V)`
            : "Paste style: copy a style first"
        }
        disabled={!copied}
        onClick={() =>
          copied &&
          api.updateMany(
            pasteStylePatches(api.doc.layers, api.selectedIds, copied),
          )
        }
      >
        <ClipboardDocumentIcon className="h-4 w-4" />
      </HeadIcon>
    </>
  );
}

/** An on/off option as a compact chip, so three fit on one row. */
function ChipSwitch({
  checked,
  onChange,
  label,
  title,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  title?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={title ?? label}
      title={title ?? label}
      onClick={() => onChange(!checked)}
      className={
        "h-8 min-w-0 truncate rounded-[8px] border px-2 text-[12px] transition " +
        (checked
          ? "border-[var(--brand-500)] bg-[var(--brand-500)]/10 font-medium text-[var(--text-1)]"
          : "border-[var(--border-2)] text-[var(--text-3)] hover:border-[var(--border-1)] hover:text-[var(--text-1)]")
      }
    >
      {label}
    </button>
  );
}

/**
 * Several layers selected: line them up with each other (or with the canvas), space them evenly,
 * and lock, duplicate or delete them together. Each button is one undo step.
 */
function MultiPanel({ api }: { api: CanvasApi }) {
  const ids = api.selectedIds;
  const size = sizeById(api.doc.sizeId);
  const [to, setTo] = useState<"selection" | "canvas">("selection");
  const align = (m: AlignMode) =>
    api.updateMany(
      alignPatches(api.doc.layers, ids, m, to === "canvas" ? size : undefined),
    );
  const allLocked = api.selection.every((l) => l.locked);
  const lockAll = () => {
    const patches: Record<string, { locked: boolean }> = {};
    for (const id of ids) patches[id] = { locked: !allLocked };
    api.updateMany(patches);
  };
  const canSpread = api.selection.filter((l) => !l.locked).length >= 3;
  return (
    <div>
      <div className="flex items-center gap-2 border-b border-[var(--border-2)] px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="font-mono text-[9.5px] uppercase tracking-[0.12em] text-[var(--text-4)]">
            Selection
          </p>
          <p className="truncate text-[13px] font-medium text-[var(--text-1)]">
            {ids.length} layers
          </p>
        </div>
        <FlipIcons api={api} ids={ids} />
        <StyleIcons api={api} />
        <span className="mx-0.5 h-4 w-px bg-[var(--border-2)]" />
        <IconBtn onClick={() => api.duplicateMany(ids)} aria="Duplicate all">
          <Square2StackIcon className="h-4 w-4" />
        </IconBtn>
        <IconBtn onClick={lockAll} aria={allLocked ? "Unlock all" : "Lock all"}>
          {allLocked ? (
            <LockClosedIcon className="h-4 w-4" />
          ) : (
            <LockOpenIcon className="h-4 w-4" />
          )}
        </IconBtn>
        <IconBtn onClick={() => api.removeMany(ids)} aria="Delete all">
          <TrashIcon className="h-4 w-4 text-[var(--danger-500)]" />
        </IconBtn>
      </div>
      <Block title="Align">
        <Segmented
          full
          value={to}
          options={[
            { value: "selection", label: "To each other" },
            { value: "canvas", label: "To canvas" },
          ]}
          onChange={setTo}
        />
        <div className="flex items-center gap-1">
          <AlignBtn
            onClick={() => align("left")}
            aria="Align left edges"
            bar={{ x: 2.5, y: 4, w: 3.5, h: 8 }}
          />
          <AlignBtn
            onClick={() => align("center")}
            aria="Align centres horizontally"
            bar={{ x: 6.25, y: 4, w: 3.5, h: 8 }}
          />
          <AlignBtn
            onClick={() => align("right")}
            aria="Align right edges"
            bar={{ x: 10, y: 4, w: 3.5, h: 8 }}
          />
          <span className="mx-1 h-5 w-px bg-[var(--border-2)]" />
          <AlignBtn
            onClick={() => align("top")}
            aria="Align top edges"
            bar={{ x: 4, y: 2.5, w: 8, h: 3.5 }}
          />
          <AlignBtn
            onClick={() => align("middle")}
            aria="Align middles vertically"
            bar={{ x: 4, y: 6.25, w: 8, h: 3.5 }}
          />
          <AlignBtn
            onClick={() => align("bottom")}
            aria="Align bottom edges"
            bar={{ x: 4, y: 10, w: 8, h: 3.5 }}
          />
        </div>
      </Block>
      <Block title="Space evenly">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            className={btnSecondary + " disabled:opacity-45"}
            disabled={!canSpread}
            onClick={() =>
              api.updateMany(distributePatches(api.doc.layers, ids, "x"))
            }
          >
            Across
          </button>
          <button
            type="button"
            className={btnSecondary + " disabled:opacity-45"}
            disabled={!canSpread}
            onClick={() =>
              api.updateMany(distributePatches(api.doc.layers, ids, "y"))
            }
          >
            Down
          </button>
        </div>
        {canSpread ? null : (
          <p className="text-[11px] text-[var(--text-4)]">
            Select three or more unlocked layers to space them evenly.
          </p>
        )}
      </Block>
      <Block title="Same size">
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            className={btnSecondary}
            onClick={() =>
              api.updateMany(matchSizePatches(api.doc.layers, ids, "w"))
            }
          >
            Width
          </button>
          <button
            type="button"
            className={btnSecondary}
            onClick={() =>
              api.updateMany(matchSizePatches(api.doc.layers, ids, "h"))
            }
          >
            Height
          </button>
          <button
            type="button"
            className={btnSecondary}
            onClick={() =>
              api.updateMany(matchSizePatches(api.doc.layers, ids, "both"))
            }
          >
            Both
          </button>
        </div>
        <p className="text-[11px] text-[var(--text-4)]">
          Matched to the first layer you selected.
        </p>
      </Block>
      <p className="px-4 pb-4 text-[11px] text-[var(--text-4)]">
        Drag any of them to move them together. Shift-click a layer to add or
        remove it.
      </p>
    </div>
  );
}

// Align the selected layer to the artboard. The glyph is a frame (the canvas) with a bar showing
// where the layer lands — a vertical bar for horizontal aligns, a horizontal bar for vertical ones.
function AlignBtn({
  onClick,
  aria,
  bar,
}: {
  onClick: () => void;
  aria: string;
  bar: { x: number; y: number; w: number; h: number };
}) {
  return (
    <HoverTip label={aria}>
      <button
        type="button"
        onClick={onClick}
        aria-label={aria}
        className="flex h-7 w-7 items-center justify-center rounded-[6px] border border-[var(--border-2)] text-[var(--text-3)] transition hover:border-[var(--border-1)] hover:bg-[var(--surface-2)] hover:text-[var(--text-1)]"
      >
        <svg
          viewBox="0 0 16 16"
          className="h-4 w-4"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="1"
            y="1"
            width="14"
            height="14"
            rx="2"
            stroke="currentColor"
            strokeWidth="1"
            opacity="0.4"
          />
          <rect
            x={bar.x}
            y={bar.y}
            width={bar.w}
            height={bar.h}
            rx="1"
            fill="currentColor"
          />
        </svg>
      </button>
    </HoverTip>
  );
}

function TextProps({
  layer,
  u,
  brand,
}: {
  layer: TextLayer;
  u: (p: Partial<Layer>, c?: string) => void;
  brand: StudioBrand;
}) {
  const fontOptions = useMemo(() => {
    const base = FONT_OPTIONS.map((f) => ({ id: f.id, label: f.label }));
    if (brand.source !== "client") return base;
    const seen = new Set(base.map((b) => b.id));
    const extra: { id: string; label: string }[] = [];
    const add = (id: string, label: string) => {
      if (id && !seen.has(id)) {
        extra.push({ id, label });
        seen.add(id);
      }
    };
    add(brand.fontIds.display, `${brand.name} display`);
    add(brand.fontIds.body, `${brand.name} body`);
    return [...extra, ...base];
  }, [brand]);
  return (
    <>
      <Field plain label="Text">
        <textarea
          className="app-input min-h-[70px] w-full resize-y"
          value={layer.text}
          onChange={(e) => u({ text: e.target.value }, "text")}
        />
      </Field>
      <Field plain label="Font">
        <select
          className="app-select w-full"
          value={layer.font}
          onChange={(e) => u({ font: e.target.value })}
        >
          {fontOptions.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-2.5">
        <Field plain label="Size">
          <FieldInput
            value={layer.sizePx}
            min={8}
            max={400}
            suffix="px"
            onChange={(n) => u({ sizePx: n }, "size")}
          />
        </Field>
        <Field plain label="Weight">
          <select
            className="app-select w-full"
            value={layer.weight}
            onChange={(e) => u({ weight: Number(e.target.value) })}
          >
            {WEIGHTS.map((w) => (
              <option key={w.value} value={w.value}>
                {w.label}
              </option>
            ))}
          </select>
        </Field>
        <Field plain label="Line height">
          <FieldInput
            icon={<ArrowsUpDownIcon className="h-3.5 w-3.5" />}
            value={layer.lineHeight}
            min={0.8}
            max={2}
            step={0.05}
            onChange={(n) => u({ lineHeight: n }, "lh")}
          />
        </Field>
        <Field plain label="Letter spacing">
          <FieldInput
            icon={<ArrowsRightLeftIcon className="h-3.5 w-3.5" />}
            value={layer.letterSpacing}
            min={-0.1}
            max={0.5}
            step={0.01}
            suffix="em"
            onChange={(n) => u({ letterSpacing: n }, "ls")}
          />
        </Field>
      </div>
      <Field plain label="Alignment">
        <Segmented
          full
          value={layer.align}
          options={[
            { value: "left", label: "L" },
            { value: "center", label: "C" },
            { value: "right", label: "R" },
            { value: "justify", label: "J" },
          ]}
          onChange={(v) => u({ align: v })}
        />
      </Field>
      <Field plain label="Colour">
        <ColorField
          value={layer.color}
          onChange={(c) => u({ color: c }, "col")}
        />
      </Field>
      <div className="grid grid-cols-3 gap-1.5">
        <ChipSwitch
          checked={layer.uppercase}
          onChange={(v) => u({ uppercase: v })}
          label="Caps"
          title="Uppercase"
        />
        <ChipSwitch
          checked={layer.shadow}
          onChange={(v) => u({ shadow: v })}
          label="Shadow"
        />
        <ChipSwitch
          checked={!!layer.highlight}
          onChange={(v) => u({ highlight: v ? brand.colors.accent : null })}
          label="Highlight"
        />
      </div>
      {layer.highlight ? (
        <Field plain label="Highlight colour">
          <ColorField
            value={layer.highlight}
            onChange={(c) => u({ highlight: c }, "hl")}
          />
        </Field>
      ) : null}
    </>
  );
}

// Named font weights for the Weight select ("Bold" reads easier than "700").
const WEIGHTS: { value: number; label: string }[] = [
  { value: 100, label: "Thin" },
  { value: 200, label: "Extra Light" },
  { value: 300, label: "Light" },
  { value: 400, label: "Regular" },
  { value: 500, label: "Medium" },
  { value: 600, label: "Semibold" },
  { value: 700, label: "Bold" },
  { value: 800, label: "Extrabold" },
  { value: 900, label: "Black" },
];

function ImageProps({
  layer,
  api,
  u,
  brand,
}: {
  layer: ImageLayer;
  api: CanvasApi;
  u: (p: Partial<Layer>, c?: string) => void;
  brand: StudioBrand;
}) {
  // The brand's logo lockups from its design system — primary mark + any extra assets (dedup by src).
  const logoOptions = useMemo(() => brandLogoOptions(brand), [brand]);
  const showLogoPicker = layer.brandLogo && logoOptions.length > 1;
  const look = imageLook(layer);
  return (
    <>
      {showLogoPicker ? (
        <Field plain label="Brand logo" hint={brand.name}>
          <select
            className="app-select w-full"
            value={
              logoOptions.some((o) => o.dataUrl === layer.src) ? layer.src : ""
            }
            onChange={(e) =>
              e.target.value &&
              api.update(layer.id, { src: e.target.value, brandLogo: true })
            }
          >
            {!logoOptions.some((o) => o.dataUrl === layer.src) ? (
              <option value="">Custom</option>
            ) : null}
            {logoOptions.map((o) => (
              <option key={o.dataUrl} value={o.dataUrl}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <Field plain label="Image">
        <div className="flex items-center gap-3">
          <div className="h-12 w-12 shrink-0 overflow-hidden rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={layer.src}
              alt=""
              className="h-full w-full object-cover"
            />
          </div>
          <label className={btnSecondary + " cursor-pointer"}>
            Replace
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                // a replaced image is the user's own — drop the brand-logo tag so a brand switch won't overwrite it
                if (f)
                  readFileAsDataUrl(f, (url) =>
                    api.update(layer.id, { src: url, brandLogo: false }),
                  );
              }}
            />
          </label>
        </div>
      </Field>
      <div className="grid grid-cols-2 gap-2.5">
        <Field plain label="Fit">
          <Segmented
            full
            value={layer.fit}
            options={[
              { value: "cover", label: "Cover" },
              { value: "contain", label: "Contain" },
            ]}
            onChange={(v) => u({ fit: v })}
          />
        </Field>
        <Field plain label="Shape">
          <Segmented
            full
            value={look.mask}
            options={[
              { value: "none", label: "Frame" },
              { value: "circle", label: "Circle" },
            ]}
            onChange={(v) => u({ mask: v })}
          />
        </Field>
      </div>
      {look.mask === "none" ? (
        <Field plain label="Corner radius">
          <FieldInput
            value={layer.radius}
            min={0}
            max={400}
            suffix="px"
            onChange={(n) => u({ radius: n }, "rad")}
          />
        </Field>
      ) : null}
    </>
  );
}

/**
 * Crop and adjust a picture: which part stays in view and how far in it's cropped, then brightness,
 * contrast, colour and a wash of colour over the top. Every change is undoable and exports as seen.
 */
function ImageLookBlocks({
  layer,
  u,
  brand,
}: {
  layer: ImageLayer;
  u: (p: Partial<Layer>, c?: string) => void;
  brand: StudioBrand;
}) {
  const k = imageLook(layer);
  const touched =
    k.brightness !== 100 ||
    k.contrast !== 100 ||
    k.saturation !== 100 ||
    k.wash.opacity > 0;
  const washSwatches = [
    ...new Set([
      brand.colors.primary,
      brand.colors.accent,
      "#000000",
      "#FFFFFF",
    ]),
  ];
  return (
    <>
      <Block
        title="Crop"
        actions={
          k.zoom !== 100 || k.focusX !== 50 || k.focusY !== 50 ? (
            <button
              type="button"
              className="text-[11.5px] font-medium text-[var(--text-3)] hover:text-[var(--text-1)]"
              onClick={() => u({ zoom: 100, focusX: 50, focusY: 50 })}
            >
              Reset
            </button>
          ) : null
        }
      >
        <Slider
          label="Zoom"
          value={k.zoom}
          min={100}
          max={400}
          step={1}
          suffix="%"
          onChange={(n) => u({ zoom: n }, "zoom")}
        />
        <Slider
          label="Left – right"
          value={k.focusX}
          min={0}
          max={100}
          step={1}
          suffix="%"
          onChange={(n) => u({ focusX: n }, "fx")}
        />
        <Slider
          label="Top – bottom"
          value={k.focusY}
          min={0}
          max={100}
          step={1}
          suffix="%"
          onChange={(n) => u({ focusY: n }, "fy")}
        />
      </Block>
      <Block
        title="Adjust"
        actions={
          touched ? (
            <button
              type="button"
              className="text-[11.5px] font-medium text-[var(--text-3)] hover:text-[var(--text-1)]"
              onClick={() =>
                u({
                  brightness: 100,
                  contrast: 100,
                  saturation: 100,
                  wash: { ...k.wash, opacity: 0 },
                })
              }
            >
              Reset
            </button>
          ) : null
        }
      >
        <Slider
          label="Brightness"
          value={k.brightness}
          min={0}
          max={200}
          step={1}
          suffix="%"
          onChange={(n) => u({ brightness: n }, "bri")}
        />
        <Slider
          label="Contrast"
          value={k.contrast}
          min={0}
          max={200}
          step={1}
          suffix="%"
          onChange={(n) => u({ contrast: n }, "con")}
        />
        <Slider
          label="Colour"
          value={k.saturation}
          min={0}
          max={200}
          step={1}
          suffix="%"
          onChange={(n) => u({ saturation: n }, "sat")}
        />
        <Toggle
          checked={k.saturation === 0}
          onChange={(on) => u({ saturation: on ? 0 : 100 })}
          label="Black and white"
        />
        <Field plain label="Colour wash">
          <div className="flex items-center gap-1.5">
            {washSwatches.map((c) => (
              <button
                key={c}
                type="button"
                title={c}
                aria-label={`Wash with ${c}`}
                aria-pressed={k.wash.color.toLowerCase() === c.toLowerCase()}
                onClick={() =>
                  u({ wash: { color: c, opacity: k.wash.opacity || 40 } })
                }
                className={
                  "h-7 w-7 rounded-[7px] border transition " +
                  (k.wash.color.toLowerCase() === c.toLowerCase() &&
                  k.wash.opacity > 0
                    ? "border-[var(--brand-500)] ring-2 ring-[var(--brand-500)]/30"
                    : "border-[var(--border-2)]")
                }
                style={{ backgroundColor: c }}
              />
            ))}
            <div className="min-w-0 flex-1">
              <ColorField
                value={k.wash.color}
                onChange={(c) =>
                  u(
                    { wash: { color: c, opacity: k.wash.opacity || 40 } },
                    "washc",
                  )
                }
              />
            </div>
          </div>
        </Field>
        <Slider
          label="Wash strength"
          value={k.wash.opacity}
          min={0}
          max={100}
          step={1}
          suffix="%"
          onChange={(n) => u({ wash: { ...k.wash, opacity: n } }, "washo")}
        />
      </Block>
    </>
  );
}

function ShapeProps({
  layer,
  u,
  brandSwatches,
}: {
  layer: ShapeLayer;
  u: (p: Partial<Layer>, c?: string) => void;
  brandSwatches?: { label: string; fill: Fill }[];
}) {
  return (
    <>
      <Field plain label="Shape">
        <Segmented
          full
          value={layer.shape}
          options={[
            { value: "rect", label: "Rectangle" },
            { value: "ellipse", label: "Ellipse" },
          ]}
          onChange={(v) => u({ shape: v })}
        />
      </Field>
      <Field plain label="Fill">
        <BackgroundEditor
          theme={{ fill: layer.fill }}
          onChange={(t) => u({ fill: t.fill }, "fill")}
          swatches={brandSwatches}
        />
      </Field>
      {layer.shape === "rect" ? (
        <Field plain label="Corner radius">
          <FieldInput
            value={layer.radius}
            min={0}
            max={400}
            suffix="px"
            onChange={(n) => u({ radius: n }, "rad")}
          />
        </Field>
      ) : null}
      <Toggle
        checked={layer.stroke.on}
        onChange={(v) => u({ stroke: { ...layer.stroke, on: v } })}
        label="Border"
      />
      {layer.stroke.on ? (
        <div className="grid grid-cols-2 gap-2.5">
          <Field plain label="Border colour">
            <ColorField
              value={layer.stroke.color}
              onChange={(c) =>
                u({ stroke: { ...layer.stroke, color: c } }, "stroke")
              }
            />
          </Field>
          <Field plain label="Border width">
            <FieldInput
              value={layer.stroke.width}
              min={1}
              max={40}
              suffix="px"
              onChange={(n) =>
                u({ stroke: { ...layer.stroke, width: n } }, "sw")
              }
            />
          </Field>
        </div>
      ) : null}
    </>
  );
}

// A layer's row label: text layers mirror their typed text until the user renames them; everything
// else shows its name. (Double-click the label to rename — sets a custom name.)
function layerLabel(l: Layer): string {
  if (l.type === "text" && !l.customName)
    return l.text.split("\n")[0] || "Text";
  return (
    l.name ||
    (l.type === "text" ? "Text" : l.type === "image" ? "Image" : "Shape")
  );
}

function LayersList({ api }: { api: CanvasApi }) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const startRename = (l: Layer) => {
    setRenamingId(l.id);
    setDraft(layerLabel(l));
  };
  const commitRename = () => {
    if (renamingId) {
      const name = draft.trim();
      if (name) api.update(renamingId, { name, customName: true });
    }
    setRenamingId(null);
  };

  // Show front-most first (reverse of paint order).
  const ordered = [...api.doc.layers].reverse();
  if (!ordered.length)
    return (
      <p className="text-[11px] text-[var(--text-4)]">
        No layers yet — pick a template or add one.
      </p>
    );
  return (
    <div className="space-y-1">
      {ordered.map((l) => {
        const active = api.selectedIds.includes(l.id);
        const renaming = renamingId === l.id;
        return (
          <div
            key={l.id}
            className={
              "flex items-center gap-1 rounded-[8px] border px-2 py-1.5 text-[12px] transition " +
              (active
                ? "border-[var(--brand-300)] bg-[var(--surface-1)]"
                : "border-transparent hover:bg-[var(--surface-1)]")
            }
          >
            {renaming ? (
              <input
                autoFocus
                className="app-input app-input-compact min-w-0 flex-1 py-0.5 text-[12px]"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitRename();
                  else if (e.key === "Escape") setRenamingId(null);
                }}
              />
            ) : (
              <button
                type="button"
                onClick={(e) =>
                  e.shiftKey || e.metaKey || e.ctrlKey
                    ? api.toggleSelect(l.id)
                    : api.select(l.id)
                }
                onDoubleClick={() => startRename(l)}
                title="Double-click to rename · Shift-click to add to the selection"
                className={
                  "min-w-0 flex-1 truncate text-left " +
                  (l.hidden
                    ? "text-[var(--text-4)]"
                    : l.locked
                      ? "text-[var(--text-3)]"
                      : "text-[var(--text-1)]")
                }
              >
                <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-[var(--text-4)]">
                  {l.type}
                </span>{" "}
                {layerLabel(l)}
              </button>
            )}
            <IconBtn
              onClick={() => api.update(l.id, { hidden: !l.hidden })}
              aria={l.hidden ? "Show layer" : "Hide layer"}
            >
              {l.hidden ? (
                <EyeSlashIcon className="h-3.5 w-3.5 text-[var(--text-2)]" />
              ) : (
                <EyeIcon className="h-3.5 w-3.5" />
              )}
            </IconBtn>
            <IconBtn
              onClick={() => api.update(l.id, { locked: !l.locked })}
              aria={l.locked ? "Unlock layer" : "Lock layer"}
            >
              {l.locked ? (
                <LockClosedIcon className="h-3.5 w-3.5 text-[var(--text-2)]" />
              ) : (
                <LockOpenIcon className="h-3.5 w-3.5" />
              )}
            </IconBtn>
            <IconBtn onClick={() => api.reorder(l.id, 1)} aria="Bring forward">
              <ChevronUpIcon className="h-3.5 w-3.5" />
            </IconBtn>
            <IconBtn onClick={() => api.reorder(l.id, -1)} aria="Send back">
              <ChevronDownIcon className="h-3.5 w-3.5" />
            </IconBtn>
          </div>
        );
      })}
    </div>
  );
}
