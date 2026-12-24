// What the ready-made fixes need to know about this product (src/lib/pulse-fix-kit/facts.ts).
//
// Nothing here opens a browser or scores anything. `watchPage` listens to the page the
// accessibility pass already loads, `readPage` reads its markup before that pass touches it, and
// the rest is DNS, the crawl's own pages and the repository snapshot the scan already has.
// Cookie values are never read, and a repository file that seems to hold a secret is not kept.

import { readSqlAccess } from "@/server/pulse-checks/supabase-sql";
import { createHash } from "node:crypto";
import type { HTTPRequest, HTTPResponse, Page } from "puppeteer-core";
import { emptyFixFacts, type DnsFacts, type FixFacts, type RepoFacts, type ResourceOrigins, type SeenElement, type SiteFacts } from "@/lib/pulse-fix-kit/facts";
import { RECOMMENDED_THIRD_PARTY, isDockerfile, isWorkflow } from "@/lib/pulse-fix-kit/code";
import { resolveDnsRecord } from "@/server/pulse-checks/_types";
import { isVendoredPath, type RepoSnapshot } from "@/server/pulse-checks/native-mobile";
import { analysePage, isSameSite, type CrawlObservation } from "@/server/pulse-checks/site-crawl";
import { readCertificate } from "@/server/pulse-checks/tls-certificate";
import { countSpf, SPF_LOOKUP_LIMIT, txtValue } from "@/server/pulse-checks/spf-lookups";
import { registrableDomain } from "@/server/pulse-lite/registrable-domain";
import { fetchScannableUrl } from "@/server/pulse-lite/url-guard";
import { envLineHoldsSecret, isEnvFile } from "./secret-scanner";

type OriginKey = "script" | "style" | "img" | "font" | "connect" | "frame" | "media" | "manifest" | "worker" | "form";
const ORIGIN_KEYS: OriginKey[] = ["script", "style", "img", "font", "connect", "frame", "media", "manifest", "worker", "form"];
/** More than this and the policy is no use to anyone; the real sites measured stay under 40. */
const MAX_ORIGINS = 60;

/** The directive that governs each kind of request, by the name Chromium gives it. */
const KIND: Partial<Record<string, OriginKey>> = {
  script: "script", stylesheet: "style", image: "img", font: "font", media: "media", manifest: "manifest",
  xhr: "connect", fetch: "connect", eventsource: "connect", ping: "connect",
};

/** What a policy would call this address, or null for one that has no place in a public policy. */
export function policyOrigin(raw: string): string | null {
  if (/^data:/i.test(raw)) return "data:";
  if (/^blob:/i.test(raw)) return "blob:";
  try {
    const u = new URL(raw);
    if (!["http:", "https:", "ws:", "wss:"].includes(u.protocol)) return null;
    if (!u.hostname.includes(".") || /^[\d.]+$/.test(u.hostname) || u.hostname.startsWith("[")) return null;
    return `${u.protocol}//${u.host}`;
  } catch { return null; }
}

const FINGERPRINT = /[-._/](?=[\w-]*\d)[A-Za-z0-9_-]{8,}\.(?:m?js|css|woff2?)$/;
const KEPT_HEADERS = ["server", "x-powered-by", "powered-by", "content-security-policy", "content-security-policy-report-only", "strict-transport-security", "x-frame-options", "x-content-type-options", "referrer-policy", "permissions-policy", "cross-origin-opener-policy", "cache-control", "content-encoding", "via", "cf-ray", "x-vercel-id", "x-nf-request-id"];

interface PageRead {
  url: string;
  inlineScripts: string[];
  injectedInline: number;
  handlers: number;
  styles: number;
  dataUris: string[];
  forms: string[];
  title: string | null;
  description: string | null;
  canonical: string | null;
  lang: string | null;
  sample: string;
  meta: Record<string, string>;
  logo: string | null;
  jsonLd: { types: string[]; name: string | null; logo: string | null };
  profiles: string[];
  allow: string[];
  fields: { html: string; hint: string | null }[];
  images: { html: string; hint: string | null }[];
}

