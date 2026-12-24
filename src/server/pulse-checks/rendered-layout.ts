// ─────────────────────────────────────────────────────────────────────────────
// WHAT THE LAYOUT DOES WRONG, page by page and width by width: the verdicts.
//
// The browser pass (rendered-a11y-agent.ts) opens the scanned page, and on a full scan up to
// three more, at phone, tablet and desktop width. This is the pure half: which of what it saw is
// a problem, in which words, and where to draw it on the picture.
//
// The honesty rules are rendered-a11y.ts's. The two that shape this file:
//   - a picture that failed because Pulse was refused (403, 429, a blocked request) is not a
//     broken picture, so only an answer that would be the same for a visitor counts;
//   - one element repeated on every page (a footer link) is one problem, not four.
// ─────────────────────────────────────────────────────────────────────────────

import { CATEGORIES } from "./categories";
import {
  contrastFailures,
  evaluateContrast,
  evaluateTargets,
  hasFocusIndicator,
  targetSizeFailures,
  unreachedControls,
  type ContrastFailure,
  type ContrastSample,
  type ElementRef,
  type PageBox,
  type RenderedA11yObservation,
  type TargetItem,
} from "./rendered-a11y";
import type { EvidenceItem, EvidenceMark, EvidenceShot } from "@/types/pulse-evidence";
import type { PulseScanCheckInput } from "@/types/pulse";

export const RENDERED_LAYOUT_KEYS = [
  "rendered_no_sideways_scroll",
  "rendered_text_not_cut_off",
  "rendered_controls_not_covered",
  "rendered_images_load",
] as const;
export type RenderedLayoutKey = (typeof RENDERED_LAYOUT_KEYS)[number];

export const RENDERED_LAYOUT_LABELS: Record<RenderedLayoutKey, string> = {
  rendered_no_sideways_scroll: "The page fits the screen without scrolling sideways",
  rendered_text_not_cut_off: "No text is cut off by its own box",
  rendered_controls_not_covered: "No button or link has another sitting on top of it",
  rendered_images_load: "Every picture on the page loads",
};

export interface LayoutItem { id: number; ref: ElementRef; box: PageBox }

export interface LayoutRead {
  /** Viewport width it was read at. */
  width: number;
  /** How far the page scrolls sideways. 0 = it does not. */
  sideways: number;
  wide: (LayoutItem & { by: number })[];
  cut: (LayoutItem & { across: number; down: number })[];
  covered: (LayoutItem & { by: ElementRef; overlap: number })[];
  controls: number;
  broken: (LayoutItem & { src: string })[];
  images: number;
  texts: number;
}

/** One width of one page: what was measured there. */
export interface WidthRead {
  width: number;
  contrast: { samples: ContrastSample[]; unmeasurable: number } | null;
  targets: { viewportWidth: number; items: TargetItem[] } | null;
  layout: LayoutRead | null;
  /** Inventory index → where the control is drawn, and the same for click-only elements. */
  controls: Map<number, PageBox>;
  mouse: Map<number, PageBox>;
}

export interface PageRead {
  url: string;
  title: string;
  widths: WidthRead[];
  /** Address → HTTP status and content type, for pictures only. */
  imageAnswers: Map<string, { status: number; type: string }>;
}

const MAX_NAMED = 5;
/** Items kept per check per page. A finding with more says how many there were. */
export const MAX_ITEMS = 20;

const widthName = (w: number) => (w < 600 ? "phone" : w < 1100 ? "tablet" : "desktop");
const say = (r: ElementRef) => (r.text ? `"${r.text}"` : r.selector);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (parts: string[]) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);
const pathOf = (url: string) => { try { const u = new URL(url); return u.pathname === "/" ? "the home page" : u.pathname; } catch { return url; } };

/**
 * Would a visitor see this picture missing too? 400 is what an image resizer answers for an
 * address it was not told to allow. A 200 that is a web page is a missing file on a site that
 * answers every address. 401, 403 and 429 may be about Pulse, so they are left out.
 */
export function brokenForEveryone(answer: { status: number; type: string } | undefined): string | null {
  if (!answer) return null;
  const { status, type } = answer;
  if (status === 404 || status === 410) return `the file is missing (${status})`;
  if (status === 400) return "the server refused the address (400)";
  if (status >= 500) return `the server failed (${status})`;
  if (status === 200 && /^text\/html/i.test(type)) return "the address answers with a web page, not a picture";
  return null;
}

