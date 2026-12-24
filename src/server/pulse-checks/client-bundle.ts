// ─────────────────────────────────────────────────────────────────────────────
// CLIENT BUNDLE — the JavaScript a site sends to the browser, read once per scan.
//
// The old reader took the first four same-origin <script src> files and 600 KB of each.
// That missed what it was there to find:
//   • a Vite build (Lovable, Bolt) is ONE entry file, often over 1 MB, with the app's own
//     code, and so its Supabase URL and table names, at the end of it;
//   • a Next.js page loads 20 to 60 chunks, and the first four are the runtime;
//   • pages behind a route split are never in the HTML at all, only named in the entry.
//
// So: every script and modulepreload on the page, plus one hop into the lazy chunks those
// files name, within the limits below. Only files the site itself serves: its own origin, or
// the host it loads its build from (a Next assetPrefix, a CDN on the same registrable domain).
// GET only, nothing is executed.
// ─────────────────────────────────────────────────────────────────────────────

import { fetchWithTimeout } from "./_types";
import { RENTED_ASSET_HOST, isKnownVendorHost, siteDomain } from "./third-party-hosts";

export const BUNDLE_LIMITS = {
  /** Files read in total, page scripts first. */
  files: 48,
  /** Lazy chunks followed from the page's own scripts. */
  lazyFiles: 24,
  bytesPerFile: 3_000_000,
  bytesTotal: 12_000_000,
  concurrency: 8,
  /** No new file is started after this. */
  deadlineMs: 9_000,
} as const;

export interface BundleFile {
  url: string;
  text: string;
  /** Reached through another script, not named by the page. */
  lazy: boolean;
  /** Longer than `bytesPerFile`, so its end was not read. */
  cut?: boolean;
}

export interface ClientBundle {
  files: BundleFile[];
  /** Files Pulse wanted and did not get: refused, failed, or over a limit. */
  unread: number;
  /** Scripts of the site's own that the page names. 0 means there was nothing to read. */
  declared: number;
  /**
   * Hosts of page scripts Pulse did not read because it could not tell whose they are: not the
   * site's own address, and not a vendor or library CDN it knows. The site's build may be there.
   */
  elsewhere: string[];
}

const attr = (tag: string, name: string) =>
  new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)?.slice(1).find((v) => v !== undefined) ?? null;
const decode = (s: string) => s.replace(/&amp;/g, "&");

/** Hosts where the neighbours are other people's sites, so sharing a suffix means nothing. */
const SHARED_SUFFIX = /(?:^|\.)(?:vercel\.app|netlify\.app|pages\.dev|workers\.dev|github\.io|herokuapp\.com|web\.app|firebaseapp\.com|lovable\.app|onrender\.com|fly\.dev|myshopify\.com|cloudfront\.net|azurewebsites\.net|amazonaws\.com|replit\.app|bolt\.host|webflow\.io|framer\.app)$/i;

