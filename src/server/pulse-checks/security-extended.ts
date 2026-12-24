import { findSecrets } from "./secret-formats";
import { certificateExpiryCheck, readCertificate } from "./tls-certificate";
import { runTlsHealth, TLS_HEALTH_CHECKS } from "./tls-health";
import { CATEGORIES } from "./categories";
import { effectiveFrameAncestors, restrictsFraming } from "./csp-sources";
import { organizationalDomainCandidates } from "@/server/pulse-lite/registrable-domain";
import { type ExtendedCheckContext, type PulseScanCheckInput, fetchWithTimeout, verifyFileExposure, resolveDnsRecord, probeInconclusive, siteOrigin, skip, platformIs } from "./_types";
import { type PathProbe, fetchSnippet, looksLikeOpenApi, looksLikeGraphqlEndpoint } from "./path-probe";

const CHECKS: Array<[string, string]> = [
  ["cross_origin_opener_policy", "Cross-Origin-Opener-Policy (COOP)"],
  ["cross_origin_resource_policy", "Cross-Origin-Resource-Policy (CORP)"],
  ["cross_origin_embedder_policy", "Cross-Origin-Embedder-Policy (COEP)"],
  ["csp_report_directive", "CSP report-uri / report-to configured"],
  ["rate_limiting_headers", "Rate-limiting headers present"],
  ["caa_dns_record", "CAA DNS record (cert authority restriction)"],
  ["dnssec_enabled", "DNSSEC enabled on domain"],
  ["certificate_expiry_30d", "SSL cert not expiring within 30 days"],
  ...TLS_HEALTH_CHECKS.map(([key, label]): [string, string] => [key, label]),
  ["no_exposed_ds_store", ".DS_Store not publicly accessible"],
  ["no_exposed_composer_json", "composer.json not at web root"],
  ["no_exposed_package_json_root", "package.json not served at root"],
  ["no_exposed_swagger_open", "Swagger UI not open in production"],
  ["no_exposed_actuator", "/actuator endpoints not public"],
  ["no_exposed_prometheus_metrics", "/metrics endpoint not public"],
  ["no_graphql_introspection_prod", "GraphQL introspection disabled in prod"],
  ["no_exposed_source_maps", "Source maps not served with page"],
  ["no_api_keys_in_html", "No API key patterns in HTML source"],
  ["csrf_protection_signals", "CSRF token protection detected"],
  ["bot_protection_present", "Bot protection (Cloudflare / reCAPTCHA)"],
  ["sql_error_exposure", "No SQL errors exposed in responses"],
  ["brute_force_protection", "Brute force / rate limit on auth"],
  ["session_cookie_httponly", "HttpOnly flag on session cookies"],
  ["session_cookie_samesite", "SameSite attribute on cookies"],
  ["csp_frame_ancestors", "frame-ancestors in CSP policy"],
  ["no_exposed_env_variants", ".env.prod / .env.docker not accessible"],
  ["secret_scanning_github", "No secrets / keys in page HTML"],
  ["cors_credentials_restricted", "CORS credentials not open to all origins"],
  ["dependency_audit_clean", "No obvious vulnerable library versions"],
  ["subdomain_takeover_risk", "No dangling CNAME / subdomain takeover risk"],
  ["content_security_policy_nonce", "CSP uses nonces (not unsafe-inline)"],
];

// ─────────────────────────────────────────────────────────────────────────────
// Pure helpers. Exported so they can be unit-tested against the real headers and
// policies that produced false positives, rather than against fixtures written
// to agree with the matcher.
// ─────────────────────────────────────────────────────────────────────────────

/** A check that was not asked of this response, and says which question it could not answer. */
function notAssessed(checkKey: string, label: string, reason: string): PulseScanCheckInput {
  return { category: CATEGORIES.SECURITY, checkKey, label, status: "SKIPPED", detail: reason };
}

/**
 * Split a Set-Cookie header value into individual cookies.
 *
 * A bare `,` split is wrong: `Expires=Wed, 21 Oct 2025 07:28:00 GMT` contains one.
 * A comma only starts a new cookie when what follows is a `name=` pair.
 *
 * ⚠️ Upstream limitation, not this function's: `fetchPage` builds its header map
 * with `Headers.forEach`, which emits each `set-cookie` separately, so the map
 * keeps only the LAST one. This parser handles a one-cookie string and a joined
 * multi-cookie string identically, so it becomes fully effective the moment the
 * transport passes `Headers.getSetCookie()` through.
 */
export function splitSetCookieHeader(raw: string): string[] {
  if (!raw.trim()) return [];
  return raw
    .split(/,(?=\s*[^\s;,=]+\s*=)/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export type ParsedCookie = { name: string; value: string; httpOnly: boolean; secure: boolean; sameSite: string | null };

/** Parse each cookie separately. The joined-header test it replaces let ONE HttpOnly cookie pass the whole set. */
export function parseSetCookieHeader(raw: string): ParsedCookie[] {
  const cookies: ParsedCookie[] = [];
  for (const entry of splitSetCookieHeader(raw)) {
    const [pair, ...attributes] = entry.split(";");
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    if (!name) continue;
    const flags = attributes.map((attribute) => attribute.trim().toLowerCase());
    const sameSiteAttribute = flags.find((flag) => flag === "samesite" || flag.startsWith("samesite="));
    cookies.push({
      name,
      value: pair.slice(eq + 1).trim().replace(/^"(.*)"$/, "$1"),
      httpOnly: flags.includes("httponly"),
      secure: flags.includes("secure"),
      sameSite: sameSiteAttribute ? (sameSiteAttribute.split("=")[1]?.trim() ?? "") : null,
    });
  }
  return cookies;
}

/**
 * Cookie-name tokens that carry a session or a credential, matched WHOLE.
 *
 * ⚠️ Whole-token, not substring, and that is the entire point of this shape. The
 * previous version was a substring/suffix regex and it fired on ordinary cookies:
 * `auth` matched inside `author` and `authorized_locale`, `logged` matched inside
 * `logged_out`, and an `_at$` rule matched every `created_at` / `updated_at` /
 * `expires_at` / `last_seen_at` timestamp cookie there is. Since these keys are
 * HIGH-confidence, each of those was a P2 "your session cookie is exposed to XSS"
 * on correct configuration.
 *
 * `user`/`uid`/`id` are deliberately absent: an anonymous-id cookie is routinely
 * named `uid`/`user_id` and MUST stay JS-readable.
 */
const SESSION_NAME_TOKENS = new Set([
  "sess", "session", "sid",
  "auth", "authorization", "authn", "oauth",
  "token", "jwt", "csrf", "xsrf",
  "login", "remember", "identity",
]);

/**
 * Anchored patterns for the run-together forms a separator split cannot reach.
 * Each is anchored at BOTH ends against one token, so it can only ever match a
 * whole word — `^[a-z]{0,6}sess…` reaches `phpsessid` and `jsessionid` without
 * reaching `assessment_id`'s neighbours the way a bare `sess` substring did.
 *
 * ⚠️ FOURTH-PASS FALSE NEGATIVE. `^…sess(?:ion)?s?(?:id)?$` could not reach
 * Drupal's session cookie, whose name is `SESS`/`SSESS` followed by an md5 of the
 * site identifier — `SSESS8c1b8f5e3d2a4b6c7d8e9f0a1b2c3d4e` classified FALSE, so
 * a Drupal site with a JS-readable session cookie was reported "not assessed".
 * Drupal is one of the largest CMS platforms in the world, so that was a miss
 * across a very large population. Added as its own ANCHORED pattern (sess/ssess
 * plus a hex run of digest length), never by widening a substring.
 */
const SESSION_TOKEN_PATTERNS = [
  /^[a-z]{0,6}sess(?:ion)?s?(?:id|key|token)?$/, // sess · session · sessionid · sessid · sessionkey · phpsessid · jsessionid
  /^s?sess[0-9a-f]{32,64}$/,             // Drupal: SESS<md5> · SSESS<md5>
  /^[a-z0-9]{0,6}sid$/,                  // sid · ssid · Google's __Secure-1PSID
  /^[a-z0-9]{0,8}token$/,                // token · csrftoken (Django) · authtoken · accesstoken
];

/**
 * Words that describe something ABOUT a credential, or a wholly different
 * artefact that merely borrows a credential noun. A name carrying one of these is
 * not itself a credential, so it must not be graded as one.
 *
 * ⚠️ FOURTH-PASS FALSE POSITIVE, re-opened through a narrower door. Whole-token
 * matching fixed `logged_out`/`created_at`, but `token`, `login` and `identity`
 * are weak nouns on their own, so `consent_token`, `cookie_consent_token`,
 * `token_expiry`, `last_login`, `login_hint`, `login_redirect` and
 * `identity_provider` all classified as session-shaped. A consent record, a
 * timestamp, an IdP name and a return URL are not session credentials, and
 * WARNing on them is audit item 12's class of finding all over again.
 *
 * ⚠️ Entries are added only where the word cannot appear in a real credential
 * name — the veto direction is a FALSE NEGATIVE on a live credential, which is
 * worse. `next` is deliberately absent: `next-auth.session-token` is real.
 */
const NON_CREDENTIAL_QUALIFIERS = new Set([
  "consent", "hint", "provider", "redirect",
  "expiry", "expires", "expiration", "timeout", "ttl",
  "last", "count", "prompt", "banner", "dismissed", "preference", "preferences",
]);

/**
 * A cookie name split into whole words.
 *
 * ⚠️ Case boundaries are separators too. `sessionKey` and `jwtAccessToken` are
 * ordinary camelCase cookie names and both classified FALSE while the split was
 * on punctuation alone, because the whole name became one unrecognised token.
 * Splitting `([a-z0-9])([A-Z])` reaches them AND puts the qualifier veto in play
 * for `consentToken`, which a widened substring rule would have missed. All-caps
 * names have no such boundary, so `PHPSESSID` and `SSESS<md5>` are untouched.
 */
function splitCookieName(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Adjacent token PAIRS. `logged` on its own cannot separate `logged_in` (a real
 * GitHub/WordPress auth cookie) from `logged_out` (a flag), so the pair is the
 * unit that carries the meaning.
 */
const SESSION_TOKEN_PAIRS: Array<[string, string]> = [
  ["logged", "in"],
  ["signed", "in"],
];

/**
 * Full names no token rule can reach, because the name is not composed of words.
 * `li_at` is LinkedIn's session cookie; a generic `_at` suffix rule is what made
 * every `created_at` cookie a finding, so known names go here one at a time.
 *
 * ⚠️ A name nothing here knows is a SKIP, so every miss is a false negative on a
 * real credential. Add observed names — never a broad suffix rule.
 */
const SESSION_COOKIE_NAMES = new Set(["li_at"]);

/**
 * Names that plausibly carry a session. HttpOnly is a defect only on these:
 * a consent, analytics or anonymous-id cookie has to be readable by the script
 * that owns it, so warning about it is warning about correct configuration.
 *
 * Verified against the observed names in both directions — `sessionid`,
 * `connect.sid`, `PHPSESSID`, `JSESSIONID`, `auth_token`, `jwt`, `remember_me`,
 * Laravel's `remember_web_<hash>`, `wordpress_logged_in_<hash>`, `li_at` and
 * `logged_in` match; `created_at`, `updated_at`, `expires_at`, `last_seen_at`,
 * `author`, `authorized_locale`, `logged_out`, `_ga`, `_gid`, `_v-consent`,
 * `_v-anonymous-id`, `cf_bm` and `_tracker` do not.
 *
 * Also verified: Drupal's `SESS<md5>`/`SSESS<md5>`, `sessionKey` and
 * `jwtAccessToken` match; `consent_token`, `cookie_consent_token`, `token_expiry`,
 * `last_login`, `login_hint`, `login_redirect` and `identity_provider` do not.
 */
export function looksLikeSessionCookie(name: string): boolean {
  const lowered = name.toLowerCase();
  // The curated exact names are explicit, so they outrank every rule below.
  if (SESSION_COOKIE_NAMES.has(lowered)) return true;
  const tokens = splitCookieName(name);
  // A credential noun qualified by a non-credential word describes something
  // about a credential, not the credential. Checked before the token rules so it
  // vetoes `token`/`login`/`identity` wherever they appear in the name.
  if (tokens.some((token) => NON_CREDENTIAL_QUALIFIERS.has(token))) return false;
  for (const token of tokens) {
    if (SESSION_NAME_TOKENS.has(token)) return true;
    if (SESSION_TOKEN_PATTERNS.some((pattern) => pattern.test(token))) return true;
  }
  return tokens.some((token, index) =>
    SESSION_TOKEN_PAIRS.some(([first, second]) => token === first && tokens[index + 1] === second));
}

/**
 * Parse a CSP into its directives. Per CSP §"parse a serialized policy", a
 * directive repeated in one policy is honoured on its FIRST occurrence only.
 */
export function parseCspDirectives(policy: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const segment of policy.split(";")) {
    const parts = segment.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) continue;
    const name = parts[0].toLowerCase();
    if (!directives.has(name)) directives.set(name, parts.slice(1));
  }
  return directives;
}

// CSP Level 3 fallback chains. `script-src-elem` governs <script> ELEMENTS;
// `script-src-attr` governs inline event-handler ATTRIBUTES (onclick=, onerror=).
// Both fall back to `script-src`, then `default-src`.
const SCRIPT_ELEMENT_FALLBACK = ["script-src-elem", "script-src", "default-src"] as const;
const SCRIPT_ATTRIBUTE_FALLBACK = ["script-src-attr", "script-src", "default-src"] as const;

export type InlineScriptLane = {
  /** The directive that governs this lane, or null when the policy names none. */
  directive: string | null;
  hasUnsafeInline: boolean;
  hasNonce: boolean;
  hasHash: boolean;
  /** True when arbitrary injected script in this lane cannot execute. */
  strict: boolean;
};

export type InlineScriptPolicy = InlineScriptLane & {
  /** The lane governing inline event-handler attributes, which can differ from the element lane. */
  attribute: InlineScriptLane;
};

function evaluateLane(directives: Map<string, string[]>, chain: readonly string[]): InlineScriptLane {
  for (const name of chain) {
    const values = directives.get(name);
    if (!values) continue;
    const lowered = values.map((value) => value.toLowerCase().replace(/^'|'$/g, ""));
    const hasUnsafeInline = lowered.includes("unsafe-inline");
    const hasNonce = lowered.some((value) => value.startsWith("nonce-"));
    const hasHash = lowered.some((value) => /^sha(256|384|512)-/.test(value));
    return {
      directive: name,
      hasUnsafeInline,
      hasNonce,
      hasHash,
      // No unsafe-inline at all ⇒ inline script is blocked outright, which is
      // stricter than a nonce, not weaker. The old code WARNed on exactly that.
      // A nonce or hash also blocks event-handler attributes, which can never
      // carry one — so the same rule reads correctly in both lanes.
      strict: hasNonce || hasHash || !hasUnsafeInline,
    };
  }
  return { directive: null, hasUnsafeInline: false, hasNonce: false, hasHash: false, strict: false };
}

/**
 * Decide whether a policy actually controls inline script.
 *
 * ⚠️ CSP Level 3: `'unsafe-inline'` is ignored only when a nonce or hash appears
 * in the SAME directive. A nonce on `style-src` does nothing for scripts — which
 * is why this parses per-directive instead of testing the whole header for the
 * substring `nonce-`. developer.mozilla.org (hash-pinned `script-src`, and
 * `unsafe-inline` only on `style-src`) was reported as unrestricted; linear.app
 * (`script-src 'unsafe-inline' 'self' blob:`, no nonce or hash anywhere) is a
 * genuine finding and must keep failing.
 *
 * ⚠️ And a strict `script-src-elem` is NOT on its own proof that inline script
 * cannot run: it governs `<script>` elements only. With
 * `script-src 'unsafe-inline'; script-src-elem 'self'` an injected
 * `<img onerror=…>` still executes, because event handlers resolve through
 * `script-src-attr` → `script-src`. `strict` therefore requires BOTH lanes.
 */
export function evaluateInlineScriptPolicy(policy: string): InlineScriptPolicy {
  const directives = parseCspDirectives(policy);
  const element = evaluateLane(directives, SCRIPT_ELEMENT_FALLBACK);
  const attribute = evaluateLane(directives, SCRIPT_ATTRIBUTE_FALLBACK);
  return { ...element, attribute, strict: element.strict && attribute.strict };
}

/**
 * Elements the HTML parser keeps in the head. Anything else — or character data —
 * means the body has started, which is where a `<meta>` CSP stops being honoured.
 * (HTML Standard, "the in head insertion mode".)
 */
const HEAD_PERMITTED_TAGS = new Set([
  "html", "head", "base", "basefont", "bgsound", "link", "meta", "noscript",
  "script", "style", "template", "title",
]);

/** The index just past the tag opening at `open`, ignoring any `>` inside a quoted attribute. */
function tagEnd(html: string, open: number): number {
  let quote = "";
  for (let i = open + 1; i < html.length; i += 1) {
    const char = html[i];
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ">") {
      return i + 1;
    }
  }
  return html.length;
}