/** One problem on one page, with every width it was seen at. */
interface Seen<T> { page: number; ref: ElementRef; at: { width: number; box?: PageBox; data: T }[] }

/** The same element (by id within a page) seen at several widths is one entry. */
function collect<T>(pages: PageRead[], read: (w: WidthRead, page: PageRead) => { id?: number; ref: ElementRef; box?: PageBox; data: T }[]): Seen<T>[] {
  const out: Seen<T>[] = [];
  pages.forEach((page, p) => {
    const byId = new Map<string, Seen<T>>();
    for (const w of page.widths) {
      for (const x of read(w, page)) {
        const key = x.id !== undefined ? `#${x.id}` : `${x.ref.selector}|${x.ref.text}`;
        const seen = byId.get(key) ?? { page: p, ref: x.ref, at: [] };
        seen.at.push({ width: w.width, box: x.box, data: x.data });
        byId.set(key, seen);
      }
    }
    out.push(...byId.values());
  });
  return out;
}

/** The header link that fails on four pages is one link. First page wins. */
export function distinct<T>(seen: Seen<T>[]): Seen<T>[] {
  const known = new Map<string, number>();
  return seen.filter((s) => {
    const key = `${s.ref.selector}|${s.ref.text}`;
    const first = known.get(key);
    if (first === undefined) known.set(key, s.page);
    // Two of the same on one page are two (a list of identical grey dates).
    return first === undefined || first === s.page;
  });
}

function rowOf(key: RenderedLayoutKey, status: PulseScanCheckInput["status"], detail: string, confidence: "HIGH" | "MEDIUM" | "LOW", confidenceReason: string, evidence?: unknown): PulseScanCheckInput {
  return {
    category: key === "rendered_images_load" ? CATEGORIES.TRUST_BRAND : CATEGORIES.MOBILE,
    checkKey: key,
    label: RENDERED_LAYOUT_LABELS[key],
    status,
    detail,
    confidence,
    confidenceReason,
    evidenceStrength: status === "INCONCLUSIVE" ? undefined : "VERIFIED",
    ...(evidence !== undefined ? { evidence: JSON.stringify(evidence).slice(0, 1500) } : {}),
  };
}

export function renderedLayoutUnavailable(reason: string): PulseScanCheckInput[] {
  return RENDERED_LAYOUT_KEYS.map((key) => rowOf(key, "INCONCLUSIVE", `Not measured: ${reason} This is a gap in the scan, not a finding about the page.`, "LOW", "The rendered-page measurement did not run for this control."));
}

/** "at phone and tablet width", "at every width measured". */
function atWidths(widths: number[], all: number[]): string {
  const unique = [...new Set(widths)].sort((a, b) => a - b);
  if (all.length > 1 && unique.length === all.length) return "at every width";
  return `at ${list(unique.map(widthName))} width`;
}

/** Which pages, and at which widths: the extra pages are not opened at tablet width. */
function lookedAt(pages: PageRead[]): string {
  const at = (p: PageRead) => list(p.widths.map((w) => w.width).sort((a, b) => a - b).map((w) => `${w}px`));
  const [first, ...others] = pages;
  return `Looked at the page at ${at(first)} wide${others.length ? `, and at ${list(others.map((p) => pathOf(p.url)))} at ${at(others[0])}` : ""}.`;
}

export interface LayoutVerdict { checks: PulseScanCheckInput[]; items: Omit<EvidenceItem, "marks">[] }

const cutOf = (w: WidthRead) => w.layout?.cut.map((x) => ({ id: x.id, ref: x.ref, box: x.box, data: x })) ?? [];
const coveredOf = (w: WidthRead) => w.layout?.covered.map((x) => ({ id: x.id, ref: x.ref, box: x.box, data: x })) ?? [];
const wideOf = (w: WidthRead) => (w.layout && w.layout.sideways > MIN_SIDEWAYS ? w.layout.wide.map((x) => ({ id: x.id, ref: x.ref, box: x.box, data: x })) : []);
const brokenOf = (w: WidthRead, page: PageRead) => w.layout?.broken.flatMap((x) => {
  const why = brokenForEveryone(page.imageAnswers.get(x.src));
  return why ? [{ id: x.id, ref: x.ref, box: x.box, data: { src: x.src, why } }] : [];
}) ?? [];

