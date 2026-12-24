"use client";

import { cn } from "@/lib/format";
import { STATUS_WORDS, type JourneyRunSummary, type RunStatus } from "@/lib/pulse-journeys/steps";

const BADGE: Record<RunStatus | "NEVER", string> = {
  PASSED: "border-[var(--success-500)] text-[var(--success-text)]",
  FAILED: "border-[var(--danger-500)] text-[var(--danger-500)]",
  COULD_NOT_RUN: "border-[var(--border-1)] text-[var(--text-3)]",
  RUNNING: "border-[var(--brand-600)] text-[var(--brand-600)]",
  NEVER: "border-[var(--border-2)] text-[var(--text-4)]",
};

export function JourneyBadge({ status }: { status: RunStatus | null }) {
  return (
    <span className={cn("inline-flex shrink-0 rounded-[4px] border px-2 py-0.5 text-[11px] font-semibold uppercase", BADGE[status ?? "NEVER"])}>
      {status ? STATUS_WORDS[status] : "Not run yet"}
    </span>
  );
}

const BAR: Record<RunStatus, string> = {
  PASSED: "h-5 bg-[var(--success-500)]",
  FAILED: "h-5 bg-[var(--danger-500)]",
  COULD_NOT_RUN: "h-2.5 bg-[var(--border-1)]",
  RUNNING: "h-2.5 animate-pulse bg-[var(--brand-600)]",
};

export function when(iso: string | null): string {
  if (!iso) return "never";
  const min = Math.floor((Date.now() - Date.parse(iso)) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return `${Math.floor(min / 60)} h ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
export const seconds = (ms: number | null) => (ms === null ? "" : ms < 1_000 ? `${ms} ms` : `${(ms / 1_000).toFixed(1)} s`);

/**
 * The latest runs, oldest on the left. Height as well as colour tells an answer from "couldn't
 * check", so it reads without colour. Press one to see that run.
 */
export function RunStrip({ runs, selected, onSelect, max = 24 }: { runs: JourneyRunSummary[]; selected?: string | null; onSelect?: (id: string) => void; max?: number }) {
  if (runs.length === 0) return null;
  return (
    <div className="flex h-7 items-end gap-0.5" role="group" aria-label="Recent runs, oldest first">
      {runs.slice(0, max).reverse().map((r) => {
        const label = `${STATUS_WORDS[r.status]}, ${new Date(r.startedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}${r.failedStep ? `, step ${r.failedStep}` : ""}`;
        const bar = <span className={cn("block w-1.5 rounded-[2px]", BAR[r.status], selected === r.id && "ring-2 ring-[var(--text-2)] ring-offset-1 ring-offset-[var(--surface-0)]")} />;
        return onSelect ? (
          <button key={r.id} type="button" title={label} aria-label={label} aria-pressed={selected === r.id} onClick={() => onSelect(r.id)} className="flex h-7 items-end px-px">{bar}</button>
        ) : <span key={r.id} title={label}>{bar}</span>;
      })}
    </div>
  );
}
