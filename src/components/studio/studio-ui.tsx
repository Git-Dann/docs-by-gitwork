"use client";

// Shared, mode-agnostic control-rail primitives for Studio. Extracted verbatim from
// studio-workspace.tsx so both the Social and App-Screenshots modes reuse them without
// duplication. Purely presentational — no Studio domain logic lives here.

import {
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

// The design system's buttons (DESIGN.md: every button is `app-button` + a variant + a size).
// Studio used to hand-roll these; these aliases keep the call sites unchanged while adopting the
// real system (correct height, 6px radius, focus ring, press + disabled states).
export const btnPrimary = "app-button app-button-primary app-button-sm";
export const btnSecondary = "app-button app-button-secondary app-button-sm";

export function PanelHeader({ label }: { label: string }) {
  return (
    <div className="border-b border-[var(--border-2)] px-5 py-3.5">
      <span className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--text-3)]">
        {label}
      </span>
    </div>
  );
}

export function Field({
  label,
  hint,
  plain,
  children,
}: {
  label: string;
  hint?: string;
  plain?: boolean;
  children: ReactNode;
}) {
  // `plain` = the quieter, sentence-case label (Figma-style compact panels); default is the
  // mono/uppercase rail label used elsewhere in Studio.
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span
          className={
            plain
              ? "text-[11px] font-medium text-[var(--text-3)]"
              : "text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--text-3)]"
          }
        >
          {label}
        </span>
        {hint ? (
          <span className="text-[10px] text-[var(--text-4)]">{hint}</span>
        ) : null}
      </div>
      {children}
    </div>
  );
}

// Compact numeric field — a boxed input (matching .app-input) with an optional leading icon and a
// trailing unit. The Figma-panel alternative to a full-width slider: type a value, ↑/↓ to step, or
// DRAG left/right across the field to scrub it (hold Shift for ×10). A plain click still focuses the
// input to type; a drag past a few px takes over and scrubs instead.
const SCRUB_PX_PER_STEP = 4;

/** A typed number's draft, parsed for committing: clamped into range (rounded too if asked), or
 *  null when the field is empty or not a number, which means "keep the old value". */
export function commitNumberDraft(draft: string, min: number, max: number, opts?: { round?: boolean }): number | null {
  if (draft.trim() === "") return null;
  const n = Number(draft);
  if (!Number.isFinite(n)) return null;
  const v = opts?.round ? Math.round(n) : n;
  return Math.min(max, Math.max(min, v));
}

/** The number to show live while someone is still typing: only a value already in range. Clamping
 *  each keystroke turned "24" in a min-8 field into 84 (the "2" became 8 and the 4 was appended),
 *  and an emptied field snapped straight back to the minimum. */
export function liveNumberDraft(draft: string, min: number, max: number): number | null {
  if (draft.trim() === "") return null;
  const n = Number(draft);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

export function FieldInput({
  value,
  onChange,
  min,
  max,
  step = 1,
  suffix,
  icon,
}: {
  value: number;
  onChange: (n: number) => void;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  icon?: ReactNode;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const drag = useRef<{ x: number; v: number; active: boolean } | null>(null);
  // What is typed, kept as text while the field has focus; clamped and committed on blur or Enter.
  const [draft, setDraft] = useState<string | null>(null);

  const clampSnap = (v: number) => {
    const c = Math.min(max, Math.max(min, v));
    return Number((Math.round(c / step) * step).toFixed(4));
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    drag.current = { x: e.clientX, v: value, active: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (!d.active) {
      if (Math.abs(dx) < 3) return; // let a plain click through to focus/type
      d.active = true;
      inputRef.current?.blur();
      document.body.style.userSelect = "none";
      window.getSelection()?.removeAllRanges();
    }
    e.preventDefault();
    const steps = Math.round(dx / SCRUB_PX_PER_STEP) * (e.shiftKey ? 10 : 1);
    onChange(clampSnap(d.v + steps * step));
  };
  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (d?.active) document.body.style.userSelect = "";
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
  };

  return (
    <div
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      title="Drag to adjust · click to type · Shift for ×10"
      className="flex min-h-9 touch-none cursor-ew-resize items-center gap-1.5 rounded-[6px] border border-[var(--border-1)] bg-[var(--surface-0)] px-3 shadow-[var(--shadow-xs)] transition focus-within:border-[var(--brand-400)]"
    >
      {icon ? (
        <span className="pointer-events-none flex h-4 w-4 shrink-0 items-center justify-center text-[var(--text-4)]">
          {icon}
        </span>
      ) : null}
      <input
        ref={inputRef}
        type="number"
        value={draft ?? (Number.isInteger(value) ? value : Number(value.toFixed(3)))}
        min={min}
        max={max}
        step={step}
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
        className="min-w-0 flex-1 cursor-ew-resize bg-transparent text-[14px] tabular-nums text-[var(--text-1)] outline-none focus:cursor-text [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      {suffix ? (
        <span className="pointer-events-none shrink-0 text-[12px] text-[var(--text-4)]">
          {suffix}
        </span>
      ) : null}
    </div>
  );
}

export function SectionRule({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 pt-1">
      <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--text-4)]">
        {label}
      </span>
      <span className="h-px flex-1 bg-[var(--border-2)]" />
    </div>
  );
}