/** Below this a sideways scroll is a rounding error nobody can feel. */
export const MIN_SIDEWAYS = 3;

/** The four layout checks, over every page and width that was read. Pure. */
export function evaluateLayout(pages: PageRead[]): PulseScanCheckInput[] {
  const read = pages.map((p) => ({ ...p, widths: p.widths.filter((w) => w.layout) })).filter((p) => p.widths.length > 0);
  if (read.length === 0) return renderedLayoutUnavailable("the layout could not be read in a browser.");
  const out: PulseScanCheckInput[] = [];
  const allWidths = [...new Set(read.flatMap((p) => p.widths.map((w) => w.width)))].sort((a, b) => a - b);
  const looked = lookedAt(read);
  const MEASURED = "Measured in a real browser at each width.";

  // ── Sideways scroll ──
  {
    const hits = read.flatMap((p) => p.widths.filter((w) => (w.layout?.sideways ?? 0) > MIN_SIDEWAYS).map((w) => ({ page: p, w: w.width, l: w.layout! })));
    if (hits.length === 0) {
      out.push(rowOf("rendered_no_sideways_scroll", "PASS", `Nothing is wider than the screen. ${looked}`, "HIGH", MEASURED));
    } else {
      // Phone is where it hurts: a thumb drags the whole page about. On a wide screen it is a scrollbar.
      const phone = hits.some((h) => h.w < 600 && h.l.sideways >= 10);
      out.push(rowOf("rendered_no_sideways_scroll", phone ? "FAIL" : "WARN",
        `${hits.slice(0, MAX_NAMED).map((h) => `On ${pathOf(h.page.url)}, at ${widthName(h.w)} width (${h.w}px), the page scrolls ${h.l.sideways}px sideways${h.l.wide.length ? `: ${h.l.wide.slice(0, 2).map((x) => `${say(x.ref)} (${x.ref.selector}) sticks out ${x.by}px`).join("; ")}` : ""}`).join(". ")}. WCAG 1.4.10 Reflow asks for no sideways scrolling.`,
        "HIGH", "The browser was asked to scroll right, and it did.", { sideways: hits.slice(0, 8).map((h) => ({ url: h.page.url, width: h.w, px: h.l.sideways, by: h.l.wide.slice(0, 3).map((x) => x.ref.selector) })) }));
    }
  }

  // ── Text cut off ──
  {
    const hits = distinct(collect(read, cutOf));
    const texts = read.reduce((n, p) => n + Math.max(0, ...p.widths.map((w) => w.layout?.texts ?? 0)), 0);
    if (hits.length === 0) {
      out.push(texts === 0
        ? rowOf("rendered_text_not_cut_off", "INCONCLUSIVE", `No text was found to check. ${looked}`, "LOW", MEASURED)
        : rowOf("rendered_text_not_cut_off", "PASS", `No text runs past the edge of a box that hides the rest. ${looked}`, "MEDIUM", MEASURED));
    } else {
      out.push(rowOf("rendered_text_not_cut_off", hits.length >= 3 ? "FAIL" : "WARN",
        `${plural(hits.length, "piece")} of text ${hits.length === 1 ? "is" : "are"} cut off by the box around ${hits.length === 1 ? "it" : "them"}: ${hits.slice(0, MAX_NAMED).map((h) => `${say(h.ref)} on ${pathOf(read[h.page].url)} loses ${cutWords(h.at[0].data)} ${atWidths(h.at.map((a) => a.width), allWidths)}`).join("; ")}${hits.length > MAX_NAMED ? `; and ${hits.length - MAX_NAMED} more` : ""}.`,
        "MEDIUM", "Compared where the letters are drawn with the box that hides what is outside it. Text cut with an ellipsis is left out, as that is a choice.", { cut: hits.slice(0, 10).map((h) => h.ref) }));
    }
  }

  // ── Covered controls ──
  {
    const hits = distinct(collect(read, coveredOf));
    const controls = read.reduce((n, p) => n + Math.max(0, ...p.widths.map((w) => w.layout?.controls ?? 0)), 0);
    if (hits.length === 0) {
      out.push(controls === 0
        ? rowOf("rendered_controls_not_covered", "INCONCLUSIVE", `No buttons or links were found to check. ${looked}`, "LOW", MEASURED)
        : rowOf("rendered_controls_not_covered", "PASS", `A click in the middle of each button and link lands on it, not on another one. ${looked}`, "MEDIUM", MEASURED));
    } else {
      out.push(rowOf("rendered_controls_not_covered", hits.length >= 3 ? "FAIL" : "WARN",
        `${plural(hits.length, "button or link", "buttons and links")} ${hits.length === 1 ? "has" : "have"} a different one sitting over the middle, so a click goes to the wrong place: ${hits.slice(0, MAX_NAMED).map((h) => `${say(h.ref)} under ${say(h.at[0].data.by)} on ${pathOf(read[h.page].url)} ${atWidths(h.at.map((a) => a.width), allWidths)}`).join("; ")}${hits.length > MAX_NAMED ? `; and ${hits.length - MAX_NAMED} more` : ""}.`,
        "MEDIUM", "Asked the browser what a click in the middle of each control would land on. Fixed headers and notices are left out.", { covered: hits.slice(0, 10).map((h) => ({ ...h.ref, by: h.at[0].data.by.selector })) }));
    }
  }

  // ── Broken pictures ──
  {
    // The same picture on every page is one picture.
    const bySrc = new Map<string, Seen<{ src: string; why: string }>>();
    for (const s of collect(read, brokenOf)) if (!bySrc.has(s.at[0].data.src)) bySrc.set(s.at[0].data.src, s);
    const hits = [...bySrc.values()];
    const images = read.reduce((n, p) => n + Math.max(0, ...p.widths.map((w) => w.layout?.images ?? 0)), 0);
    const unsure = new Set(read.flatMap((p) => p.widths.flatMap((w) => (w.layout?.broken ?? []).filter((b) => !brokenForEveryone(p.imageAnswers.get(b.src))).map((b) => b.src)))).size;
    const unsureNote = unsure ? ` ${plural(unsure, "more picture")} did not load for Pulse, which can be the site refusing a scanner, so ${unsure === 1 ? "it is" : "they are"} not counted.` : "";
    if (hits.length > 0) {
      out.push(rowOf("rendered_images_load", hits.length >= 3 ? "FAIL" : "WARN",
        `${plural(hits.length, "picture")} ${hits.length === 1 ? "does" : "do"} not load: ${hits.slice(0, MAX_NAMED).map((h) => `${h.at[0].data.src} on ${pathOf(read[h.page].url)}, ${h.at[0].data.why}`).join("; ")}${hits.length > MAX_NAMED ? `; and ${hits.length - MAX_NAMED} more` : ""}.${unsureNote}`,
        "HIGH", "The browser asked for the picture and this is what came back.", { broken: hits.slice(0, 10).map((h) => h.at[0].data) }));
    } else if (images === 0 || unsure > 0) {
      out.push(rowOf("rendered_images_load", "INCONCLUSIVE", images === 0 ? `No pictures were found to check. ${looked}` : `No picture is missing for certain.${unsureNote} ${looked}`, "LOW", MEASURED));
    } else {
      out.push(rowOf("rendered_images_load", "PASS", `All ${plural(images, "picture")} that loaded with the page appeared. ${looked}`, "HIGH", MEASURED));
    }
  }
  return out;
}

