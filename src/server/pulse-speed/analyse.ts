/** One inspection and a few timed runs in, the stored result out. Pure. */
import type { SpeedFilmstrip, SpeedLab, SpeedLcp, SpeedShift, SpeedThirdParty, SpeedWeight, SpeedWeightType, SpeedWaterfallRow } from "@/types/pulse-speed";
import {
  blockingRequests, busyMainThread, companyNote, duplicateLibraries, fontsBlockingText, heavyAnimations, imageSavings, lateMainImage, layoutMoves,
  offscreenImages, oldImageFormats, oversizedImages, rankFindings, redirectChains, renderBlocking, shortCache, slowServer, thirdPartyCost, uncompressedText, unusedBytes, unusedCode,
} from "./findings";
import { isSteady, LAB_CONDITIONS, summariseRuns, typicalRun } from "./metrics";
import type { Inspection, NetRequest, TimedRun } from "./raw";
import { companyFor } from "./third-parties";
import { fileName } from "./words";

export const SPEED_LAB_MAX_BYTES = 60_000;
const FILMSTRIP_FRAMES = 8;
const FILMSTRIP_MAX_BYTES = 34_000;
const WATERFALL_ROWS = 20;

const clip = (u: string, max = 200) => (u.length > max ? `${u.slice(0, max - 1)}…` : u);

export function lcpOf(run: TimedRun): SpeedLcp | null {
  const l = run.page.lcp;
  if (!l) return null;
  const ttfb = run.page.ttfbMs;
  const file = l.url ? run.net.find((r) => r.url === l.url && r.endMs !== null) : undefined;
  let parts: SpeedLcp["parts"] = null;
  if (ttfb !== null) {
    const clamp = (v: number) => Math.min(l.ms, Math.max(0, v));
    const server = clamp(ttfb);
    // A picture inside the page (data:) or already drawn has no download of its own.
    const start = file ? Math.max(server, clamp(file.startMs)) : server;
    const end = file ? Math.max(start, clamp(file.endMs!)) : start;
    parts = { serverMs: Math.round(server), loadDelayMs: Math.round(start - server), loadMs: Math.round(end - start), renderDelayMs: Math.round(l.ms - end) };
  }
  return { element: l.element, url: l.url && /^https?:/i.test(l.url) ? l.url : null, width: l.width, height: l.height, lazy: l.lazy, priorityHigh: l.priorityHigh, parts };
}

