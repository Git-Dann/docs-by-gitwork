/**
 * What makes the page slow, from the evidence. Pure.
 *
 * Every finding carries a measured number and says how its saving was worked out. A saving is
 * only given where taking the thing away would really give that time or those bytes back; the
 * rest (a long script, a company's tag) get their cost instead.
 */
import type { SpeedFinding, SpeedFindingItem, SpeedLcp, SpeedMetric, SpeedMetricKey, SpeedShift, SpeedThirdParty } from "@/types/pulse-speed";
import { isFirstPartyHost } from "@/server/pulse-checks/web-basics";
import { bytesToMs, LAB_CONDITIONS } from "./metrics";
import type { ImageProbe, Inspection, NetRequest, PageImage, TimedRun } from "./raw";
import { companyFor } from "./third-parties";
import { fileName, nameList, sayBytes, saySeconds } from "./words";

const KB = 1024;
const MAX_ITEMS = 6;
const NET = `the emulated ${LAB_CONDITIONS.network.label} connection`;
/** Icon fonts are meant to stay hidden until they load: a stray letter instead of an icon is worse. */
const ICON_FONT = /icon|awesome|material|glyph|symbol|dashicons|fontello|icomoon/i;
const DAY = 86_400;

const isStatic = (r: NetRequest) => r.type === "image" || r.type === "script" || r.type === "style" || r.type === "font";
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const s = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const keep = (items: SpeedFindingItem[]) => items.slice(0, MAX_ITEMS);

function ownFile(url: string, pageUrl: string): boolean {
  try {
    return isFirstPartyHost(new URL(url).hostname, new URL(pageUrl).hostname);
  } catch {
    return false;
  }
}

export function companyNote(url: string, pageUrl: string): string | undefined {
  const c = companyFor(url, pageUrl);
  return c && !c.hosting ? c.name : undefined;
}

// ── Render-blocking files ───────────────────────────────────────────────────

export function blockingRequests(run: TimedRun): NetRequest[] {
  return run.net.filter((r) => r.blocking && (r.type === "script" || r.type === "style") && r.endMs !== null);
}

export function renderBlocking(run: TimedRun, pageUrl: string): SpeedFinding | null {
  const files = blockingRequests(run);
  const doc = run.net.find((r) => r.mainDocument);
  const fcp = run.page.fcpMs;
  if (files.length === 0 || !doc?.endMs || fcp === null) return null;
  const last = Math.max(...files.map((f) => f.endMs!));
  // The first paint waited for these. Anything after it was not holding it up.
  const savedMs = Math.round(Math.min(last, fcp) - doc.endMs);
  if (savedMs < 100) return null;
  const sorted = [...files].sort((a, b) => b.endMs! - a.endMs!);
  return {
    id: "render-blocking",
    title: `${s(files.length, "file")} ${files.length === 1 ? "has" : "have"} to load before anything can be drawn`,
    detail: `The page itself had arrived after ${saySeconds(doc.endMs)}, but the screen stayed blank while the browser waited for ${nameList(sorted.map((f) => fileName(f.url)))}. The last of them finished at ${saySeconds(last)}.`,
    fix: "Load scripts with defer or async. For styles, put what the first screen needs in the page itself and load the rest afterwards, or split the file so each page loads only its own.",
    savedMs,
    savedBytes: null,
    basis: "At most this much: the time between the page arriving and the last of these files arriving. Part of it comes back if some of them still have to load first.",
    items: keep(sorted.map((f) => ({ label: fileName(f.url), url: f.url, bytes: f.bytes, ms: Math.round(f.endMs!), note: [f.type === "style" ? "styles" : "script", companyNote(f.url, pageUrl)].filter(Boolean).join(", ") }))),
    itemCount: files.length,
  };
}

// ── The main content's image ────────────────────────────────────────────────