const cutWords = (d: { across: number; down: number }) => (d.across && d.down ? `${d.across}px of its width and ${d.down}px of its height` : d.across ? `${d.across}px of its width` : `${d.down}px of its height`);

// ── Contrast and touch targets, over every width and page ────────────────────

/** One page's samples, each element once, its failing width first when it fails at any. */
export function mergeContrast(widths: WidthRead[]): { samples: ContrastSample[]; unmeasurable: number } | null {
  const read = widths.filter((w) => w.contrast);
  if (read.length === 0) return null;
  const byId = new Map<string, ContrastSample>();
  let anon = 0;
  for (const w of read) {
    for (const s of w.contrast!.samples) {
      const key = s.id !== undefined ? `#${s.id}` : `?${anon++}`;
      const known = byId.get(key);
      if (!known || (contrastFailures([known]).failures.length === 0 && contrastFailures([s]).failures.length > 0)) byId.set(key, s);
    }
  }
  return { samples: [...byId.values()], unmeasurable: Math.max(...read.map((w) => w.contrast!.unmeasurable)) };
}

/**
 * The home page's verdict, with what the other pages add. An element already reported on the home
 * page is not counted again; a problem only on another page is, and says which page.
 */
function withOtherPages<T>(
  base: PulseScanCheckInput,
  pages: PageRead[],
  failures: T[][],
  sig: (f: T) => string,
  describe: (f: T) => string,
  measured: number[],
  standard: string,
): PulseScanCheckInput {
  if (pages.length < 2 || base.status === "INCONCLUSIVE") return base;
  const known = new Set(failures[0].map(sig));
  const extra: { page: number; fails: T[] }[] = [];
  failures.forEach((fails, p) => {
    if (p === 0) return;
    const fresh = fails.filter((f) => !known.has(sig(f)));
    fresh.forEach((f) => known.add(sig(f)));
    if (fresh.length) extra.push({ page: p, fails: fresh });
  });
  const others = pages.slice(1);
  if (extra.length === 0) {
    return { ...base, detail: `${base.detail} ${base.status === "PASS" ? `The same holds on ${list(others.map((p) => pathOf(p.url)))}.` : `Nothing new on ${list(others.map((p) => pathOf(p.url)))}.`}` };
  }
  const added = extra.reduce((n, e) => n + e.fails.length, 0);
  const total = failures[0].length + added;
  const words = extra.map((e) => `${pathOf(pages[e.page].url)}: ${e.fails.length} of ${measured[e.page]}, such as ${e.fails.slice(0, 3).map(describe).join("; ")}`).join(". ");
  const home = base.status === "PASS" ? `The first page is fine, but others are not (${standard}). ` : `${base.detail} `;
  return {
    ...base,
    status: total >= 3 ? "FAIL" : "WARN",
    detail: `${home}${base.status === "PASS" ? "On" : "Also on"} ${words}.`,
    confidence: base.status === "PASS" ? "MEDIUM" : base.confidence,
    evidence: JSON.stringify({ failures: [...failures[0], ...extra.flatMap((e) => e.fails)].slice(0, 10) }).slice(0, 1500),
  };
}

