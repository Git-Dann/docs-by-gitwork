// Asks other people's sites whether the pages this site links to are still there.
//
// Polite on purpose: about forty links, three at most to any one host, one request to a host at a
// time, and a short budget. Only a page that is gone (404 or 410, asked twice) or a domain that no
// longer exists is reported. A bot wall, a login, a rate limit, a server error and silence all mean
// "could not tell": plenty of healthy sites answer a program that way.
//
// Every request and every redirect goes through the SSRF guard.

import { fetchScannableUrl } from "@/server/pulse-lite/url-guard";
import { resolveDnsRecord } from "@/server/pulse-checks/_types";
import { isChallengePage, isSameSite, type ExternalLinks, type ExternalLinkCheck } from "@/server/pulse-checks/site-crawl";

export const EXTERNAL_LIMITS = { links: 40, perHost: 3, hosts: 6, timeoutMs: 5_000, budgetMs: 10_000 } as const;
const USER_AGENT = "Gitwork-Pulse/1.0";
const SECOND_USER_AGENT = "Mozilla/5.0 (compatible; Gitwork-Pulse/1.0)";

/** Sites that answer programs differently from people, so their answer says nothing. */
const TELLS_US_NOTHING = /(?:^|\.)(?:linkedin\.com|facebook\.com|fb\.com|instagram\.com|threads\.net|x\.com|twitter\.com|t\.co|tiktok\.com|pinterest\.[a-z.]{2,6}|whatsapp\.com|wa\.me|t\.me|example\.(?:com|org|net)|localhost)$/i;
/** "Share this page" and "write a message" addresses: a form, not a page. */
const AN_ACTION = /\/(?:sharer?|intent|share-offsite|compose)(?:[/.?]|$)/i;

export interface PageLinks { url: string; links: string[] }

/** Links to other sites, each with the pages it is on. One per host first, so one busy host cannot fill the list. */
export function pickExternalLinks(pages: PageLinks[], home: string): { picked: { url: string; from: string[] }[]; found: number } {
  const byUrl = new Map<string, { url: string; host: string; from: Set<string> }>();
  for (const page of pages) {
    for (const href of page.links) {
      let u: URL;
      try { u = new URL(href, page.url); } catch { continue; }
      if (!/^https?:$/.test(u.protocol) || !u.hostname.includes(".") || u.username || isSameSite(u.href, home)) continue;
      if (TELLS_US_NOTHING.test(u.hostname) || AN_ACTION.test(u.pathname)) continue;
      u.hash = "";
      if (u.href.length > 1_000 || (byUrl.size >= 2_000 && !byUrl.has(u.href))) continue;
      const held = byUrl.get(u.href) ?? { url: u.href, host: u.hostname, from: new Set<string>() };
      held.from.add(page.url);
      byUrl.set(u.href, held);
    }
  }
  const all = [...byUrl.values()];
  const nth = new Map<string, number>();
  const ranked = all.map((l) => { const n = (nth.get(l.host) ?? 0) + 1; nth.set(l.host, n); return { l, n }; });
  return {
    found: all.length,
    picked: ranked.filter((r) => r.n <= EXTERNAL_LIMITS.perHost).sort((a, b) => a.n - b.n).slice(0, EXTERNAL_LIMITS.links).map(({ l }) => ({ url: l.url, from: [...l.from] })),
  };
}

export interface LinkDeps { fetch: typeof fetchScannableUrl; dns: typeof resolveDnsRecord; pauseMs: number }

const gone = (status: number) => status === 404 || status === 410;

export async function checkExternalLinks(pages: PageLinks[], home: string, deps: LinkDeps = { fetch: fetchScannableUrl, dns: resolveDnsRecord, pauseMs: 700 }, budgetMs: number = EXTERNAL_LIMITS.budgetMs): Promise<ExternalLinks> {
  const { picked, found } = pickExternalLinks(pages, home);
  const deadline = Date.now() + budgetMs;

  /** 0 means no answer that says anything. */
  const ask = async (url: string, method: "HEAD" | "GET", agent: string): Promise<{ status: number; threw: boolean; silent?: true }> => {
    const left = Math.min(EXTERNAL_LIMITS.timeoutMs, deadline - Date.now());
    if (left < 400) return { status: 0, threw: false, silent: true };
    const signal = AbortSignal.timeout(left);
    try {
      const res = await deps.fetch(url, { method, signal, headers: { "User-Agent": agent, Accept: "text/html,*/*;q=0.5" } });
      if (method === "HEAD" || !gone(res.status)) { res.body?.cancel().catch(() => undefined); return { status: res.status, threw: false }; }
      // A 404 that is really a bot check is not a missing page.
      const reader = res.body?.getReader();
      let body = "";
      const decoder = new TextDecoder();
      while (reader && body.length < 60_000) { const { done, value } = await reader.read(); if (done || !value) break; body += decoder.decode(value, { stream: true }); }
      reader?.cancel().catch(() => undefined);
      return { status: isChallengePage({ status: res.status, body, headers: Object.fromEntries(res.headers) }) ? 0 : res.status, threw: false };
    } catch { return signal.aborted ? { status: 0, threw: false, silent: true } : { status: 0, threw: true }; }
  };
  const noSuchDomain = async (url: string): Promise<boolean> => {
    const host = new URL(url).hostname;
    const first = await deps.dns(host, "A");
    if (first.status !== 3) return false;
    return (await deps.dns(host, "AAAA")).status === 3;
  };

  /** Hosts that kept quiet once: asking again would only wait again. */
  const quiet = new Set<string>();
  const check = async (link: { url: string; from: string[] }): Promise<ExternalLinkCheck> => {
    const host = new URL(link.url).hostname;
    if (quiet.has(host)) return { ...link, status: 0 };
    const head = await ask(link.url, "HEAD", USER_AGENT);
    if (head.status >= 200 && head.status < 400) return { ...link, status: head.status };
    if (head.threw && await noSuchDomain(link.url)) return { ...link, status: 0, noDomain: true };
    if (head.silent) { quiet.add(host); return { ...link, status: 0 }; }
    // Plenty of servers answer HEAD with an error where GET works.
    const get = await ask(link.url, "GET", USER_AGENT);
    if (!gone(get.status)) return { ...link, status: get.status };
    await new Promise((r) => setTimeout(r, deps.pauseMs));
    const again = await ask(link.url, "GET", SECOND_USER_AGENT);
    return { ...link, status: gone(again.status) ? again.status : 0 };
  };

  // One queue per host, so no host is ever asked two things at once.
  const queues = [...picked.reduce((m, l) => { const h = new URL(l.url).hostname; m.set(h, [...(m.get(h) ?? []), l]); return m; }, new Map<string, typeof picked>()).values()];
  const checks: ExternalLinkCheck[] = [];
  await Promise.all(Array.from({ length: Math.min(EXTERNAL_LIMITS.hosts, queues.length) }, async () => {
    for (let q = queues.shift(); q; q = queues.shift()) for (const link of q) checks.push(await check(link));
  }));
  return { found, checks };
}