export function lateMainImage(run: TimedRun, lcp: SpeedLcp | null): SpeedFinding | null {
  const at = run.page.lcp?.ms;
  if (!lcp?.url || !lcp.parts || at === undefined) return null;
  const { loadDelayMs } = lcp.parts;
  const late = lcp.lazy ? loadDelayMs > 200 : !lcp.priorityHigh && loadDelayMs > 500;
  if (!late) return null;
  // It could not have appeared before the first paint, however early it was asked for.
  const savedMs = Math.round(Math.min(loadDelayMs, at - (run.page.fcpMs ?? 0)));
  if (savedMs < 100) return null;
  const name = fileName(lcp.url);
  return {
    id: "lcp-image-late",
    title: "The main image is asked for too late",
    detail: `The biggest thing on the first screen is ${name}. The browser only started fetching it ${saySeconds(loadDelayMs)} after the server answered${lcp.lazy ? ", because it is marked loading=\"lazy\"" : ", behind other files"}.`,
    fix: lcp.lazy
      ? "Take loading=\"lazy\" off this one image and add fetchpriority=\"high\". Keep lazy loading for images further down."
      : "Add fetchpriority=\"high\" to this image, or preload it in the page's head, so it is the first thing fetched. If it is a CSS background or is added by a script, preload it.",
    savedMs,
    savedBytes: null,
    basis: "At most this much: how long the browser waited before asking for the image, and never earlier than the first paint.",
    items: [{ label: name, url: lcp.url, ms: Math.round(loadDelayMs), note: "waited before loading" }],
    itemCount: 1,
  };
}

// ── Images ──────────────────────────────────────────────────────────────────

export interface ImageSaving {
  url: string;
  bytes: number;
  pixels: string;
  shown: string;
  sizeSaved: number;
  formatSaved: number;
  mime: string;
  measured: boolean;
}

/** The pixels the phone can use: the picture as it is fitted into its box, at the screen's sharpness. */
export function neededWidth(pixelW: number, pixelH: number, shownW: number, shownH: number, fit: string): number {
  if (pixelW <= 0 || pixelH <= 0 || shownW <= 0 || shownH <= 0) return pixelW;
  const byW = shownW / pixelW;
  const byH = shownH / pixelH;
  const scale = fit === "contain" || fit === "scale-down" ? Math.min(byW, byH) : fit === "none" ? 1 : Math.max(byW, byH);
  return Math.min(pixelW, Math.ceil(pixelW * scale * LAB_CONDITIONS.viewport.scale));
}

/** Half as wide again as the screen can show. Below that, it is the same file a sharper phone needs. */
export const OVERSIZE = 1.5;

export function imageSavings(inspection: Inspection): ImageSaving[] {
  const probes = new Map<string, ImageProbe>(inspection.probes.map((p) => [p.url, p]));
  const shown = new Map<string, PageImage>();
  for (const img of inspection.images) {
    const seen = shown.get(img.url);
    // The same file used twice needs the pixels of its biggest use.
    if (!seen || img.shownW * img.shownH > seen.shownW * seen.shownH) shown.set(img.url, img);
  }
  const out: ImageSaving[] = [];
  for (const r of inspection.net) {
    const p = probes.get(r.url);
    if (r.type !== "image" || r.skipped || r.bytes < 10 * KB || !p || p.pixelW < 2) continue;
    const img = shown.get(r.url);
    const need = img && img.shownW > 1 ? neededWidth(p.pixelW, p.pixelH, img.shownW, img.shownH, img.fit) : p.pixelW;
    const tooBig = need < p.pixelW / OVERSIZE;
    const measured = p.webpBytes !== null;
    // How much smaller the same picture gets at the size needed: measured on the converted
    // file, or from the number of pixels when it could not be converted.
    const shrink = !tooBig ? 1 : p.webpBytes && p.fittedWebpBytes ? Math.min(1, p.fittedWebpBytes / p.webpBytes) : (need / p.pixelW) ** 2;
    const atSize = r.bytes * shrink;
    const legacy = /image\/(?:jpe?g|png)/.test(r.mime);
    const webp = tooBig ? p.fittedWebpBytes : p.webpBytes;
    out.push({
      url: r.url,
      bytes: r.bytes,
      pixels: `${p.pixelW}×${p.pixelH}`,
      shown: img ? `${Math.round(img.shownW)}×${Math.round(img.shownH)}` : "",
      sizeSaved: Math.round(r.bytes - atSize),
      formatSaved: legacy && webp !== null ? Math.max(0, Math.round(atSize - webp)) : 0,
      mime: r.mime,
      measured,
    });
  }
  return out;
}

