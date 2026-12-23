import { trimChars } from "@/lib/linear-text";

/**
 * Dispatch's library (§245): files a Super Admin uploads in Dispatch → Knowledge base so Dispatch
 * can read them. Dan, 9 Dec 2026, from a Figma reference: "a UI similar to this, where we can
 * upload information to be used".
 *
 * Pure: what a file is (from its own bytes, never only its name), how its text is cut into
 * passages, and how a question finds the right passages. The reading itself is in
 * src/server/dispatch/library-read.ts; storage in src/server/dispatch/library.ts.
 */

/** 20 MB: under the VPS nginx's 25 MB request cap (deploy/nginx/foundry.conf). */
export const LIBRARY_MAX_BYTES = 20 * 1024 * 1024;
/** Text kept per file. A 600-page manual is about 1.5M characters; past this it's cut, and says so. */
export const LIBRARY_MAX_CHARS = 2_000_000;
/** About a page of text per passage, so a search hit is quotable on its own. */
export const PASSAGE_CHARS = 1_400;

/** "web" is a page added as a link (§303); a link to a PDF or text file takes that file's kind. */
export type LibraryKind = "pdf" | "word" | "excel" | "slides" | "csv" | "text" | "image" | "web";
export type LibraryStatus = "processing" | "ready" | "review" | "failed";
/**
 * How much Dispatch trusts a source (§303), after Afterdesk's "Source priority": a pinned source is
 * searched first, a lowered one only counts when nothing better matches, an excluded one is kept in
 * the library but never read.
 */
export type LibraryPriority = "pin" | "normal" | "lower" | "exclude";
export const PRIORITY_ORDER: LibraryPriority[] = ["pin", "normal", "lower", "exclude"];
export const PRIORITY_LABEL: Record<LibraryPriority, string> = { pin: "Pin", normal: "Normal", lower: "Lower", exclude: "Exclude" };
export const PRIORITY_MEANS: Record<LibraryPriority, string> = {
  pin: "Searched first: Dispatch treats it as the authority.",
  normal: "Ranked by how well it matches.",
  lower: "Only used when nothing better matches.",
  exclude: "Kept in the library, never read.",
};
export const asPriority = (p: string | null | undefined): LibraryPriority => (PRIORITY_ORDER.includes(p as LibraryPriority) ? (p as LibraryPriority) : "normal");

/**
 * A passage's score with its source's priority applied. A pin lifts it above any unpinned passage
 * that matches as well; a lower sits below every normal one that matches at all.
 */
export function weighScore(score: number, priority: LibraryPriority): number {
  if (score <= 0 || priority === "exclude") return 0;
  if (priority === "pin") return score + 60;
  if (priority === "lower") return Math.max(1, score - 200);
  return score;
}

/** Who Dispatch reads a file for: Admins and Super Admins only (the default), or everyone at Gitwork. */
export type LibraryAudience = "admins" | "everyone";

export const KIND_LABEL: Record<LibraryKind, string> = {
  pdf: "PDF",
  word: "Word",
  excel: "Excel",
  slides: "PowerPoint",
  csv: "CSV",
  text: "Text",
  image: "Image",
  web: "Web page",
};

export const STATUS_LABEL: Record<LibraryStatus, string> = {
  processing: "Reading",
  ready: "Ready",
  review: "Needs a look",
  failed: "Couldn't read",
};

/** What the upload box says it takes. */
export const ACCEPTED_HINT = "PDF, Word, Excel, PowerPoint, CSV, text and images";
export const ACCEPT_ATTR =
  ".pdf,.docx,.xlsx,.pptx,.csv,.tsv,.txt,.md,.markdown,.json,.png,.jpg,.jpeg,.webp,.gif,.heic,.heif";

const ext = (name: string) => (name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "");

function startsWith(buf: Uint8Array, bytes: number[], offset = 0): boolean {
  if (buf.length < offset + bytes.length) return false;
  return bytes.every((b, i) => buf[offset + i] === b);
}

/** True when the bytes look like text: no NUL bytes in the first 8 KB. */
function looksLikeText(buf: Uint8Array): boolean {
  const n = Math.min(buf.length, 8192);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return false;
  return true;
}

export type Detected = { kind: LibraryKind; mime: string } | { error: string };

/**
 * What a file is, from its first bytes, with the name only choosing between kinds that share a
 * container (a .docx and a .xlsx are both zips). A name that disagrees with the bytes is refused,
 * so a renamed executable never gets read as "text".
 */
