/**
 * Is what a visitor types into a form sent to another company before they press Submit?
 *
 * Pure. The browser half (pulse-agents/typed-data-agent.ts) types made-up details into real
 * forms, with the browser cut off from the internet, and hands over every request the page tried
 * to make. This file makes the details up, finds them in those requests however they were
 * wrapped, and says what it means.
 */
import { createHash, randomInt } from "node:crypto";
import { gunzipSync, inflateSync } from "node:zlib";
import { CATEGORIES } from "@/server/pulse-checks/categories";
import { companyFor } from "@/server/pulse-speed/third-parties";
import type { PulseScanCheckInput } from "@/types/pulse";

export const TYPED_DATA_KEY = "form_data_shared_before_submit";
export const TYPED_DATA_LABEL = "Form details are not sent to other companies before Submit";

export type FieldKind = "email" | "phone" | "name";

export interface TypedField {
  kind: FieldKind;
  /** The field as the page names it. */
  label: string;
  value: string;
  /** The part of the value that appears nowhere else. */
  token: string;
}

const LETTERS = "bcdfghjkmnpqrstvwxz";
const pick = (n: number) => Array.from({ length: n }, () => LETTERS[randomInt(LETTERS.length)]).join("");

/**
 * Details that belong to nobody: example.com is reserved for documentation (RFC 2606), and
 * 07700 900000 to 900999 are kept by Ofcom for television and radio drama.
 */
export function madeUpValue(kind: FieldKind, taken: ReadonlySet<string> = new Set()): { value: string; token: string } {
  if (kind === "phone") {
    let last = randomInt(1000);
    while (taken.has(`7700900${String(last).padStart(3, "0")}`)) last = (last + 1) % 1000;
    const tail = String(last).padStart(3, "0");
    return { value: `07700 900${tail}`, token: `7700900${tail}` };
  }
  if (kind === "email") {
    const token = `pulsetest${pick(4)}${randomInt(100, 1000)}`;
    return { value: `${token}@example.com`, token };
  }
  const token = `quill${pick(6)}`;
  return { value: `Wren ${token[0].toUpperCase()}${token.slice(1)}`, token };
}

/** A request the page tried to make once the typing had started. None of them left the browser. */
export interface OutgoingAttempt {
  url: string;
  method: string;
  body: Buffer | null;
}

const MAX_TEXT = 2_000_000;

function decoded(text: string): string {
  // decodeURIComponent throws on a stray %, so only well-formed escapes are touched.
  return text.replace(/(?:%[0-9a-f]{2})+/gi, (run) => Buffer.from(run.replace(/%/g, ""), "hex").toString("utf8"));
}

function bodyText(body: Buffer): string {
  try {
    if (body[0] === 0x1f && body[1] === 0x8b) return gunzipSync(body, { maxOutputLength: MAX_TEXT }).toString("utf8");
    if (body[0] === 0x78 && [0x01, 0x5e, 0x9c, 0xda].includes(body[1])) return inflateSync(body, { maxOutputLength: MAX_TEXT }).toString("utf8");
  } catch {
    // Not really compressed, or larger than is sensible: read it as it is.
  }
  return body.subarray(0, MAX_TEXT).toString("utf8");
}

/** The part of a base64 encoding that stays the same wherever the text sits in a longer one. */
function base64Middles(text: string): string[] {
  return [0, 1, 2].map((lead) => {
    const encoded = Buffer.concat([Buffer.alloc(lead), Buffer.from(text)]).toString("base64").replace(/=+$/, "");
    const from = lead === 0 ? 0 : lead + 1;
    const whole = Math.floor(((lead + Buffer.byteLength(text)) * 8) / 6);
    return encoded.slice(from, whole);
  });
}

function hashInputs(f: TypedField): string[] {
  if (f.kind === "phone") {
    const national = `0${f.token}`;
    return [f.value, national, `44${f.token}`, `+44${f.token}`, f.token];
  }
  const lower = f.value.trim().toLowerCase();
  if (f.kind === "email") return [lower];
  const [first, last] = f.value.split(" ");
  return [...new Set([f.value, lower, last, last.toLowerCase(), `${first}${last}`.toLowerCase()])];
}

function hashesOf(f: TypedField): { hex: string[]; base64: string[] } {
  const hex: string[] = [];
  const base64: string[] = [];
  for (const input of hashInputs(f)) {
    for (const algorithm of ["md5", "sha1", "sha256"]) {
      const digest = createHash(algorithm).update(input).digest();
      hex.push(digest.toString("hex"));
      base64.push(digest.toString("base64").replace(/=+$/, ""));
    }
  }
  return { hex, base64 };
}