export function oversizedImages(savings: ImageSaving[]): SpeedFinding | null {
  const big = savings.filter((x) => x.sizeSaved >= 8 * KB).sort((a, b) => b.sizeSaved - a.sizeSaved);
  const savedBytes = sum(big.map((x) => x.sizeSaved));
  if (savedBytes < 20 * KB) return null;
  const top = big[0];
  return {
    id: "images-oversized",
    title: `${s(big.length, "image")} ${big.length === 1 ? "is" : "are"} bigger than a phone can show`,
    detail: `${fileName(top.url)} is ${top.pixels} pixels but is shown at ${top.shown}. Phones download the full file and throw most of it away.`,
    fix: "Serve each image at the size it is shown: use srcset and sizes, or your framework's image component, so phones get a small file and big screens get a big one.",
    savedMs: bytesToMs(savedBytes),
    savedBytes,
    basis: `${big.every((x) => x.measured) ? "Pulse resized each picture to what this phone's screen needs and compared the file sizes." : "Worked out from the number of pixels this phone's screen needs."} The time is how long those bytes take on ${NET}.`,
    items: keep(big.map((x) => ({ label: fileName(x.url), url: x.url, bytes: x.sizeSaved, note: `${x.pixels}, shown at ${x.shown}, ${sayBytes(x.bytes)}` }))),
    itemCount: big.length,
  };
}

export function oldImageFormats(savings: ImageSaving[]): SpeedFinding | null {
  const old = savings.filter((x) => x.formatSaved >= 5 * KB).sort((a, b) => b.formatSaved - a.formatSaved);
  const savedBytes = sum(old.map((x) => x.formatSaved));
  if (savedBytes < 20 * KB) return null;
  return {
    id: "images-format",
    title: `${s(old.length, "image")} could be a smaller kind of file`,
    detail: `${nameList(old.map((x) => fileName(x.url)))} ${old.length === 1 ? "is a JPEG or PNG" : "are JPEG or PNG"}. The same pictures as WebP come to ${sayBytes(savedBytes)} less.`,
    fix: "Convert them to WebP or AVIF. Most image services and frameworks do this by themselves once it is switched on.",
    savedMs: bytesToMs(savedBytes),
    savedBytes,
    basis: `Pulse converted each picture to WebP at quality 80 and compared the file sizes. Any saving from resizing is counted separately. The time is how long those bytes take on ${NET}.`,
    items: keep(old.map((x) => ({ label: fileName(x.url), url: x.url, bytes: x.formatSaved, note: `${x.mime.replace("image/", "").toUpperCase()}, ${sayBytes(x.bytes)}` }))),
    itemCount: old.length,
  };
}

export function offscreenImages(inspection: Inspection): SpeedFinding | null {
  const net = new Map(inspection.net.filter((r) => r.type === "image" && !r.skipped).map((r) => [r.url, r]));
  const first = new Map<string, PageImage>();
  for (const img of inspection.images) if ((first.get(img.url)?.top ?? Infinity) > img.top) first.set(img.url, img);
  const far = [...first.values()]
    .filter((img) => img.top > LAB_CONDITIONS.viewport.height * 3 && !img.lazy && (net.get(img.url)?.bytes ?? 0) >= 5 * KB)
    .map((img) => ({ url: img.url, bytes: net.get(img.url)!.bytes, screens: Math.round(img.top / LAB_CONDITIONS.viewport.height) }))
    .sort((a, b) => b.bytes - a.bytes);
  const savedBytes = sum(far.map((x) => x.bytes));
  if (savedBytes < 50 * KB) return null;
  return {
    id: "images-offscreen",
    title: `${s(far.length, "image")} far down the page ${far.length === 1 ? "loads" : "load"} straight away`,
    detail: `${nameList(far.map((x) => fileName(x.url)))} ${far.length === 1 ? "sits" : "sit"} more than three screens down, but ${far.length === 1 ? "is" : "are"} downloaded before anyone scrolls.`,
    fix: "Add loading=\"lazy\" to images below the first screen, so they load when someone scrolls near them.",
    savedMs: bytesToMs(savedBytes),
    savedBytes,
    basis: `The size of those files. The time is how long they take on ${NET}, for a visitor who does not scroll that far.`,
    items: keep(far.map((x) => ({ label: fileName(x.url), url: x.url, bytes: x.bytes, note: `about ${x.screens} screens down` }))),
    itemCount: far.length,
  };
}