/** True when this script is part of the site's own build rather than a vendor's tag. */
export function isOwnScript(src: URL, page: URL): boolean {
  if (!/^https?:$/.test(src.protocol)) return false;
  // Not `/\.js$/` alone: Vite's dev server and some CDNs serve .mjs, and a query is normal.
  if (!/\.m?js$/i.test(src.pathname)) return false;
  if (src.origin === page.origin) return !/^\/(?:cdn-cgi|_vercel|gtag|gtm)\//i.test(src.pathname);
  if (/\/_next\/static\//.test(src.pathname)) return true;
  if (SHARED_SUFFIX.test(src.hostname) || SHARED_SUFFIX.test(page.hostname)) return false;
  return siteDomain(src.hostname) === siteDomain(page.hostname);
}

/**
 * A build uploaded to rented storage or a CDN (`https://d111abc.cloudfront.net/assets/index-AbC12345.js`).
 * The page loads it as a module, or its name carries a bundler's hash. Reading it is one GET of a
 * file every visitor downloads.
 */
function isRentedBuild(src: URL, tag: string): boolean {
  if (!/^https?:$/.test(src.protocol) || !RENTED_ASSET_HOST.test(src.hostname) || !/\.m?js$/i.test(src.pathname)) return false;
  const file = src.pathname.split("/").pop() ?? "";
  return /\btype\s*=\s*["']?module\b|\bmodulepreload\b/i.test(tag) || /[-._~](?=[\w-]*\d)[\w-]{6,}\.m?js$/.test(file);
}

/** The page's own scripts: <script src> and modulepreload / preload-as-script links, in page order. */
export function pageScriptUrls(html: string, baseUrl: string): string[] {
  return pageScripts(html, baseUrl).own;
}

/** The page's own scripts, and the hosts of those Pulse could not place. */
export function pageScripts(html: string, baseUrl: string): { own: string[]; elsewhere: string[] } {
  // An address that can't be read throws: "no scripts" would read as a clean page.
  const page = new URL(baseUrl);
  const out: string[] = [];
  const elsewhere = new Set<string>();
  for (const [tag] of html.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
    const isScript = /^<script/i.test(tag);
    if (!isScript && !/\brel\s*=\s*["']?modulepreload/i.test(tag) && !(/\brel\s*=\s*["']?preload/i.test(tag) && /\bas\s*=\s*["']?script/i.test(tag))) continue;
    const raw = attr(tag, isScript ? "src" : "href");
    if (!raw) continue;
    try {
      const u = new URL(decode(raw), page);
      u.hash = "";
      // A <script src> needs no .js on the end: `/bundle?v=3` runs just the same.
      const bareName = isScript && u.origin === page.origin && !/\.\w{1,5}$/.test(u.pathname) && !/^\/(?:cdn-cgi|_vercel|gtag|gtm)\//i.test(u.pathname);
      if (isOwnScript(u, page) || bareName || isRentedBuild(u, tag)) {
        if (!out.includes(u.href)) out.push(u.href);
      } else if (isScript && /^https?:$/.test(u.protocol) && u.origin !== page.origin && !isKnownVendorHost(u.hostname)) {
        elsewhere.add(u.hostname);
      }
    } catch { /* not a URL */ }
  }
  return { own: out, elsewhere: [...elsewhere] };
}

/**
 * Chunks one of the site's scripts names: `import("./Orders-C1x.js")`, Vite's dependency map
 * (`"assets/Orders-C1x.js"`), a Next.js chunk path (`static/chunks/app/page-1f.js`).
 */
export function lazyChunkUrls(script: BundleFile, page: URL): string[] {
  const own = new URL(script.url);
  const out = new Set<string>();
  for (const m of script.text.matchAll(/["'`]((?:https?:\/\/|\.{0,2}\/)?[\w@~()[\]%.\/-]{1,180}\.m?js)["'`]/g)) {
    const ref = m[1];
    // Only names a bundler wrote: a content hash, or a chunk directory. `"node.js"` and
    // `"./worker.js"` in library code are words, not files on this server.
    const file = ref.split("/").pop()!;
    const hashed = /[-._~](?=[\w-]*[\dA-Z])[\w-]{6,}\.m?js$/.test(file) || /^[\w~-]{12,}\.m?js$/.test(file);
    if (!hashed && !/(?:^|\/)(?:static\/chunks|_next\/static)\//.test(ref)) continue;
    try {
      let u: URL;
      if (/^https?:/.test(ref)) u = new URL(ref);
      else if (/^\.{1,2}\//.test(ref)) u = new URL(ref, own);
      else if (/^\/?static\/chunks\//.test(ref) && own.pathname.includes("/_next/")) u = new URL(own.pathname.slice(0, own.pathname.indexOf("/_next/")) + `/_next/${ref.replace(/^\//, "")}`, own);
      else if (ref.startsWith("/")) u = new URL(ref, own);
      else {
        // Vite writes its map relative to the deploy base: the part before the asset directory.
        const dir = ref.split("/")[0];
        const at = own.pathname.indexOf(`/${dir}/`);
        if (at < 0) continue;
        u = new URL(`${own.pathname.slice(0, at)}/${ref}`, own);
      }
      // Beside a build on rented storage, its chunks are on the same host.
      if (u.href !== own.href && (isOwnScript(u, page) || (u.origin === own.origin && RENTED_ASSET_HOST.test(own.hostname)))) out.add(u.href);
    } catch { /* not a URL */ }
  }
  return [...out];
}

async function readScript(url: string): Promise<{ text: string; cut: boolean } | null> {
  try {
    const res = await fetchWithTimeout(url, { headers: { "User-Agent": "Gitwork-Pulse/1.0" } });
    if (!res.ok) return null;
    // A catch-all host answers a missing chunk with its homepage.
    if (/text\/html/i.test(res.headers.get("content-type") ?? "")) return null;
    const text = await res.text();
    return { text: text.slice(0, BUNDLE_LIMITS.bytesPerFile), cut: text.length > BUNDLE_LIMITS.bytesPerFile };
  } catch { return null; }
}

export async function collectClientBundle(html: string, baseUrl: string, now: () => number = Date.now): Promise<ClientBundle> {
  const page = new URL(baseUrl);
  const started = now();
  const { own: declared, elsewhere } = pageScripts(html, baseUrl);
  const files: BundleFile[] = [];
  let bytes = 0;
  let unread = 0;

  const readAll = async (urls: string[], lazy: boolean) => {
    const queue = [...urls];
    await Promise.all(Array.from({ length: Math.min(BUNDLE_LIMITS.concurrency, queue.length) }, async () => {
      for (let url = queue.shift(); url !== undefined; url = queue.shift()) {
        if (bytes >= BUNDLE_LIMITS.bytesTotal || now() - started > BUNDLE_LIMITS.deadlineMs) { unread++; continue; }
        const read = await readScript(url);
        if (read === null) { unread++; continue; }
        bytes += read.text.length;
        files.push({ url, text: read.text, lazy, ...(read.cut ? { cut: true } : {}) });
      }
    }));
  };

  const first = declared.slice(0, BUNDLE_LIMITS.files);
  unread += declared.length - first.length;
  await readAll(first, false);
  // Page order, not arrival order: the same site must read the same way twice.
  files.sort((a, b) => declared.indexOf(a.url) - declared.indexOf(b.url));

  const named = new Set(declared);
  const lazy: string[] = [];
  for (const f of files) for (const u of lazyChunkUrls(f, page)) if (!named.has(u)) { named.add(u); lazy.push(u); }
  const room = Math.max(0, Math.min(BUNDLE_LIMITS.lazyFiles, BUNDLE_LIMITS.files - files.length));
  await readAll(lazy.slice(0, room), true);
  // Lazy chunks past the limit are expected on a big site, and the PASS wording says how many
  // files were read, so they are not counted as a failure to read.
  return { files, unread, declared: declared.length, elsewhere };
}

// Several check modules read the same bundle in one scan. Remember the last few by page, for
// about as long as a scan takes, so the site is asked once.
const MEMO_MS = 90_000;
const memo = new Map<string, { at: number; html: string; bundle: Promise<ClientBundle> }>();

export function readClientBundle(html: string, baseUrl: string): Promise<ClientBundle> {
  const now = Date.now();
  for (const [k, v] of memo) if (now - v.at > MEMO_MS) memo.delete(k);
  const hit = memo.get(baseUrl);
  if (hit && hit.html === html) return hit.bundle;
  const bundle = collectClientBundle(html, baseUrl);
  const entry = { at: now, html, bundle };
  memo.set(baseUrl, entry);
  if (memo.size > 4) memo.delete(memo.keys().next().value!);
  // Up to 12 MB each, so let it go when the scan is over rather than when the next one starts.
  setTimeout(() => { if (memo.get(baseUrl) === entry) memo.delete(baseUrl); }, MEMO_MS).unref?.();
  return bundle;
}

/** Tests only. */
export function resetClientBundleMemo(): void { memo.clear(); }

export const bundleText = (b: ClientBundle): string => b.files.map((f) => f.text).join("\n");

/** "23 scripts (1.9 MB)" for a detail line. */
export function describeBundle(b: ClientBundle): string {
  const bytes = b.files.reduce((n, f) => n + f.text.length, 0);
  const size = bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;
  return `${b.files.length} script${b.files.length === 1 ? "" : "s"} (${size})`;
}
