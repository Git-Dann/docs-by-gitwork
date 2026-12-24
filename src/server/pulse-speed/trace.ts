/**
 * Where the main thread's time went, read from a Chromium trace. Pure.
 *
 * Each event's own time (its length minus the events inside it) goes to one group, and to the
 * script that caused it: the nearest enclosing event that names one. A layout forced by a
 * script is that script's cost, which is how a browser's own profiler counts it.
 */

export interface TraceEvent {
  name: string;
  ph: string;
  ts: number;
  dur?: number;
  pid: number;
  tid: number;
  cat?: string;
  args?: Record<string, unknown>;
}

export interface TraceTask {
  startMs: number;
  durationMs: number;
  /** The script that took most of the task, when scripts took at least half of it. */
  url: string | null;
}

export interface TraceReading {
  totalMs: number;
  groups: { name: string; ms: number }[];
  scripts: { url: string; ms: number }[];
  tasks: TraceTask[];
}

const SCRIPT = new Set(["EvaluateScript", "FunctionCall", "v8.compile", "v8.compileModule", "v8.evaluateModule", "v8.parseOnBackground", "TimerFire", "EventDispatch", "RunMicrotasks", "FireAnimationFrame", "FireIdleCallback", "XHRReadyStateChange", "XHRLoad", "MajorGC", "MinorGC", "V8.GCScavenger", "V8.GCFinalizeMC", "V8.GCIncrementalMarking", "BlinkGC.AtomicPhase"]);
const LAYOUT = new Set(["UpdateLayoutTree", "RecalculateStyles", "ScheduleStyleRecalculation", "Layout", "InvalidateLayout", "HitTest"]);
const PAINT = new Set(["Paint", "PrePaint", "Layerize", "Commit", "CompositeLayers", "UpdateLayer", "PaintImage", "Decode Image", "ImageDecodeTask"]);
const PARSE = new Set(["ParseHTML", "ParseAuthorStyleSheet"]);

export const GROUP_SCRIPT = "Running scripts";
export const GROUP_LAYOUT = "Working out the layout";
export const GROUP_PAINT = "Drawing";
export const GROUP_PARSE = "Reading HTML and CSS";
export const GROUP_OTHER = "Other browser work";

function groupOf(name: string): string {
  if (SCRIPT.has(name)) return GROUP_SCRIPT;
  if (LAYOUT.has(name)) return GROUP_LAYOUT;
  if (PAINT.has(name)) return GROUP_PAINT;
  if (PARSE.has(name)) return GROUP_PARSE;
  return GROUP_OTHER;
}

type Data = { url?: unknown; fileName?: unknown; stackTrace?: { url?: unknown }[] };

function scriptUrl(e: TraceEvent): string | null {
  if (!SCRIPT.has(e.name)) return null;
  const data = (e.args?.data ?? {}) as Data;
  const url = data.url ?? data.fileName ?? e.args?.fileName ?? data.stackTrace?.[0]?.url;
  return typeof url === "string" && /^https?:/i.test(url) ? url : null;
}

/** The start of the page's own navigation, and the thread it ran on. */
function findNavigation(events: TraceEvent[], pageUrl: string | null): { ts: number; pid: number; tid: number } | null {
  const starts = events
    .filter((e) => e.name === "navigationStart")
    .map((e) => ({ e, d: (e.args?.data ?? {}) as { isOutermostMainFrame?: boolean; documentLoaderURL?: string } }))
    .filter(({ d }) => d.isOutermostMainFrame !== false && /^https?:/i.test(d.documentLoaderURL ?? ""));
  const pick = starts.find(({ d }) => d.documentLoaderURL === pageUrl) ?? starts[starts.length - 1];
  return pick ? { ts: pick.e.ts, pid: pick.e.pid, tid: pick.e.tid } : null;
}

export function readTrace(events: TraceEvent[], pageUrl: string | null = null): TraceReading | null {
  const nav = findNavigation(events, pageUrl);
  if (!nav) return null;
  const main = events
    .filter((e) => e.ph === "X" && e.pid === nav.pid && e.tid === nav.tid && (e.dur ?? 0) > 0 && e.ts + (e.dur ?? 0) > nav.ts)
    .sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0));
  if (main.length === 0) return null;

  const groups = new Map<string, number>();
  const scripts = new Map<string, number>();
  const tasks: TraceTask[] = [];
  type Open = { end: number; dur: number; inner: number; name: string; url: string | null; group: string };
  const stack: Open[] = [];
  let task: { startMs: number; dur: number; byUrl: Map<string, number> } | null = null;

  const close = (o: Open) => {
    const own = Math.max(0, o.dur - o.inner) / 1000;
    if (own <= 0) return;
    groups.set(o.group, (groups.get(o.group) ?? 0) + own);
    if (o.url) {
      scripts.set(o.url, (scripts.get(o.url) ?? 0) + own);
      task?.byUrl.set(o.url, (task.byUrl.get(o.url) ?? 0) + own);
    }
  };
  const closeTask = () => {
    if (!task) return;
    const top = [...task.byUrl.entries()].sort((a, b) => b[1] - a[1])[0];
    const inScripts = [...task.byUrl.values()].reduce((a, b) => a + b, 0);
    tasks.push({ startMs: task.startMs, durationMs: task.dur, url: top && inScripts >= task.dur / 2 ? top[0] : null });
    task = null;
  };

  for (const e of main) {
    const dur = e.dur ?? 0;
    while (stack.length > 0 && stack[stack.length - 1].end <= e.ts) {
      close(stack.pop()!);
      if (stack.length === 0) closeTask();
    }
    const parent = stack[stack.length - 1];
    if (parent) parent.inner += Math.min(dur, parent.end - e.ts);
    else task = { startMs: (e.ts - nav.ts) / 1000, dur: dur / 1000, byUrl: new Map() };
    // Something the browser does inside a script (layout, collecting garbage) keeps its own
    // group but is charged to the script.
    stack.push({ end: e.ts + dur, dur, inner: 0, name: e.name, url: scriptUrl(e) ?? parent?.url ?? null, group: groupOf(e.name) });
  }
  while (stack.length > 0) close(stack.pop()!);
  closeTask();

  const sorted = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]);
  return {
    totalMs: [...groups.values()].reduce((a, b) => a + b, 0),
    groups: sorted(groups).map(([name, ms]) => ({ name, ms })),
    scripts: sorted(scripts).map(([url, ms]) => ({ url, ms })),
    tasks: tasks.filter((t) => t.durationMs > 50).sort((a, b) => b.durationMs - a.durationMs),
  };
}

/** Blocking time: how far past 50 ms each long task ran, between the first paint and the end. */
export function blockingTime(tasks: { startMs: number; durationMs: number }[], fcpMs: number | null, endMs = Infinity): number {
  let total = 0;
  for (const t of tasks) {
    const start = Math.max(t.startMs, fcpMs ?? 0);
    const end = Math.min(t.startMs + t.durationMs, endMs);
    // A task that straddles the first paint counts only from the paint on.
    total += Math.max(0, end - start - 50);
  }
  return total;
}