// ── Code ────────────────────────────────────────────────────────────────────

export function unusedBytes(inspection: Inspection, kind: "js" | "css"): { url: string; bytes: number; unused: number }[] {
  const net = new Map(inspection.net.map((r) => [r.url, r]));
  return inspection[kind].flatMap((c) => {
    const r = net.get(c.url);
    if (!r || r.skipped || c.totalChars === 0) return [];
    return [{ url: c.url, bytes: r.bytes, unused: Math.round(r.bytes * Math.max(0, 1 - c.usedChars / c.totalChars)) }];
  });
}

export function unusedCode(inspection: Inspection, kind: "js" | "css", pageUrl: string): SpeedFinding | null {
  const floor = kind === "js" ? 20 * KB : 8 * KB;
  const files = unusedBytes(inspection, kind).filter((f) => f.unused >= floor).sort((a, b) => b.unused - a.unused);
  const savedBytes = sum(files.map((f) => f.unused));
  if (savedBytes < (kind === "js" ? 50 : 15) * KB) return null;
  const what = kind === "js" ? "JavaScript" : "CSS";
  return {
    id: kind === "js" ? "unused-js" : "unused-css",
    title: `${sayBytes(savedBytes)} of ${what} was loaded but not used`,
    detail: `While the page loaded, ${files.length === 1 ? "one file was" : `${files.length} files were`} mostly unused. The biggest is ${fileName(files[0].url)}: ${Math.round((files[0].unused / files[0].bytes) * 100)}% of its ${sayBytes(files[0].bytes)} never ran${kind === "css" ? " or matched anything" : ""}.`,
    fix: kind === "js"
      ? "Split the code so each page loads only what it needs, and load features such as chat, video and pop-ups when someone uses them. Remove libraries nothing uses any more."
      : "Remove styles nothing uses, and load each page's own styles rather than the whole site's.",
    savedMs: bytesToMs(savedBytes),
    savedBytes,
    basis: `At most this much. The browser recorded which ${kind === "js" ? "functions ran" : "rules matched"} while the page loaded; some of the rest may be used later, when someone clicks. The time is how long the unused bytes take on ${NET}.`,
    items: keep(files.map((f) => ({ label: fileName(f.url), url: f.url, bytes: f.unused, note: [`${Math.round((f.unused / f.bytes) * 100)}% unused`, companyNote(f.url, pageUrl)].filter(Boolean).join(", ") }))),
    itemCount: files.length,
  };
}

export function uncompressedText(inspection: Inspection, pageUrl: string): SpeedFinding | null {
  const net = new Map(inspection.net.map((r) => [r.url, r]));
  const files = inspection.gzipped
    .map((g) => ({ url: g.url, bytes: net.get(g.url)?.bytes ?? 0, saved: (net.get(g.url)?.bytes ?? 0) - g.bytes }))
    .filter((f) => f.saved >= 2 * KB)
    .sort((a, b) => b.saved - a.saved);
  const savedBytes = sum(files.map((f) => f.saved));
  if (savedBytes < 10 * KB) return null;
  return {
    id: "uncompressed",
    title: `${s(files.length, "text file")} ${files.length === 1 ? "is" : "are"} sent without compression`,
    detail: `${nameList(files.map((f) => fileName(f.url)))} ${files.length === 1 ? "arrives" : "arrive"} at full size. Compressed, ${files.length === 1 ? "it" : "they"} would be ${sayBytes(savedBytes)} smaller.`,
    fix: "Switch on Brotli or gzip for text files on the server or CDN. It is usually one setting.",
    savedMs: bytesToMs(savedBytes),
    savedBytes,
    basis: `Pulse compressed each file with gzip and compared the sizes. The time is how long those bytes take on ${NET}.`,
    items: keep(files.map((f) => ({ label: fileName(f.url), url: f.url, bytes: f.saved, note: [`${sayBytes(f.bytes)} now`, companyNote(f.url, pageUrl)].filter(Boolean).join(", ") }))),
    itemCount: files.length,
  };
}