/** Runs in the page. Written as a string, like the other in-page scripts, so a bundler can't rewrite it. */
const READ_SCRIPT = `(() => {
  const clip = (s, n) => { s = String(s || "").replace(/\\s+/g, " ").trim(); return s ? s.slice(0, n) : null; };
  const abs = (u) => { try { const x = new URL(u, document.baseURI); return /^https?:$/.test(x.protocol) ? x.href : null; } catch (e) { return null; } };
  const openTag = (el) => {
    const c = el.cloneNode(false);
    for (const a of ["value", "nonce", "srcset", "sizes", "style"]) c.removeAttribute(a);
    for (const a of [...c.attributes]) if (a.value.length > 140) c.setAttribute(a.name, a.value.slice(0, 137) + "...");
    const tag = /^<[^>]*>/.exec(c.outerHTML);
    return tag ? tag[0].slice(0, 400) : null;
  };
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== "hidden" && !el.closest('[aria-hidden="true"]'); };
  const out = { url: location.href, inlineScripts: [], injectedInline: 0, handlers: 0, styles: 0, dataUris: [], forms: [], meta: {}, profiles: [], allow: [], fields: [], images: [] };
  const JS = /^(?:|module|(?:text|application)\\/(?:x-)?(?:java|ecma)script)$/i;
  for (const s of document.scripts) if (!s.src && JS.test((s.getAttribute("type") || "").trim()) && s.textContent) out.inlineScripts.push(s.textContent);
  const all = document.getElementsByTagName("*");
  for (let i = 0; i < all.length && i < 20000; i++) {
    const el = all[i];
    for (const n of el.getAttributeNames()) {
      if (/^on[a-z]/.test(n)) out.handlers++;
      else if (n === "style") out.styles++;
      else if (n === "href" && /^\\s*javascript:/i.test(el.getAttribute(n))) out.handlers++;
    }
  }
  out.styles += document.querySelectorAll("style").length;
  if ([...document.images].some((i) => /^data:/i.test(i.currentSrc || i.src)) || /url\\(\\s*["']?data:image/i.test(document.documentElement.innerHTML.slice(0, 2000000))) out.dataUris.push("img");
  for (const f of document.forms) { const a = f.getAttribute("action"); if (a && abs(a)) out.forms.push(abs(a)); }
  out.title = clip(document.title, 300);
  out.canonical = (document.querySelector('link[rel~="canonical" i]') || {}).href || null;
  out.lang = clip(document.documentElement.getAttribute("lang"), 35);
  for (const m of document.querySelectorAll("meta[property],meta[name]")) {
    const k = (m.getAttribute("property") || m.getAttribute("name")).toLowerCase();
    if (/^(?:og:|twitter:card$|application-name$|description$)/.test(k) && !out.meta[k]) out.meta[k] = clip(m.content, 600) || "";
  }
  out.description = out.meta["description"] || null;
  out.sample = clip(document.body ? document.body.innerText : "", 6000) || "";
  const ld = { types: [], name: null, logo: null };
  const visit = (n, d) => {
    if (!n || typeof n !== "object" || d > 4) return;
    if (Array.isArray(n)) { n.slice(0, 40).forEach((x) => visit(x, d + 1)); return; }
    const t = [].concat(n["@type"] || []).filter((x) => typeof x === "string");
    ld.types.push(...t);
    if (t.some((x) => /Organization|Corporation|LocalBusiness|WebSite/.test(x))) {
      if (!ld.name && typeof n.name === "string") ld.name = clip(n.name, 120);
      const l = n.logo && (typeof n.logo === "string" ? n.logo : n.logo.url || n.logo.contentUrl);
      if (!ld.logo && typeof l === "string") ld.logo = abs(l);
    }
    for (const k of ["@graph", "publisher", "itemListElement", "mainEntity"]) visit(n[k], d + 1);
  };
  for (const s of document.querySelectorAll('script[type="application/ld+json" i]')) { try { visit(JSON.parse(s.textContent), 0); } catch (e) { /* not JSON */ } }
  ld.types = [...new Set(ld.types)].slice(0, 30);
  out.jsonLd = ld;
  const logoish = (i) => /logo|brand/i.test([i.src, i.alt, i.className, i.id, i.parentElement && i.parentElement.className].join(" "));
  const first = [...document.querySelectorAll('header img, nav img, a[href="/"] img, [class*="logo" i] img, img[class*="logo" i]')].find((i) => logoish(i) && shown(i) && abs(i.currentSrc || i.src));
  out.logo = ld.logo || (first ? abs(first.currentSrc || first.src) : null);
  const HOSTS = [/^(?:www\\.)?linkedin\\.com\\/(?:company|school)\\/[^/]+\\/?$/, /^(?:www\\.)?(?:x|twitter)\\.com\\/\\w+\\/?$/, /^(?:www\\.)?facebook\\.com\\/[\\w.-]+\\/?$/, /^(?:www\\.)?instagram\\.com\\/[\\w.]+\\/?$/, /^(?:www\\.)?youtube\\.com\\/(?:@|c\\/|channel\\/|user\\/)[^/]+\\/?$/, /^(?:www\\.)?tiktok\\.com\\/@[^/]+\\/?$/, /^github\\.com\\/[\\w-]+\\/?$/, /^bsky\\.app\\/profile\\/[^/]+\\/?$/];
  const per = new Map();
  for (const a of document.querySelectorAll("header a[href], footer a[href], nav a[href]")) {
    let u; try { u = new URL(a.href); } catch (e) { continue; }
    const at = u.hostname + u.pathname;
    const n = HOSTS.findIndex((re) => re.test(at));
    if (n < 0 || /\\/(?:share|sharer|intent|login|home|signup)\\b/i.test(u.pathname)) continue;
    if (!per.has(n)) per.set(n, new Set());
    per.get(n).add("https://" + u.hostname + u.pathname.replace(/\\/$/, ""));
  }
  // Two accounts on one network: Pulse cannot tell which is the organisation's, so it names neither.
  out.profiles = [...per.values()].filter((s) => s.size === 1).map((s) => [...s][0]);
  for (const f of document.querySelectorAll("iframe[allow]")) out.allow.push(...f.getAttribute("allow").toLowerCase().split(/[;,]/).map((x) => x.trim().split(/\\s+/)[0]).filter(Boolean));
  const named = (el) => (el.labels && el.labels.length) || clip(el.getAttribute("aria-label"), 5) || el.getAttribute("aria-labelledby") || clip(el.title, 5);
  for (const el of document.querySelectorAll("input, select, textarea")) {
    if (out.fields.length >= 10) break;
    if (/^(?:hidden|submit|button|reset|image)$/i.test(el.type) || named(el) || !shown(el)) continue;
    const html = openTag(el);
    if (html) out.fields.push({ html, hint: clip(el.getAttribute("placeholder"), 80) });
  }
  for (const el of document.images) {
    if (out.images.length >= 10) break;
    if (el.hasAttribute("alt") || /^(?:presentation|none)$/.test(el.getAttribute("role") || "") || !shown(el)) continue;
    const html = openTag(el);
    if (html) out.images.push({ html, hint: null });
  }
  return out;
})()`;