/**
 * Blank the text that is not document content — comments, and the contents of
 * elements whose children are text or an inert fragment — so it cannot be read
 * as body text or mistaken for the start of the body.
 *
 * `template`/`noscript` are included because their contents are inert: markup
 * inside them is not in the document, so a `<div>` in a head `<template>` must
 * not end the head. This only moves the BOUNDARY — which `<meta>` tags are read
 * out of the head slice is still decided by stripInertRegions, unchanged.
 *
 * Replacements are the SAME LENGTH as what they replace, so every index still
 * refers to the original string and the caller can slice that instead.
 */
function blankNonContent(html: string): string {
  return html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, (match) => " ".repeat(match.length))
    .replace(/(<(title|script|style|textarea|template|noscript)\b[^>]*>)([\s\S]*?)(<\/\2\s*>|$)/gi,
      (_match, open: string, _tag: string, body: string, close: string) => open + " ".repeat(body.length) + close);
}

/**
 * The document head, which is the only place a `<meta http-equiv>` CSP is honoured.
 *
 * ⚠️ Unscoped, this read is a false PASS waiting to happen: a documentation page
 * that shows a meta-CSP example inside `<pre>` in the BODY would turn a site with
 * no CSP at all into "inline script is blocked outright". Browsers ignore a meta
 * CSP outside the head, so scoping is both the fix and the spec.
 *
 * ⚠️ And the boundary cannot be `</head>`-or-`<body>`-or-give-up: a document that
 * emits NEITHER tag (both are optional in HTML, and a fragment or a hand-written
 * page routinely omits them) fell back to scanning the WHOLE document, so
 * `<html><h1>docs</h1><meta http-equiv=…>` was read as a live policy. The implied
 * head is walked instead, and it always ends somewhere: at the first element the
 * parser cannot keep in head, or at the first non-whitespace character data. A
 * document with neither really is all head — `<html><meta http-equiv=…>` IS an
 * enforced policy in a browser — so that one is still read, correctly.
 */
function documentHead(html: string): string {
  const closing = /<\/head\s*>/i.exec(html);
  if (closing) return html.slice(0, closing.index);
  const scan = blankNonContent(html);
  let i = 0;
  while (i < scan.length) {
    if (scan[i] !== "<") {
      if (!/\s/.test(scan[i])) return html.slice(0, i); // character data starts the body
      i += 1;
      continue;
    }
    if (scan[i + 1] === "!" || scan[i + 1] === "?") { // doctype, CDATA, processing instruction
      i = tagEnd(scan, i);
      continue;
    }
    const name = /^<\/?([a-z][a-z0-9-]*)/i.exec(scan.slice(i, i + 32))?.[1]?.toLowerCase();
    if (!name) return html.slice(0, i); // a bare "<" is character data
    if (scan[i + 1] !== "/" && !HEAD_PERMITTED_TAGS.has(name)) return html.slice(0, i);
    i = tagEnd(scan, i);
  }
  return html;
}

/** Regions whose text is markup-inert (a sample, a comment, or script data), so a tag inside them is not a tag. */
function stripInertRegions(html: string): string {
  return html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/<(script|style|textarea|pre|code|samp|xmp|template)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, " ");
}

/**
 * A CSP delivered by `<meta http-equiv>`. It is genuinely enforced, so a policy
 * found here must not be reported as "no CSP" — but `frame-ancestors`,
 * `report-uri` and `sandbox` are ignored in meta delivery, so only the inline-script
 * verdict may read it. HTML-escaped prose (`&lt;meta …`) cannot match, because the
 * pattern requires a literal `<`.
 */
export function readMetaCsp(html: string): string {
  const scoped = stripInertRegions(documentHead(html));
  const tag = /<meta[^>]*http-equiv\s*=\s*(?:"content-security-policy"|'content-security-policy'|content-security-policy(?=[\s>]))[^>]*>/i.exec(scoped);
  if (!tag) return "";
  const content = /content\s*=\s*"([^"]*)"/i.exec(tag[0]) ?? /content\s*=\s*'([^']*)'/i.exec(tag[0]);
  return content?.[1]?.trim() ?? "";
}

/**
 * Schemes that can serve an ARBITRARY REMOTE PAGE, which is the only kind of
 * origin this check measures: "could an attacker's website frame you?"
 *
 * ⚠️ FOURTH-PASS FALSE POSITIVE. The bare-scheme rule below was unconditional
 * (`/^[a-z][a-z0-9+.-]*:$/`), so a policy that genuinely restricts web framing
 * while additionally admitting an app or extension context was WARNed with an
 * explanation that was untrue of it:
 *
 *   frame-ancestors 'self' chrome-extension:   → "permits every origin"
 *   frame-ancestors 'self' blob:               → same
 *   frame-ancestors 'self' data:               → same
 *
 * `blob:`, `data:` and `filesystem:` are derived contexts with no remote
 * publisher; `chrome-extension:`, `moz-extension:`, `capacitor:`, `tauri:` and
 * `file:` are locally-installed contexts the visitor's own machine already
 * trusts. None of them lets a WEBSITE frame the page.
 *
 * `pulse-scan.ts`'s `permitsEveryOrigin` was gated this way in the third pass;
 * this copy is the same rule and was missed. Keep the two sets in step.
 */

/**
 * A `frame-ancestors` source that permits every origin, so its presence is not
 * clickjacking protection: a bare wildcard host (`*`, `*:*`, `*:443`), a bare
 * remote-page scheme (`https:`), or a scheme with a wildcard host (`https://*`,
 * `//*`, `https://*:*`, `https://*:443`).
 *
 * ⚠️ `*:443` is every origin on that port, not a restriction — it PASSed here
 * (and still does in `pulse-scan.ts`, which is a cross-file follow-up) because
 * the wildcard-host rule required the `//`.
 */


/**
 * Whether a `frame-ancestors` source list actually restricts who may frame the page.
 * The list is a union, so ONE permit-all source makes the whole directive permissive
 * — `frame-ancestors 'self' *` restricts nothing. An empty list is not evidence of
 * protection either.
 */
export { restrictsFraming } from "./csp-sources";

export type ExposedKeyMatch = { kind: string; redacted: string };