export function detectKind(fileName: string, buf: Uint8Array): Detected {
  const e = ext(fileName);
  if (startsWith(buf, [0x25, 0x50, 0x44, 0x46])) return { kind: "pdf", mime: "application/pdf" }; // %PDF
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47])) return { kind: "image", mime: "image/png" };
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return { kind: "image", mime: "image/jpeg" };
  if (startsWith(buf, [0x47, 0x49, 0x46, 0x38])) return { kind: "image", mime: "image/gif" };
  if (startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && startsWith(buf, [0x57, 0x45, 0x42, 0x50], 8)) return { kind: "image", mime: "image/webp" };
  // HEIC/HEIF: "ftyp" at 4, then heic/heix/mif1/msf1.
  if (startsWith(buf, [0x66, 0x74, 0x79, 0x70], 4)) {
    const brand = String.fromCharCode(...buf.slice(8, 12));
    if (/^(heic|heix|hevc|mif1|msf1)$/.test(brand)) return { error: "HEIC photos can't be read yet. Export it as a JPG or PDF and upload that." };
  }
  if (startsWith(buf, [0x50, 0x4b, 0x03, 0x04])) {
    if (e === "docx") return { kind: "word", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
    if (e === "xlsx") return { kind: "excel", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
    if (e === "pptx") return { kind: "slides", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" };
    return { error: "That's a zip file Dispatch can't read. Upload Word (.docx), Excel (.xlsx) or PowerPoint (.pptx), or the files inside it." };
  }
  if (startsWith(buf, [0xd0, 0xcf, 0x11, 0xe0])) return { error: "That's an old Office file (.doc/.xls/.ppt). Save it as .docx, .xlsx or .pptx and upload that." };
  if (looksLikeText(buf)) {
    if (e === "csv" || e === "tsv") return { kind: "csv", mime: "text/csv" };
    if (["txt", "md", "markdown", "json", ""].includes(e)) return { kind: "text", mime: e === "json" ? "application/json" : "text/plain" };
  }
  return { error: "Dispatch can't read that kind of file. Upload a PDF, Word, Excel, PowerPoint, CSV, text file or an image." };
}

/** A tidy title from a file name: "swift-labour_tariff-2025.xlsx" → "Swift labour tariff 2025". */
export function titleFromFileName(fileName: string): string {
  const base = fileName.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if (!base) return "Untitled file";
  return base.charAt(0).toUpperCase() + base.slice(1);
}

/** Collapse runs of blank lines and trailing spaces; cap the length. */
export function tidyText(text: string): { text: string; cut: boolean } {
  const clean = text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t ]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (clean.length <= LIBRARY_MAX_CHARS) return { text: clean, cut: false };
  return { text: clean.slice(0, LIBRARY_MAX_CHARS), cut: true };
}

/**
 * Cut text into passages of about PASSAGE_CHARS, on paragraph breaks where it can, so each
 * passage reads on its own. A paragraph longer than a passage is cut on sentence ends, then hard.
 */
export function toPassages(text: string, size = PASSAGE_CHARS): string[] {
  const paras = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const pieces: string[] = [];
  for (const p of paras) {
    if (p.length <= size) {
      pieces.push(p);
      continue;
    }
    let rest = p;
    while (rest.length > size) {
      const window = rest.slice(0, size);
      const stop = Math.max(window.lastIndexOf(". "), window.lastIndexOf("\n"));
      const at = stop > size * 0.5 ? stop + 1 : size;
      pieces.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
    if (rest) pieces.push(rest);
  }
  const out: string[] = [];
  let cur = "";
  for (const piece of pieces) {
    if (cur && cur.length + piece.length + 2 > size) {
      out.push(cur);
      cur = piece;
    } else {
      cur = cur ? `${cur}\n\n${piece}` : piece;
    }
  }
  if (cur) out.push(cur);
  return out;
}

const STOP = new Set(["the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "is", "are", "what", "how", "do", "does", "we", "our", "it", "with", "at", "by", "from", "about", "which", "who", "when", "where", "this", "that"]);

/** The words a search looks for: lower case, no stop words, at most 8. */
export function searchWords(query: string): string[] {
  const words = query
    .toLowerCase()
    .split(/[^a-z0-9£$€%.'-]+/i)
    .map((w) => trimChars(w, ".'-"))
    .filter((w) => w.length >= 2 && !STOP.has(w));
  return [...new Set(words)].slice(0, 8);
}

/**
 * The words a search matches (§357): its search words, or the whole query in lower case when it
 * is nothing but stop words ("who is it"), so a search never silently matches everything.
 */
export function searchTerms(query?: string | null): string[] {
  const q = query?.trim();
  if (!q) return [];
  const words = searchWords(q);
  return words.length ? words : [q.toLowerCase()];
}

/**
 * How well a passage answers the words: every word present scores, more hits score a little more,
 * and a passage with all the words beats any with fewer. 0 means none of them.
 */
export function scorePassage(text: string, words: readonly string[]): number {
  if (!words.length) return 0;
  const lower = text.toLowerCase();
  let present = 0;
  let hits = 0;
  for (const w of words) {
    let i = lower.indexOf(w);
    if (i < 0) continue;
    present++;
    let n = 0;
    while (i >= 0 && n < 10) {
      n++;
      i = lower.indexOf(w, i + w.length);
    }
    hits += n;
  }
  if (!present) return 0;
  return present * 10 + Math.min(hits, 30) + (present === words.length ? 100 : 0);
}

/** The part of a passage around the first matching word, about `size` characters. */
export function snippetAround(text: string, words: readonly string[], size = 600): string {
  const lower = text.toLowerCase();
  const first = words.map((w) => lower.indexOf(w)).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, first - Math.floor(size / 3));
  const piece = text.slice(start, start + size).trim();
  return `${start > 0 ? "…" : ""}${piece}${start + size < text.length ? "…" : ""}`;
}

/** Whether this person may have Dispatch read a file for them, here. */
export function canReadForAudience(audience: string, who: { isAdmin: boolean; inChannel: boolean }): boolean {
  if (audience === "everyone") return true;
  // Admin-only files never come up in a Slack channel, where everyone in it would see the answer.
  return who.isAdmin && !who.inChannel;
}

/** Plain-English size: 2.8 MB, 940 KB. */
export function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} bytes`;
}