/** Seconds a browser may keep a file, from its headers. Null: no rule at all, so the browser guesses. */
export function cacheSeconds(headers: Record<string, string>): number | null {
  const cc = (headers["cache-control"] ?? "").toLowerCase();
  if (/\bno-store\b|\bno-cache\b/.test(cc)) return 0;
  const age = /max-age\s*=\s*"?(\d+)/.exec(cc);
  if (age) return Number(age[1]);
  if (headers.expires) {
    const until = Date.parse(headers.expires);
    const from = headers.date ? Date.parse(headers.date) : Date.now();
    return Number.isFinite(until) && Number.isFinite(from) ? Math.max(0, Math.round((until - from) / 1000)) : 0;
  }
  return null;
}

function sayLifetime(seconds: number | null): string {
  if (seconds === null) return "no cache rule";
  if (seconds === 0) return "never kept";
  if (seconds < 3600) return `kept ${Math.max(1, Math.round(seconds / 60))} min`;
  if (seconds < DAY) return `kept ${s(Math.round(seconds / 3600), "hour")}`;
  return `kept ${s(Math.round(seconds / DAY), "day")}`;
}

/** The site's own files (and its host's) a returning visitor downloads again. Another company's tag sets its own rules. */
export function shortCache(inspection: Inspection, pageUrl: string): SpeedFinding | null {
  const files = inspection.net
    .filter((r) => isStatic(r) && !r.skipped && r.status === 200 && r.bytes >= 2 * KB)
    .filter((r) => { const c = companyFor(r.url, pageUrl); return ownFile(r.url, pageUrl) || c === null || c.hosting; })
    .map((r) => ({ url: r.url, bytes: r.bytes, seconds: cacheSeconds(r.headers) }))
    .filter((f) => f.seconds === null || f.seconds < 7 * DAY)
    .sort((a, b) => b.bytes - a.bytes);
  const savedBytes = sum(files.map((f) => f.bytes));
  if (savedBytes < 20 * KB) return null;
  return {
    id: "short-cache",
    title: `Returning visitors download ${s(files.length, "file")} again`,
    detail: `${nameList(files.map((f) => fileName(f.url)))} ${files.length === 1 ? "tells" : "tell"} browsers to keep ${files.length === 1 ? "it" : "them"} for less than a week, or not at all.`,
    fix: "Send Cache-Control: public, max-age=31536000, immutable for files whose name changes when their contents do, and at least a week for the rest.",
    savedMs: bytesToMs(savedBytes),
    savedBytes,
    basis: `The size of those files, saved on a return visit after they expire. It changes nothing for someone's first visit. The time is how long they take on ${NET}.`,
    repeatVisitsOnly: true,
    items: keep(files.map((f) => ({ label: fileName(f.url), url: f.url, bytes: f.bytes, note: sayLifetime(f.seconds) }))),
    itemCount: files.length,
  };
}

// ── Other companies, fonts, redirects, libraries ────────────────────────────

export function thirdPartyCost(parties: SpeedThirdParty[]): SpeedFinding | null {
  const added = parties.filter((p) => !p.hosting);
  const bytes = sum(added.map((p) => p.bytes));
  const ms = Math.round(sum(added.map((p) => p.mainThreadMs ?? 0)));
  if (bytes < 100 * KB && ms < 250) return null;
  const sorted = [...added].sort((a, b) => (b.mainThreadMs ?? 0) + bytesToMs(b.bytes) - (a.mainThreadMs ?? 0) - bytesToMs(a.bytes));
  return {
    id: "third-parties",
    title: `${s(added.length, "other company", "other companies")} ${added.length === 1 ? "adds" : "add"} ${sayBytes(bytes)} to the page`,
    detail: `${nameList(sorted.map((p) => p.name))} ${added.length === 1 ? "loads" : "load"} on every visit${ms >= 100 ? ` and keep a mid-range phone busy for ${saySeconds(ms)}` : ""}.`,
    fix: "Remove the ones nobody uses. Load the rest after the page is ready, and chat or video only when someone opens it.",
    savedMs: null,
    savedBytes: null,
    basis: "This is what they cost now, not a saving: how much comes back depends on which you remove or delay.",
    items: keep(sorted.map((p) => ({ label: p.name, bytes: p.bytes, ...(p.mainThreadMs !== null ? { ms: Math.round(p.mainThreadMs) } : {}), note: p.purpose ?? undefined }))),
    itemCount: added.length,
  };
}