// Extensions a build tool fingerprints. A `sk-`-prefixed hex run sitting in front
// of one of these is a content digest in a filename, not a credential.
const ASSET_EXTENSION = /^\.(?:svg|png|jpe?g|gif|webp|avif|ico|css|m?js|cjs|map|woff2?|ttf|otf|eot|json|xml|txt|pdf|wasm)(?![a-z0-9])/i;

/** The nearest URL/attribute delimiter before `index`, or null within the look-back window. */
function precedingDelimiter(html: string, index: number): string | null {
  for (let i = index - 1; i >= 0 && index - i <= 200; i -= 1) {
    if (/[/?=&#"'\s(),;:]/.test(html[i])) return html[i];
  }
  return null;
}

/**
 * Whether a digest-shaped match is a FILENAME FINGERPRINT rather than a key.
 *
 * gov.uk's P1 "rotate credentials immediately" was the letters `sk-` inside
 * `govuk-icon-mask-cdf42651…bb6.svg` plus that file's public SHA-256 digest.
 *
 * ⚠️ Being all-hex is NOT sufficient on its own to reject, and the first cut of
 * this guard got that wrong: DeepSeek and several other OpenAI-compatible issuers
 * mint keys as `sk-` + 32 lowercase hex, so rejecting every hex tail silently
 * DISCARDED a genuinely leaked key — a false negative in place of a false
 * positive. So the reject also requires the match to sit in an asset-path
 * position: immediately in front of a file extension, or as the fingerprint
 * suffix of a filename inside a URL PATH segment (never a query value, which is
 * where a leaked key legitimately shows up).
 */
export function isFilenameFingerprint(html: string, match: string, index: number): boolean {
  if (!/^[0-9a-f]+$/i.test(match.slice(3))) return false; // not digest-shaped at all
  const after = html.slice(index + match.length, index + match.length + 16);
  if (ASSET_EXTENSION.test(after)) return true;
  // `…/govuk-icon-mask-<hex>` with no extension: still a path segment whose stem
  // ends in a separator, i.e. `<name>-<digest>`. A query value (`?key=sk-…`) has
  // `=` or `&` as its nearest delimiter and is never rejected here.
  return precedingDelimiter(html, index) === "/" && /[-_.]$/.test(html.slice(Math.max(0, index - 1), index));
}

// Every prefix is anchored on its left. Without `(?<![A-Za-z0-9])` the `sk-`
// alternative matches mid-token — mask-/task-/disk-/desk-/risk-/kiosk-/flask-
// followed by a fingerprint hash all matched, and filename fingerprinting is the
// default in Vite/webpack/Rails.
const API_KEY_RULES: Array<{
  kind: string;
  pattern: RegExp;
  reject?: (html: string, match: string, index: number) => boolean;
}> = [
  { kind: "Google API key", pattern: /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35}/g },
  { kind: "AWS access key id", pattern: /(?<![A-Za-z0-9])AKIA[0-9A-Z]{16}/g },
  { kind: "GitHub personal access token", pattern: /(?<![A-Za-z0-9])ghp_[A-Za-z0-9]{36}/g },
  { kind: "OpenAI-style secret key", pattern: /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{32,}/g, reject: isFilenameFingerprint },
];

/** Credential-shaped strings in the page source, redacted so the report never republishes one. */
export function findExposedApiKeys(html: string): ExposedKeyMatch[] {
  const found: ExposedKeyMatch[] = [];
  for (const rule of API_KEY_RULES) {
    const pattern = new RegExp(rule.pattern.source, rule.pattern.flags);
    for (const match of html.matchAll(pattern)) {
      const secret = match[0];
      if (rule.reject?.(html, secret, match.index ?? 0)) continue;
      found.push({ kind: rule.kind, redacted: `${secret.slice(0, 6)}… (${secret.length} chars)` });
      break; // one instance per rule is enough to act on
    }
  }
  return found;
}

/** Group names declared by a `Reporting-Endpoints` response header (`name="url", other="url"`). */
export function reportingEndpointGroups(header: string): string[] {
  return header
    .split(",")
    .map((entry) => /^\s*([A-Za-z0-9_.-]+)\s*=/.exec(entry)?.[1] ?? "")
    .filter(Boolean);
}

/** The group NEL sends its reports to, per the `NEL` header's `report_to` member. */
export function nelReportGroup(header: string): string | null {
  return /"report_to"\s*:\s*"([^"]+)"/.exec(header)?.[1] ?? null;
}

/**
 * Whether a reporting endpoint exists that CSP could plausibly be using.
 *
 * ⚠️ `Report-To` is deliberately NOT accepted here. It is the generic Reporting
 * API v0 header, not a CSP header, and Cloudflare emits it together with `NEL`
 * on a very large share of its zones for Network Error Logging — so treating its
 * presence as "CSP reporting is configured" PASSes every Cloudflare-fronted site
 * that reports nothing about CSP at all. A `report-to` GROUP counts only when the
 * policy itself names it in a `report-to` directive, and that case is already
 * covered by reading the policy.
 *
 * `Reporting-Endpoints` (Reporting API v1) IS accepted, because a CSP `report-to`
 * cannot resolve without it — but not when its only group is the one the `NEL`
 * header claims, which is the same false PASS one header along.
 */
export function cspReportingEndpointPresent(reportingEndpoints: string, nelHeader: string): boolean {
  const groups = reportingEndpointGroups(reportingEndpoints);
  if (groups.length === 0) return false;
  const nelGroup = nelReportGroup(nelHeader);
  if (!nelGroup) return true;
  return groups.some((group) => group !== nelGroup);
}

/** Header names that advertise a rate limit, RFC 9331 draft naming plus the common X- variants. */
export function rateLimitHeaderNames(headers: Record<string, string>): string[] {
  return Object.keys(headers).filter((key) =>
    /^(ratelimit(-|$)|x-ratelimit-|x-rate-limit-|retry-after$)/.test(key.toLowerCase()));
}

/**
 * Cookies set by bot-management services (Cloudflare, Akamai Bot Manager,
 * HUMAN/PerimeterX, DataDome). Exact names only: `_pxhd_extra` or `my__cf_bm` is
 * somebody else's cookie, not evidence of a bot-protection layer.
 */
export function isBotManagementCookie(name: string): boolean {
  return /^(?:__cf_bm|cf_clearance|ak_bmsc|_abck|bm_sz|bm_sv|bm_mi|_px[23]?|_pxhd|_pxvid|pxcts|datadome)$/i.test(name);
}

// ─────────────────────────────────────────────────────────────────────────────
// 2026-10 audit fixes. Each helper below replaced a substring test that produced
// a confident finding from evidence that could not support it.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Hosting services where a CNAME left pointing at a deleted resource can be
 * re-claimed by anyone, and the page each one serves when nothing is claimed.
 *
 * ⚠️ A CNAME into one of these services is NOT a takeover risk by itself — it is
 * how every Heroku app, GitHub Pages site and S3 website is hosted. The old check
 * FAILed on the CNAME alone, so it told every healthy site on these platforms
 * that it was dangling, while the page it had just loaded from that very host
 * proved the resource was claimed. Only the service's own "nothing here" page,
 * or a CNAME target that does not exist (NXDOMAIN), shows the resource is gone.
 * Fingerprints from the can-i-take-over-xyz project.
 */