export function NumberInput({
  value,
  onChange,
  min = 100,
  max = 5000,
}: {
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
}) {
  // Same draft-then-commit as FieldInput: with min 100, clamping per keystroke made it impossible to
  // type 1080 (the "1" snapped to 100 straight away).
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="number"
      className="app-input w-full"
      value={draft ?? value}
      min={min}
      max={max}
      onChange={(e) => {
        setDraft(e.target.value);
        const live = liveNumberDraft(e.target.value, min, max);
        if (live !== null) onChange(Math.round(live));
      }}
      onBlur={() => {
        if (draft === null) return;
        const n = commitNumberDraft(draft, min, max, { round: true });
        if (n !== null && n !== value) onChange(n);
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
}

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5 text-[13px] text-[var(--text-2)]">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={
          "relative h-[22px] w-[38px] shrink-0 rounded-full transition " +
          (checked ? "bg-[var(--brand-700)]" : "bg-[var(--border-1)]")
        }
      >
        <span
          className={
            "absolute top-[3px] h-4 w-4 rounded-full bg-white shadow transition-all " +
            (checked ? "left-[19px]" : "left-[3px]")
          }
        />
      </button>
      {label}
    </label>
  );
}

/**
 * A label that shows straight away when an icon button is hovered or focused. It is drawn
 * through a portal, in fixed position below the button and kept inside the window, so the
 * inspector's scrolling panel cannot clip it (a native `title` takes a second and is easy to miss).
 */
export function HoverTip({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const show = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setAt({ x: r.left + r.width / 2, y: r.bottom + 6 });
  };
  const hide = () => setAt(null);
  const tip = useRef<HTMLSpanElement>(null);
  // Centre under the button, then keep the whole label inside the window.
  useLayoutEffect(() => {
    const el = tip.current;
    if (!el || !at) return;
    const w = el.offsetWidth;
    el.style.left = `${Math.max(8, Math.min(at.x - w / 2, window.innerWidth - 8 - w))}px`;
  }, [at]);
  return (
    <span
      className="inline-flex"
      onPointerEnter={(e) => show(e.currentTarget)}
      onPointerLeave={hide}
      onFocus={(e) => show(e.currentTarget)}
      onBlur={hide}
      onPointerDown={hide}
    >
      {children}
      {at && typeof document !== "undefined"
        ? createPortal(
            <span
              ref={tip}
              role="tooltip"
              data-studio-tip=""
              style={{ position: "fixed", top: at.y, left: at.x }}
              className="pointer-events-none z-[1000] whitespace-nowrap rounded-md bg-[#101828] px-2 py-1 text-[11px] font-medium text-white shadow-[0_6px_18px_rgba(16,24,40,0.2)]"
            >
              {label}
            </span>,
            document.body,
          )
        : null}
    </span>
  );
}

/** The house hover for a small icon button: a visible fill, darker ink. */
export const iconBtnClass =
  "flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-3)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text-1)] focus-visible:bg-[var(--surface-2)] focus-visible:text-[var(--text-1)]";

export function IconBtn({
  onClick,
  aria,
  children,
}: {
  onClick: () => void;
  aria: string;
  children: ReactNode;
}) {
  return (
    <HoverTip label={aria}>
      <button
        type="button"
        onClick={onClick}
        aria-label={aria}
        className={iconBtnClass}
      >
        {children}
      </button>
    </HoverTip>
  );
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  full,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  full?: boolean;
}) {
  return (
    <div
      className={
        (full ? "grid w-full " : "inline-flex ") +
        "rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] p-0.5"
      }
      style={
        full
          ? { gridTemplateColumns: `repeat(${options.length}, 1fr)` }
          : undefined
      }
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            onClick={() => onChange(o.value)}
            className={
              "rounded-[6px] px-2.5 py-1 text-[12px] font-medium transition " +
              (active
                ? "bg-[var(--surface-0)] text-[var(--text-1)] shadow-sm"
                : "text-[var(--text-3)] hover:text-[var(--text-1)]")
            }
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Tabs across the top of a Studio rail. Equal-width, with the active one in full ink and a brand
 * bar under it, so which tab you're on reads at a glance (the old pill was near-invisible).
 */
export function RailTabs<T extends string>({
  value,
  tabs,
  onChange,
  label,
}: {
  value: T;
  tabs: readonly { id: T; label: string; count?: number }[];
  onChange: (id: T) => void;
  label: string;
}) {
  return (
    <div
      className="flex border-b border-[var(--border-2)]"
      role="tablist"
      aria-label={label}
    >
      {tabs.map((t) => {
        const active = value === t.id;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(t.id)}
            className={
              "relative inline-flex flex-1 items-center justify-center gap-1.5 px-3 py-3 text-[13px] transition " +
              (active
                ? "font-semibold text-[var(--text-1)]"
                : "bg-[var(--surface-1)] font-medium text-[var(--text-4)] hover:text-[var(--text-2)]")
            }
          >
            {t.label}
            {t.count !== undefined ? (
              <span
                className={
                  "rounded-full px-1.5 font-mono text-[10.5px] " +
                  (active
                    ? "bg-[var(--brand-600)] text-white"
                    : "bg-[var(--surface-0)] text-[var(--text-4)]")
                }
              >
                {t.count}
              </span>
            ) : null}
            <span
              aria-hidden
              className={
                "absolute inset-x-3 bottom-[-1px] h-[2px] rounded-full transition " +
                (active ? "bg-[var(--brand-600)]" : "bg-transparent")
              }
            />
          </button>
        );
      })}
    </div>
  );
}
