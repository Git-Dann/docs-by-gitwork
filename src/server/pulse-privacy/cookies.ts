/**
 * The cookie table: everything a site was seen to store on a visitor's device, ready for its
 * policy. Pure; the reading is done by the consent agent and pulse-agents/privacy-pages-agent.ts.
 * Names, addresses and lifetimes only. A value never reaches this file.
 */
import { CATEGORIES } from "@/server/pulse-checks/categories";
import { classifyCookieKind } from "@/server/pulse-checks/consent-tracking";
import { isFirstPartyHost } from "@/server/pulse-checks/web-basics";
import { companyFor } from "@/server/pulse-speed/third-parties";
import type { PulseScanCheckInput } from "@/types/pulse";
import type { CookieInventory, StoredItem, StoredWhen } from "@/types/pulse-privacy";
import type { StoredRaw } from "@/server/pulse-agents/stored-items";
import { knownCookie } from "./known-cookies";

export const COOKIE_LIFETIME_KEY = "cookie_lifetime_over_13_months";
export const COOKIE_LIFETIME_LABEL = "Analytics and advertising cookies last 13 months or less";

const MAX_ITEMS = 80;
const DAY = 86_400;
/** Thirteen months, with a few days' grace for how months are counted. */
export const THIRTEEN_MONTHS_SECONDS = 400 * DAY;

export interface StoredReading { url: string; when: StoredWhen; items: StoredRaw[] }
export interface PolicyPage { url: string; text: string }

/** An id inside a name is different for every visitor, and says nothing in a policy. */
export function plainName(name: string): string {
  return name
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "*")
    .replace(/[0-9a-f]{16,}|\d{9,}/gi, "*")
    .replace(/[^\s@]{1,64}@[^\s@]{1,190}/g, "*")
    .slice(0, 100);
}

/**
 * Does the policy name it? Matched as a whole word, or by the fixed part of a name that ends in an
 * id. Null when the name is there but is an ordinary word ("cart"), so it may only be a sentence.
 */
export function namedInPolicy(name: string, text: string): boolean | null {
  const stem = knownCookie(name)?.stem ?? (name.includes("*") ? name.split("*").sort((a, b) => b.length - a.length)[0] : null);
  const hay = text.toLowerCase();
  if (stem !== null) return stem.length >= 3 && hay.includes(stem.toLowerCase());
  const needle = name.toLowerCase();
  for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + 1)) {
    if (!/[a-z0-9_-]/.test(hay[at - 1] ?? " ") && !/[a-z0-9_-]/.test(hay[at + needle.length] ?? " ")) return knownCookie(name) || !/^[a-z]+$|^.{1,2}$/i.test(name) ? true : null;
  }
  return false;
}

function setter(raw: StoredRaw, page: string, first: boolean): string | null {
  if (raw.setBy === null) return null;
  if (raw.setBy === "server") return first ? "This site's server" : `${companyFor(`https://${raw.domain}/`, page)?.name ?? raw.domain}, from its own server`;
  const company = companyFor(raw.setBy, page);
  return company ? `A script from ${company.name}` : "This site's own script";
}

/** The company whose script set it. A tag manager or a code library host sets things for somebody else. */
function companyOfScript(raw: StoredRaw, page: string): string | null {
  if (raw.setBy === null || raw.setBy === "server") return null;
  const c = companyFor(raw.setBy, page);
  return c && !c.hosting && c.purpose !== "Tag manager" && c.purpose !== "Public code library host" ? c.name : null;
}