/** How a request carries what was typed: as typed, scrambled into a fingerprint, or not at all. */
export function findTyped(attempt: OutgoingAttempt, field: TypedField): "plain" | "hashed" | null {
  const raw = `${attempt.url.slice(0, MAX_TEXT)}\n${attempt.body ? bodyText(attempt.body) : ""}`;
  const once = decoded(raw);
  const twice = decoded(once);
  const texts = [...new Set([raw, once, twice])];
  const lower = texts.map((t) => t.toLowerCase());
  if (field.kind === "phone") {
    if (lower.some((t) => t.replace(/[\s\-().+]/g, "").includes(field.token))) return "plain";
  } else if (lower.some((t) => t.includes(field.token))) return "plain";

  const standard = texts.map((t) => t.replace(/-/g, "+").replace(/_/g, "/"));
  const wrapped = [field.value, field.token, `0${field.token}`].filter((v) => field.kind === "phone" || !v.startsWith("0"));
  if (field.kind === "name") wrapped.push(field.value.split(" ")[1]);
  if (wrapped.flatMap(base64Middles).some((b) => standard.some((t) => t.includes(b)))) return "plain";

  const hashes = hashesOf(field);
  if (hashes.hex.some((h) => lower.some((t) => t.includes(h)))) return "hashed";
  return hashes.base64.some((h) => standard.some((t) => t.includes(h))) ? "hashed" : null;
}

/** Services a visitor's half-typed address goes to because that is how they work. */
const ADDRESS_LOOKUP = /(?:^|\.)(?:addressy\.com|postcodeanywhere\.(?:com|co\.uk)|loqate\.com|getaddress\.io|getaddress\.com|ideal-postcodes\.co\.uk|craftyclicks\.co\.uk|fetchify\.com|smartystreets\.com|smarty\.com|postcoder\.com|allies\.co\.uk|places-dsn\.algolia\.net)$/i;
const SPAM_PROTECTION = /(?:^|\.)(?:arkoselabs\.com|funcaptcha\.com|datadome\.co|perimeterx\.net|px-cdn\.net|px-cloud\.net|sift\.com|siftscience\.com|akismet\.com|cleantalk\.org|friendlycaptcha\.(?:com|eu)|geetest\.com|mtcaptcha\.com|kasada\.io)$/i;
const EXEMPT_PURPOSES = new Set(["Bot protection", "Payments", "Sign-in", "Maps", "Forms", "Booking"]);

/** Companies whose own form is on the page. What is typed into it is theirs to receive. */
export function isFormProvider(company: string, host: string, providers: readonly string[]): boolean {
  return providers.some((p) => p === company || host === p || host.endsWith(`.${p}`));
}

export interface TypedPage {
  url: string;
  typed: TypedField[];
  /** Fields that looked right and would not take text, by name. */
  refused: string[];
  attempts: OutgoingAttempt[];
  /** Companies or hosts that own a form on this page (its address, or its maker's markup). */
  formProviders: string[];
  /** Set when the page could not be tried at all. */
  problem?: string;
}

export interface TypedLeak {
  company: string;
  purpose: string | null;
  host: string;
  field: string;
  kind: FieldKind;
  how: "plain" | "hashed";
  page: string;
}

