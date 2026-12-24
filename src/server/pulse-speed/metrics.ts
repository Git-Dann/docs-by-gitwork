/** Turning runs into figures. Pure. */
import type { SpeedConditions, SpeedMetric, SpeedMetricKey, SpeedRating } from "@/types/pulse-speed";
import type { ShiftReading, TimedRun } from "./raw";
import { blockingTime } from "./trace";

/**
 * The emulated phone. These are the figures Google's Lighthouse uses for "slow 4G" and a
 * mid-range phone when it slows the browser itself down (rather than predicting), so a reading
 * here is comparable with one from there. Never change one without raising `SpeedLab.version`:
 * scans before and after could not be compared.
 */
export const LAB_CONDITIONS: SpeedConditions = {
  device: "mid-range phone",
  viewport: { width: 412, height: 823, scale: 1.75 },
  cpuSlowdown: 4,
  network: { label: "slow 4G", latencyMs: 562.5, downKbps: 1474.56, upKbps: 675 },
  cache: "empty",
};

export const LIMITS: Record<SpeedMetricKey, { good: number; poor: number }> = {
  lcp: { good: 2500, poor: 4000 },
  fcp: { good: 1800, poor: 3000 },
  cls: { good: 0.1, poor: 0.25 },
  tbt: { good: 200, poor: 600 },
  ttfb: { good: 800, poor: 1800 },
};

export function rate(key: SpeedMetricKey, value: number | null): SpeedRating | null {
  if (value === null) return null;
  // Judged as it is shown: "800 ms" cannot miss a limit of 800.
  const shown = key === "cls" ? Math.round(value * 100) / 100 : Math.round(value / 10) * 10;
  return shown <= LIMITS[key].good ? "good" : shown <= LIMITS[key].poor ? "needs-work" : "poor";
}

/** The middle reading. With an even number, the lower of the two in the middle: a real reading, not an average of two. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

/** Layout shift as browsers score it: the worst burst (gaps under 1 s, 5 s at most). */
export function clsOf(shifts: ShiftReading[]): number {
  let worst = 0, burst = 0, first = 0, last = 0;
  for (const s of [...shifts].sort((a, b) => a.atMs - b.atMs)) {
    if (s.recentInput) continue;
    if (burst > 0 && s.atMs - last < 1000 && s.atMs - first < 5000) burst += s.score;
    else { burst = s.score; first = s.atMs; }
    last = s.atMs;
    worst = Math.max(worst, burst);
  }
  return worst;
}

const valuesOf: Record<SpeedMetricKey, (r: TimedRun) => number | null> = {
  lcp: (r) => r.page.lcp?.ms ?? null,
  fcp: (r) => r.page.fcpMs,
  cls: (r) => (r.page.fcpMs === null ? null : clsOf(r.page.shifts)),
  tbt: (r) => (r.page.fcpMs === null ? null : blockingTime(r.page.longTasks, r.page.fcpMs, r.endMs)),
  ttfb: (r) => r.page.ttfbMs,
};

const tidy = (key: SpeedMetricKey, v: number) => (key === "cls" ? Math.round(v * 1000) / 1000 : Math.round(v));

export function summariseRuns(runs: TimedRun[]): Record<SpeedMetricKey, SpeedMetric> {
  const one = (key: SpeedMetricKey): SpeedMetric => {
    const values = runs.map(valuesOf[key]).filter((v): v is number => v !== null && Number.isFinite(v)).map((v) => tidy(key, v));
    const value = median(values);
    return { value, min: values.length ? Math.min(...values) : null, max: values.length ? Math.max(...values) : null, rating: rate(key, value) };
  };
  return { lcp: one("lcp"), fcp: one("fcp"), cls: one("cls"), tbt: one("tbt"), ttfb: one("ttfb") };
}

/** The run whose main content appeared at the median: the one the breakdowns describe. */
export function typicalRun(runs: TimedRun[]): TimedRun {
  const target = median(runs.map((r) => valuesOf.lcp(r)).filter((v): v is number => v !== null));
  return runs.find((r) => target !== null && valuesOf.lcp(r) === target) ?? runs[0];
}

/** Within a fifth of the median, or a quarter of a second for a page that is quick anyway. */
export function isSteady(runs: TimedRun[]): boolean | null {
  const values = runs.map((r) => valuesOf.lcp(r)).filter((v): v is number => v !== null);
  if (values.length < 2) return null;
  const spread = Math.max(...values) - Math.min(...values);
  return spread <= Math.max(250, (median(values) ?? 0) * 0.2);
}

/** How long a number of bytes takes on the emulated connection. */
export function bytesToMs(bytes: number): number {
  return Math.round((bytes * 8) / LAB_CONDITIONS.network.downKbps);
}