export function contrastAcross(pages: PageRead[], home: PulseScanCheckInput): PulseScanCheckInput {
  const merged = pages.map((p) => mergeContrast(p.widths));
  const results = merged.map((m) => contrastFailures(m?.samples ?? []));
  return withOtherPages(home, pages, results.map((r) => r.failures), (f) => `${f.ref.selector}|${f.ref.text}|${f.fg}|${f.bg}`,
    (f) => `"${f.ref.text || f.ref.selector}" ${f.ratio}:1 (needs ${f.required}:1)`, results.map((r) => r.measured), "WCAG 1.4.3 contrast");
}

export function targetsAcross(pages: PageRead[], home: PulseScanCheckInput): PulseScanCheckInput {
  const results = pages.map((p) => targetSizeFailures(p.widths.find((w) => w.targets)?.targets?.items ?? []));
  return withOtherPages(home, pages, results.map((r) => r.failures), (f) => `${f.ref.selector}|${f.ref.text}`,
    (f) => `"${f.ref.text || f.ref.selector}" ${Math.round(f.w)}×${Math.round(f.h)}px`, results.map((r) => r.measured), "WCAG 2.5.8 target size");
}

export { evaluateContrast, evaluateTargets };

// ── What goes on the pictures ────────────────────────────────────────────────

const contrastValue = (f: ContrastFailure) => `${f.ratio}:1, needs ${f.required}:1. ${f.fg} on ${f.bg}`;

/**
 * Every element the checks above name, with where it is drawn on each picture. An element past
 * the bottom of a picture, or not drawn at that width, has no mark there and is still listed.
 */