export function hidingFonts(inspection: Inspection): string[] {
  return [...new Set(inspection.fonts.filter((f) => (f.display === "auto" || f.display === "block") && !ICON_FONT.test(f.family)).map((f) => f.family))];
}

export function fontsBlockingText(inspection: Inspection, run: TimedRun): SpeedFinding | null {
  const families = hidingFonts(inspection);
  if (families.length === 0) return null;
  const files = run.net.filter((r) => r.type === "font" && r.endMs !== null && !r.skipped).sort((a, b) => b.endMs! - a.endMs!);
  const fcp = run.page.fcpMs ?? 0;
  const lastMs = files[0]?.endMs ?? 0;
  // Browsers give up and show the text after three seconds.
  const wait = Math.round(Math.min(3000, Math.max(0, lastMs - fcp)));
  if (wait < 100) return null;
  return {
    id: "fonts-block-text",
    title: "Text stays invisible until its font arrives",
    detail: `${nameList(families)} ${families.length === 1 ? "hides" : "hide"} the text until the font has loaded. The last font file arrived at ${saySeconds(lastMs)}, ${saySeconds(lastMs - fcp)} after the first thing was drawn.`,
    fix: "Add font-display: swap to these @font-face rules, so the text shows in a system font straight away. Preload the one or two fonts the first screen uses.",
    savedMs: wait,
    savedBytes: null,
    basis: "At most this much, for text in these fonts: from the first paint until the last font file, up to the three seconds a browser waits.",
    items: keep(files.map((f) => ({ label: fileName(f.url), url: f.url, bytes: f.bytes, ms: Math.round(f.endMs!), note: "arrived" }))),
    itemCount: files.length,
  };
}

export function redirectChains(run: TimedRun, inspection: Inspection): SpeedFinding | null {
  const doc = run.net.find((r) => r.mainDocument);
  const pageHops = doc?.redirects ?? [];
  const others = inspection.net.filter((r) => !r.mainDocument && r.redirects.length >= 2);
  // One hop on the page's own address is normal (http to https, or adding www).
  if (pageHops.length < 2 && others.length === 0) return null;
  const pageMs = Math.round(sum(pageHops.slice(1).map((h) => h.ms)));
  const items: SpeedFindingItem[] = [
    ...(pageHops.length >= 2 ? pageHops.map((h) => ({ label: h.url.slice(0, 80), url: h.url, ms: Math.round(h.ms), note: String(h.status) })) : []),
    ...others.map((r) => ({ label: fileName(r.redirects[0].url), url: r.redirects[0].url, note: `${r.redirects.length} redirects` })),
  ];
  return {
    id: "redirects",
    title: pageHops.length >= 2 ? `The page's address redirects ${pageHops.length} times before it opens` : `${s(others.length, "file")} ${others.length === 1 ? "goes" : "go"} through several redirects`,
    detail: pageHops.length >= 2
      ? `Going from ${pageHops[0].url} to ${doc!.url} took ${pageHops.length} steps, and nothing can load until the last one answers.`
      : `${nameList(others.map((r) => fileName(r.redirects[0].url)))} ${others.length === 1 ? "is" : "are"} sent from address to address before the file arrives.`,
    fix: "Point links and redirects straight at the final address, so there is one hop at most.",
    savedMs: pageHops.length >= 2 ? pageMs : null,
    savedBytes: null,
    basis: pageHops.length >= 2 ? `The time every hop after the first took on ${NET}.` : "Not worked out: these files do not hold up the first paint by themselves.",
    items: keep(items),
    itemCount: items.length,
  };
}

