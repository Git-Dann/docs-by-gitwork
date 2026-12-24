import { CATEGORIES } from "./categories";
import { type ExtendedCheckContext, type PulseScanCheckInput, fetchWithTimeout, skip, platformIs } from "./_types";
import { findSecrets } from "./secret-formats";
import { BUNDLE_LIMITS, bundleText, describeBundle, readClientBundle } from "./client-bundle";

// Live security probes for AI-built ("vibe-coded") apps — the differentiator.
//
// AI builders (Lovable/Bolt/v0/Replit + Supabase/Firebase) routinely ship apps
// whose data is readable through the front door: the public anon key is in the
// client bundle and Row-Level Security is off (CVE-2025-48757 — ~10% of Lovable
// apps; 44/50 in an independent audit). Crucially, the platforms' own scanners
// only check that RLS *exists*, not whether it *works*. We do the real check:
// detect the backend + the public key the app already ships, then run a SAFE,
// read-only query proving whether the data is actually protected.
//
// Safety: we only ever use the site's OWN public key, read-only, limit=1, a small
// cap of tables, short timeouts. Evidence records the table name + a row-count +
// a redacted key prefix — NEVER row contents. This is exactly what an authorised
// audit does (and what an attacker does trivially). AI-free; deterministic core.

const CATEGORY = CATEGORIES.SECURITY;

const ALL_CHECKS: Array<[string, string]> = [
  ["supabase_rls_enforced", "Supabase Row-Level Security enforced"],
  ["no_service_role_key_exposed", "No service-role / secret key in client bundle"],
  ["firebase_rules_locked", "Firebase security rules locked down"],
  ["no_public_secret_env", "No secret-looking NEXT_PUBLIC_* variables"],
];

const MAX_TABLES = 6;

/** The text of the site's own scripts (client-bundle.ts: page scripts plus the lazy chunks they name). */
export async function fetchBundleText(html: string, baseUrl: string): Promise<string> {
  return bundleText(await readClientBundle(html, baseUrl));
}

/**
 * Decode a JWT payload's `role` claim (Supabase keys are JWTs). The keys every local Supabase
 * install shares are published in its docs (issuer "supabase-demo") and open nothing, so they
 * have no role here.
 */
function jwtRole(token: string): string | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const json = JSON.parse(Buffer.from(payload, "base64").toString("utf8")) as { role?: string; iss?: string };
    if (json.iss === "supabase-demo") return null;
    return typeof json.role === "string" ? json.role : null;
  } catch { return null; }
}

export type SupabaseProbeOutcome = "exposed" | "empty" | "protected" | "unestablished";
/**
 * What one PostgREST read with the public key says about RLS. Only an explicit
 * permission denial (Postgres 42501, "permission denied") is "protected". A 404 (wrong
 * or missing table), a 401 because the key itself was refused, a 5xx, or any other
 * answer is "unestablished". A 200 with rows is exposed; a 200 with no rows is
 * ambiguous — RLS filtering every row looks exactly like an empty table.
 */
export function classifySupabaseProbe(status: number, body: string): SupabaseProbeOutcome {
  if (status === 200) {
    try {
      const parsed = JSON.parse(body) as unknown;
      if (Array.isArray(parsed)) return parsed.length > 0 ? "exposed" : "empty";
    } catch { /* not JSON */ }
    return "unestablished";
  }
  if ((status === 401 || status === 403) && /"code"\s*:\s*"42501"|permission denied/i.test(body)) return "protected";
  return "unestablished";
}