export function shiftsOf(run: TimedRun): SpeedShift[] {
  return run.page.shifts
    .filter((x) => !x.recentInput && x.sources.length > 0 && x.score >= 0.005)
    .map((x) => {
      const biggest = [...x.sources].sort((a, b) => b.area * b.movedPx - a.area * a.movedPx)[0];
      const image = run.page.imageLoads.find((i) => !i.hasSize && i.height >= 10 && i.atMs <= x.atMs + 60 && i.atMs >= x.atMs - 600);
      const font = run.page.fontLoads.find((f) => f.atMs <= x.atMs + 60 && f.atMs >= x.atMs - 300);
      return {
        score: Math.round(x.score * 1000) / 1000,
        atMs: Math.round(x.atMs),
        element: biggest.element,
        movedPx: Math.round(biggest.movedPx),
        cause: image
          ? `Just before that, ${fileName(image.url)} finished loading, and it has no width and height set.`
          : font ? `Just before that, the font ${font.family} arrived and the text changed size.` : null,
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
}

export function weigh(net: NetRequest[]): SpeedLab["weight"] {
  // The same file asked for twice comes from memory the second time, and weighs nothing.
  const real = net.filter((r) => !r.skipped && r.bytes > 0);
  const byType = new Map<SpeedWeightType, SpeedWeight>();
  for (const r of real) {
    const row = byType.get(r.type) ?? { type: r.type, bytes: 0, requests: 0 };
    row.bytes += r.bytes;
    row.requests += 1;
    byType.set(r.type, row);
  }
  const rows = [...byType.values()].sort((a, b) => b.bytes - a.bytes);
  return { totalBytes: rows.reduce((a, r) => a + r.bytes, 0), requests: real.length, byType: rows };
}

export function thirdPartiesOf(net: NetRequest[], run: TimedRun, pageUrl: string): SpeedThirdParty[] {
  const found = new Map<string, SpeedThirdParty>();
  const add = (url: string, bytes: number, requests: number, ms: number) => {
    const c = companyFor(url, pageUrl);
    if (!c) return;
    const row = found.get(c.name) ?? { name: c.name, purpose: c.purpose, hosting: c.hosting, bytes: 0, requests: 0, mainThreadMs: run.trace ? 0 : null, domains: [] };
    row.bytes += bytes;
    row.requests += requests;
    if (row.mainThreadMs !== null) row.mainThreadMs += ms;
    const host = new URL(url).hostname;
    if (!row.domains.includes(host) && row.domains.length < 4) row.domains.push(host);
    found.set(c.name, row);
  };
  for (const r of net) if (!r.skipped) add(r.url, r.bytes, 1, 0);
  for (const script of run.trace?.scripts ?? []) add(script.url, 0, 0, script.ms);
  return [...found.values()]
    .map((p) => ({ ...p, mainThreadMs: p.mainThreadMs === null ? null : Math.round(p.mainThreadMs) }))
    .sort((a, b) => (b.mainThreadMs ?? 0) * 200 + b.bytes - (a.mainThreadMs ?? 0) * 200 - a.bytes);
}

/** The requests worth looking at: the page, what blocked it, what the main content waited for, then the slowest. */
export function waterfallOf(run: TimedRun, lcpUrl: string | null): SpeedWaterfallRow[] {
  const real = run.net.filter((r) => !r.skipped && r.endMs !== null && r.bytes > 0);
  const matters = (r: NetRequest) => r.mainDocument || r.blocking || r.url === lcpUrl;
  const slow = real.filter((r) => !matters(r)).sort((a, b) => b.endMs! - b.startMs - (a.endMs! - a.startMs));
  return [...real.filter(matters).slice(0, WATERFALL_ROWS - 4), ...slow]
    .slice(0, WATERFALL_ROWS)
    .sort((a, b) => a.startMs - b.startMs)
    .map((r) => ({
      url: clip(r.url), type: r.type, startMs: Math.round(r.startMs), responseMs: Math.round(r.responseMs ?? r.endMs!), endMs: Math.round(r.endMs!), bytes: Math.round(r.bytes),
      blocking: r.blocking, main: r.url === lcpUrl,
    }));
}

/** Evenly spaced looks at the screen, ending just after it stopped changing. */
export function filmstripOf(run: TimedRun, size: { width: number; height: number }): SpeedFilmstrip | null {
  const frames = [...run.frames].filter((f) => f.atMs >= 0).sort((a, b) => a.atMs - b.atMs);
  if (frames.length === 0) return null;
  const until = Math.min(run.endMs, Math.max(run.page.lcp?.ms ?? 0, run.page.fcpMs ?? 0, 1000) * 1.1);
  // Whole tenths of a second, so the times under the pictures read cleanly.
  const step = Math.max(100, Math.ceil(until / FILMSTRIP_FRAMES / 100) * 100);
  const images: string[] = [];
  const out: SpeedFilmstrip["frames"] = [];
  for (let i = 1; i <= FILMSTRIP_FRAMES; i += 1) {
    const atMs = step * i;
    let latest: string | null = null;
    for (const f of frames) { if (f.atMs <= atMs) latest = f.data; else break; }
    if (latest === null || atMs < (run.page.fcpMs ?? 0)) { out.push({ atMs, image: null }); continue; }
    let index = images.indexOf(latest);
    if (index < 0) index = images.push(latest) - 1;
    out.push({ atMs, image: index });
  }
  const bytes = images.reduce((a, b) => a + b.length, 0);
  return images.length === 0 || bytes > FILMSTRIP_MAX_BYTES * 1.4 ? null : { ...size, images, frames: out };
}

/** Drops detail until it fits, the least useful first. Figures and findings always stay. */
export function boundLab(lab: SpeedLab, max = SPEED_LAB_MAX_BYTES): SpeedLab {
  const size = (l: SpeedLab) => Buffer.byteLength(JSON.stringify(l));
  const cuts: ((l: SpeedLab) => SpeedLab)[] = [
    (l) => ({ ...l, waterfall: l.waterfall.slice(0, 14), longTasks: l.longTasks.slice(0, 4) }),
    (l) => {
      if (!l.filmstrip) return l;
      // Every other picture; the times that lose theirs show the one before.
      const kept = new Map<number, number>();
      const images: string[] = [];
      l.filmstrip.images.forEach((img, i) => { if (i % 2 === 1 || i === l.filmstrip!.images.length - 1 || i === 0) { kept.set(i, images.push(img) - 1); } else kept.set(i, images.length - 1); });
      return { ...l, filmstrip: { ...l.filmstrip, images, frames: l.filmstrip.frames.map((f) => ({ ...f, image: f.image === null ? null : kept.get(f.image)! })) } };
    },
    (l) => ({ ...l, filmstrip: null }),
    (l) => ({ ...l, findings: l.findings.map((f) => ({ ...f, items: f.items.slice(0, 3) })), thirdParties: l.thirdParties.slice(0, 8), shifts: l.shifts.slice(0, 2) }),
    (l) => ({ ...l, waterfall: [], findings: l.findings.map((f) => ({ ...f, items: f.items.slice(0, 2).map((i) => ({ ...i, url: undefined })) })) }),
  ];
  let out = lab;
  for (const cut of cuts) {
    if (size(out) <= max) return out;
    out = cut(out);
  }
  return out;
}

export interface AnalysisInput {
  url: string;
  measuredAt: string;
  inspection: Inspection;
  runs: TimedRun[];
  hostSpeed: number | null;
  frameSize: { width: number; height: number };
  notes: string[];
}

export function analyseSpeed(input: AnalysisInput): SpeedLab {
  const { inspection, runs, url } = input;
  const run = typicalRun(runs);
  const metrics = summariseRuns(runs);
  const lcp = lcpOf(run);
  const shifts = shiftsOf(run);
  const parties = thirdPartiesOf(inspection.net, run, url);
  const savings = imageSavings(inspection);
  const unusedJs = unusedBytes(inspection, "js");
  const findings = rankFindings([
    renderBlocking(run, url),
    lateMainImage(run, lcp),
    oversizedImages(savings),
    oldImageFormats(savings),
    offscreenImages(inspection),
    unusedCode(inspection, "js", url),
    unusedCode(inspection, "css", url),
    uncompressedText(inspection, url),
    shortCache(inspection, url),
    thirdPartyCost(parties),
    fontsBlockingText(inspection, run),
    redirectChains(run, inspection),
    duplicateLibraries(inspection, url),
    layoutMoves(shifts, metrics.cls),
    busyMainThread(run, metrics.tbt, url),
    heavyAnimations(inspection),
    slowServer(inspection.serverMs),
  ], metrics, parties, lcp?.url ?? null).map((f) => ({
    ...f,
    items: f.items.map((i) => {
      if (!i.url) return i;
      // A picture another company sends is theirs to fix, so say whose it is.
      const whose = f.id.startsWith("images-") ? companyNote(i.url, url) : undefined;
      return { ...i, url: clip(i.url), ...(whose ? { note: [i.note, `from ${whose}`].filter(Boolean).join(", ") } : {}) };
    }),
  }));

  const real = inspection.net.filter((r) => !r.skipped);
  const blocking = blockingRequests(run);
  return boundLab({
    version: 1,
    url,
    measuredAt: input.measuredAt,
    conditions: LAB_CONDITIONS,
    runs: runs.length,
    cutShort: runs.some((r) => r.cutShort),
    steady: isSteady(runs),
    hostSpeed: input.hostSpeed,
    metrics,
    serverMs: inspection.serverMs === null ? null : Math.round(inspection.serverMs),
    lcp: lcp ? { ...lcp, url: lcp.url ? clip(lcp.url) : null } : null,
    shifts,
    longTasks: (run.trace?.tasks ?? run.page.longTasks.map((t) => ({ ...t, url: null })))
      .slice(0, 8).map((t) => ({ startMs: Math.round(t.startMs), durationMs: Math.round(t.durationMs), url: t.url ? clip(t.url) : null })),
    mainThread: run.trace
      ? {
          totalMs: Math.round(run.trace.totalMs),
          groups: run.trace.groups.map((g) => ({ name: g.name, ms: Math.round(g.ms) })),
          scripts: run.trace.scripts.slice(0, 8).map((x) => ({ url: clip(x.url), ms: Math.round(x.ms) })),
        }
      : null,
    weight: weigh(inspection.net),
    thirdParties: parties.slice(0, 15),
    findings,
    waterfall: waterfallOf(run, lcp?.url ?? null),
    filmstrip: filmstripOf(run, input.frameSize),
    facts: {
      images: inspection.images.length,
      fontsLoaded: inspection.fonts.length,
      textFiles: real.filter((r) => ["html", "script", "style"].includes(r.type)).length,
      staticFiles: real.filter((r) => ["image", "script", "style", "font"].includes(r.type)).length,
      jsBytes: real.filter((r) => r.type === "script").reduce((a, r) => a + r.bytes, 0),
      unusedJsBytes: inspection.js.length > 0 ? unusedJs.reduce((a, f) => a + f.unused, 0) : null,
      blockingScripts: blocking.filter((r) => r.type === "script").map((r) => clip(r.url)).slice(0, 10),
      blockingStyles: blocking.filter((r) => r.type === "style").map((r) => clip(r.url)).slice(0, 10),
    },
    notes: input.notes,
  });
}
