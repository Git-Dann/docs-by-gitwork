/** This scan's speed against the one before. Pure. */
import type { SpeedLab } from "@/types/pulse-speed";

export interface SpeedChange {
  verdict: "faster" | "slower" | "same";
  /** Milliseconds between the two typical loads. */
  byMs: number;
  before: number;
  /** The two were measured with the server under different load, so read it with care. */
  unequal: boolean;
}

/** Null when there is nothing fair to compare: no earlier reading, or a different page. */
export function compareSpeed(now: SpeedLab, before: SpeedLab | null | undefined): SpeedChange | null {
  if (!before || before.version !== now.version) return null;
  const page = (u: string) => u.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
  if (page(before.url) !== page(now.url)) return null;
  const a = before.metrics.lcp, b = now.metrics.lcp;
  if (a.value === null || b.value === null) return null;
  const unequal = !!now.hostSpeed && !!before.hostSpeed && Math.max(now.hostSpeed, before.hostSpeed) / Math.min(now.hostSpeed, before.hostSpeed) > 1.5;
  const byMs = Math.abs(b.value - a.value);
  // A change smaller than the loads' own spread is not a change.
  const overlap = (a.min ?? a.value) <= (b.max ?? b.value) && (b.min ?? b.value) <= (a.max ?? a.value);
  const verdict = overlap || byMs < Math.max(200, a.value * 0.1) ? "same" : b.value < a.value ? "faster" : "slower";
  return { verdict, byMs, before: a.value, unequal };
}