/** Table names that hold people's data or the business's own records. Whole words, singular or plural. */
const PRIVATE_TABLE = /(?:^|_)(?:users?|profiles?|accounts?|customers?|clients?|members?|patients?|students?|employees?|staff|contacts?|leads?|subscribers?|waitlists?|signups?|sign_ups|orders?|payments?|invoices?|transactions?|subscriptions?|billing|bookings?|appointments?|reservations?|messages?|conversations?|chats?|enquir(?:y|ies)|inquir(?:y|ies)|submissions?|applications?|sessions?|tokens?|secrets?|credentials?|api_keys?|admins?|audit_logs?|logs?|documents?|uploads?|addresses|emails?)(?:_|$)/i;
/** Health and pay records. Not a bare `medical` or `health`: a clinic's site lists `medical_specialties`. */
const PRIVATE_RECORD_TABLE = /(?:^|_)(?:medical_(?:records?|history|histories|notes?|data)|health_(?:records?|data)|patient_\w+|prescriptions?|diagnos[ei]s|payroll|payslips?|pay_slips?)(?:_|$)/i;
/** Column names that make a row private whatever its table is called. */
const PRIVATE_COLUMN = /^(?:.*_)?(?:e_?mail|email_address|phone(?:_number)?|mobile|password(?:_hash)?|first_name|last_name|full_name|surname|date_of_birth|dob|address(?:_line_?\d)?|postcode|zip(?:_code)?|ip_address|access_token|refresh_token|api_key|secret|stripe_customer_id|card_last4|iban|sort_code|account_number|ssn|national_insurance(?:_number)?|nhs_number|passport(?:_(?:number|no))?|patient_(?:name|id|number)|medical_history)$/i;
/** Pay figures are published as averages too, so a pay table is private when a row names a person. */
const PAY_TABLE = /(?:^|_)(?:salar(?:y|ies)|wages?|compensation)(?:_|$)/i;
const PERSON_COLUMN = /^(?:person|name|user|user_id|staff|staff_id|employee(?:_\w+)?)$/i;

/**
 * Whether a table anyone can read holds private data. Plenty of tables are meant to be
 * public (a blog's `posts`, a shop's `products`), and calling those a breach is a false
 * accusation. Judged on the table's name and its COLUMN NAMES; no value is read or kept.
 */
export function readableTableIsPrivate(table: string, body: string): boolean {
  const snake = (s: string) => s.replace(/([a-z])([A-Z])/g, "$1_$2");
  const name = snake(table);
  if (PRIVATE_TABLE.test(name) || PRIVATE_RECORD_TABLE.test(name)) return true;
  try {
    const row = (JSON.parse(body) as unknown[])[0];
    if (!row || typeof row !== "object") return false;
    const columns = Object.keys(row).map(snake);
    return columns.some((k) => PRIVATE_COLUMN.test(k)) || (PAY_TABLE.test(name) && columns.some((k) => PERSON_COLUMN.test(k)));
  } catch { return false; }
}

/** How the live probe names the tables that gave a stranger no rows, for supabase-sql.ts to settle. */
export const NO_ROWS = "No rows for: ";

export type FirebaseProbeOutcome = "exposed" | "readable_empty" | "protected" | "unestablished";
/** One unauthenticated Firestore REST list. 403 PERMISSION_DENIED from the rules is "protected"; a disabled API is not. */
export function classifyFirestoreProbe(status: number, body: string): FirebaseProbeOutcome {
  if (status === 200) {
    try {
      const parsed = JSON.parse(body) as { documents?: unknown[] } | null;
      if (parsed && typeof parsed === "object") return Array.isArray(parsed.documents) && parsed.documents.length > 0 ? "exposed" : "readable_empty";
    } catch { /* not JSON */ }
    return "unestablished";
  }
  // Only the RULES' own denial. Firestore also answers 403 PERMISSION_DENIED for a project
  // that does not exist ("Permission denied on resource project …", CONSUMER_INVALID) and
  // for one with the API switched off (SERVICE_DISABLED) — verified live, Oct 2026.
  if (status === 403 && /Missing or insufficient permissions/i.test(body)
    && !/CONSUMER_INVALID|SERVICE_DISABLED|has not been used|is disabled/i.test(body)) return "protected";
  return "unestablished";
}

/** One unauthenticated Realtime Database root read (`/.json?shallow=true`). */
export function classifyRtdbProbe(status: number, body: string): FirebaseProbeOutcome {
  if (status === 200) {
    const trimmed = body.trim();
    if (trimmed === "null") return "readable_empty";
    try { JSON.parse(trimmed); return "exposed"; } catch { return "unestablished"; }
  }
  if ((status === 401 || status === 403) && /permission denied/i.test(body)) return "protected";
  return "unestablished";
}