export function evidenceItems(pages: PageRead[], shots: EvidenceShot[], home: RenderedA11yObservation): { items: EvidenceItem[]; totals: Record<string, number> } {
  const shotAt = new Map(shots.map((s) => [s.key, s]));
  const mark = (page: number, width: number, box: PageBox | undefined): EvidenceMark[] => {
    const shot = shotAt.get(`${page}-${width}`);
    if (!shot || !box || box.w < 1 || box.h < 1) return [];
    const x = Math.max(0, box.x), y = Math.max(0, box.y);
    const w = Math.min(shot.width, box.x + box.w) - x, h = Math.min(shot.height, box.y + box.h) - y;
    return w >= 1 && h >= 1 ? [{ shot: shot.key, x, y, w, h }] : [];
  };
  const items: EvidenceItem[] = [];
  const totals: Record<string, number> = {};
  const add = <T>(checkKey: string, seen: Seen<T>[], value: (s: Seen<T>) => string) => {
    const perPage = new Map<number, number>();
    for (const s of seen) {
      totals[checkKey] = (totals[checkKey] ?? 0) + 1;
      const n = (perPage.get(s.page) ?? 0) + 1;
      perPage.set(s.page, n);
      if (n > MAX_ITEMS) continue;
      items.push({ checkKey, page: s.page, selector: s.ref.selector, text: s.ref.text, value: value(s), marks: s.at.flatMap((a) => mark(s.page, a.width, a.box)) });
    }
  };

  add("rendered_text_contrast", collect(pages, (w) => contrastFailures(w.contrast?.samples ?? []).failures.map((f) => ({ id: f.id, ref: f.ref, box: f.box, data: f })))
    .sort((a, b) => a.page - b.page || a.at[0].data.ratio - b.at[0].data.ratio), (s) => contrastValue(s.at[0].data));
  add("touch_target_size", collect(pages, (w) => targetSizeFailures(w.targets?.items ?? []).failures.map((f) => ({ id: f.id, ref: f.ref, box: { x: Math.round(f.x), y: Math.round(f.y), w: Math.max(1, Math.round(f.w)), h: Math.max(1, Math.round(f.h)) }, data: f }))),
    (s) => `${Math.round(s.at[0].data.w)}×${Math.round(s.at[0].data.h)}px, needs 24×24${s.at[0].data.nearest ? `. Next to "${s.at[0].data.nearest}"` : ""}`);

  // The keyboard walk ran on the first page only; a control is the same control at every width.
  const first = pages[0];
  const everywhere = (pick: (w: WidthRead) => PageBox | undefined) => (first?.widths ?? []).flatMap((w) => { const box = pick(w); return box ? [{ width: w.width, box, data: null }] : []; });
  if (home.walk && first) {
    const { focusSamples, inventory, sequence, mouseOnly } = home.walk;
    const control = (i: number) => everywhere((w) => w.controls.get(i));
    add("rendered_focus_visible", focusSamples.filter((s) => s.ref.tag !== "iframe" && hasFocusIndicator(s.before, s.after) === false).map((s) => ({ page: 0, ref: s.ref, at: control(s.i) })), () => "Looks the same focused as not");
    add("rendered_focus_not_obscured", focusSamples.filter((s) => s.obscured).map((s) => ({ page: 0, ref: s.ref, at: control(s.i) })), () => "Completely covered when focused");
    add("rendered_keyboard_reachable", [
      ...mouseOnly.map((ref, i) => ({ page: 0, ref, at: everywhere((w) => w.mouse.get(i)) })),
      ...unreachedControls(inventory, sequence).map((x) => ({ page: 0, ref: x.ref, at: control(x.i) })),
    ], () => "Tab never lands here");
    if (home.walk.cycle && !home.walk.cycle.escapeReleased && !home.walk.cycle.inDialog) {
      add("rendered_no_keyboard_trap", home.walk.cycle.members.flatMap((i) => { const x = inventory.find((v) => v.i === i); return x ? [{ page: 0, ref: x.ref, at: control(i) }] : []; }), () => "Focus goes round here and cannot leave");
    }
  }

  add("rendered_no_sideways_scroll", collect(pages, wideOf), (s) => s.at.map((a) => `sticks out ${a.data.by}px at ${a.width}px wide`).join(", "));
  add("rendered_text_not_cut_off", collect(pages, cutOf), (s) => `Loses ${cutWords(s.at[0].data)}`);
  add("rendered_controls_not_covered", collect(pages, coveredOf), (s) => `Under ${say(s.at[0].data.by)}`);
  add("rendered_images_load", collect(pages, brokenOf), (s) => `${s.at[0].data.why}. ${s.at[0].data.src}`);
  return { items, totals };
}