const COMMON: Record<string, RegExp> = {
  en: /\b(?:the|and|of|to|with|for|your|you|is|that)\b/gi,
  fr: /\b(?:le|la|les|des|et|une|pour|vous|dans|avec)\b/gi,
  de: /\b(?:der|die|das|und|mit|für|ist|ein|eine|sie)\b/gi,
  es: /\b(?:el|los|las|una|para|con|por|que|su|del)\b/gi,
  it: /\b(?:il|gli|della|una|per|con|che|sono|del|dei)\b/gi,
  nl: /\b(?:het|een|van|voor|met|je|en|zijn|niet|op)\b/gi,
  pt: /\b(?:os|uma|para|com|você|não|dos|das|seu|mais)\b/gi,
};

/** The language of some text, when one is plainly ahead of the rest. */
export function languageOf(text: string): string | null {
  const words = text.split(/\s+/).length;
  if (words < 60) return null;
  const score = Object.entries(COMMON).map(([k, re]) => [k, (text.match(re) ?? []).length] as const).sort((a, b) => b[1] - a[1]);
  return score[0]![1] / words > 0.08 && score[0]![1] > score[1]![1] * 2 ? score[0]![0] : null;
}

const sha256 = (s: string) => `sha256-${createHash("sha256").update(s, "utf8").digest("base64")}`;