export function duplicateLibraries(inspection: Inspection, pageUrl: string): SpeedFinding | null {
  const items: SpeedFindingItem[] = [];
  let savedBytes = 0;
  const names: string[] = [];
  for (const f of inspection.sameFiles) {
    const extra = f.bytes * (f.urls.length - 1);
    savedBytes += extra;
    names.push(fileName(f.urls[0]));
    items.push({ label: fileName(f.urls[0]), url: f.urls[1], bytes: extra, note: `the same file loaded ${f.urls.length} times` });
  }
  const same = new Set(inspection.sameFiles.flatMap((f) => f.urls));
  const byName = new Map<string, Inspection["libraries"]>();
  for (const hit of inspection.libraries) {
    // A copy another company ships inside its own tag is not the site's to remove.
    if (same.has(hit.url) || companyNote(hit.url, pageUrl) && !hit.standalone) continue;
    byName.set(hit.name, [...(byName.get(hit.name) ?? []), hit]);
  }
  for (const [name, hits] of byName) {
    const files = new Map(hits.map((h) => [h.url, h]));
    if (files.size < 2) continue;
    const copies = [...files.values()].sort((a, b) => b.bytes - a.bytes);
    const versions = [...new Set(copies.map((c) => c.version).filter(Boolean))];
    // Only a file that IS the library has a size of its own to give back.
    const spare = copies.filter((c) => c.standalone).slice(1);
    const extra = sum(spare.map((c) => c.bytes));
    savedBytes += extra;
    names.push(name);
    items.push({ label: name, url: copies[1].url, ...(extra > 0 ? { bytes: extra } : {}), note: `${versions.length > 1 ? `versions ${versions.join(" and ")}, ` : ""}in ${nameList(copies.map((c) => fileName(c.url)))}` });
  }
  if (items.length === 0) return null;
  return {
    id: "duplicate-libraries",
    title: `${nameList(names)} ${names.length === 1 ? "is" : "are"} loaded more than once`,
    detail: `The same code was found in more than one file, so visitors download and run it twice.`,
    fix: "Keep one copy. Check which plugin, theme or tag adds the second, and point both at the same file.",
    savedMs: savedBytes > 0 ? bytesToMs(savedBytes) : null,
    savedBytes: savedBytes > 0 ? savedBytes : null,
    basis: savedBytes > 0 ? `The size of the extra copies. The time is how long they take on ${NET}.` : "Not worked out: the copies are inside larger files, so their size cannot be told apart.",
    items: keep(items),
    itemCount: items.length,
  };
}

// ── Movement and work ───────────────────────────────────────────────────────

export function layoutMoves(shifts: SpeedShift[], cls: SpeedMetric): SpeedFinding | null {
  if (cls.value === null || cls.value <= 0.1 || shifts.length === 0) return null;
  const top = shifts[0];
  const cause = shifts.find((x) => x.cause)?.cause;
  return {
    id: "layout-shift",
    title: "The page jumps while it loads",
    detail: `${describe(top.element)} moved ${Math.round(top.movedPx)} pixels, ${saySeconds(top.atMs)} in.${cause ? ` ${cause}` : ""}`,
    fix: "Give images and videos a width and height, keep space for banners and adverts before they load, and avoid adding anything above what is already showing.",
    savedMs: null,
    savedBytes: null,
    basis: `Measured as the browser scores it: ${cls.value.toFixed(2)}, where 0.1 or less is good.`,
    items: keep(shifts.map((x) => ({ label: describe(x.element), ms: Math.round(x.atMs), note: `moved ${Math.round(x.movedPx)} px, score ${x.score.toFixed(3)}` }))),
    itemCount: shifts.length,
  };
}

export function describe(e: { selector: string; tag: string; text: string }): string {
  return e.text ? `“${e.text.slice(0, 50)}${e.text.length > 50 ? "…" : ""}”` : e.selector || `<${e.tag}>`;
}

