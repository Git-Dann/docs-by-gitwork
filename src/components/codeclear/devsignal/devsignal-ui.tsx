"use client";

import { cn } from "@/lib/format";

/**
 * Foundry-native flourishes for the DevSignal admin — used INSIDE the widget-card
 * grammar (never replacing it): a colour-coded meter (DESIGN widget-progress), its tones, and
 * the line shown when something fails to load.
 */

export type Tone = "success" | "brand" | "warning" | "danger" | "steel";

export const TONE_FILL: Record<Tone, string> = {
  success: "bg-emerald-500",
  brand: "bg-[var(--brand-600)]",
  warning: "bg-amber-500",
  danger: "bg-rose-500",
  steel: "bg-[var(--text-4)]",
};

export const TONE_STROKE: Record<Tone, string> = {
  success: "#10b981",
  brand: "var(--brand-600)",
  warning: "#f59e0b",
  danger: "#f43f5e",
  steel: "#94a3b8",
};

/** Score 0–100 → tone. */
export function scoreTone(score: number): Tone {
  if (score >= 80) return "success";
  if (score >= 65) return "brand";
  if (score >= 45) return "warning";
  return "danger";
}

/** Thin colour-coded progress meter (DESIGN widget-progress). */
export function Meter({ value, tone = "brand", className }: { value: number; tone?: Tone; className?: string }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-2)]", className)}>
      <div className={cn("h-full rounded-full transition-[width] duration-500", TONE_FILL[tone])} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** A failed load says so. An empty list would read as "there are none". */
export function LoadError({ what }: { what: string }) {
  return (
    <p role="alert" className="text-sm text-[var(--danger-500)]">
      Couldn&apos;t load {what}. Refresh the page to try again.
    </p>
  );
}
