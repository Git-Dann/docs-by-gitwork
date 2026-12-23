"use client";

// Shared control widgets for the visual Studio modes (Screenshots + App Icons): a range Slider, a
// hex ColorField, and the BackgroundEditor (preset swatches + solid/linear/radial fill editor).
// Kept mode-agnostic so both workspaces reuse them without duplication.

import { useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { Field, Segmented, Toggle, commitNumberDraft, liveNumberDraft } from "./studio-ui";
import { BACKGROUND_PRESETS, DEFAULT_SPOTLIGHT, fillBase, resolveFill, type BackgroundTheme, type Fill, type Spotlight } from "./screenshots/config";

export function Slider({
  label,
  value,
  min,
  max,
  step,
  suffix,
  onChange,
}: {
  label?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onChange: (v: number) => void;
}) {
  // §430: the typed text, held while the box has focus (null = show the prop). Clamping each
  // keystroke turned 48 in a min-24 slider into 24 → 248 → the max; now it clamps on blur/Enter,
  // the FieldInput way, and a value already in range still moves the track live.
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <div>
      {label ? (
        <div className="mb-1 flex items-baseline justify-between gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--text-3)]">{label}</span>
          {/* the readout is editable — click and type an exact value rather than nudging the track */}
          <span className="flex items-baseline font-mono text-[10px] tabular-nums text-[var(--text-4)]">
            <input
              type="number"
              min={min}
              max={max}
              step={step}
              value={draft ?? (Number.isInteger(value) ? value : Number(value.toFixed(2)))}
              onChange={(e) => {
                setDraft(e.target.value);
                const live = liveNumberDraft(e.target.value, min, max);
                if (live !== null) onChange(live);
              }}
              onBlur={() => {
                if (draft === null) return;
                const n = commitNumberDraft(draft, min, max);
                if (n !== null && n !== value) onChange(n);
                setDraft(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              onFocus={(e) => e.currentTarget.select()}
              aria-label={label}
              className="w-10 bg-transparent text-right tabular-nums text-[var(--text-3)] outline-none focus:text-[var(--text-1)] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            {suffix ?? ""}
          </span>
        </div>
      ) : null}
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="studio-range" />
    </div>
  );
}

/** "#rgb", "#rrggbb" or "#rrggbbaa" → the opaque colour and its opacity (0–100), else null. */
export function splitHexAlpha(value: string): { hex: string; alpha: number } | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value.trim());
  if (!m) return null;
  const h = m[1];
  if (h.length === 3) return { hex: `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`.toLowerCase(), alpha: 100 };
  if (h.length === 6) return { hex: `#${h}`.toLowerCase(), alpha: 100 };
  return { hex: `#${h.slice(0, 6)}`.toLowerCase(), alpha: Math.round((parseInt(h.slice(6), 16) / 255) * 100) };
}

/** The colour back as hex: six digits when opaque, eight with the opacity otherwise. */
export function joinHexAlpha(hex: string, alpha: number): string {
  const a = Math.min(100, Math.max(0, Math.round(alpha)));
  if (a >= 100) return hex;
  return `${hex}${Math.round((a / 100) * 255).toString(16).padStart(2, "0")}`;
}

const CHECKER = "repeating-conic-gradient(#d4d4d8 0% 25%, #ffffff 0% 50%) 50% / 8px 8px";

/** A colour with its opacity: the swatch opens the picker, the text takes any hex, and the
 *  slider under it sets how see-through the colour is (stored as #rrggbbaa). */
export function ColorField({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  const parsed = splitHexAlpha(value);
  const hex = parsed?.hex ?? "#000000";
  const alpha = parsed?.alpha ?? 100;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <span className="relative h-8 w-9 shrink-0 overflow-hidden rounded-[6px] border border-[var(--border-1)]" style={{ background: CHECKER }}>
          <span aria-hidden className="pointer-events-none absolute inset-0.5 rounded-[4px]" style={{ backgroundColor: parsed ? value : hex }} />
          <input
            type="color"
            value={hex}
            aria-label="Colour"
            onChange={(e) => onChange(joinHexAlpha(e.target.value, alpha))}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </span>
        <input aria-label="Colour code" className="app-input w-full min-w-0 font-mono text-[12px]" value={value} onChange={(e) => onChange(e.target.value)} />
      </div>
      <div className="flex items-center gap-2" title="Opacity">
        <span className="relative flex h-4 flex-1 items-center">
          <span aria-hidden className="absolute inset-x-0 h-2.5 overflow-hidden rounded-full border border-[var(--border-1)]" style={{ background: CHECKER }}>
            <span className="absolute inset-0" style={{ backgroundImage: `linear-gradient(90deg, ${hex}00, ${hex})` }} />
          </span>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={alpha}
            aria-label="Opacity"
            onChange={(e) => onChange(joinHexAlpha(hex, Number(e.target.value)))}
            className="studio-alpha absolute inset-0 h-full w-full cursor-pointer appearance-none bg-transparent"
          />
        </span>
        <span className="w-9 shrink-0 text-right text-[11px] tabular-nums text-[var(--text-3)]">{alpha}%</span>
      </div>
    </div>
  );
}

function gradientStops(fill: Fill): { color: string; at: number }[] {
  if (fill.kind === "solid") return [{ color: fill.color, at: 0 }, { color: "#0A1533", at: 100 }];
  return fill.stops.length >= 2 ? fill.stops : [{ color: fillBase(fill), at: 0 }, { color: "#0A1533", at: 100 }];
}
function resolveSwatch(fill: Fill): CSSProperties {
  if (fill.kind === "solid") return { backgroundColor: fill.color };
  const stops = fill.stops.map((s) => `${s.color} ${s.at}%`).join(", ");
  return fill.kind === "linear" ? { backgroundImage: `linear-gradient(${fill.angle}deg, ${stops})` } : { backgroundImage: `radial-gradient(circle, ${stops})` };
}

export function BackgroundEditor({
  theme,
  onChange,
  presets = true,
  swatches,
}: {
  theme: BackgroundTheme;
  onChange: (t: BackgroundTheme) => void;
  presets?: boolean;
  // When provided (e.g. a client's brand palette), these replace the built-in preset swatches.
  swatches?: { label: string; fill: Fill }[];
}) {
  const fill = theme.fill;
  // Every change keeps the spotlight, so picking a swatch or a gradient type doesn't lose it.
  const setFill = (f: Fill) => onChange({ fill: { ...f, spotlight: fill.spotlight } });
  const setStop = (i: number, color: string) => {
    if (fill.kind === "solid") return;
    setFill({ ...fill, stops: fill.stops.map((s, j) => (j === i ? { ...s, color } : s)) });
  };
  const shownSwatches = swatches ?? (presets ? BACKGROUND_PRESETS.map((p) => ({ label: p.label, fill: p.theme.fill })) : []);
  return (
    <div className="space-y-3">
      {shownSwatches.length ? (
        <div className="flex flex-wrap gap-2">
          {shownSwatches.map((p, i) => (
            <button key={`${p.label}-${i}`} type="button" title={p.label} onClick={() => setFill(p.fill)} className="h-8 w-8 rounded-[8px] border border-[var(--border-1)] transition hover:border-[var(--text-4)]" style={resolveSwatch(p.fill)} />
          ))}
        </div>
      ) : null}
      <Segmented
        full
        value={fill.kind}
        options={[{ value: "solid", label: "Solid" }, { value: "linear", label: "Linear" }, { value: "radial", label: "Radial" }]}
        onChange={(k) => {
          if (k === "solid") setFill({ kind: "solid", color: fillBase(fill) });
          else if (k === "linear") setFill({ kind: "linear", angle: 155, stops: gradientStops(fill) });
          else setFill({ kind: "radial", shape: "circle", stops: gradientStops(fill) });
        }}
      />
      {fill.kind === "solid" ? (
        <ColorField value={fill.color} onChange={(c) => setFill({ kind: "solid", color: c })} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Field label="From">
              <ColorField value={fill.stops[0].color} onChange={(c) => setStop(0, c)} />
            </Field>
            <Field label="To">
              <ColorField value={fill.stops[1]?.color ?? "#000000"} onChange={(c) => setStop(1, c)} />
            </Field>
          </div>
          {fill.kind === "linear" ? (
            <Slider label="Angle" value={fill.angle} min={0} max={360} step={5} suffix="°" onChange={(v) => setFill({ ...fill, angle: v })} />
          ) : (
            <Segmented full value={fill.shape} options={[{ value: "circle", label: "Circle" }, { value: "ellipse", label: "Ellipse" }]} onChange={(shape) => setFill({ ...fill, shape })} />
          )}
        </>
      )}
      <Toggle checked={!!fill.spotlight} onChange={(on) => onChange({ fill: { ...fill, spotlight: on ? DEFAULT_SPOTLIGHT : undefined } })} label="Spotlight" />
      {fill.spotlight ? <SpotlightControls fill={fill} onChange={(spotlight) => onChange({ fill: { ...fill, spotlight } })} /> : null}
    </div>
  );
}

/** Drag the dot on the small preview to place the spotlight; the slider sets how bright it is. */
function SpotlightControls({ fill, onChange }: { fill: Fill; onChange: (s: Spotlight) => void }) {
  const spot = fill.spotlight ?? DEFAULT_SPOTLIGHT;
  const pad = useRef<HTMLDivElement>(null);
  const place = (e: ReactPointerEvent) => {
    const r = pad.current?.getBoundingClientRect();
    if (!r) return;
    const clamp = (n: number) => Math.round(Math.max(0, Math.min(100, n)));
    onChange({ ...spot, x: clamp(((e.clientX - r.left) / r.width) * 100), y: clamp(((e.clientY - r.top) / r.height) * 100) });
  };
  return (
    <div className="flex items-center gap-3">
      <div
        ref={pad}
        role="slider"
        aria-label="Spotlight position"
        aria-valuenow={spot.x}
        aria-valuetext={`${spot.x}% across, ${spot.y}% down`}
        tabIndex={0}
        className="relative h-[72px] w-[72px] shrink-0 cursor-crosshair touch-none overflow-hidden rounded-[10px] border border-[var(--border-1)]"
        style={resolveFill(fill)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          place(e);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) place(e);
        }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 10 : 2;
          const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
          if (!d) return;
          e.preventDefault();
          onChange({ ...spot, x: Math.max(0, Math.min(100, spot.x + d[0])), y: Math.max(0, Math.min(100, spot.y + d[1])) });
        }}
      >
        <span className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.35)]" style={{ left: `${spot.x}%`, top: `${spot.y}%` }} />
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <Slider label="Strength" value={spot.strength} min={5} max={100} step={1} suffix="%" onChange={(strength) => onChange({ ...spot, strength })} />
        <p className="text-[11px] text-[var(--text-4)]">Drag the dot to move it.</p>
      </div>
    </div>
  );
}