export function busyMainThread(run: TimedRun, tbt: SpeedMetric, pageUrl: string): SpeedFinding | null {
  if (tbt.value === null || tbt.value <= 200) return null;
  const scripts = (run.trace?.scripts ?? []).filter((x) => x.ms >= 50);
  // The same window as the total: from the first paint to the end of the load.
  const longest = Math.max(0, ...run.page.longTasks.map((t) => Math.min(t.startMs + t.durationMs, run.endMs) - Math.max(t.startMs, run.page.fcpMs ?? 0)));
  const label = (url: string) => (sameDocument(url, pageUrl) ? "Code written in the page itself" : fileName(url));
  return {
    id: "main-thread",
    title: `Scripts stop the page responding for ${saySeconds(tbt.value)}`,
    detail: `${longest > 0 ? `The longest stretch was ${saySeconds(longest)}. ` : ""}${scripts.length > 0 ? `Most of the work came from ${nameList(scripts.map((x) => label(x.url)))}. ` : ""}A tap during that time does nothing until the script finishes.`,
    fix: "Send less JavaScript, load what the first screen does not need later, and break long jobs into short ones.",
    savedMs: null,
    savedBytes: null,
    basis: `Measured on a processor slowed down ${LAB_CONDITIONS.cpuSlowdown} times, adding up the time past 50 ms in every long job after the first paint.`,
    items: keep(scripts.map((x) => ({ label: label(x.url), url: x.url, ms: Math.round(x.ms), note: companyNote(x.url, pageUrl) }))),
    itemCount: scripts.length,
  };
}

export function sameDocument(a: string, b: string): boolean {
  const bare = (u: string) => u.split(/[?#]/)[0].replace(/\/$/, "");
  return bare(a) === bare(b);
}

export function heavyAnimations(inspection: Inspection): SpeedFinding | null {
  const list = inspection.animations;
  if (list.length === 0) return null;
  return {
    id: "animations",
    title: `${s(list.length, "animation")} ${list.length === 1 ? "makes" : "make"} the browser redraw the page constantly`,
    detail: `${nameList(list.map((a) => describe(a.element)))} ${list.length === 1 ? "animates" : "animate"} ${nameList(list.flatMap((a) => a.properties))}, which cannot be handed to the graphics chip.`,
    fix: "Animate transform and opacity instead: they look the same and cost almost nothing.",
    savedMs: null,
    savedBytes: null,
    basis: "Counted from the animations that never stop. Their cost depends on the phone, so no saving is given.",
    items: keep(list.map((a) => ({ label: describe(a.element), note: a.properties.join(", ") }))),
    itemCount: list.length,
  };
}

export function slowServer(serverMs: number | null): SpeedFinding | null {
  if (serverMs === null || serverMs <= 600) return null;
  return {
    id: "slow-server",
    title: `The server takes ${saySeconds(serverMs)} to answer`,
    detail: "Nothing can start until the server sends the page. This was timed without slowing the connection down, so it is the server and the distance to it.",
    fix: "Cache the page at a CDN, or find what the server does while building it: slow database queries and calls to other services are the usual cause.",
    savedMs: serverMs - 600,
    savedBytes: null,
    basis: "The time over 0.6 seconds, which is as long as a server should need.",
    items: [],
    itemCount: 0,
  };
}

/**
 * What holds the page up most, first. Time to download bytes counts half, and never more than
 * the wait itself: a heavy picture far down the page does not delay the first screen. The main
 * image does, so it counts in full. A cost without a saving is placed by what it costs.
 */
export function rankFindings(findings: (SpeedFinding | null)[], metrics: Record<SpeedMetricKey, SpeedMetric>, parties: SpeedThirdParty[], mainUrl: string | null = null): SpeedFinding[] {
  const weight = (f: SpeedFinding): number => {
    if (f.repeatVisitsOnly) return (f.savedMs ?? 0) / 4;
    if (f.id === "main-thread") return metrics.tbt.value ?? 0;
    if (f.id === "layout-shift") return (metrics.cls.value ?? 0) * 8000;
    if (f.id === "third-parties") return sum(parties.filter((p) => !p.hosting).map((p) => (p.mainThreadMs ?? 0) + bytesToMs(p.bytes))) / 3;
    if (f.savedBytes === null || f.savedMs === null) return f.savedMs ?? 0;
    const most = Math.min(f.savedMs, metrics.lcp.value ?? f.savedMs);
    return f.items.some((i) => i.url && i.url === mainUrl) ? most : most / 2;
  };
  return findings.filter((f): f is SpeedFinding => f !== null).sort((a, b) => weight(b) - weight(a));
}