export const TAKEOVER_PROVIDERS: ReadonlyArray<{ name: string; host: RegExp; unclaimed: RegExp | null }> = [
  { name: "Heroku", host: /\.(?:herokuapp|herokudns|herokussl)\.com\.?$/i, unclaimed: /no such app|herokucdn\.com\/error-pages\/no-such-app/i },
  { name: "GitHub Pages", host: /\.github\.io\.?$/i, unclaimed: /There isn't a GitHub Pages site here/i },
  // Linear (§430): `s3(?:[.-][a-z0-9-]+)*` let a run of hyphens split exponentially many ways.
  // This matches the same names: after "s3", optionally a "." or "-" and dot-separated labels.
  { name: "Amazon S3", host: /(?:^|\.)s3(?:[.-][a-z0-9-]+(?:\.[a-z0-9-]+)*)?\.amazonaws\.com\.?$/i, unclaimed: /NoSuchBucket|The specified bucket does not exist/i },
  // Azure releases the name itself, so an unclaimed target is NXDOMAIN; the 404 page is the other shape.
  { name: "Microsoft Azure", host: /\.(?:azurewebsites\.net|cloudapp\.net|cloudapp\.azure\.com|trafficmanager\.net|blob\.core\.windows\.net|azureedge\.net)\.?$/i, unclaimed: /404 Web Site not found/i },
  { name: "Ghost", host: /\.ghost\.io\.?$/i, unclaimed: /Failed to resolve DNS path for this host|The thing you were looking for is no longer here, or never was/i },
  { name: "Surge", host: /\.surge\.sh\.?$/i, unclaimed: /project not found/i },
  { name: "Bitbucket", host: /\.bitbucket\.io\.?$/i, unclaimed: /Repository not found/i },
  { name: "Cargo", host: /\.cargo\.site\.?$|cargocollective\.com\.?$/i, unclaimed: /If you're moving your domain away from Cargo you must make this configuration through your registrar's DNS control panel/i },
  { name: "Pantheon", host: /\.pantheonsite\.io\.?$/i, unclaimed: /The gods are wise, but do not know of the site which you seek/i },
  { name: "Shopify", host: /\.myshopify\.com\.?$/i, unclaimed: /Sorry, this shop is currently unavailable/i },
];

export type TakeoverInput = {
  hostname: string;
  cnameTargets: string[];
  /** What this scan fetched from the host itself. */
  page: { ok: boolean; status: number; html: string };
  /** true = the CNAME target answered NXDOMAIN; false = it resolved; null = not looked up, or the lookup failed. */
  targetNxdomain: boolean | null;
};

export function assessSubdomainTakeover(input: TakeoverInput): Pick<PulseScanCheckInput, "status" | "detail" | "evidence" | "confidence"> {
  const target = input.cnameTargets
    .map((record) => record.trim().replace(/\.$/, ""))
    .map((record) => ({ record, provider: TAKEOVER_PROVIDERS.find((p) => p.host.test(record)) }))
    .find((entry) => entry.provider);
  if (!target?.provider) {
    return { status: "PASS", detail: input.cnameTargets.length
      ? `${input.hostname} is a CNAME to ${input.cnameTargets[0].replace(/\.$/, "")}, which is not a service where a released name can be re-claimed by someone else.`
      : `${input.hostname} has no CNAME record, so there is nothing to leave dangling.` };
  }
  const { record, provider } = target;
  if (input.targetNxdomain === true) {
    return { status: "FAIL", evidence: record, detail: `${input.hostname} is a CNAME to ${record}, and that name does not exist (NXDOMAIN). The ${provider.name} resource has been deleted while the DNS record still points at it, so anyone who creates a resource with that name serves content on ${input.hostname}. Remove the CNAME, or re-create the resource.` };
  }
  if (provider.unclaimed?.test(input.page.html)) {
    return { status: "FAIL", evidence: record, detail: `${input.hostname} is a CNAME to ${record}, and ${provider.name} answered with its "nothing is hosted here" page. The resource has been deleted while the DNS record still points at it, so anyone who claims that name on ${provider.name} serves content on ${input.hostname}. Remove the CNAME, or re-claim the resource.` };
  }
  if (input.page.ok && input.page.status < 400) {
    return { status: "PASS", evidence: record, detail: `${input.hostname} is a CNAME to ${record} on ${provider.name}, and that service served this site to the scan (HTTP ${input.page.status}), so the resource is claimed. A dangling CNAME there would serve ${provider.name}'s "nothing here" page instead.` };
  }
  return { status: "INCONCLUSIVE", confidence: "LOW", evidence: record, detail: `${input.hostname} is a CNAME to ${record} on ${provider.name}, and the page answered HTTP ${input.page.status || "nothing"} without ${provider.name}'s "nothing is hosted here" page. Pulse could not establish whether the resource is still claimed. Confirm it exists in your ${provider.name} account.` };
}

/** Words that mark a credential-shaped string as an example, not a live value. */
const PLACEHOLDER_SECRET = /x{5,}|X{5,}|\*{3,}|0{10,}|1234567890|abcdefgh|example|placeholder|your[_-]?|dummy|redacted|changeme|sample|fake|\.\.\.|<[^>]*>|\$\{|\{\{/i;

export type PageSecretMatch = { kind: string; redacted: string };

/** base64url → string, or null. */
function decodeBase64Url(segment: string): string | null {
  try {
    return Buffer.from(segment.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  } catch {
    return null;
  }
}

/**
 * Server-side credentials in a page's source, by their real formats.
 *
 * ⚠️ The check this feeds used to match `password="…"` / `secret="…"` anywhere,
 * which fired on form placeholders, UI copy and JS config labels — and said
 * "rotate" about each. Every rule here is a format an issuer actually mints,
 * and a value that reads like an example is skipped.
 *
 * Deliberately NOT here: keys that are public by design (Stripe `pk_`, Supabase
 * anon JWTs, Firebase/Google browser keys) and the formats `no_api_keys_in_html`
 * already reports (Google, AWS key id, `ghp_`, `sk-`), so one leak is one finding.
 */
const PAGE_SECRET_RULES: Array<{ kind: string; pattern: RegExp; accept?: (match: RegExpMatchArray) => boolean }> = [
  { kind: "Stripe live secret key", pattern: /(?<![A-Za-z0-9_])(?:sk|rk)_live_[0-9A-Za-z]{24,}/g },
  { kind: "Slack token", pattern: /(?<![A-Za-z0-9])xox[abposr]-[0-9]{6,}-[0-9A-Za-z-]{10,}/g },
  { kind: "GitHub token", pattern: /(?<![A-Za-z0-9_])(?:github_pat_[A-Za-z0-9_]{60,}|gh[ousr]_[A-Za-z0-9]{36})(?![A-Za-z0-9])/g },
  { kind: "SendGrid API key", pattern: /(?<![A-Za-z0-9])SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g },
  { kind: "Private key", pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----(?:\s|\\n|\\r)*[A-Za-z0-9+/=]{64}/g },
  { kind: "AWS secret access key", pattern: /aws_?secret_?access_?key["']?\s*[:=]\s*["']([A-Za-z0-9/+=]{40})["']/gi },
  {
    kind: "Database URL with password",
    pattern: /(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?):\/\/([^:/\s"'@]+):([^@\s"'/]+)@([^\s"'/:?]+)/gi,
    accept: (m) => !/^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|host|hostname|db|database|server|example\.\w+)$/i.test(m[3])
      && !/^(?:pass(?:word)?|secret|pwd|root|admin|test|postgres|mysql|user)$/i.test(m[2]),
  },
  {
    // Supabase's anon key is public by design; the service_role key bypasses row-level security.
    kind: "Supabase service_role key",
    pattern: /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{20,}/g,
    accept: (m) => /"role"\s*:\s*"service_role"/.test(decodeBase64Url(m[1]) ?? ""),
  },
];

export function findPageSecrets(html: string): PageSecretMatch[] {
  const found: PageSecretMatch[] = [];
  for (const rule of PAGE_SECRET_RULES) {
    for (const match of html.matchAll(new RegExp(rule.pattern.source, rule.pattern.flags))) {
      const value = match[0];
      if (PLACEHOLDER_SECRET.test(value)) continue;
      if (rule.accept && !rule.accept(match)) continue;
      found.push({ kind: rule.kind, redacted: `${value.slice(0, 8)}… (${value.length} chars)` });
      break; // one instance per kind is enough to act on
    }
  }
  return found;
}

/**
 * Database error text that only a database driver produces.
 *
 * ⚠️ Not the bare function names `pg_query` / `mysql_fetch`, which appear in any
 * page that talks about PHP, and not a bare `ORA-12345`, which is a product code
 * as often as an Oracle error. Each of these is the shape the driver prints.
 */
const SQL_ERROR_SIGNATURES: Array<[string, RegExp]> = [
  ["MySQL", /You have an error in your SQL syntax/i],
  ["PHP database warning", /Warning(?:<\/b>)?:\s*(?:mysql|mysqli|pg|sqlite|oci|mssql|sqlsrv|db2)_[a-z_]+\(\)/i],
  ["PostgreSQL", /PG::(?:SyntaxError|UndefinedTable|UndefinedColumn|InvalidTextRepresentation)|unterminated quoted string at or near|syntax error at or near "|psycopg2\.(?:errors\.\w+|ProgrammingError)/],
  ["PDO", /SQLSTATE\[[0-9A-Z]{5}\]/],
  ["Oracle", /\bORA-\d{5}:\s/],
  ["SQL Server", /Unclosed quotation mark after the character string|Microsoft OLE DB Provider for (?:SQL Server|ODBC)|\[Microsoft\]\[ODBC SQL Server Driver\]/i],
  ["SQLite", /sqlite3\.OperationalError|SQLite3?::(?:SQLException|query)|SQLITE_ERROR/],
  ["JDBC", /com\.mysql\.jdbc\.exceptions|org\.postgresql\.util\.PSQLException/],
];

/** The database engine whose error text appears in the page, or null. Sample code (`<code>`, `<samp>`, scripts, comments) is not read. */
export function detectSqlErrorSignature(html: string): { engine: string; excerpt: string } | null {
  const visible = html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/<(script|style|textarea|code|samp|xmp|template)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, " ");
  for (const [engine, pattern] of SQL_ERROR_SIGNATURES) {
    const match = pattern.exec(visible);
    if (match) return { engine, excerpt: visible.slice(match.index, match.index + 120).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() };
  }
  return null;
}

/** A library version referenced by the page, parsed exactly. */
export type LibraryVersion = { library: "jQuery" | "AngularJS"; version: string; vulnerable: boolean; advisory: string };

const versionLess = (a: number[], b: number[]) => {
  for (let i = 0; i < 3; i += 1) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  return false;
};

/**
 * jQuery and AngularJS versions named in script URLs (`jquery-1.4.2.min.js`,
 * `/jquery/1.4.2/`, `jquery@1.4.2`, `jquery.min.js?ver=1.4.2`) and library
 * banners (`jQuery v1.4.2`, `AngularJS v1.2.0`).
 *
 * ⚠️ The old Angular test was `/angular\.js.*1\.[0-3]\./`, whose `.*` spanned the
 * whole document — any page that mentioned angular.js and, anywhere later, any
 * `1.0.` (a version query string, a date, a price) was flagged. The version must
 * now be attached to the library name.
 */
export function findLibraryVersions(html: string): LibraryVersion[] {
  const found: LibraryVersion[] = [];
  const seen = new Set<string>();
  const add = (library: LibraryVersion["library"], parts: string[], floor: number[], advisory: string) => {
    const nums = parts.map((p) => parseInt(p, 10));
    const version = nums.join(".");
    if (seen.has(`${library}@${version}`)) return;
    seen.add(`${library}@${version}`);
    found.push({ library, version, vulnerable: versionLess(nums, floor), advisory });
  };
  for (const m of html.matchAll(/(?<![A-Za-z0-9_-])jquery(?:[-.]min)?(?:\.js)?(?:[-@/]|\?ver=|\s+v)(\d{1,2})\.(\d{1,2})\.(\d{1,2})(?![\d])/gi)) {
    add("jQuery", [m[1], m[2], m[3]], [1, 9, 0], "jQuery before 1.9.0 has known cross-site-scripting flaws in selector handling (CVE-2011-4969, CVE-2012-6708)");
  }
  for (const m of html.matchAll(/(?<![A-Za-z0-9_-])angular(?:js)?(?:[-.]min)?(?:\.js)?(?:[-@/]|\?ver=|\s+v)(\d{1,2})\.(\d{1,2})\.(\d{1,2})(?![\d])/gi)) {
    if (m[1] !== "1") continue; // Angular 2+ is a different framework; this check is about AngularJS 1.x
    add("AngularJS", [m[1], m[2], m[3]], [1, 4, 0], "AngularJS before 1.4.0 has known expression-sandbox escapes that turn template injection into script execution");
  }
  return found;
}

export type DnssecZoneResult =
  | { ok: true; signed: boolean; zone: string }
  | { ok: false; name: string; reason: string };

/**
 * Query `name` for `type` and report whether the answer holds a record of that
 * type OWNED BY `name`. ⚠️ The owner is compared, not just the type, because a
 * query for a name that is a CNAME is chased to the TARGET: www.example.com CNAME'd
 * to the signed example.com returns example.com's SOA (it would read as an unsigned
 * apex of its own), and a www CNAME'd to someone else's signed apex returns THEIR DS
 * (it would read as signed while its own zone is not). An entry with no owner name
 * is kept for DS and not for SOA — Cloudflare always sends one, so neither case is
 * expected, and the leniency matches resolveDnsRecord.
 */
async function hasOwnedRecord(name: string, type: "DS" | "SOA", keepUnnamed: boolean): Promise<{ ok: true; found: boolean } | { ok: false; reason: string }> {
  try {
    const res = await fetchWithTimeout(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`,
      { headers: { Accept: "application/dns-json" } },
    );
    if (!res.ok) return { ok: false, reason: `DNS resolver returned HTTP ${res.status}` };
    const json = await res.json() as { Status?: number; Answer?: { name?: string; type?: number }[] };
    const typeCode = type === "DS" ? 43 : 6;
    // NOERROR (0) and NXDOMAIN (3) are answers; anything else is a failed lookup.
    if (typeof json.Status === "number" && json.Status !== 0 && json.Status !== 3) {
      return { ok: false, reason: `DNS resolver returned rcode ${json.Status} for the ${type} lookup` };
    }
    const want = name.toLowerCase().replace(/\.$/, "");
    const found = (json.Answer ?? []).some((a) => a.type === typeCode
      && (a.name === undefined ? keepUnnamed : a.name.toLowerCase().replace(/\.$/, "") === want));
    return { ok: true, found };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "DNS lookup failed" };
  }
}

const DNSSEC_WALK_CAP = 8;

/**
 * Find the zone that serves `hostname` and whether it is signed.
 *
 * A DS record exists only at a zone cut, so www.example.com has none even though
 * example.com is signed. Walk up one label at a time and stop at the first DS
 * (signed), or at the first name that is itself a zone apex with no DS (that zone
 * serves the host, and it is unsigned). ⚠️ Jumping straight to the registrable
 * domain is wrong: registrableDomain("www.hmrc.gov.uk") is "gov.uk", which is
 * signed, while hmrc.gov.uk is a separately delegated UNSIGNED zone. The
 * registrable domain (the last candidate) is a zone apex by definition, and with no
 * known suffix only the hostname itself can be asked — both keep the previous
 * behaviour of reading an empty DS answer there as unsigned. Any failed lookup is
 * reported as a failure, never as an answer.
 */
export async function resolveDnssecZone(hostname: string): Promise<DnssecZoneResult> {
  const full = [hostname, ...organizationalDomainCandidates(hostname).filter((name) => name !== hostname)];
  // Bound the walk at the WRONG end and the terminal zone is lost, and an empty DS at
  // an intermediate label would then be read as "unsigned". Keep the last candidate.
  const walk = full.length > DNSSEC_WALK_CAP ? [...full.slice(0, DNSSEC_WALK_CAP - 1), full[full.length - 1]] : full;
  for (let index = 0; index < walk.length; index += 1) {
    const name = walk[index];
    const ds = await hasOwnedRecord(name, "DS", true);
    if (!ds.ok) return { ok: false, name, reason: ds.reason };
    if (ds.found) return { ok: true, signed: true, zone: name };
    if (index === walk.length - 1) return { ok: true, signed: false, zone: name };
    const soa = await hasOwnedRecord(name, "SOA", false);
    if (!soa.ok) return { ok: false, name, reason: soa.reason };
    if (soa.found) return { ok: true, signed: false, zone: name };
  }
  return { ok: true, signed: false, zone: hostname };
}

/**
 * Whether this response is an API response rather than a document. `X-RateLimit-*`
 * is an API convention and `Retry-After` is a 429/503 header, so their absence on
 * a cached `text/html` page is not a finding — it is the wrong response class.
 */
export function isApiResponseClass(contentType: string): boolean {
  const value = contentType.toLowerCase();
  if (!value || value.includes("html")) return false;
  return /json|xml|graphql|grpc|protobuf/.test(value);
}

/**
 * Spring Boot Actuator's root answers with a HAL-style index of its own endpoints:
 * `{"_links":{"self":{"href":".../actuator"},"health":{...}}}`. A homepage, or any
 * other JSON, does not carry that shape.
 */
export function looksLikeActuator(body: string): boolean {
  const head = body.trimStart();
  if (!head.startsWith("{")) return false;
  return /"_links"\s*:\s*\{/.test(head)
    && /"(self|health|info|env|metrics|beans|heapdump)"\s*:\s*\{\s*"href"\s*:\s*"[^"]*actuator/i.test(head);
}

/**
 * Prometheus text exposition format: `# HELP name ...` / `# TYPE name counter|gauge|...`
 * lines followed by samples. HTML is never that, whatever words it contains.
 */
export function looksLikePrometheusMetrics(body: string): boolean {
  if (/<html|<!doctype|<body/i.test(body.slice(0, 2000))) return false;
  return /^# TYPE [a-zA-Z_:][a-zA-Z0-9_:]* (counter|gauge|histogram|summary|untyped)\s*$/m.test(body)
    || (/^# HELP [a-zA-Z_:][a-zA-Z0-9_:]* /m.test(body) && /^[a-zA-Z_:][a-zA-Z0-9_:]*(\{[^}]*\})? -?[0-9.eE+-]+(\s+\d+)?\s*$/m.test(body));
}

/** Which GraphQL response envelope a body is, if any: `{"data":…}` or `{"errors":[…]}`. */
export function graphqlEnvelope(body: string): "data" | "errors" | null {
  let parsed: unknown;
  try { parsed = JSON.parse(body); } catch { return null; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  if (obj.data && typeof obj.data === "object") return "data";
  if (Array.isArray(obj.errors) && obj.errors.length > 0
    && obj.errors.every((e) => !!e && typeof e === "object" && typeof (e as Record<string, unknown>).message === "string")) return "errors";
  return null;
}

export async function runSecurityExtended(ctx: ExtendedCheckContext): Promise<PulseScanCheckInput[]> {
  const { pageResult, httpsUrl, hostname, htmlLower } = ctx;
  // Exposed files and debug endpoints live at the root, whatever page was scanned: probing
  // under a deep page missed a leaked .env on the origin.
  const origin = siteOrigin(httpsUrl);
  const h = pageResult.headers;

  if (platformIs(ctx.platform, "IOS_APP", "ANDROID_APP", "CROSS_PLATFORM_MOBILE")) {
    return skip(CATEGORIES.SECURITY, CHECKS, "Not applicable — native mobile apps are not web servers.");
  }

  const checks: PulseScanCheckInput[] = [];

  // COOP
  const hasCoop = !!h["cross-origin-opener-policy"];
  checks.push({ category: CATEGORIES.SECURITY, checkKey: "cross_origin_opener_policy", label: "Cross-Origin-Opener-Policy (COOP)", status: hasCoop ? "PASS" : "WARN", detail: hasCoop ? `COOP header present: ${h["cross-origin-opener-policy"]}` : "No COOP header — a window this document opens, or that opens it, keeps a cross-origin reference to it, and cross-origin isolation stays off (so Spectre-class side channels are not mitigated). Set Cross-Origin-Opener-Policy: same-origin, or same-origin-allow-popups if you open OAuth popups." });

  // CORP
  const hasCorp = !!h["cross-origin-resource-policy"];
  checks.push({ category: CATEGORIES.SECURITY, checkKey: "cross_origin_resource_policy", label: "Cross-Origin-Resource-Policy (CORP)", status: hasCorp ? "PASS" : "WARN", detail: hasCorp ? `CORP header: ${h["cross-origin-resource-policy"]}` : "No CORP header — resources can be embedded by any origin. Set to same-site or same-origin to prevent cross-origin information leakage." });

  // COEP
  const hasCoep = !!h["cross-origin-embedder-policy"];
  checks.push({ category: CATEGORIES.SECURITY, checkKey: "cross_origin_embedder_policy", label: "Cross-Origin-Embedder-Policy (COEP)", status: hasCoep ? "PASS" : "NOT_APPLICABLE", detail: hasCoep ? `COEP header: ${h["cross-origin-embedder-policy"]}` : "Optional. This header is only needed by pages that use SharedArrayBuffer, and it can stop embedded videos, maps and adverts from loading." });

  // ── CSP context, shared by the three checks that are entailed by csp_header ──
  // Reporting is conventionally attached to a REPORT-ONLY policy, and since
  // Chrome 96 `report-to` needs a companion `reporting-endpoints` response header
  // to resolve its group name at all. Reading only the enforced header made a
  // working pipeline (vercel.com) invisible.
  const csp = h["content-security-policy"] ?? "";
  const cspReportOnly = h["content-security-policy-report-only"] ?? "";
  const metaCsp = readMetaCsp(pageResult.html);
  const reportingEndpoints = h["reporting-endpoints"] ?? "";
  const reportToHeader = h["report-to"] ?? "";
  const nelHeader = h["nel"] ?? "";

  // CSP report directive. When there is no policy at all this is not a second
  // finding — you cannot have a report-uri in a policy that does not exist, so it
  // defers to csp_header rather than counting the same fact twice.
  const reportDirectiveIn = (policy: string) => /report-uri|report-to/i.test(policy);
  const policyReports = reportDirectiveIn(csp) || reportDirectiveIn(cspReportOnly);
  // See cspReportingEndpointPresent: a bare `Report-To` response header is NOT
  // evidence of CSP reporting (Cloudflare sets it for NEL, zone-wide).
  const endpointHeaderPresent = cspReportingEndpointPresent(reportingEndpoints, nelHeader);
  if (policyReports || (endpointHeaderPresent && (csp || cspReportOnly))) {
    const where = reportDirectiveIn(cspReportOnly) && !reportDirectiveIn(csp)
      ? "the report-only policy"
      : "the enforced policy";
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "csp_report_directive",
      label: "CSP report-uri / report-to configured",
      status: "PASS",
      confidence: policyReports ? undefined : "MEDIUM",
      confidenceReason: policyReports ? undefined : "A Reporting-Endpoints header was read, but no report-to/report-uri was visible in the policy on this response.",
      detail: policyReports
        ? `CSP report endpoint configured in ${where}${endpointHeaderPresent ? ", with a matching Reporting-Endpoints response header" : ""} — policy violations are captured.`
        : "A Reporting-Endpoints response header declares a reporting group, so a violation-reporting pipeline is configured. Pulse did not see report-to or report-uri inside the policy on this response — some hosts send these headers on a sample of requests only.",
      evidence: policyReports ? (reportingEndpoints || reportToHeader || undefined) : (reportingEndpoints || undefined),
    });
  } else if (!csp && !cspReportOnly) {
    checks.push(notAssessed("csp_report_directive", "CSP report-uri / report-to configured",
      "Not assessed — this response sent no Content-Security-Policy (enforced or report-only), so there is no policy that could carry a report-uri/report-to. See the Content-Security-Policy finding; this is the same fact, not a second one."));
  } else {
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "csp_report_directive",
      label: "CSP report-uri / report-to configured",
      status: "WARN",
      confidence: "MEDIUM",
      confidenceReason: "Derived from the absence of a directive and of a Reporting-Endpoints header on a single response; some hosts sample these headers.",
      detail: `No CSP reporting configured on this response — the policy carries no report-uri/report-to and there is no Reporting-Endpoints group for it to resolve against, so policy violations and injection attempts are not reported anywhere.${reportToHeader || nelHeader ? " This response does carry a `Report-To`/`NEL` header, but that is the Network Error Logging pipeline (Cloudflare sets it zone-wide) — it collects nothing about CSP unless the policy itself names its group." : " Note `report-to` also needs a `Reporting-Endpoints` header to resolve its group name."}`,
    });
  }

  // Rate limiting headers. `X-RateLimit-*` is an API convention and `Retry-After`
  // is a 429/503 header, so asking a cached text/html document for them can only
  // ever produce a finding. The probed equivalent — api_rate_limit_headers in
  // api-behaviour.ts — owns this against a real API request.
  const rateLimitHeaders = rateLimitHeaderNames(h);
  const hasRateLimit = rateLimitHeaders.length > 0;
  if (hasRateLimit) {
    checks.push({ category: CATEGORIES.SECURITY, checkKey: "rate_limiting_headers", label: "Rate-limiting headers present", status: "PASS", detail: `Rate-limiting headers returned on this response (${rateLimitHeaders.slice(0, 4).join(", ")}) — clients can pace themselves before being throttled.`, evidence: rateLimitHeaders.slice(0, 4).join(", ") });
  } else if (!isApiResponseClass(h["content-type"] ?? "")) {
    checks.push(notAssessed("rate_limiting_headers", "Rate-limiting headers present",
      `Not assessed — this response is a document (${h["content-type"] || "no content-type"}), not an API response, and rate-limit headers are an API convention. Whether your API advertises a limit is graded by the API rate-limit check, which asks a real API endpoint.`));
  } else {
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "rate_limiting_headers",
      label: "Rate-limiting headers present",
      status: "WARN",
      confidence: "MEDIUM",
      confidenceReason: "Derived from the absence of a header on one response; a header alone is not proof of a limit either way.",
      detail: "No rate-limit headers (`RateLimit-*`, `X-RateLimit-*`, `Retry-After`) on this API response, so a client has no way to pace itself and discovers your limit by hitting it. Their absence is also consistent with there being no limit at all.",
    });
  }

  // CAA DNS record. Both this and DNSSEC below conclude from an EMPTY answer, so
  // a failed lookup must not reach them — it would report a record the domain may
  // well have as missing.
  // RFC 8659 §3: a CA uses the first NON-EMPTY CAA RRset found climbing from the
  // name toward the root, so www.flipkart.com (no CAA of its own) is restricted by
  // flipkart.com's record. Stop at the first answer, or at the first failed lookup
  // so a failure still reaches the INCONCLUSIVE branch below.
  let caa = await resolveDnsRecord(hostname, "CAA");
  let caaOwner = hostname;
  for (const parent of organizationalDomainCandidates(hostname)) {
    if (!caa.ok || caa.records.length > 0) break;
    caaOwner = parent;
    caa = await resolveDnsRecord(parent, "CAA");
  }
  if (!caa.ok) {
    checks.push(probeInconclusive(CATEGORIES.SECURITY, "caa_dns_record", "CAA DNS record (cert authority restriction)",
      `The CAA lookup for ${hostname} did not complete (${caa.reason}).`));
  } else {
    const hasCaa = caa.records.length > 0;
    checks.push({ category: CATEGORIES.SECURITY, checkKey: "caa_dns_record", label: "CAA DNS record (cert authority restriction)", status: hasCaa ? "PASS" : "WARN", detail: hasCaa ? `CAA record found${caaOwner === hostname ? "" : ` on ${caaOwner}, which CAs apply to ${hostname}`} — only authorised CAs can issue certificates for this domain.` : "No CAA record — any certificate authority can issue SSL certificates for your domain. Add a CAA record to restrict issuance to your CA." });
  }

  // DNSSEC — asked of the zone that actually serves the host (see resolveDnssecZone).
  const dnssec = await resolveDnssecZone(hostname);
  if (!dnssec.ok) {
    checks.push(probeInconclusive(CATEGORIES.SECURITY, "dnssec_enabled", "DNSSEC enabled on domain",
      `The DNSSEC lookup for ${dnssec.name} did not complete (${dnssec.reason}).`));
  } else {
    const zoneNote = dnssec.zone === hostname ? "" : ` (on ${dnssec.zone}, the zone serving ${hostname})`;
    checks.push({ category: CATEGORIES.SECURITY, checkKey: "dnssec_enabled", label: "DNSSEC enabled on domain", status: dnssec.signed ? "PASS" : "NOT_APPLICABLE", detail: dnssec.signed ? `DNSSEC DS record found${zoneNote} — DNS responses are cryptographically signed.` : `Optional — not having it is not a defect. ${hostname}'s zone${zoneNote} is not DNSSEC-signed, which is true of most of the web's largest sites. Signing lets validating resolvers detect forged answers; it is worth considering if your DNS provider supports it with automatic key rollover.` });
  }

  // Certificate expiry, read from the certificate itself. It used to be guessed from the
  // HSTS max-age, which has nothing to do with when a certificate expires.
  const [certificate, tlsHealth] = await Promise.all([readCertificate(hostname), runTlsHealth(hostname)]);
  checks.push(certificateExpiryCheck(hostname, certificate), ...tlsHealth);

  // ── Exposed-file / endpoint probes ───────────────────────────────────────────
  // A 200 is not an exposure. Hosts soft-route unknown paths to their homepage
  // (vercel.com answers /actuator with its 2.6 MB HTML homepage while a random path
  // 404s, so catchAll200 is false). So:
  //   • Direct files (.env.prod, .DS_Store, composer.json, package.json) are
  //     content-verified by verifyFileExposure().
  //   • Endpoints (/swagger-ui, /actuator, /metrics, /graphql) are read and only
  //     called exposed when the body IS the tool: Actuator's HAL links, Swagger
  //     UI's markup, Prometheus exposition text, a GraphQL envelope or IDE.
  //   • A probe that failed outright (status 0) is inconclusive, never a pass.
  const isJsonBody = (body: string, ct: string) =>
    ct.includes("json") || /^\s*[[{]/.test(body);
  const [dsStoreExposed, composerExposed, packageJsonExposed, swaggerProbe, actuatorProbe, prometheusProbe, graphqlProbe, envProdExposed, envDockerExposed] = await Promise.all([
    verifyFileExposure(`${origin}/.DS_Store`),
    verifyFileExposure(`${origin}/composer.json`, isJsonBody),
    verifyFileExposure(`${origin}/package.json`, isJsonBody),
    fetchSnippet(`${origin}/swagger-ui`),
    fetchSnippet(`${origin}/actuator`),
    fetchSnippet(`${origin}/metrics`),
    fetchSnippet(`${origin}/graphql`),
    verifyFileExposure(`${origin}/.env.prod`),
    verifyFileExposure(`${origin}/.env.docker`),
  ]);

  // Exposure is decided by the body, so it holds on a catch-all host too.
  const swaggerExposed   = swaggerProbe.status === 200 && looksLikeOpenApi(swaggerProbe.body);
  const actuatorExposed  = actuatorProbe.status === 200 && looksLikeActuator(actuatorProbe.body);
  const metricsExposed   = prometheusProbe.status === 200 && looksLikePrometheusMetrics(prometheusProbe.body);
  let graphqlPresent     = graphqlProbe.status > 0 && looksLikeGraphqlEndpoint(graphqlProbe);
  const notThe = (probe: PathProbe, what: string) =>
    probe.status === 200
      ? ` The path answered 200, but with something that is not ${what} (often the homepage served for any path), so it is not exposed.`
      : "";

  checks.push({ category: CATEGORIES.SECURITY, checkKey: "no_exposed_ds_store", label: ".DS_Store not publicly accessible", status: dsStoreExposed ? "FAIL" : "PASS", detail: dsStoreExposed ? "CRITICAL: .DS_Store file accessible — exposes directory structure and filenames to attackers." : ".DS_Store not accessible." });
  checks.push({ category: CATEGORIES.SECURITY, checkKey: "no_exposed_composer_json", label: "composer.json not at web root", status: composerExposed ? "WARN" : "PASS", detail: composerExposed ? "composer.json accessible at web root — exposes PHP dependency list and potential vulnerable package versions." : "composer.json not accessible at web root." });
  checks.push({ category: CATEGORIES.SECURITY, checkKey: "no_exposed_package_json_root", label: "package.json not served at root", status: packageJsonExposed ? "WARN" : "PASS", detail: packageJsonExposed ? "package.json accessible — exposes dependency list, scripts, and potentially internal tooling details." : "package.json not served at web root." });
  if (swaggerProbe.status === 0) {
    checks.push(probeInconclusive(CATEGORIES.SECURITY, "no_exposed_swagger_open", "Swagger UI not open in production", "The request to /swagger-ui did not complete, so whether Swagger UI is public could not be established."));
  } else {
    checks.push({ category: CATEGORIES.SECURITY, checkKey: "no_exposed_swagger_open", label: "Swagger UI not open in production", status: swaggerExposed ? "WARN" : "PASS", detail: swaggerExposed ? "Swagger UI is publicly accessible at /swagger-ui — ensure API documentation requires authentication in production." : "Swagger UI not found at /swagger-ui." + notThe(swaggerProbe, "Swagger UI") });
  }
  if (actuatorProbe.status === 0) {
    checks.push(probeInconclusive(CATEGORIES.SECURITY, "no_exposed_actuator", "/actuator endpoints not public", "The request to /actuator did not complete, so whether Spring Boot Actuator is public could not be established."));
  } else {
    checks.push({ category: CATEGORIES.SECURITY, checkKey: "no_exposed_actuator", label: "/actuator endpoints not public", status: actuatorExposed ? "FAIL" : "PASS", detail: actuatorExposed ? "CRITICAL: Spring Boot Actuator endpoint publicly accessible at /actuator (it answered with its own endpoint index) — exposes heap dumps, env vars, and internal metrics." : "/actuator not publicly accessible." + notThe(actuatorProbe, "an Actuator endpoint index") });
  }
  if (prometheusProbe.status === 0) {
    checks.push(probeInconclusive(CATEGORIES.SECURITY, "no_exposed_prometheus_metrics", "/metrics endpoint not public", "The request to /metrics did not complete, so whether a metrics endpoint is public could not be established."));
  } else {
    checks.push({ category: CATEGORIES.SECURITY, checkKey: "no_exposed_prometheus_metrics", label: "/metrics endpoint not public", status: metricsExposed ? "WARN" : "PASS", detail: metricsExposed ? "/metrics serves Prometheus exposition data publicly — may expose internal infrastructure details and business metrics." : "/metrics endpoint not publicly accessible." + notThe(prometheusProbe, "Prometheus metrics") });
  }

  // GraphQL introspection. The probe failing is NOT evidence that introspection is
  // off — that inversion previously turned any timeout into a clean PASS. A GET with
  // no query does not always identify a GraphQL server, so the POST below also counts
  // as presence when it comes back in a GraphQL data/errors envelope.
  let gqlIntrospectionOn = false;
  let gqlProbeError: string | null = null;
  if (graphqlProbe.status === 0) {
    gqlProbeError = "the request to /graphql did not complete";
  } else if (graphqlPresent || graphqlProbe.status === 200 || graphqlProbe.status === 400 || graphqlProbe.status === 405) {
    try {
      const gqlRes = await fetchWithTimeout(`${origin}/graphql`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: "{ __schema { types { name } } }" }),
        signal: AbortSignal.timeout(5000),
      });
      const body = (await gqlRes.text()).slice(0, 65_536);
      const envelope = graphqlEnvelope(body);
      if (envelope) graphqlPresent = true;
      gqlIntrospectionOn = envelope === "data" && /"__schema"\s*:\s*\{/.test(body);
    } catch (error) {
      // Only an HTML page at /graphql (the site's own page, served for any path)
      // settles "no endpoint" without the POST. Anything else is unestablished.
      const htmlPage = /html/i.test(graphqlProbe.contentType) || /^\s*(<!doctype html|<html)/i.test(graphqlProbe.body);
      if (graphqlPresent || !htmlPage) gqlProbeError = error instanceof Error ? error.message : "introspection query failed";
    }
  }
  if (gqlProbeError) {
    checks.push(probeInconclusive(CATEGORIES.SECURITY, "no_graphql_introspection_prod", "GraphQL introspection disabled in prod",
      graphqlPresent
        ? `A GraphQL endpoint responded at /graphql but the introspection query did not complete (${gqlProbeError}). Re-run the scan, or send the introspection query by hand.`
        : `Whether a GraphQL endpoint exists at /graphql could not be established (${gqlProbeError}).`));
  } else {
    checks.push({ category: CATEGORIES.SECURITY, checkKey: "no_graphql_introspection_prod", label: "GraphQL introspection disabled in prod", status: gqlIntrospectionOn ? "WARN" : "PASS", detail: gqlIntrospectionOn ? "GraphQL introspection is enabled at /graphql — attackers can enumerate your entire API schema. Disable introspection in production." : graphqlPresent ? "A GraphQL endpoint answered at /graphql, and the introspection query did not return a schema." : "No GraphQL endpoint answered at /graphql (nothing came back in GraphQL's own format)." });
  }

  // Source maps. A build often leaves the reference behind while the file itself is private
  // (otto.de), so the map is opened before anything is said about it.
  const mapRefs = [...new Set([...pageResult.html.matchAll(/sourceMappingURL=([^\s"'*<]+)|["']([^"'\s]+\.js\.map)["']/gi)].map((m) => m[1] ?? m[2]))];
  const mapBase = { category: CATEGORIES.SECURITY, checkKey: "no_exposed_source_maps", label: "Source maps not served with page" };
  const inlineMap = mapRefs.some((ref) => ref.startsWith("data:"));
  const mapUrls = mapRefs.filter((ref) => !ref.startsWith("data:")).flatMap((ref) => {
    try { return [new URL(ref, pageResult.finalUrl || origin).toString()]; } catch { return []; }
  });
  // One reference can be stale and the next one live, so a few are opened, not only the first.
  const mapsOpened = await Promise.all((inlineMap ? [] : mapUrls.slice(0, 4)).map(async (url) => ({ url, file: await fetchSnippet(url) })));
  // The start of a map is enough: `sourcesContent` alone can run past what is read, before `sources`.
  const looksLikeMap = (body: string) => /"(?:mappings|sources|sourcesContent|sections)"\s*:/.test(body) || /^\s*(?:\)\]\}'[^\n]*\n)?\s*\{\s*"version"\s*:\s*3\b/.test(body);
  const mapServed = mapsOpened.find(({ file }) => file.status === 200 && looksLikeMap(file.body));
  const mapUnread = mapsOpened.find(({ file }) => file.status === 0 || file.status === 429 || file.status >= 500);
  const mapsSkipped = mapUrls.length - mapsOpened.length;
  checks.push(inlineMap || mapServed
    ? { ...mapBase, status: "WARN", detail: "A source map linked from the page can be downloaded, so anyone can read the original source code, comments included.", evidence: mapServed?.url ?? "Inline source map" }
    : mapUnread
      ? { ...mapBase, status: "INCONCLUSIVE", detail: `The page refers to a source map (${mapUnread.url}), but Pulse could not open it to see whether it is public.` }
      : { ...mapBase, status: "PASS", detail: mapUrls.length === 0 ? "No source map references detected in page HTML."
          : mapUrls.length === 1 ? "The page refers to a source map, but the file is not public."
          : `The page refers to ${mapUrls.length} source maps. ${mapsSkipped > 0 ? `Pulse opened ${mapsOpened.length} of them and none is public.` : "None of them is public."}` });

  // API keys in HTML. This verdict tells an owner to rotate a credential, so it
  // must not fire on a filename fingerprint — see findExposedApiKeys.
  // Real secret formats only (secret-formats.ts). Keys that are public by design (a Google
  // browser key, Stripe pk_live, Supabase anon) are named but never a failure: Firebase
  // web apps carry an AIza key by design, and failing every one of them is why this
  // check was switched off.
  // Two matchers, on purpose: `findExposedApiKeys` is hardened for page source (filename
  // fingerprints, hex-alphabet `sk-` keys that `findSecrets` would discard as not random);
  // `findSecrets` adds the vendor formats it does not know (Stripe sk_live_, Slack, PEM…).
  // A Google AIza key is public by design in both.
  const pageKeys = findExposedApiKeys(pageResult.html).map((k) => ({ ...k, publicByDesign: k.kind === "Google API key" }));
  // Same vendor once: the page matcher's kinds lead with the vendor ("OpenAI-style", "GitHub").
  const vendor = (kind: string) => kind.toLowerCase().split(/[\s-]/)[0];
  const pageVendors = new Set(pageKeys.map((k) => vendor(k.kind)));
  const htmlKeyMatches = [...pageKeys, ...findSecrets(pageResult.html).filter((k) => !pageVendors.has(vendor(k.kind)))];
  const exposedKeys = htmlKeyMatches.filter((k) => !k.publicByDesign);
  const publicKeys = htmlKeyMatches.filter((k) => k.publicByDesign);
  checks.push({
    category: CATEGORIES.SECURITY,
    checkKey: "no_api_keys_in_html",
    label: "No API key patterns in HTML source",
    status: exposedKeys.length > 0 ? "FAIL" : "PASS",
    detail: exposedKeys.length > 0
      ? `A secret key is in the page source: ${exposedKeys.map((key) => `${key.kind} ${key.redacted}`).join("; ")}. Anyone who views the source can read it. Confirm it against the redacted value, then rotate it and move it server-side.`
      : `No secret key formats in the page source.${publicKeys.length ? ` Public-by-design keys seen (${publicKeys.map((k) => k.kind).join(", ")}) are meant to be in the browser; make sure they are restricted to your domain or app.` : ""}`,
    evidence: exposedKeys.length > 0 ? exposedKeys.map((key) => `${key.kind}: ${key.redacted}`).join("; ") : undefined,
  });

  // CSRF tokens
  const hasPostForm = /<form\b[^>]*\bmethod=["']?post/i.test(pageResult.html);
  const hasCsrf = /name=["'](?:csrfmiddlewaretoken|_token|__RequestVerificationToken|_csrf_token)["']|name=["']_csrf["']|name=["']csrf_token["']|name=["']authenticity_token["']|csrf-token/i.test(pageResult.html);
  checks.push({ category: CATEGORIES.SECURITY, checkKey: "csrf_protection_signals", label: "CSRF token protection detected", status: hasCsrf ? "PASS" : hasPostForm ? "WARN" : "NOT_APPLICABLE", detail: !hasCsrf && !hasPostForm ? "This page has no form that posts to the server, so there is nothing for a token to protect here." : hasCsrf ? "CSRF token detected in page HTML — form submissions are protected against cross-site request forgery." : "No CSRF token detected — ensure state-changing requests use CSRF protection (synchroniser tokens or SameSite cookies)." });

  // Bot protection
  // Bot-management services identify themselves in the cookies they SET, not in the
  // HTML: cal.com sets Cloudflare's `__cf_bm` on its homepage and was reported as
  // having no bot protection.
  const botCookie = parseSetCookieHeader(h["set-cookie"] ?? "").find((cookie) => isBotManagementCookie(cookie.name));
  const hasCfBot = !!h["cf-mitigated"] || !!botCookie || htmlLower.includes("__cf_bm") || htmlLower.includes("cf-turnstile");
  const hasRecaptcha = htmlLower.includes("recaptcha") || htmlLower.includes("hcaptcha");
  const hasBotProtection = hasCfBot || hasRecaptcha;
  checks.push({ category: CATEGORIES.SECURITY, checkKey: "bot_protection_present", label: "Bot protection (Cloudflare / reCAPTCHA)", // ⚠️ Absence is not a finding: bot protection is a choice, a static or marketing
  // page has nothing to protect, and a service fronting only the login or signup
  // form leaves no trace on the homepage. Same outcome as OPTIONAL_ABSENCE.
  status: hasBotProtection ? "PASS" : "NOT_APPLICABLE", detail: hasBotProtection ? (botCookie ? `Bot-management cookie \`${botCookie.name}\` set on this response — a bot-protection service sits in front of the site.` : "Bot protection signals detected (Cloudflare / reCAPTCHA / hCaptcha).") : "Optional — not having it is not a defect. No bot-protection signal on this page; if the product has public sign-up, login or contact forms, a challenge such as Cloudflare Turnstile or hCaptcha on those forms reduces automated abuse." });

  // SQL error exposure
  // A driver's own error text, not the bare words `pg_query` / `mysql_fetch`. And
  // an error page leaks internals; it does not by itself confirm injection.
  const sqlError = detectSqlErrorSignature(pageResult.html);
  checks.push({ category: CATEGORIES.SECURITY, checkKey: "sql_error_exposure", label: "No SQL errors exposed in responses", status: sqlError ? "FAIL" : "PASS", detail: sqlError ? `${sqlError.engine} database error text is in this page's response. A raw database error tells an attacker the engine, and often the query and table names, and usually means errors reach the user unhandled. Catch the error server-side and show a generic message; then check the query that failed is parameterised.` : "No database error text in this page's response.", evidence: sqlError?.excerpt });

  // Brute force protection
  const hasBruteForce = htmlLower.includes("account locked") || htmlLower.includes("too many attempts") || htmlLower.includes("temporarily disabled") || hasRateLimit;
  checks.push({ category: CATEGORIES.SECURITY, checkKey: "brute_force_protection", label: "Brute force / rate limit on auth", status: hasBruteForce ? "PASS" : "INCONCLUSIVE", detail: hasBruteForce ? "Account lockout or rate limiting signals detected on authentication." : "Not established. A limit on sign-in attempts only shows after repeated failures, and Pulse does not try to sign in." });

  // ── Cookie flags, evaluated per cookie ──────────────────────────────────────
  // The previous version tested /httponly/i against the JOINED header, which is
  // wrong in both directions: one HttpOnly cookie among ten passed the whole set
  // (the damaging direction — a genuinely exposed session cookie reported clean),
  // and three consent/analytics cookies that MUST be JS-readable were reported as
  // session cookies exposed to XSS theft.
  const setCookie = h["set-cookie"] ?? "";
  const cookies = parseSetCookieHeader(setCookie);
  const names = (list: ParsedCookie[]) => list.map((cookie) => `\`${cookie.name}\``).join(", ");

  const sessionCookies = cookies.filter((cookie) => looksLikeSessionCookie(cookie.name));
  // `cal_signed_in=0` is a flag for the page's own script. A yes or no is not a credential.
  // Each cookie by its own value: a response often clears `session=` and then sets the real one.
  const holdsFlag = (cookie: ParsedCookie) => /^(?:0|1|true|false|yes|no)?$/i.test(cookie.value);
  const exposedSessionCookies = sessionCookies.filter((cookie) => !cookie.httpOnly && !holdsFlag(cookie));
  const flagCookies = sessionCookies.filter((cookie) => !cookie.httpOnly && holdsFlag(cookie));
  const httpOnlyCookies = sessionCookies.filter((cookie) => cookie.httpOnly);
  if (cookies.length === 0) {
    checks.push(notAssessed("session_cookie_httponly", "HttpOnly flag on session cookies",
      "Not assessed — this response set no cookies, so there is no cookie to check the HttpOnly flag on."));
  } else if (sessionCookies.length === 0) {
    checks.push(notAssessed("session_cookie_httponly", "HttpOnly flag on session cookies",
      `Not assessed — this response set ${cookies.length} cookie(s) (${names(cookies)}) and none is named like a session cookie. A consent, analytics or anonymous-id cookie has to be readable by the script that owns it, so HttpOnly is not expected on it.`));
  } else {
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "session_cookie_httponly",
      label: "HttpOnly flag on session cookies",
      status: exposedSessionCookies.length > 0 ? "WARN" : "PASS",
      detail: exposedSessionCookies.length > 0
        ? `Session-shaped cookie(s) set without HttpOnly: ${names(exposedSessionCookies)} — readable by any injected script, so an XSS becomes a session hijack. (Checked each cookie separately: ${names(sessionCookies)}.)`
        : [
            httpOnlyCookies.length === 0 ? "" : flagCookies.length === 0
              ? `HttpOnly set on every session-shaped cookie on this response (${names(httpOnlyCookies)}), so JavaScript cannot read them.`
              : `HttpOnly set on ${names(httpOnlyCookies)}, so JavaScript cannot read ${httpOnlyCookies.length === 1 ? "it" : "them"}.`,
            flagCookies.length > 0 ? `${names(flagCookies)} ${flagCookies.length === 1 ? "is" : "are"} readable by scripts, but ${flagCookies.length === 1 ? "holds" : "hold"} only an empty value or a yes or no here, not a credential.` : "",
          ].filter(Boolean).join(" "),
      evidence: names(sessionCookies),
    });
  }

  // SameSite applies to every cookie, not only session cookies — a cross-site
  // request carries all of them — so this one is not name-filtered.
  const noSameSite = cookies.filter((cookie) => cookie.sameSite === null);
  if (cookies.length === 0) {
    checks.push(notAssessed("session_cookie_samesite", "SameSite attribute on cookies",
      "Not assessed — this response set no cookies, so there are no cookie attributes to check."));
  } else {
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "session_cookie_samesite",
      label: "SameSite attribute on cookies",
      status: noSameSite.length > 0 ? "WARN" : "PASS",
      detail: noSameSite.length > 0
        ? `Cookie(s) set without a SameSite attribute: ${names(noSameSite)} — set SameSite=Lax or Strict explicitly. Chromium now defaults an unmarked cookie to Lax, but that default is not universal and is not something to rely on. (Checked each of the ${cookies.length} cookie(s) separately.)`
        : `Every cookie on this response carries a SameSite attribute (${names(cookies)}) — CSRF via cross-site navigation is mitigated.`,
      evidence: names(cookies),
    });
  }

  // CSP frame-ancestors. Header-only on purpose: frame-ancestors is ignored when a
  // policy is delivered by <meta http-equiv>, so a meta policy cannot satisfy it.
  // §430: a header sent twice arrives as "policy-a, policy-b"; each enforced policy is
  // read on its own, and a frame-ancestors restriction in any of them applies.
  const frameAncestorSources = effectiveFrameAncestors(csp);
  const hasCspFrameAncestors = !!frameAncestorSources;
  const hasXfo = !!h["x-frame-options"];
  if (hasCspFrameAncestors) {
    const allowed = frameAncestorSources.join(" ");
    const restricting = restrictsFraming(frameAncestorSources);
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "csp_frame_ancestors",
      label: "frame-ancestors in CSP policy",
      // ⚠️ Presence is not protection. `frame-ancestors *` (or a bare scheme, or
      // `https://*`) permits every origin, so the directive is present and framing
      // is unrestricted. PASSing it also contradicted clickjackingVerdict in
      // pulse-scan.ts, which WARNs on the same response.
      status: restricting ? "PASS" : "WARN",
      detail: restricting
        ? `CSP frame-ancestors directive present${allowed ? ` (${allowed})` : ""} — clickjacking protection via CSP, which supersedes X-Frame-Options.`
        : `CSP sets frame-ancestors${allowed ? ` \`${allowed}\`, which permits every origin` : " with no source list, which browsers reject as a parse error"} — so it does not restrict who may frame this page and is not clickjacking protection. Name the origins that may embed you, or use 'none'/'self'.${hasXfo ? " X-Frame-Options is set on this response, but frame-ancestors supersedes it where both are honoured." : ""}`,
      evidence: allowed || undefined,
    });
  } else if (!csp) {
    checks.push(notAssessed("csp_frame_ancestors", "frame-ancestors in CSP policy",
      `Not assessed — this response sent no Content-Security-Policy header, so there is no policy that could carry frame-ancestors. See the Content-Security-Policy finding; this is the same fact, not a second one.${hasXfo ? " X-Frame-Options is set on this response and is still honoured by browsers, so framing is restricted." : " Framing is graded separately by the X-Frame-Options check."}`));
  } else if (/^\s*(?:deny|sameorigin)\s*$/i.test(h["x-frame-options"] ?? "")) {
    // X-Frame-Options DENY/SAMEORIGIN is honoured by every current browser when the
    // CSP has no frame-ancestors, so framing IS restricted. WARNing on
    // developer.mozilla.org (DENY) and theguardian.com (SAMEORIGIN) counted a
    // working control as a gap. Same not-a-finding shape as the no-CSP branch above.
    checks.push(notAssessed("csp_frame_ancestors", "frame-ancestors in CSP policy",
      `Not a finding — the CSP sets no frame-ancestors directive, but X-Frame-Options: ${(h["x-frame-options"] ?? "").trim()} on this response restricts framing in every current browser. frame-ancestors is the modern, per-origin form if you ever need to allow named embedders.`));
  } else {
    checks.push({ category: CATEGORIES.SECURITY, checkKey: "csp_frame_ancestors", label: "frame-ancestors in CSP policy", status: "WARN", detail: `CSP present but it sets no frame-ancestors directive${hasXfo ? ", so framing rests on X-Frame-Options alone" : ", and no X-Frame-Options header was sent either — nothing restricts who may frame this page"}. Add frame-ancestors: it is the modern, per-origin form of clickjacking protection.` });
  }

  // .env variants
  checks.push({ category: CATEGORIES.SECURITY, checkKey: "no_exposed_env_variants", label: ".env.prod / .env.docker not accessible", status: (envProdExposed || envDockerExposed) ? "FAIL" : "PASS", detail: (envProdExposed || envDockerExposed) ? "CRITICAL: .env.prod or .env.docker accessible — environment secrets are exposed." : ".env variant files not publicly accessible." });

  // Secrets / keys in HTML (broader check)
  // Key name kept for compatibility (checkKeys are public ids, CLAUDE.md §8); this
  // scans the PAGE Pulse fetched, not a GitHub repository, and says so.
  const pageSecrets = findPageSecrets(pageResult.html);
  checks.push({ category: CATEGORIES.SECURITY, checkKey: "secret_scanning_github", label: "No secrets / keys in page HTML", status: pageSecrets.length > 0 ? "FAIL" : "PASS", detail: pageSecrets.length > 0 ? `Server-side credential in the source of this page (the HTML and inline scripts Pulse fetched): ${pageSecrets.map((s) => `${s.kind} ${s.redacted}`).join("; ")}. Anyone who views source can read it. Confirm it against the redacted value, rotate it, and move it to server-side configuration.` : "No server-side credential formats (Stripe live secret, Slack, GitHub, SendGrid, private key, AWS secret, database URL with password, Supabase service_role) in the source of this page. This reads the served page only, not a repository.", evidence: pageSecrets.length > 0 ? pageSecrets.map((s) => `${s.kind}: ${s.redacted}`).join("; ") : undefined });

  // CORS credentials
  const corsOrigin = h["access-control-allow-origin"] ?? "";
  const corsCredentials = h["access-control-allow-credentials"] ?? "";
  const badCors = corsOrigin === "*" && corsCredentials.toLowerCase() === "true";
  checks.push({ category: CATEGORIES.SECURITY, checkKey: "cors_credentials_restricted", label: "CORS credentials not open to all origins", // Browsers refuse this pair (Fetch standard, "CORS protocol and credentials"), so nothing
  // leaks: cross-origin requests with cookies just fail. It is broken, not open.
  status: badCors ? "WARN" : "PASS", detail: badCors ? "The page allows every origin (*) and also asks for credentials. Browsers refuse that combination, so cross-origin requests with cookies fail. Name the origins you trust instead." : "CORS credentials configuration appears safe." });

  // Vulnerable library versions (basic jQuery check from existing + old Angular)
  const libraries = findLibraryVersions(pageResult.html);
  const vulnerableLibs = libraries.filter((lib) => lib.vulnerable);
  checks.push({ category: CATEGORIES.SECURITY, checkKey: "dependency_audit_clean", label: "No obvious vulnerable library versions", status: vulnerableLibs.length > 0 ? "WARN" : "PASS", detail: vulnerableLibs.length > 0 ? `This page loads ${vulnerableLibs.map((lib) => `${lib.library} ${lib.version}`).join(" and ")}. ${vulnerableLibs.map((lib) => lib.advisory).join("; ")}. Upgrade to a current release.` : `No jQuery older than 1.9 or AngularJS older than 1.4 is referenced in this page's source${libraries.length ? ` (found ${libraries.map((lib) => `${lib.library} ${lib.version}`).join(", ")})` : ""}. This covers only those two libraries as named in the page; a full dependency audit needs the source repository.`, evidence: libraries.length ? libraries.map((lib) => `${lib.library} ${lib.version}`).join(", ") : undefined });

  // Subdomain takeover (CNAME to common unclaimed services). The PASS here rests on
  // an EMPTY answer, so a failed lookup must not reach it — see resolveDnsRecord.
  const cname = await resolveDnsRecord(hostname, "CNAME");
  if (!cname.ok) {
    checks.push(probeInconclusive(CATEGORIES.SECURITY, "subdomain_takeover_risk", "No dangling CNAME / subdomain takeover risk",
      `The CNAME lookup for ${hostname} did not complete (${cname.reason}), so dangling-CNAME risk could not be assessed.`));
  } else {
    // Only a CNAME into a re-claimable service costs a second lookup: does its target exist?
    const providerTarget = cname.records.map((r) => r.trim().replace(/\.$/, "")).find((r) => TAKEOVER_PROVIDERS.some((p) => p.host.test(r)));
    let targetNxdomain: boolean | null = null;
    if (providerTarget) {
      const targetLookup = await resolveDnsRecord(providerTarget, "A");
      targetNxdomain = targetLookup.ok ? targetLookup.status === 3 : null;
    }
    const takeover = assessSubdomainTakeover({ hostname, cnameTargets: cname.records, page: pageResult, targetNxdomain });
    checks.push({ category: CATEGORIES.SECURITY, checkKey: "subdomain_takeover_risk", label: "No dangling CNAME / subdomain takeover risk", ...takeover });
  }

  // ── Inline-script control (nonce / hash / no unsafe-inline) ─────────────────
  // Parsed per directive. The old whole-header substring test could not tell
  // script-src from style-src, said "uses unsafe-inline" about policies that
  // contain none, and did not recognise CSP Level 3 hashes as strict CSP.
  const enforcedPolicy = csp || metaCsp;
  if (!enforcedPolicy) {
    checks.push(notAssessed("content_security_policy_nonce", "CSP uses nonces (not unsafe-inline)",
      `Not assessed — this response sent no enforced Content-Security-Policy, so there is no policy that could carry a nonce or a hash. See the Content-Security-Policy finding; this is the same fact, not a second one.${cspReportOnly ? " A report-only policy is present, which observes violations but enforces nothing." : ""}`));
  } else {
    const inline = evaluateInlineScriptPolicy(enforcedPolicy);
    const source = csp ? "the Content-Security-Policy header" : "a <meta http-equiv> Content-Security-Policy";
    let detail: string;
    if (!inline.directive) {
      detail = `CSP present in ${source} but it sets no script-src, script-src-elem or default-src, so the policy does not restrict script execution at all.`;
    } else if (!inline.attribute.strict && inline.directive !== inline.attribute.directive) {
      // The element lane is strict but the ATTRIBUTE lane is not. `script-src-elem`
      // governs <script> elements only; an injected `<img onerror=…>` resolves
      // through script-src-attr → script-src, where 'unsafe-inline' still permits
      // it. Claiming "inline script is blocked outright" here would be false.
      const attrGoverns = inline.attribute.directive === "script-src-attr"
        ? "inline EVENT HANDLERS are governed by `script-src-attr`, which allows 'unsafe-inline' with no nonce or hash"
        : `inline EVENT HANDLERS are governed by \`script-src-attr\`, which this policy does not set — so they fall back to \`${inline.attribute.directive}\`, which allows 'unsafe-inline' with no nonce or hash`;
      detail = `\`${inline.directive}\` restricts inline \`<script>\` elements, but ${attrGoverns}. An injected \`onerror=\`/\`onclick=\` attribute therefore still executes, so CSP does not block inline script outright. Set \`script-src-attr 'none'\` (or remove 'unsafe-inline' from \`${inline.attribute.directive}\`).`;
    } else if (inline.hasNonce || inline.hasHash) {
      const mechanism = inline.hasNonce && inline.hasHash ? "a nonce and hashes" : inline.hasNonce ? "a nonce" : "hashes (sha256/384/512)";
      detail = `\`${inline.directive}\` pins inline scripts with ${mechanism}, so injected inline script cannot execute.${inline.hasUnsafeInline ? " The directive also lists 'unsafe-inline', which supporting browsers ignore in the presence of a nonce or hash — that is the standard backwards-compatible form, not a weakness." : ""}`;
    } else if (!inline.hasUnsafeInline) {
      detail = `\`${inline.directive}\` does not allow 'unsafe-inline', so inline script is blocked outright — stricter than a nonce, and nothing to change.`;
    } else {
      detail = `\`${inline.directive}\` allows 'unsafe-inline' with no nonce and no hash in that same directive, so any injected inline script executes and CSP gives no XSS protection for scripts. CSP Level 3 only lets a nonce or hash neutralise 'unsafe-inline' within the same directive — a nonce on style-src does not cover scripts. Add a per-response nonce (or hashes) to \`${inline.directive}\`.`;
    }
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "content_security_policy_nonce",
      label: "CSP uses nonces (not unsafe-inline)",
      status: inline.strict ? "PASS" : "WARN",
      detail,
      evidence: inline.directive ? `${inline.directive}: ${parseCspDirectives(enforcedPolicy).get(inline.directive)?.slice(0, 8).join(" ") ?? ""}` : undefined,
    });
  }

  return checks;
}