export function buildCookieInventory(readings: readonly StoredReading[], options: { policy: PolicyPage | null; acceptSeen: boolean; rejectPressed: boolean; notes?: string[] }): CookieInventory | null {
  if (readings.length === 0) return null;
  const items = new Map<string, StoredItem>();
  // Before the choice first, so "after rejecting" only marks what was not there already.
  for (const reading of [...readings].sort((a, b) => Number(a.when === "AFTER_REJECT") - Number(b.when === "AFTER_REJECT"))) {
    const host = new URL(reading.url).hostname;
    for (const raw of reading.items) {
      const name = plainName(raw.name);
      if (!name) continue;
      const first = isFirstPartyHost(raw.domain, host);
      // www. and the bare domain are one row in a policy, not two.
      const key = `${raw.kind}|${name}|${first ? "" : raw.domain}`;
      const seen = items.get(key);
      if (seen) {
        seen.setBy ??= setter(raw, reading.url, first);
        if (raw.life !== null && raw.life > (seen.lifetimeSeconds ?? 0)) seen.lifetimeSeconds = raw.life;
        continue;
      }
      const known = knownCookie(name);
      const tracker = classifyCookieKind({ name: raw.name, domain: raw.domain });
      items.set(key, {
        kind: raw.kind, name, domain: raw.domain, party: first ? "first" : "third",
        owner: known?.owner ?? tracker?.vendor ?? companyOfScript(raw, reading.url) ?? (first ? null : companyFor(`https://${raw.domain}/`, reading.url)?.name ?? raw.domain),
        setBy: setter(raw, reading.url, first), lifetimeSeconds: raw.kind === "cookie" ? raw.life : null, when: reading.when,
        purpose: known?.purpose ?? null, source: known?.source ?? null, use: known?.use ?? tracker?.kind ?? null,
        inPolicy: options.policy ? namedInPolicy(name, options.policy.text) : null,
      });
    }
  }
  const sorted = [...items.values()].sort((a, b) => Number(a.kind === "local-storage") - Number(b.kind === "local-storage") || Number(a.party === "third") - Number(b.party === "third") || a.name.localeCompare(b.name));
  const notes = [...(options.notes ?? [])];
  if (sorted.length > MAX_ITEMS) notes.push(`${sorted.length - MAX_ITEMS} more were left out of the list.`);
  return {
    v: 1, items: sorted.slice(0, MAX_ITEMS), pagesRead: new Set(readings.map((r) => r.url)).size,
    policyUrl: options.policy?.url ?? null, acceptSeen: options.acceptSeen, rejectPressed: options.rejectPressed, notes,
  };
}

const CNIL = "France's regulator, the CNIL, gives 13 months as a suitable life for an audience-measurement cookie that is used without asking (cnil.fr).";

/** Only cookies kept under the site's own address: how long another company keeps its own is not the site's to set. */
export function evaluateCookieLifetimes(inventory: CookieInventory | null): PulseScanCheckInput {
  const base = { category: CATEGORIES.LEGAL, checkKey: COOKIE_LIFETIME_KEY, label: COOKIE_LIFETIME_LABEL };
  if (!inventory) return { ...base, status: "INCONCLUSIVE", detail: "Not measured: the browser could not read this site's cookies. This is a gap in the scan, not a finding about the site.", confidence: "LOW", confidenceReason: "No page was read." };
  const judged = inventory.items.filter((i) => i.kind === "cookie" && i.party === "first" && (i.use === "analytics" || i.use === "advertising") && i.lifetimeSeconds !== null);
  if (judged.length === 0) {
    return { ...base, status: "NOT_APPLICABLE", detail: "No analytics or advertising cookie that Pulse recognises was set before a cookie choice, so there was no lifetime to measure.", confidence: "MEDIUM", confidenceReason: "Only known cookie names are judged, and Pulse does not press Accept." };
  }
  const long = judged.filter((i) => i.lifetimeSeconds! > THIRTEEN_MONTHS_SECONDS);
  if (long.length === 0) {
    return { ...base, status: "PASS", detail: `${judged.length === 1 ? "The one analytics or advertising cookie" : `All ${judged.length} analytics and advertising cookies`} seen before a cookie choice last 13 months or less.`, confidence: "MEDIUM", confidenceReason: "Lifetimes as they were set. Only known cookie names are judged.", evidenceStrength: "VERIFIED" };
  }
  const months = (s: number) => Math.round(s / DAY / 30.44);
  return {
    ...base, status: "WARN",
    detail: `${long.slice(0, 6).map((i) => `${i.name} (${i.owner}) lasts ${months(i.lifetimeSeconds!)} months`).join(", ")}. ${CNIL}`,
    confidence: "HIGH", confidenceReason: "The lifetime was read as the cookie was set.", evidenceStrength: "VERIFIED",
    evidence: JSON.stringify(long.slice(0, 20).map((i) => ({ name: i.name, days: Math.round(i.lifetimeSeconds! / DAY) }))).slice(0, 1500),
  };
}