const inlineIn = (html: string) => new Set([...html.matchAll(/<script\b(?![^>]*\ssrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => sha256(m[1]!.replace(/\r\n?/g, "\n"))));

export interface FactCollector {
  /** Before the page is opened. */
  watchPage(page: Page): void;
  /** Once it has settled, before anything else changes it. */
  readPage(page: Page): Promise<void>;
  /** What was seen so far. */
  finish(): Promise<{ site: SiteFacts | null; resourceOrigins: ResourceOrigins | null }>;
}

type Fetcher = (url: string) => Promise<string | null>;
const fetchHtml: Fetcher = async (url) => {
  try {
    const res = await fetchScannableUrl(url, { signal: AbortSignal.timeout(6_000), headers: { "User-Agent": "Gitwork-Pulse/1.0", Accept: "text/html" } });
    return res.ok ? await res.text() : null;
  } catch { return null; }
};

export function createFactCollector(refetch: Fetcher = fetchHtml): FactCollector {
  const origins = new Map<OriginKey, Set<string>>(ORIGIN_KEYS.map((k) => [k, new Set()]));
  const add = (key: OriginKey, url: string) => {
    const o = policyOrigin(url);
    const set = origins.get(key)!;
    if (o && set.size < MAX_ORIGINS) set.add(o);
  };
  const assets = new Map<string, string | null>();
  const reads: PageRead[] = [];
  let main: { status: number; headers: Record<string, string>; url: string } | null = null;
  let wasm = false;

  return {
    watchPage(page) {
      // A policy governs its own page and the blank frames inside it, never what another site
      // loads in its own frame.
      const governed = (req: HTTPRequest) => {
        const f = req.frame();
        return !f || f === page.mainFrame() || /^about:|^$/.test(f.url());
      };
      page.on("request", (req) => {
        const url = req.url();
        const type = req.resourceType() as string;
        if (type === "document") {
          const f = req.frame();
          if (f && f !== page.mainFrame() && f.parentFrame() === page.mainFrame()) add("frame", url);
          return;
        }
        if (!governed(req)) return;
        const kind = KIND[type];
        if (kind) add(kind, url);
        if (/\.wasm(?:$|\?)/i.test(url)) wasm = true;
      });
      page.on("response", (res: HTTPResponse) => {
        const req = res.request();
        if (!main && req.isNavigationRequest() && req.frame() === page.mainFrame() && (res.status() < 300 || res.status() >= 400)) {
          main = { status: res.status(), headers: res.headers(), url: res.url() };
        }
        if (!main || !/^(?:script|stylesheet|font)$/.test(req.resourceType())) return;
        try {
          const u = new URL(res.url());
          if (u.origin === new URL(main.url).origin && FINGERPRINT.test(u.pathname) && assets.size < 20) assets.set(u.pathname, res.headers()["cache-control"] ?? null);
        } catch { /* not an address */ }
      });
      page.on("workercreated", (w) => add("worker", w.url()));
      void page.createCDPSession().then(async (cdp) => {
        cdp.on("Network.webSocketCreated", (e: { url: string }) => add("connect", e.url));
        await cdp.send("Network.enable");
      }).catch(() => undefined);
    },

    async readPage(page) {
      const read = (await page.evaluate(READ_SCRIPT)) as PageRead;
      reads.push(read);
      if (read.dataUris.includes("img")) add("img", "data:");
      for (const f of read.forms) add("form", f);
    },

    async finish() {
      const first = reads[0];
      if (!first) return { site: null, resourceOrigins: null };
      const self = new URL(first.url).origin;
      const inline = reads.flatMap((r) => r.inlineScripts);
      const hashes = [...new Set(inline.map(sha256))];
      let steady: string[] | null = null;
      if (hashes.length > 0 && hashes.length <= 12) {
        // Only scripts that a second visit gets, word for word, can be allowed by hash.
        const again = new Set((await Promise.all(reads.map((r) => refetch(r.url)))).flatMap((h) => (h ? [...inlineIn(h)] : [])));
        if (hashes.every((h) => again.has(h))) steady = hashes.sort();
      }
      const list = (k: OriginKey) => [...origins.get(k)!].sort();
      const seen = main as { status: number; headers: Record<string, string>; url: string } | null;
      const m = first.meta;
      const site: SiteFacts = {
        url: first.url,
        status: seen?.status ?? null,
        headers: Object.fromEntries(KEPT_HEADERS.flatMap((k) => (seen?.headers[k] ? [[k, seen.headers[k]!.slice(0, 4_000)]] : []))),
        cookies: cookieFlags(seen?.headers["set-cookie"] ?? ""),
        title: first.title, description: first.description, canonical: first.canonical, lang: first.lang,
        textLang: languageOf(first.sample),
        siteName: m["og:site_name"] || m["application-name"] || first.jsonLd.name || null,
        ogTitle: m["og:title"] || null, ogDescription: m["og:description"] || null,
        ogImage: absolute(m["og:image"], first.url), twitterCard: m["twitter:card"] || null,
        logo: first.logo, jsonLdTypes: first.jsonLd.types, profiles: first.profiles.slice(0, 8),
        allowedFeatures: [...new Set(reads.flatMap((r) => r.allow))].slice(0, 30),
        assets: [...assets].map(([path, cacheControl]) => ({ path, cacheControl })),
        unlabelledFields: elements(reads, "fields"),
        imagesWithoutAlt: elements(reads, "images"),
      };
      return {
        site,
        resourceOrigins: {
          script: list("script"), style: list("style"), img: list("img"), font: list("font"), connect: list("connect"), frame: list("frame"),
          media: list("media"), manifest: list("manifest"), worker: list("worker"), form: list("form"),
          pages: reads.map((r) => r.url), inlineScripts: inline.length, inlineScriptHashes: steady,
          inlineHandlers: reads.reduce((n, r) => n + r.handlers, 0), inlineStyles: reads.reduce((n, r) => n + r.styles, 0), wasm, self,
        },
      };
    },
  };
}

const absolute = (raw: string | undefined, at: string) => { try { return raw ? new URL(raw, at).href : null; } catch { return null; } };

function elements(reads: PageRead[], key: "fields" | "images"): SeenElement[] {
  const seen = new Set<string>();
  return reads.flatMap((r) => r[key].map((e) => ({ ...e, page: r.url }))).filter((e) => !seen.has(e.html) && Boolean(seen.add(e.html))).slice(0, 12);
}

/** Names and flags. A cookie's value never leaves this function. */
export function cookieFlags(header: string): SiteFacts["cookies"] {
  const out = new Map<string, SiteFacts["cookies"][number]>();
  for (const line of header.split("\n").filter(Boolean)) {
    const [pair, ...attrs] = line.split(";").map((s) => s.trim());
    const name = pair!.split("=")[0]!.trim();
    if (!name || !pair!.includes("=")) continue;
    const has = (n: string) => attrs.some((a) => a.toLowerCase() === n);
    const sameSite = attrs.map((a) => /^samesite\s*=\s*(\w+)$/i.exec(a)?.[1]).find(Boolean) ?? null;
    out.set(name, { name: name.slice(0, 80), secure: has("secure"), httpOnly: has("httponly"), sameSite });
  }
  return [...out.values()].slice(0, 20);
}

// ── The rest of the site ──────────────────────────────────────────────────────

/**
 * " | Acme" at the end of most titles, or "Acme - " at the start, is the site's name for itself.
 * Different titles only: one title used on every page says nothing about which part is the name.
 */
export function commonSuffix(titles: string[]): string | null {
  const parts = [...new Set(titles.map((t) => t.trim()))].map((t) => t.split(/\s[|\u2013\u2014\u00b7-]\s/).map((x) => x.trim())).filter((p) => p.length > 1);
  const count = new Map<string, number>();
  for (const p of parts) for (const end of new Set([p[0]!, p.at(-1)!])) if (end.length >= 2 && end.length <= 40) count.set(end, (count.get(end) ?? 0) + 1);
  const [top] = [...count].sort((x, y) => y[1] - x[1]);
  return top && top[1] >= 2 && top[1] >= parts.length * 0.6 ? top[0] : null;
}

const samePath = (url: string) => new URL(url).pathname.replace(/\/$/, "");

/** Adds what the crawl's pages load, and what they are called. */
export function withCrawl(facts: FixFacts, crawl: CrawlObservation | null | undefined): FixFacts {
  if (!crawl) return facts;
  const read = [crawl.home, ...crawl.pages.map((p) => p.fetch), ...(crawl.trustPages ?? []).map((t) => t.fetch)]
    .filter((p) => p.status === 200 && p.body && /<html\b|<!doctype/i.test(p.body.slice(0, 4_000)));
  const pages = new Map<string, FixFacts["pages"][number]>();
  const o = facts.resourceOrigins;
  const origins = o ? { ...o, script: new Set(o.script), style: new Set(o.style), img: new Set(o.img), frame: new Set(o.frame), pages: new Set(o.pages) } : null;
  for (const p of read) {
    const at = p.finalUrl || p.url;
    const a = analysePage(p.body, p.headers);
    if (a.noindex || !isSameSite(at, crawl.home.finalUrl || crawl.home.url)) continue;
    // A page whose canonical is another page is not one to list.
    const canonical = absolute(a.canonical ?? undefined, at);
    if (canonical && samePath(canonical) !== samePath(at)) continue;
    if (pages.size < 60) pages.set(at, { url: at, title: a.title?.slice(0, 200) ?? null, description: a.metaDescription?.slice(0, 300) ?? null });
    if (!origins) continue;
    origins.pages.add(at);
    const markup = p.body.replace(/<!--[\s\S]*?-->|<noscript\b[\s\S]*?<\/noscript>|<template\b[\s\S]*?<\/template>/gi, " ");
    for (const [re, set] of [
      [/<script\b[^>]*?\ssrc\s*=\s*["']([^"']+)/gi, origins.script],
      [/<link\b(?=[^>]*rel\s*=\s*["']?stylesheet)[^>]*?\shref\s*=\s*["']([^"']+)/gi, origins.style],
      [/<img\b[^>]*?\ssrc\s*=\s*["']([^"']+)/gi, origins.img],
      [/<iframe\b[^>]*?\ssrc\s*=\s*["']([^"']+)/gi, origins.frame],
    ] as [RegExp, Set<string>][]) {
      for (const m of markup.matchAll(re)) {
        const origin = policyOrigin(absolute(m[1]!.replace(/&amp;/g, "&"), at) ?? "");
        if (origin && set.size < MAX_ORIGINS) set.add(origin);
      }
    }
  }
  const list = [...pages.values()];
  const site = facts.site && !facts.site.siteName ? { ...facts.site, siteName: commonSuffix(list.map((p) => p.title ?? "")) } : facts.site;
  return {
    ...facts, site, pages: list, linksFound: crawl.linksFound, missingPageStatus: crawl.catchAll?.status ?? null,
    resourceOrigins: o && origins ? { ...o, script: [...origins.script].sort(), style: [...origins.style].sort(), img: [...origins.img].sort(), frame: [...origins.frame].sort(), pages: [...origins.pages].slice(0, 60) } : null,
  };
}

// ── DNS ───────────────────────────────────────────────────────────────────────

export { txtValue };

const records = async (name: string, type: string): Promise<string[] | null> => {
  const r = await resolveDnsRecord(name, type);
  return r.ok ? r.records.map((x) => (type === "TXT" ? txtValue(x) : x)).slice(0, 40) : null;
};
const only = (list: string[] | null, re: RegExp) => list?.filter((x) => re.test(x)) ?? null;
const SPF = /^v=spf1(?:\s|$)/i;

/** Selectors that belong to one service, and what its key or alias looks like. */
const SIGNERS: [selector: string, type: "TXT" | "CNAME", re: RegExp, name: string][] = [
  ["google", "TXT", /(?:^|;)\s*p=\S/, "Google Workspace"],
  ["selector1", "CNAME", /onmicrosoft\.com|dkim\.mail\.microsoft/i, "Microsoft 365"],
  ["resend", "TXT", /(?:^|;)\s*p=\S/, "Resend"],
  ["s1", "CNAME", /sendgrid\.net/i, "SendGrid"],
  ["k2", "CNAME", /mcsv\.net/i, "Mailchimp"],
  ["hs1", "CNAME", /hubspotemail\.net/i, "HubSpot"],
];

export async function collectDnsFacts(url: string): Promise<DnsFacts | null> {
  const host = new URL(url).hostname.toLowerCase();
  const domain = registrableDomain(host);
  if (!domain) return null;
  const sub = host !== domain && host !== `www.${domain}`;
  const [txt, mx, dmarc, caa, hostCaa, mtaSts, tlsRpt, hostTxt, hostMx, cert, ...signers] = await Promise.all([
    records(domain, "TXT"), records(domain, "MX"), records(`_dmarc.${domain}`, "TXT"), records(domain, "CAA"),
    sub ? records(host, "CAA") : Promise.resolve([] as string[]),
    records(`_mta-sts.${domain}`, "TXT"), records(`_smtp._tls.${domain}`, "TXT"),
    sub ? records(host, "TXT") : Promise.resolve(null), sub ? records(host, "MX") : Promise.resolve(null),
    readCertificate(host).catch(() => null),
    ...SIGNERS.map(async ([sel, type, re, name]) => {
      const r = await records(`${sel}._domainkey.${domain}`, type);
      return r === null ? null : r.some((x) => re.test(x) && !/\bp=\s*(?:;|$)/.test(x)) ? name : "";
    }),
  ]);
  const spf = only(txt, SPF);
  const hostSpf = only(hostTxt, SPF);
  // The same count the SPF check makes, for the record the ready-made fix would change.
  const counted = sub ? hostSpf : spf;
  const count = counted?.length === 1 ? await countSpf(sub ? host : domain, counted[0]!).catch(() => null) : null;
  return {
    domain, host, mx, spf, hostSpf, hostMx,
    // A count that could not be finished still settles it once it is over the limit.
    spfLookups: count && (count.complete || count.lookups > SPF_LOOKUP_LIMIT) ? count.lookups : null,
    dmarc: only(dmarc, /^v=DMARC1\b/i), caa: caa && hostCaa ? [...caa, ...hostCaa] : null,
    // A wildcard answers these names with its own text, which is no policy.
    mtaSts: only(mtaSts, /^v=STSv1\b/i), tlsRpt: only(tlsRpt, /^v=TLSRPTv1\b/i), dkim: signers.every((s) => s === null) ? null : signers.filter((s): s is string => Boolean(s)),
    certificateIssuer: cert?.ok ? cert.issuer : null,
  };
}

// ── The repository ────────────────────────────────────────────────────────────

const MANIFESTS: [RegExp, string][] = [
  [/^package\.json$/, "npm"], [/^(?:requirements[\w.-]*\.txt|pyproject\.toml|Pipfile|setup\.py)$/, "pip"], [/^Gemfile$/, "bundler"], [/^composer\.json$/, "composer"],
  [/^Cargo\.toml$/, "cargo"], [/^go\.mod$/, "gomod"], [/^pom\.xml$/, "maven"], [/^build\.gradle(?:\.kts)?$/, "gradle"], [/\.csproj$/, "nuget"], [/^pubspec\.yaml$/, "pub"], [/^mix\.exs$/, "mix"],
];
const CODEQL: [RegExp, string][] = [
  [/\.(?:[cm]?[jt]sx?|vue)$/, "javascript-typescript"], [/\.py$/, "python"], [/\.rb$/, "ruby"], [/\.go$/, "go"], [/\.(?:java|kt)$/, "java-kotlin"], [/\.cs$/, "csharp"], [/\.swift$/, "swift"], [/\.(?:c|cc|cpp)$/, "c-cpp"],
];
const FRAMEWORKS: [string, RegExp][] = [["Next.js", /"next"\s*:/], ["Nuxt.js", /"nuxt"\s*:/], ["Express", /"express"\s*:/], ["SvelteKit", /"@sveltejs\/kit"\s*:/], ["Gatsby", /"gatsby"\s*:/], ["Astro", /"astro"\s*:/], ["Remix", /"@remix-run\/|"@react-router\/dev"/], ["Vite", /"vite"\s*:/]];

const KEPT = (p: string) => isWorkflow(p) || isDockerfile(p) || /(?:^|\/)\.dockerignore$/.test(p) || p === ".gitignore" || /^(?:package\.json|requirements\.txt|pyproject\.toml|Gemfile|setup\.cfg|tox\.ini)$/.test(p);
/** Files whose being there changes what a fix says. */
const NOTED = (p: string) => KEPT(p) || /(?:^|\/)(?:next|nuxt)\.config\.\w+$|(?:^|\/)settings\.py$|^manage\.py$|(?:^|\/)(?:vercel\.json|netlify\.toml|_headers|\.htaccess|Caddyfile|nginx\.conf|default\.conf)$|^\.github\/dependabot\.ya?ml$|(?:^|\/)renovate\.json5?$|^\.renovaterc|^(?:src\/)?app\/layout\.\w+$|^(?:src\/)?(?:app|pages)\/[^/]+\.\w+$|^(?:\.gitlab-ci\.yml|azure-pipelines\.yml|bitbucket-pipelines\.yml|Jenkinsfile|\.travis\.yml)$|^\.circleci\/|^(?:dist|coverage|vendor|build)\/[^/]+$/.test(p);

const holdsSecret = (text: string) => /-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:gh[pousr]_|sk_live_|AKIA|xox[abpr]-|AIza)[\w-]{12,}/.test(text) || text.split("\n").some((l) => /^\s*(?:ENV|ARG|export)\s/i.test(l) && envLineHoldsSecret(l.replace(/^\s*(?:ENV|ARG)\s+/i, "")));

const folder = (p: string) => (p.includes("/") ? `/${p.slice(0, p.lastIndexOf("/"))}` : "/");

const OWNER = ["user_id", "owner_id", "auth_user_id", "created_by"];

/** The same reading of the same SQL that the finding is made from, with every table and not only the first few. */
function openTablesFrom(snapshot: RepoSnapshot): Pick<RepoFacts, "openTables" | "lastMigration"> {
  const files = snapshot.sql?.files ?? new Map([...snapshot.files].filter(([p]) => /\.sql$/i.test(p) && !isVendoredPath(p)));
  if (files.size === 0) return {};
  const { tables, dynamicRls } = readSqlAccess(files);
  if (dynamicRls || (snapshot.sql?.unread ?? 0) > 0) return {};
  const used = new Set([...snapshot.files].flatMap(([p, t]) => (/\.sql$/i.test(p) ? [] : [...t.matchAll(/\.from\(\s*["'`]([A-Za-z_]\w*)["'`]\s*\)/g)].map((m) => m[1]!))));
  const open = tables.filter((t) => t.created && !t.rls && !t.closed).map((t) => ({
    name: t.name, file: t.file, surely: /(?:^|\/)supabase\//i.test(t.file) || used.has(t.name),
    policies: t.policies.length, ownerColumn: OWNER.find((c) => t.columns.includes(c)) ?? null,
  }));
  // The finding names the certain ones and leaves the rest out, so the fix does too.
  const sure = open.filter((t) => t.surely);
  return {
    openTables: (sure.length > 0 ? sure : open).slice(0, 200),
    lastMigration: snapshot.paths.map((p) => /(?:^|\/)supabase\/migrations\/(\d{8,14})_[^/]*\.sql$/.exec(p)?.[1]).filter((v): v is string => Boolean(v)).sort().at(-1) ?? null,
  };
}

export function repoFactsFrom(snapshot: RepoSnapshot, isPrivate: boolean | null): RepoFacts | null {
  if (!snapshot.accessible) return null;
  const paths = snapshot.paths.filter((p) => !isVendoredPath(p));
  const text = (p: string) => snapshot.files.get(p) ?? "";
  const pkg = text("package.json");
  let json: { scripts?: Record<string, string>; type?: string; engines?: { node?: string }; packageManager?: string } = {};
  try { json = pkg ? JSON.parse(pkg) : {}; } catch { /* unreadable package.json */ }
  const has = (p: string) => paths.includes(p);
  const lock = has("pnpm-lock.yaml") ? "pnpm" : has("yarn.lock") ? "yarn" : has("bun.lock") || has("bun.lockb") ? "bun" : has("package-lock.json") || has("npm-shrinkwrap.json") ? "npm" : null;
  const declared = /^(npm|pnpm|yarn|bun)@/.exec(json.packageManager ?? "")?.[1] as RepoFacts["packageManager"] | undefined;

  const ecosystems: RepoFacts["ecosystems"] = [];
  for (const p of paths) {
    const name = p.split("/").pop()!;
    if (p.split("/").length > 4 || /(?:^|\/)(?:examples?|fixtures?|templates?|tests?|__tests__)\//i.test(p)) continue;
    const eco = MANIFESTS.find(([re]) => re.test(name))?.[1] ?? (isDockerfile(p) ? "docker" : null);
    if (!eco) continue;
    const directory = folder(p);
    if (!ecosystems.some((e) => e.ecosystem === eco && e.directory === directory)) ecosystems.push({ ecosystem: eco, directory });
  }
  // A workspace's one lockfile sits at the root, and Dependabot follows it to every package.
  const rootNpm = ecosystems.some((e) => e.ecosystem === "npm" && e.directory === "/") && lock !== null;
  const kept = (rootNpm ? ecosystems.filter((e) => e.ecosystem !== "npm" || e.directory === "/") : ecosystems)
    .map((e) => (e.ecosystem === "npm" && lock === "bun" ? { ...e, ecosystem: "bun" } : e)).slice(0, 30);

  const files: RepoFacts["files"] = [];
  let budget = 160_000;
  for (const p of paths.filter(KEPT)) {
    const body = snapshot.files.get(p);
    if (body === undefined || body.length > 40_000 || body.length > budget || files.length >= 40 || holdsSecret(body)) continue;
    budget -= body.length;
    files.push({ path: p, text: body });
  }
  const names = new Set(files.map((f) => f.path));
  const nodeVersionFile = [".nvmrc", ".node-version"].find(has) ?? (json.engines?.node ? "package.json" : null);
  const route = paths.map((p) => /^(?:src\/)?(?:app\/(.+)\/route\.[jt]s|pages\/(api\/.+)\.[jt]s)$/.exec(p)).map((m) => m?.[1] ?? m?.[2]).find((r) => r && /(?:^|\/)(?:health|healthz|healthcheck)$/.test(r));
  const inCode = route ? null : [...snapshot.files].filter(([p]) => /\.(?:[cm]?[jt]s|py|rb|go|php)$/.test(p) && !/test|spec/i.test(p)).map(([, t]) => /["'`](\/(?:api\/)?(?:health|healthz|healthcheck)\/?)["'`]/.exec(t)?.[1]).find(Boolean);

  return {
    repo: `${snapshot.owner}/${snapshot.repo}`, private: isPrivate,
    packageManager: pkg ? lock ?? declared ?? "npm" : null, hasLockfile: lock !== null,
    scripts: Object.keys(json.scripts ?? {}).slice(0, 60), moduleType: pkg ? (json.type === "module" ? "module" : "commonjs") : null,
    nodeVersion: null, nodeVersionFile,
    frameworks: [
      ...FRAMEWORKS.filter(([, re]) => paths.some((p) => /(?:^|\/)package\.json$/.test(p) && re.test(text(p)))).map(([n]) => n),
      ...(has("manage.py") ? ["Django"] : []), ...(has("config/application.rb") ? ["Rails"] : []), ...(has("artisan") ? ["Laravel"] : []),
    ],
    ecosystems: kept,
    codeqlLanguages: CODEQL.filter(([re]) => paths.filter((p) => re.test(p)).length >= 3).map(([, l]) => l),
    files, otherFiles: paths.filter((p) => NOTED(p) && !names.has(p)).slice(0, 200),
    committedEnvFiles: paths.filter((p) => isEnvFile(p) && !/\.(?:test|ci)$/.test(p)).slice(0, 20),
    pins: {},
    ...openTablesFrom(snapshot),
    healthPath: route ? `/${route.replace(/\/?\([^)]*\)/g, "")}` : inCode?.replace(/\/$/, "") ?? null,
  };
}

/**
 * The commit each tag or branch points at, asked of GitHub over git's own protocol: it needs no
 * token and has no hourly limit, and an action used by a workflow has to be public or your own.
 */
export async function resolvePins(refs: string[], timeoutMs = 6_000): Promise<Record<string, string>> {
  const byRepo = new Map<string, string[]>();
  for (const r of refs) {
    const m = /^([\w.-]+\/[\w.-]+)(?:\/[\w./-]+)?@([\w./-]{1,100})$/.exec(r);
    if (m) byRepo.set(m[1]!, [...(byRepo.get(m[1]!) ?? []), r]);
  }
  const line = (s: string) => `${(Buffer.byteLength(s) + 4).toString(16).padStart(4, "0")}${s}`;
  const out: Record<string, string> = {};
  await Promise.all([...byRepo].slice(0, 15).map(async ([repo, wanted]) => {
    try {
      const names = [...new Set(wanted.map((w) => w.slice(w.indexOf("@") + 1)))];
      const body = [line("command=ls-refs\n"), "0001", line("peel\n"), ...names.flatMap((n) => [line(`ref-prefix refs/tags/${n}\n`), line(`ref-prefix refs/heads/${n}\n`)]), "0000"].join("");
      const res = await fetch(`https://github.com/${repo}.git/git-upload-pack`, {
        method: "POST", body, signal: AbortSignal.timeout(timeoutMs),
        headers: { "Git-Protocol": "version=2", "Content-Type": "application/x-git-upload-pack-request", Accept: "application/x-git-upload-pack-result", "User-Agent": "git/2.40" },
      });
      if (!res.ok) return;
      const text = (await res.text()).slice(0, 200_000);
      for (const w of wanted) {
        const name = w.slice(w.indexOf("@") + 1);
        const find = (ref: string) => { const m = new RegExp(`([0-9a-f]{40}) ${ref.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&")}(?: [^\\n]*?peeled:([0-9a-f]{40}))?(?=[ \\n])`).exec(text); return m ? m[2] ?? m[1]! : null; };
        const sha = find(`refs/tags/${name}`) ?? find(`refs/heads/${name}`);
        if (sha) out[w] = sha;
      }
    } catch { /* left as a tag, and the fix says so */ }
  }));
  return out;
}

export async function collectRepoFacts(snapshot: RepoSnapshot | null, isPrivate: boolean | null): Promise<FixFacts | null> {
  const repo = snapshot ? repoFactsFrom(snapshot, isPrivate) : null;
  if (!repo) return null;
  const loose = repo.files.filter((f) => isWorkflow(f.path)).flatMap((f) => [...f.text.matchAll(/^\s*-?\s*uses:\s*["']?([\w.-]+\/[\w./-]+@[\w./-]+)/gm)].map((m) => m[1]!))
    .filter((r) => !/^(?:actions|github)\//.test(r) && !/@[0-9a-f]{40}$/.test(r));
  const mine = repo.files.some((f) => isWorkflow(f.path)) ? [] : RECOMMENDED_THIRD_PARTY;
  repo.pins = await resolvePins([...new Set([...loose, ...mine])]).catch(() => ({}));
  return { ...emptyFixFacts(), repo };
}

export async function collectSiteFacts(url: string, collector: FactCollector | null, crawl: CrawlObservation | null): Promise<FixFacts> {
  const [seen, dns] = await Promise.all([
    collector ? collector.finish().catch(() => ({ site: null, resourceOrigins: null })) : Promise.resolve({ site: null, resourceOrigins: null }),
    collectDnsFacts(url).catch(() => null),
  ]);
  return withCrawl({ ...emptyFixFacts(), ...seen, dns }, crawl);
}