export function leaksOn(page: TypedPage): TypedLeak[] {
  const leaks = new Map<string, TypedLeak>();
  for (const attempt of page.attempts) {
    const { hostname, pathname } = new URL(attempt.url);
    const found = companyFor(attempt.url, page.url);
    if (!found || found.hosting) continue;
    // Google Ads collects form details on www.google.com itself (seen live: /ccm/form-data, /pagead/form-data).
    const company = found.name === "Google" && /^\/(?:ccm|pagead|ads)\//.test(pathname) ? { ...found, name: "Google Ads", purpose: "Advertising" } : found;
    const host = hostname.toLowerCase();
    if (company.purpose && EXEMPT_PURPOSES.has(company.purpose)) continue;
    if (ADDRESS_LOOKUP.test(host) || SPAM_PROTECTION.test(host) || /^\/recaptcha\//.test(pathname)) continue;
    if (isFormProvider(company.name, host, page.formProviders)) continue;
    for (const field of page.typed) {
      const how = findTyped(attempt, field);
      if (!how) continue;
      const key = `${company.name}|${field.label}`;
      const seen = leaks.get(key);
      if (!seen || (seen.how === "hashed" && how === "plain")) leaks.set(key, { company: company.name, purpose: company.purpose, host, field: field.label, kind: field.kind, how, page: page.url });
    }
  }
  return [...leaks.values()];
}

const SERIOUS = new Set(["Advertising", "Session recording"]);
export const isSerious = (l: Pick<TypedLeak, "purpose" | "kind">): boolean => l.kind !== "name" && l.purpose !== null && SERIOUS.has(l.purpose);

function result(status: PulseScanCheckInput["status"], detail: string, confidence: "HIGH" | "MEDIUM" | "LOW", confidenceReason: string, evidence?: unknown): PulseScanCheckInput {
  return {
    category: CATEGORIES.LEGAL, checkKey: TYPED_DATA_KEY, label: TYPED_DATA_LABEL, status, detail, confidence, confidenceReason,
    evidenceStrength: status === "INCONCLUSIVE" || status === "NOT_APPLICABLE" ? undefined : "VERIFIED",
    ...(evidence !== undefined ? { evidence: JSON.stringify(evidence).slice(0, 1500) } : {}),
  };
}

export const typedDataUnavailable = (why: string): PulseScanCheckInput =>
  result("INCONCLUSIVE", `Not measured: ${why} This is a gap in the scan, not a finding about the site.`, "LOW", "No form was tried.");

const list = (xs: readonly string[]): string => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const where = (url: string): string => { const u = new URL(url); return `${u.hostname}${u.pathname === "/" ? "" : u.pathname}`; };
const named = (labels: readonly string[]) => list([...new Set(labels)].map((l) => `"${l}"`));

/** One company at a time: who, which fields, where, and in what form. */
function sentence(leaks: TypedLeak[]): string {
  const by = new Map<string, TypedLeak[]>();
  for (const l of leaks) by.set(l.company, [...(by.get(l.company) ?? []), l]);
  return [...by.entries()].slice(0, 5).map(([company, ls]) => {
    const pages = [...new Set(ls.map((l) => where(l.page)))];
    const how = ls.every((l) => l.how === "hashed") ? ", as a fingerprint (hash) that still identifies the person" : "";
    const what = ls[0].purpose ? ` (${ls[0].purpose.toLowerCase()})` : "";
    return `${company}${what} was sent what was typed in ${named(ls.map((l) => l.field))} on ${list(pages)}${how}.`;
  }).join(" ");
}

export interface TypedDataInput {
  pages: TypedPage[];
  /** Pages with a form that were left out by the page limit. */
  notTried: number;
}

export function evaluateTypedData({ pages, notTried }: TypedDataInput): PulseScanCheckInput {
  if (pages.length === 0) {
    return result("NOT_APPLICABLE", "No contact, sign-up or checkout form was found on the pages Pulse read.", "MEDIUM", "Judged from the pages the crawl read.");
  }
  const tried = pages.filter((p) => p.typed.length > 0);
  const refused = pages.flatMap((p) => p.refused.map((f) => `"${f}" on ${where(p.url)}`));
  if (tried.length === 0) {
    const why = pages.find((p) => p.problem)?.problem;
    return typedDataUnavailable(refused.length > 0
      ? `Pulse could not type into ${list(refused.slice(0, 4))}.`
      : why ? `${where(pages[0].url)} could not be tried: ${why}.` : `Pulse opened ${list(pages.map((p) => where(p.url)))} and found no email, phone or name field it could type into.`);
  }
  const leaks = tried.flatMap(leaksOn);
  const fields = tried.reduce((n, p) => n + p.typed.length, 0);
  const scope = `Pulse typed made-up details into ${fields} field${fields === 1 ? "" : "s"} on ${list(tried.map((p) => where(p.url)))} and pressed nothing. Its browser was cut off from the internet first, so none of it was sent.`;
  const gaps = [
    refused.length > 0 ? `Pulse could not type into ${list(refused.slice(0, 4))}.` : "",
    ...pages.filter((p) => p.problem).map((p) => `${where(p.url)} was only partly tried, or not at all: ${p.problem}.`),
    notTried > 0 ? `${notTried} more page${notTried === 1 ? "" : "s"} with a form ${notTried === 1 ? "was" : "were"} not tried.` : "",
  ].filter(Boolean).join(" ");
  if (leaks.length > 0) {
    const serious = leaks.filter(isSerious);
    const ordered = [...serious, ...leaks.filter((l) => !isSerious(l))];
    const unknown = leaks.some((l) => l.purpose === null) ? " If an address named here is your own service, there is nothing to fix for that one." : "";
    return result(
      serious.length > 0 ? "FAIL" : "WARN",
      `${sentence(ordered)} This happened before anyone pressed Submit.${unknown} ${scope}${gaps ? ` ${gaps}` : ""}`,
      "HIGH",
      "The typed value was found in requests the page tried to make to another company.",
      ordered.slice(0, 12).map((l) => ({ company: l.company, host: l.host, field: l.field, how: l.how, page: l.page })),
    );
  }
  const partial = tried.some((p) => p.typed.some((f) => f.kind !== "name"));
  if (!partial) return typedDataUnavailable(`the only fields Pulse could type into asked for a name (${list(tried.map((p) => where(p.url)))}).${gaps ? ` ${gaps}` : ""}`);
  return result(
    "PASS",
    `Nothing typed was sent to another company before Submit. ${scope} It did not accept cookies, so tools that wait for consent were not tested.${gaps ? ` ${gaps}` : ""}`,
    "MEDIUM",
    "Watched for a few seconds after typing, before any cookie choice. Values wrapped in a private encoding would not be recognised.",
  );
}
