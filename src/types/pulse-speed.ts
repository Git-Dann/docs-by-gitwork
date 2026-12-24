// The speed lab's result: one page, loaded by Pulse itself on an emulated phone.
// Stored on `agentData.speedLab` (kept under SPEED_LAB_MAX_BYTES). Every figure is a
// measurement; a saving says how it was worked out (`basis`).

export type SpeedRating = "good" | "needs-work" | "poor";
export type SpeedMetricKey = "lcp" | "fcp" | "cls" | "tbt" | "ttfb";

/** The phone every scan pretends to be. Constant, so two scans can be compared. */
export interface SpeedConditions {
  device: string;
  viewport: { width: number; height: number; scale: number };
  /** The processor runs this many times slower than the server's. */
  cpuSlowdown: number;
  network: { label: string; latencyMs: number; downKbps: number; upKbps: number };
  cache: "empty";
}

export interface SpeedMetric {
  /** Milliseconds, except CLS which has no unit. Null: the browser never reported one. */
  value: number | null;
  min: number | null;
  max: number | null;
  rating: SpeedRating | null;
}

export interface SpeedElement {
  selector: string;
  tag: string;
  text: string;
}

export interface SpeedLcp {
  element: SpeedElement | null;
  /** The image or video it waited for. Null when the main content is text. */
  url: string | null;
  /** Painted size in CSS pixels. */
  width: number | null;
  height: number | null;
  lazy: boolean;
  priorityHigh: boolean;
  /** The four parts of the wait. They add up to the time the main content appeared. */
  parts: { serverMs: number; loadDelayMs: number; loadMs: number; renderDelayMs: number } | null;
}

export interface SpeedShift {
  score: number;
  atMs: number;
  element: SpeedElement;
  /** How far it moved, in CSS pixels. */
  movedPx: number;
  cause: string | null;
}

export interface SpeedLongTask {
  startMs: number;
  durationMs: number;
  /** The script that took most of it. Null: the browser's own work. */
  url: string | null;
}

export type SpeedWeightType = "image" | "script" | "style" | "font" | "html" | "media" | "other";

export interface SpeedWeight {
  type: SpeedWeightType;
  bytes: number;
  requests: number;
}

export interface SpeedWaterfallRow {
  url: string;
  type: SpeedWeightType;
  startMs: number;
  /** When the first byte came back. */
  responseMs: number;
  endMs: number;
  bytes: number;
  blocking: boolean;
  /** This is the file the main content waited for. */
  main: boolean;
}

export interface SpeedThirdParty {
  name: string;
  /** "Analytics", "Advertising"… or null when Pulse does not know the company. */
  purpose: string | null;
  /** Serves the site's own files (Shopify, Webflow, an image CDN). Not something to remove. */
  hosting: boolean;
  bytes: number;
  requests: number;
  /** Work on the phone's processor. Null when it could not be measured. */
  mainThreadMs: number | null;
  domains: string[];
}

export type SpeedFindingId =
  | "render-blocking"
  | "lcp-image-late"
  | "images-oversized"
  | "images-format"
  | "images-offscreen"
  | "unused-js"
  | "unused-css"
  | "uncompressed"
  | "short-cache"
  | "third-parties"
  | "fonts-block-text"
  | "redirects"
  | "duplicate-libraries"
  | "layout-shift"
  | "main-thread"
  | "animations"
  | "slow-server";

export interface SpeedFindingItem {
  label: string;
  url?: string;
  bytes?: number;
  ms?: number;
  note?: string;
}

export interface SpeedFinding {
  id: SpeedFindingId;
  title: string;
  detail: string;
  /** What to do about it, in a sentence or two. */
  fix: string;
  savedMs: number | null;
  savedBytes: number | null;
  /** How the saving was worked out. */
  basis: string;
  /** Repeat visits only: caching does nothing for a first visit. */
  repeatVisitsOnly?: boolean;
  items: SpeedFindingItem[];
  /** How many there were; `items` keeps the biggest. */
  itemCount: number;
}

export interface SpeedFilmstrip {
  width: number;
  height: number;
  /** Compact JPEGs, base64. */
  images: string[];
  /** `image` is an index into images; null: nothing had been drawn yet. */
  frames: { atMs: number; image: number | null }[];
}

export interface SpeedLab {
  version: 1;
  url: string;
  measuredAt: string;
  conditions: SpeedConditions;
  /** Timed loads that counted. */
  runs: number;
  /** The page was still loading when a run's time ran out, so times are "at least". */
  cutShort: boolean;
  /** LCP stayed within 20% across runs. Null with a single run. */
  steady: boolean | null;
  /** Work this server got through in a fixed test. Two scans far apart here were not measured on equal terms. */
  hostSpeed: number | null;
  /** This server was short of processor time during the test, so the times are probably too slow. */
  hostBusy?: boolean;
  metrics: Record<SpeedMetricKey, SpeedMetric>;
  /** How long the server took to answer without the slowed-down connection. */
  serverMs: number | null;
  lcp: SpeedLcp | null;
  shifts: SpeedShift[];
  longTasks: SpeedLongTask[];
  mainThread: { totalMs: number; groups: { name: string; ms: number }[]; scripts: { url: string; ms: number }[] } | null;
  weight: { totalBytes: number; requests: number; byType: SpeedWeight[] };
  thirdParties: SpeedThirdParty[];
  findings: SpeedFinding[];
  waterfall: SpeedWaterfallRow[];
  filmstrip: SpeedFilmstrip | null;
  /** Facts the checks use that are not findings. */
  facts: {
    images: number;
    fontsLoaded: number;
    textFiles: number;
    staticFiles: number;
    jsBytes: number;
    unusedJsBytes: number | null;
    blockingScripts: string[];
    blockingStyles: string[];
  };
  /** What could not be measured, in plain words. */
  notes: string[];
}
