import type { SpeedWeightType } from "@/types/pulse-speed";
import type { Inspection, NetRequest, TimedRun } from "../raw";

export const HOME = "https://shop.example/";

export function net(path: string, type: SpeedWeightType, more: Partial<NetRequest> = {}): NetRequest {
  return {
    url: new URL(path, HOME).href, type, startMs: 0, responseMs: 500, endMs: 600, status: 200, mime: "", protocol: "h2", headers: {}, bytes: 4_000, decodedBytes: 12_000,
    redirects: [], mainDocument: false, blocking: false, priority: "High", skipped: false, ...more,
  };
}

export const inspection = (): Inspection => ({
  net: [net("/", "html", { mainDocument: true })], images: [], probes: [], js: [], css: [], fonts: [], animations: [], libraries: [], sameFiles: [], gzipped: [], serverMs: 80,
});

export function run(o: { fcp?: number; lcp?: number; lcpUrl?: string | null; lazy?: boolean; tasks?: number[]; net?: NetRequest[]; cls?: number; causedBy?: string }): TimedRun {
  const element = { selector: "h1", tag: "h1", text: "Hello" };
  return {
    page: {
      ttfbMs: 600, fcpMs: o.fcp ?? 900,
      lcp: { ms: o.lcp ?? 1200, url: o.lcpUrl ?? null, element, width: 300, height: 100, lazy: o.lazy ?? false, priorityHigh: false },
      shifts: o.cls ? [{ score: o.cls, atMs: 2000, recentInput: false, sources: [{ element, movedPx: 90, area: 9000 }] }] : [],
      longTasks: (o.tasks ?? []).map((durationMs, i) => ({ startMs: 3000 + i * 1000, durationMs })),
      imageLoads: o.causedBy ? [{ url: o.causedBy, atMs: 1990, hasSize: false, height: 90 }] : [],
      fontLoads: [],
    },
    net: [net("/", "html", { mainDocument: true }), ...(o.net ?? [])], trace: null, endMs: 9000, cutShort: false, frames: [],
  };
}