const JWT_RE = /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;

/** Where a credential could start. Cheap to run over megabytes; findSecrets decides. */
const KEY_START = /(?:sk|rk)_live_|sk-|AKIA|ASIA|gh[pousr]_|github_pat_|xox[baprs]-|SK[0-9a-f]{32}|SG\.|AIza|sb_secret_|gsk_|xai-|pplx-|r8_|hf_/g;

/**
 * Secret credentials in client-side code, by vendor format: the kinds that are not
 * public by design, a PEM private key WITH its body, and DeepSeek-style `sk-` + hex keys
 * (which findSecrets drops, because they are not mixed case). A minified bundle is one
 * line, so each candidate is read inside its own statement: findSecrets reads the
 * whole line for placeholder words, and one "example" anywhere in a bundle would
 * otherwise excuse every key in it.
 */
export function findClientBundleSecrets(bundle: string): string[] {
  const kinds = new Set<string>();
  let readTo = 0;
  for (const m of bundle.matchAll(KEY_START)) {
    if (m.index < readTo) continue;
    let from = m.index;
    while (from > 0 && m.index - from < 400 && !/[;,{}\n]/.test(bundle[from - 1])) from--;
    let to = m.index;
    while (to < bundle.length && to - m.index < 400 && !/[;,{}\n]/.test(bundle[to])) to++;
    readTo = to;
    for (const s of findSecrets(bundle.slice(from, to))) if (!s.publicByDesign && s.kind !== "Private key block") kinds.add(s.kind);
  }
  if (/-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----(?:\\n|\\r|\s)+[A-Za-z0-9+/=]{64,}/.test(bundle)) kinds.add("Private key block");
  if (/(?<![A-Za-z0-9_-])sk-[a-f0-9]{32}(?![A-Za-z0-9_-])/.test(bundle)) kinds.add("sk- API key");
  return [...kinds];
}

