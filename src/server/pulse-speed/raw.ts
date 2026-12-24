/** What the browser hands to the analysis. Plain data, so the analysis is tested without a browser. */
import type { SpeedElement, SpeedWeightType } from "@/types/pulse-speed";
import type { TraceReading } from "./trace";

export interface NetHop {
  url: string;
  status: number;
  ms: number;
}

/** One request. Times are milliseconds since the page's navigation began. */
export interface NetRequest {
  url: string;
  type: SpeedWeightType;
  startMs: number;
  responseMs: number | null;
  endMs: number | null;
  status: number;
  mime: string;
  protocol: string;
  /** Lower-cased names: content-encoding, cache-control, expires, date. */
  headers: Record<string, string>;
  /** Bytes over the wire. */
  bytes: number;
  /** Bytes after decompression. */
  decodedBytes: number;
  redirects: NetHop[];
  mainDocument: boolean;
  /** From the browser's own "render-blocking" flag. */
  blocking: boolean;
  priority: string;
  /** Served by the browser itself, or refused: no bytes crossed the network. */
  skipped: boolean;
}

export interface PageImage {
  url: string;
  element: SpeedElement;
  /** Size on screen, CSS pixels. */
  shownW: number;
  shownH: number;
  top: number;
  fit: string;
  lazy: boolean;
  priorityHigh: boolean;
  hasSize: boolean;
}

/** The image file itself, read and re-encoded in the lab. Sizes are real, not predicted. */
export interface ImageProbe {
  url: string;
  pixelW: number;
  pixelH: number;
  /** Bytes of the same picture as WebP (quality 80). Null when it could not be converted. */
  webpBytes: number | null;
  /** The same, at the size the phone needs. Null when the file is not too big. */
  fittedWebpBytes: number | null;
}

export interface CoverageRow {
  url: string;
  totalChars: number;
  usedChars: number;
}

export interface LibraryHit {
  name: string;
  version: string | null;
  url: string;
  bytes: number;
  /** The file is the library, rather than a bundle that contains it. */
  standalone: boolean;
}

/** One load at full speed, for what a page is made of rather than how long it takes. */
export interface Inspection {
  net: NetRequest[];
  images: PageImage[];
  probes: ImageProbe[];
  js: CoverageRow[];
  css: CoverageRow[];
  fonts: { family: string; display: string }[];
  animations: { element: SpeedElement; properties: string[] }[];
  libraries: LibraryHit[];
  /** Two URLs, one file. */
  sameFiles: { urls: string[]; bytes: number }[];
  /** Bytes each uncompressed text file comes to under gzip. */
  gzipped: { url: string; bytes: number }[];
  serverMs: number | null;
}

export interface ShiftReading {
  score: number;
  atMs: number;
  recentInput: boolean;
  sources: { element: SpeedElement; movedPx: number; area: number }[];
}

export interface PageReading {
  ttfbMs: number | null;
  fcpMs: number | null;
  lcp: { ms: number; url: string | null; element: SpeedElement | null; width: number | null; height: number | null; lazy: boolean; priorityHigh: boolean } | null;
  shifts: ShiftReading[];
  longTasks: { startMs: number; durationMs: number }[];
  imageLoads: { url: string; atMs: number; hasSize: boolean; height: number }[];
  fontLoads: { family: string; atMs: number }[];
}

/** One load on the emulated phone. */
export interface TimedRun {
  page: PageReading;
  net: NetRequest[];
  trace: TraceReading | null;
  endMs: number;
  cutShort: boolean;
  /** JPEG frames, base64. */
  frames: { atMs: number; data: string }[];
}
