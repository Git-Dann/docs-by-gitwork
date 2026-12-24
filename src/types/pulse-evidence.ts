/**
 * What a scan can SHOW, not only say: the pictures it took, where on them each problem is, and
 * the pages it read. The pictures' bytes live in `PulseScanImage`; everything here is small and
 * lives on `PulseScan.agentData` (`evidence`, `pages`). Old scans have neither.
 */

/** Phone, tablet, desktop. */
export const SHOT_WIDTHS = [390, 768, 1440] as const;
export type ShotWidth = (typeof SHOT_WIDTHS)[number];

export interface EvidenceShot {
  /** `<page index>-<width>`: names the picture within its scan, and its address. */
  key: string;
  page: number;
  /** Size of the picture in CSS pixels, which is also its size in image pixels. */
  width: number;
  height: number;
  /** How tall the page really is. Taller than `height`: the picture stops early. */
  pageHeight: number;
}

/** Where one element is drawn on one picture, in the picture's own pixels. */
export interface EvidenceMark {
  shot: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface EvidenceItem {
  checkKey: string;
  page: number;
  selector: string;
  /** The element's visible text or name. Empty for one with none. */
  text: string;
  /** What was measured, ready to read: "2.44:1, needs 4.5:1". */
  value: string;
  /** Empty when the element is on no picture (off the bottom, or not drawn at that width). */
  marks: EvidenceMark[];
}

export interface ScanEvidence {
  v: 1;
  /** The pages measured in a browser, the scanned address first. */
  pages: { url: string; title: string }[];
  shots: EvidenceShot[];
  items: EvidenceItem[];
  /** How many elements each check found when that is more than `items` holds. */
  totals: Record<string, number>;
  /** What was not looked at, in words. */
  notes: string[];
}

/** One problem seen on one page. */
export interface PageProblem {
  /** The check that carries it, so the row can point at the finding. */
  checkKey: string;
  text: string;
  severity: "FAIL" | "WARN";
}

export type PageOutcome = "read" | "missing" | "redirected" | "blocked" | "unread" | "undrawn";

export interface ScanPageRow {
  url: string;
  /** Pricing, sign up, contact… Null when Pulse has no name for it. */
  kind: string | null;
  /** Final answer. 0 = none. */
  status: number;
  outcome: PageOutcome;
  title: string | null;
  /** Words on the page. Null when it could not be read. */
  words: number | null;
  /** Time to the page's answer and body, in ms. Null when not timed. */
  ms: number | null;
  problems: PageProblem[];
}

export interface ScanPages {
  v: 1;
  rows: ScanPageRow[];
  /** Read in a browser because the site draws its pages with JavaScript, so `ms` includes drawing. */
  drawn: boolean;
  /** What was not looked at, in words. */
  notes: string[];
}

export interface CapturedImage extends EvidenceShot {
  pageUrl: string;
  contentType: string;
  bytes: Buffer;
}