export async function runVibeSecurityChecks(ctx: ExtendedCheckContext): Promise<PulseScanCheckInput[]> {
  // Only meaningful for live web apps with a backend.
  if (platformIs(ctx.platform, "API_BACKEND", "CLI_TOOL", "IOS_APP", "ANDROID_APP", "CROSS_PLATFORM_MOBILE", "DESKTOP_APP")) {
    return skip(CATEGORY, ALL_CHECKS, "Not applicable for this platform type.");
  }

  const html = ctx.pageResult.html;
  // ⚠️ USE, not MENTION. These were `htmlLower.includes("supabase"/"firebase")`, which
  // fire on any page that merely NAMES the product. Verified outside Pulse with curl:
  // stripe.com 307s to stripe.com/gb, whose HTML contains "supabase" 14 times because
  // Supabase is a Stripe CUSTOMER — a case-study carousel plus i18n keys such as
  // `mkt-ssr.homepage.startups.carousel.supabase.company`. Pulse consequently told
  // Stripe to go and verify their Supabase Row-Level Security.
  //
  // Note the trailing `(?![a-z])`: without it `\.supabase\.co` matches inside
  // `.supabase.company`, which is the literal string on that page. The project-URL
  // form mirrors the one this file already uses correctly for `supabaseUrl` below.
  const SUPABASE_USE = /https:\/\/[a-z0-9-]{8,}\.supabase\.(?:co|in)(?![a-z])|supabase-js/i;
  const SUPABASE_PROJECT_URL = /https:\/\/[a-z0-9]{20}\.supabase\.(?:co|in)(?![a-z])/;
  const FIREBASE_CONFIG = /["']?authDomain["']?\s*:\s*["'`][a-z0-9-]+\.(?:firebaseapp\.com|web\.app)["'`]/i;
  const FIREBASE_USE = /firebaseio\.com|firebaseapp\.com|firebase-app\.js|firebaseConfig\s*=|identitytoolkit\.googleapis\.com/i;
  // ⚠️ Read the bundle BEFORE deciding which backend this is. The decision used to be made on
  // the served HTML alone, and a Lovable, Bolt or Vite app serves an empty shell: its Supabase
  // URL is only ever in the JavaScript. So the live Row-Level Security proof below, the check
  // this file exists for, was skipped on exactly the apps it was written for (Dec 2026).
  // A project URL is the same evidence in either place. The library's name is not: a bundle can
  // carry `supabase-js` in a string, so in the scripts only the URL counts. Likewise Firebase:
  // auth libraries name identitytoolkit in passing, so the scripts must hold a web config.
  const client = await readClientBundle(html, ctx.httpsUrl);
  const bundleJs = bundleText(client);
  const usesSupabase = SUPABASE_USE.test(html) || SUPABASE_PROJECT_URL.test(bundleJs);
  const usesFirebase = FIREBASE_USE.test(html) || FIREBASE_CONFIG.test(bundleJs);
  const bundle = html + "\n" + bundleJs;
  const checks: PulseScanCheckInput[] = [];

  const jwts = Array.from(new Set(bundle.match(JWT_RE) ?? []));
  const anonKey = jwts.find((t) => jwtRole(t) === "anon") ?? null;
  const serviceKey = jwts.find((t) => jwtRole(t) === "service_role") ?? null;

  // ── Supabase RLS — the live, read-only proof ────────────────────────────────
  // Each table probe is classified by what came back (classifySupabaseProbe). Only an
  // explicit permission denial counts as "protected": a 404 (a table name scraped
  // wrongly, or one that no longer exists), a 5xx, or a 401 because the key was
  // rotated all said nothing about RLS and used to read as protected.
  const supabaseUrl = bundle.match(/https:\/\/[a-z0-9-]{8,}\.supabase\.(?:co|in)(?![a-z])/i)?.[0] ?? null;
  const publishableKey = bundle.match(/\bsb_publishable_[A-Za-z0-9_-]{16,}/)?.[0] ?? null;
  const clientKey = anonKey ?? publishableKey;
  const RLS = { category: CATEGORY, checkKey: "supabase_rls_enforced", label: "Supabase Row-Level Security enforced" } as const;
  if (usesSupabase && supabaseUrl && clientKey) {
    const tables = Array.from(new Set(
      Array.from(bundle.matchAll(/\.from\(\s*["'`]([a-zA-Z_][a-zA-Z0-9_]*)["'`]\s*\)/g)).map((m) => m[1]),
    )).filter((t) => !/^(auth|storage)$/i.test(t)).slice(0, MAX_TABLES);

    const privateTables: string[] = [];
    const outcome: Record<SupabaseProbeOutcome, string[]> = { exposed: [], empty: [], protected: [], unestablished: [] };
    for (const table of tables) {
      try {
        const headers: Record<string, string> = { apikey: clientKey, "User-Agent": "Gitwork-Pulse/1.0" };
        if (anonKey) headers.Authorization = `Bearer ${anonKey}`;
        const res = await fetchWithTimeout(`${supabaseUrl}/rest/v1/${encodeURIComponent(table)}?select=*&limit=1`, { headers });
        // One row, but a row can be long: cut at 4 KB it was no longer JSON, and a readable
        // table read as "not established".
        const body = (await res.text().catch(() => "")).slice(0, 1_000_000);
        const said = classifySupabaseProbe(res.status, body);
        outcome[said].push(table);
        if (said === "exposed" && readableTableIsPrivate(table, body)) privateTables.push(table);
      } catch {
        outcome.unestablished.push(table);
      }
    }

    const summary = `Probed ${tables.length} table(s): ${outcome.exposed.length} readable, ${outcome.protected.length} denied, ${outcome.empty.length} returned no rows, ${outcome.unestablished.length} could not be established`;
    if (privateTables.length > 0) {
      checks.push({ ...RLS, status: "FAIL",
        detail: `CRITICAL: ${privateTables.join(", ")} can be read with the public key WITHOUT signing in, and by name or columns ${privateTables.length === 1 ? "it holds" : "they hold"} private data. Row-Level Security is off or its policy lets everyone read (the CVE-2025-48757 pattern). Turn on RLS for every table and add a policy that names who may read each one.`,
        evidence: `Readable unauthenticated: ${outcome.exposed.join(", ")} · key ${clientKey.slice(0, 12)}…` });
    } else if (outcome.exposed.length > 0) {
      checks.push({ ...RLS, status: "WARN", confidence: "MEDIUM", severity: "MEDIUM",
        detail: `${outcome.exposed.join(", ")} can be read with the public key without signing in. That is right for public content such as posts or products, and wrong for anything else. Pulse did not recognise any of the names or columns as private, so confirm each one is meant to be public.`,
        evidence: `Readable unauthenticated: ${outcome.exposed.join(", ")} · key ${clientKey.slice(0, 12)}…` });
    } else if (outcome.protected.length > 0 && outcome.empty.length === 0 && outcome.unestablished.length === 0) {
      checks.push({ ...RLS, status: "PASS",
        detail: `Every table Pulse found referenced in the client bundle (${outcome.protected.join(", ")}) refused an unauthenticated read with the public key. Tables the bundle does not reference were not probed.`,
        evidence: summary });
    } else if (outcome.protected.length > 0 || outcome.empty.length > 0) {
      // Not a WARN. With RLS on and working, Supabase's normal answer to a stranger is an empty
      // list, so warning here accused every well-built Supabase app of a possible leak.
      checks.push({ ...RLS, status: "INCONCLUSIVE",
        detail: `No table gave data to the public key. ${outcome.empty.length > 0 ? `${outcome.empty.join(", ")} answered with no rows, which is what working Row-Level Security looks like from outside, and also what an empty table looks like. ` : ""}${outcome.unestablished.length > 0 ? `${outcome.unestablished.join(", ")} could not be probed. ` : ""}Scan the site with its code and the migrations can settle it, or open Supabase's Security Advisor, which lists any table with RLS off.`,
        evidence: outcome.empty.length > 0 && outcome.unestablished.length === 0 ? `${summary} · ${NO_ROWS}${outcome.empty.join(", ")}` : summary });
    } else {
      checks.push({ ...RLS, status: "INCONCLUSIVE",
        detail: tables.length === 0
          ? "Supabase is used, but no table references were found in the client bundle to probe — whether Row-Level Security is enforced could not be established."
          : `No table probe gave an answer about Row-Level Security (tables not found, the key was refused, or the request failed) — whether RLS is enforced could not be established.`,
        evidence: tables.length === 0 ? supabaseUrl : summary });
    }
  } else if (usesSupabase) {
    checks.push({ ...RLS, status: "INCONCLUSIVE",
      detail: "Supabase is used, but the project URL or public key could not be read from the client bundle, so no read could be attempted — whether Row-Level Security is enforced could not be established.",
      evidence: supabaseUrl ?? "no public key found" });
  } else {
    checks.push({ ...RLS, status: "SKIPPED", detail: "No Supabase backend detected." });
  }

  // ── Service-role / secret key exposed in the client bundle ──────────────────
  // Vendor formats (findSecrets), so sk-proj- OpenAI keys count. A PEM only counts with
  // its base64 body: crypto libraries ship the bare "-----BEGIN PRIVATE KEY-----" header
  // as a constant, and inside a JS string the old \b-wrapped pattern never matched at all.
  const leaked = findClientBundleSecrets(bundle);
  const hasSecret = Boolean(serviceKey) || leaked.length > 0;
  // Missing one of the site's thirty scripts is worth saying in a pass. Missing one of two is not
  // a pass: the one that timed out is usually the large one, and that is where a key would be.
  const missed = client.declared - client.files.filter((f) => !f.lazy).length;
  const cut = client.files.filter((f) => f.cut).length;
  const hosts = client.elsewhere.slice(0, 3).join(", ");
  const notRead = hasSecret ? "" :
    missed * 10 > client.declared
      ? `${missed} of the page's ${client.declared} own script${client.declared === 1 ? "" : "s"} ${missed === 1 ? "was" : "were"} not read (${client.declared > BUNDLE_LIMITS.files ? `Pulse reads up to ${BUNDLE_LIMITS.files} per page` : "the download failed or ran out of time"}), so whether the client bundle carries a secret key is not established. Nothing was found in what was read.`
      : cut > 0
        ? `${cut === 1 ? "One script is" : `${cut} scripts are`} over 3 MB and only the first 3 MB was read, so whether the client bundle carries a secret key is not established. Nothing was found in the part that was read.`
        : client.files.length === 0 && client.elsewhere.length > 0
          ? `The page's scripts come from another address (${hosts}), and Pulse could not tell whether they are this site's own build, so it did not read them. Whether the client bundle carries a secret key is not established.`
          : "";
  checks.push({ category: CATEGORY, checkKey: "no_service_role_key_exposed", label: "No service-role / secret key in client bundle",
    status: hasSecret ? "FAIL" : notRead ? "INCONCLUSIVE" : "PASS",
    detail: hasSecret
      ? `CRITICAL: a secret key was found in the client-side code: ${serviceKey ? "a Supabase service_role key (bypasses ALL Row-Level Security)" : leaked.map((l) => `a ${l}`).join(", ")}. Rotate it immediately and move it server-side. Public/anon/publishable keys are fine; this is not one.`
      : notRead
        ? notRead
        : client.files.length === 0
          ? "No service-role or secret API keys detected in the page. It names no script files of its own."
          : `No service-role or secret API keys detected in the page or in ${describeBundle(client)} of the site's own code${client.unread > 0 ? `; ${client.unread} more could not be read` : ""}${client.elsewhere.length > 0 ? `. Scripts from ${hosts} were not read` : ""}. Public, anon and publishable keys are expected there and fine.`,
    evidence: hasSecret ? (serviceKey ? `service_role JWT ${serviceKey.slice(0, 12)}…` : leaked.join(", ")) : undefined });

  // ── Firebase rules ──────────────────────────────────────────────────────────
  // Firestore AND Realtime Database, each classified by what came back. A 200 is the
  // rules ALLOWING an unauthenticated read, whether or not anything is there yet — so an
  // empty 200 is not "locked down". Only an explicit permission denial is. A 404 (no
  // default database, a wrong project id) or an API-disabled answer says nothing.
  if (usesFirebase) {
    const FB = { category: CATEGORY, checkKey: "firebase_rules_locked", label: "Firebase security rules locked down" } as const;
    const projectId = bundle.match(/["']?projectId["']?\s*[:=]\s*["']([a-z0-9-]+)["']/i)?.[1] ?? null;
    const databaseUrl = bundle.match(/https:\/\/[a-z0-9-]+(?:-default-rtdb)?(?:\.[a-z0-9-]+)?\.(?:firebaseio\.com|firebasedatabase\.app)/i)?.[0] ?? null;
    const collections = Array.from(new Set(
      Array.from(bundle.matchAll(/collection\(\s*(?:[a-zA-Z_$][\w$]*\s*,\s*)?["'`]([a-zA-Z_][\w]*)["'`]/g)).map((m) => m[1]),
    )).slice(0, 3);
    const results: Array<{ where: string; outcome: FirebaseProbeOutcome }> = [];
    if (projectId) {
      for (const collection of collections) {
        const where = `Firestore /${collection}`;
        try {
          const res = await fetchWithTimeout(`https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${collection}?pageSize=1`, {
            headers: { "User-Agent": "Gitwork-Pulse/1.0" },
          });
          results.push({ where, outcome: classifyFirestoreProbe(res.status, (await res.text().catch(() => "")).slice(0, 8192)) });
        } catch { results.push({ where, outcome: "unestablished" }); }
      }
    }
    if (databaseUrl) {
      const where = `Realtime Database ${new URL(databaseUrl).hostname}`;
      try {
        const res = await fetchWithTimeout(`${databaseUrl}/.json?shallow=true`, { headers: { "User-Agent": "Gitwork-Pulse/1.0" } });
        results.push({ where, outcome: classifyRtdbProbe(res.status, (await res.text().catch(() => "")).slice(0, 4096)) });
      } catch { results.push({ where, outcome: "unestablished" }); }
    }
    const of = (o: FirebaseProbeOutcome) => results.filter((r) => r.outcome === o).map((r) => r.where);
    const evidence = [projectId ? `project ${projectId}` : null, ...results.map((r) => `${r.where}: ${r.outcome.replace("_", " ")}`)].filter(Boolean).join(" · ") || undefined;
    if (of("exposed").length > 0) {
      checks.push({ ...FB, status: "FAIL",
        detail: `CRITICAL: ${of("exposed").join(", ")} returned data without authentication — Firebase security rules allow anyone to read it. Lock the rules down before launch (unless this data is meant to be public).`,
        evidence });
    } else if (of("readable_empty").length > 0) {
      checks.push({ ...FB, status: "WARN",
        detail: `${of("readable_empty").join(", ")} accepted an unauthenticated read (it is empty right now, so nothing leaked). The rules allow it, so whatever is written there next is public. Restrict the rules unless that is intended.`,
        evidence });
    } else if (of("protected").length > 0 && of("unestablished").length === 0) {
      checks.push({ ...FB, status: "PASS",
        detail: `${of("protected").join(", ")} refused an unauthenticated read. Only these paths were probed; rules elsewhere were not tested.`,
        evidence });
    } else if (of("protected").length > 0) {
      checks.push({ ...FB, status: "WARN",
        detail: `${of("protected").join(", ")} refused an unauthenticated read, but ${of("unestablished").join(", ")} could not be checked. Confirm the rules there too.`,
        evidence });
    } else {
      checks.push({ ...FB, status: "INCONCLUSIVE",
        detail: results.length === 0
          ? "Firebase is used, but no Firestore collection or Realtime Database URL could be read from the client bundle to probe — whether the security rules are locked down could not be established."
          : "No Firebase probe gave an answer about the security rules (no default database, a wrong project id, the API disabled, or the request failed) — whether the rules are locked down could not be established.",
        evidence });
    }
  } else {
    checks.push({ category: CATEGORY, checkKey: "firebase_rules_locked", label: "Firebase security rules locked down", status: "SKIPPED", detail: "No Firebase backend detected." });
  }

  // ── Secret-looking NEXT_PUBLIC_* variables ──────────────────────────────────
  // The name AND a value beside it. Next.js replaces the name with its value when it builds, so a
  // bare name is a library's own text: the Unleash SDK ships "You are trying to set
  // `NEXT_PUBLIC_UNLEASH_SERVER_API_TOKEN`. Server keys shouldn't be public" (gymshark.com).
  // Some tokens are made for the browser and are safe there.
  const publicSecretRe = /(NEXT_PUBLIC_[A-Z0-9_]*(?:SECRET|PRIVATE|TOKEN|PASSWORD|SERVICE_ROLE)[A-Z0-9_]*)\\?["']?\s*[:=]\s*\\?["'`][^"'`\s\\]{8,}/g;
  const flagged = Array.from(new Set(Array.from(bundle.matchAll(publicSecretRe), (m) => m[1]).filter((v) => !/PUBLISHABLE|ANON|FRONTEND|CLIENT_TOKEN|MAPBOX/i.test(v))));
  checks.push({ category: CATEGORY, checkKey: "no_public_secret_env", label: "No secret-looking NEXT_PUBLIC_* variables", status: flagged.length > 0 ? "WARN" : "PASS",
    detail: flagged.length > 0
      ? `Values whose names suggest a secret are in the JavaScript every visitor downloads (anything named NEXT_PUBLIC_ is public): ${flagged.slice(0, 5).join(", ")}. Move secrets to server-only env vars.`
      : "No secret-looking NEXT_PUBLIC_* variables detected in the client bundle.",
    evidence: flagged.length > 0 ? flagged.slice(0, 5).join(", ") : undefined });

  return checks;
}
