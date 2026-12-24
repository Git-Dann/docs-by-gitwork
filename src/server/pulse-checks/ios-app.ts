// ─────────────────────────────────────────────────────────────────────────────
// iOS APP CHECK FAMILY — production readiness for a NATIVE iOS repo.
//
// Every check here corresponds to a defect found by hand in a real client app
// (Fellas iOS, 39k LOC, live on the App Store) that Pulse's generic repo checks
// could not see. The generic family reported two findings — no README, no
// .gitignore — and missed a shipping build that logs plaintext passwords.
//
// ── EVIDENCE MODEL (important) ──────────────────────────────────────────────
// We cannot fetch every file: a 376-file app would blow the REST budget. So:
//
//   • Config files (Info.plist, entitlements, project.pbxproj, lockfiles) are
//     ALWAYS fetched — they're few, small, and carry most store-readiness signal.
//     Findings from them are definitive.
//   • Swift sources are SAMPLED (relevance-ranked, capped in native-repo.ts).
//     That makes two very different kinds of finding:
//       – PRESENCE ("we found `try!`", "we found a password write") is sound on a
//         sample: we saw it, it's there.
//       – ABSENCE ("no dynamic type anywhere") is NOT sound on a partial sample.
//         Those findings declare `confidence: "LOW"` when coverage is thin, which
//         score-breakdown.ts excludes from scoring and the UI shows as
//         "Inconclusive" — so a thin sample can never invent a failure.
//
// This module is PURE — it takes a RepoSnapshot and returns checks. All I/O is in
// native-repo.ts, which is what makes the whole family unit-testable.
// ─────────────────────────────────────────────────────────────────────────────

import { CATEGORIES } from "./categories";
import type { PulseScanCheckInput } from "@/types/pulse";
import { isVendoredPath, stripCStyleComments, type RepoSnapshot } from "./native-mobile";
import { loadsRemoteImages, movesLargeFiles, NO_LARGE_TRANSFERS, NO_REMOTE_IMAGES } from "./heavy-use";

/**
 * Below this fraction of Swift files read, absence-based findings drop to LOW
 * confidence (and so out of the score). 0.30 rather than a majority because the
 * sample is RELEVANCE-RANKED, not random: native-repo.ts reads every
 * networking/auth/storage file plus the largest view files, which is where a
 * codebase-wide idiom appears if it is used at all. A random 30% would not
 * support an absence claim; this ordering does.
 */
const SOUND_ABSENCE_COVERAGE = 0.3;

const INCONCLUSIVE_NOTE =
  " (Based on a partial source sample, so this result is inconclusive and is not counted toward the score.)";

/** Swift shares C-style comments — see stripCStyleComments for why this matters. */
export const stripSwiftComments = stripCStyleComments;

interface IosContext {
  snapshot: RepoSnapshot;
  /** Sampled Swift source with comments stripped — use for all CODE patterns. */
  swift: string;
  /** Sampled Swift source verbatim — only for signals that live IN comments (TODOs). */
  swiftRaw: string;
  /**
   * Sampled Swift that actually SHIPS: comments stripped AND test targets excluded.
   *
   * ⚠️ Use this for any finding phrased as "…in a release binary" or "in shipped
   * code". `swift` and `swiftRaw` include `FoundryTests/`, so a claim about what
   * ships could be evidenced by a file that does not — which is how
   * `ios_dev_leftovers` reported `http://localhost:3000` from an XCTest case as
   * a leftover in the shipped app.
   */
  shipped: string;
  /**
   * The same shipped source, still keyed by PATH.
   *
   * ⚠️ Concatenating source throws away the filename, and for some findings the
   * filename IS the context: `LoopbackCatcher.swift` holds an OAuth loopback URL
   * whose surrounding lines never say "oauth" or "redirect" — the file is named
   * for it. Any rule whose meaning depends on where the code lives must read
   * this rather than the blob.
   */
  shippedByPath: Map<string, string>;
  /** All Info.plist contents concatenated (app + any extensions). */
  plist: string;
  /** All .entitlements contents concatenated. */
  entitlements: string;
  /** GoogleService-Info.plist, if committed — kept out of `plist` so it can't satisfy Info.plist checks. */
  googleServicePlist: string;
  /** project.pbxproj contents (build settings, targets, SPM pins). */
  pbxproj: string;
  swiftTotal: number;
  swiftRead: number;
  /** swiftRead / swiftTotal — drives absence-finding confidence. */
  coverage: number;
}

function buildContext(snapshot: RepoSnapshot): IosContext {
  const isSwift = (p: string) => /\.swift$/i.test(p) && !isVendoredPath(p);
  const swiftTotal = snapshot.paths.filter(isSwift).length;
  const readSwift: string[] = [];
  const readShipped: string[] = [];
  const shippedByPath = new Map<string, string>();
  // Same test-file shape `ios_test_targets` already uses further down, so the two
  // agree on what a test is.
  const isTest = (p: string) => /Tests?\/.*\.swift$|.*Tests?\.swift$/i.test(p);
  let plist = "";
  let entitlements = "";
  let pbxproj = "";
  let googleServicePlist = "";

  for (const [path, text] of snapshot.files) {
    if (isSwift(path)) {
      readSwift.push(text);
      if (!isTest(path)) {
        readShipped.push(text);
        shippedByPath.set(path, stripSwiftComments(text));
      }
    }
    // GoogleService-Info.plist first: it must NOT land in `plist`, or its keys could
    // satisfy an Info.plist check it has nothing to do with.
    else if (/(^|\/)GoogleService-Info\.plist$/i.test(path)) googleServicePlist += `\n${text}`;
    else if (/(^|\/)Info\.plist$/i.test(path)) plist += `\n${text}`;
    else if (/\.entitlements$/i.test(path)) entitlements += `\n${text}`;
    else if (/project\.pbxproj$/i.test(path)) pbxproj += `\n${text}`;
  }

  const swiftRaw = readSwift.join("\n");
  return {
    snapshot,
    swift: stripSwiftComments(swiftRaw),
    swiftRaw,
    shipped: stripSwiftComments(readShipped.join("\n")),
    shippedByPath,
    plist,
    entitlements,
    googleServicePlist,
    pbxproj,
    swiftTotal,
    swiftRead: readSwift.length,
    coverage: swiftTotal === 0 ? 0 : readSwift.length / swiftTotal,
  };
}

function countMatches(haystack: string, re: RegExp): number {
  const m = haystack.match(new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`));
  return m ? m.length : 0;
}

/**
 * Build an absence-based finding. When source coverage is thin the verdict is kept
 * but marked LOW confidence + explained, so it informs without scoring.
 */
function absence(
  ctx: IosContext,
  check: PulseScanCheckInput,
): PulseScanCheckInput {
  if (check.status === "PASS" || ctx.coverage >= SOUND_ABSENCE_COVERAGE) return check;
  return {
    ...check,
    detail: `${check.detail ?? ""}${INCONCLUSIVE_NOTE}`,
    confidence: "LOW",
    confidenceReason: `Read ${ctx.swiftRead} of ${ctx.swiftTotal} Swift files — not enough to prove an absence.`,
  };
}

// ─────────────────────────────────────────────────────────────────────────────

export function evaluateIosChecks(snapshot: RepoSnapshot): PulseScanCheckInput[] {
  const ctx = buildContext(snapshot);
  return [
    ...securityChecks(ctx),
    ...secretsChecks(ctx),
    ...storeReadinessChecks(ctx),
    ...accessibilityChecks(ctx),
    ...performanceChecks(ctx),
    ...codeQualityChecks(ctx),
    ...hygieneChecks(ctx),
  ];
}

// ── Hygiene / nice-to-haves ─────────────────────────────────────────────────
//
// Real findings that are never a launch consideration. All of these are WARN at
// worst and are listed in priority.ts's COSMETIC set, which damps their score so
// they always rank P3 and can't push a security finding down the fix list.
// They read the RAW source, because what they are looking for lives in comments.

/**
 * A loopback URL that is a stray dev endpoint, not an OAuth redirect.
 *
 * RFC 8252 §7.3 tells a native app to receive its authorisation code on
 * `http://127.0.0.1:<port>`, and Google's iOS/macOS guidance requires exactly
 * that. It is the correct implementation, so it must never be reported as
 * something to remove — the loopback line is *adjacent* to the words that give
 * it away (`redirectURI`, `callback`, `oauth`, `loopback`), so the discriminator
 * is proximity rather than the URL itself.
 *
 * Exported for direct testing: this rule is the difference between useful advice
 * and advice that breaks sign-in.
 */
export function hasStrayLocalhost(files: Map<string, string>): boolean {
  const LOOPBACK = /https?:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)[^\s"')]*/gi;
  const AUTH_CONTEXT = /(redirect|callback|oauth|loopback|authoriz|\bASWebAuthentication)/i;
  for (const [path, source] of files) {
    // The PATH counts as context. `LoopbackCatcher.swift` parses the incoming
    // authorisation redirect; nothing on the matching line says so.
    if (AUTH_CONTEXT.test(path)) continue;
    for (const match of source.matchAll(LOOPBACK)) {
      const at = match.index ?? 0;
      // The identifier naming the URL sits before it; the handler that consumes
      // it can sit just after. Look both ways, one line's worth either side.
      const window = source.slice(Math.max(0, at - 160), at + match[0].length + 80);
      if (!AUTH_CONTEXT.test(window)) return true;
    }
  }
  return false;
}

function hygieneChecks(ctx: IosContext): PulseScanCheckInput[] {
  const checks: PulseScanCheckInput[] = [];
  const C = CATEGORIES.CODE_QUALITY;
  const rawLines = ctx.swiftRaw === "" ? 0 : ctx.swiftRaw.split("\n").length;
  // Too little source to derive a rate — skip rather than report noise.
  const MIN_LINES = 200;

  // ── Development leftovers that made it into a shipped build ───────────────
  //
  // ⚠️ These read `ctx.shipped` — comments stripped, test targets excluded — not
  // `ctx.swiftRaw`. Validating against a real macOS/Swift repo turned up all
  // three ways the raw source was wrong here, on one check:
  //
  //   1. A doc comment DESCRIBING the OAuth loopback flow matched, because raw
  //      source keeps comments. A commented URL does not ship.
  //   2. `FoundryTests/AppEnvironmentTests.swift` set `http://localhost:3000` in
  //      an XCTest case. Tests do not ship, and this finding's own wording is
  //      "in a release binary".
  //   3. The remaining hits were `http://127.0.0.1:<port>` in the app's OAuth
  //      REDIRECT URI — which is RFC 8252, the method Apple and Google both
  //      require for a native app. Calling that a development leftover is not a
  //      false positive in the harmless sense: it is advice that would push a
  //      team to break their sign-in.
  const leftovers: string[] = [];
  if (/ngrok(-free)?\.(app|io)/i.test(ctx.shipped)) leftovers.push("an ngrok tunnel URL");
  if (hasStrayLocalhost(ctx.shippedByPath)) leftovers.push("a localhost endpoint");
  if (/^\/\/\s+(fdsf|untitled|file|temp|asdf|qwerty|test)\w*\.swift/im.test(ctx.swiftRaw)) {
    leftovers.push("a placeholder file header (the file was renamed but its header wasn't)");
  }
  // A media URL hardcoded as a DEFAULT PARAMETER value — a demo asset that ships.
  if (/=\s*"https?:\/\/[^"]+\.(mp4|m3u8|jpg|png)"/i.test(ctx.shipped)) {
    leftovers.push("a hardcoded media URL used as a default value");
  }
  checks.push({
    category: C,
    checkKey: "ios_dev_leftovers",
    label: "No development leftovers in shipped code",
    status: rawLines === 0 ? "SKIPPED" : leftovers.length > 0 ? "WARN" : "PASS",
    detail:
      rawLines === 0
        ? "No Swift source could be read."
        : leftovers.length > 0
          ? `Development leftovers found in the shipped source: ${leftovers.join("; ")}. None of these break the app, but a tunnel or localhost URL in a release binary tells anyone who unzips it how the team develops, and a hardcoded demo asset eventually renders in front of a user when a real value is missing. Nice-to-have cleanup.`
          : "No ngrok/localhost endpoints, placeholder headers or hardcoded demo media found.",
    evidence: leftovers.length > 0 ? leftovers.join("; ") : undefined,
  });

  // TODO/FIXME density — a rate, not a raw count, so a big codebase isn't punished.
  const todos = countMatches(ctx.swiftRaw, /\/\/\s*(TODO|FIXME|HACK|XXX)\b/i);
  const todosPer1k = rawLines > 0 ? (todos / rawLines) * 1000 : 0;
  checks.push({
    category: C,
    checkKey: "ios_todo_density",
    label: "TODO / FIXME density",
    status: rawLines < MIN_LINES ? "SKIPPED" : todosPer1k <= 2 ? "PASS" : todosPer1k <= 6 ? "WARN" : "WARN",
    detail:
      rawLines < MIN_LINES
        ? `Only ${rawLines} line${rawLines !== 1 ? "s" : ""} of Swift source available — too little to measure a meaningful density.`
        : `${todos} TODO/FIXME/HACK marker${todos !== 1 ? "s" : ""} across ${rawLines.toLocaleString()} sampled lines (${todosPer1k.toFixed(1)} per 1,000).${todosPer1k <= 2 ? " That is a low density." : " Markers left in shipped code are unread by anyone who didn't write them; move the ones that matter to the tracker and delete the rest. Nice-to-have."}`,
  });

  // Commented-out CODE (not prose comments) — the difference is measurable, and this
  // is the metric that stays honest as a codebase grows.
  const commentLines = ctx.swiftRaw
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("//"));
  const codeLike = commentLines.filter((l) =>
    /(\b(func|let|var|if|guard|return|import|class|struct|enum|case)\b|[{}]\s*$|\)\s*$|\s=\s)/.test(l.slice(2)),
  ).length;
  const codeLikePer1k = rawLines > 0 ? (codeLike / rawLines) * 1000 : 0;
  checks.push({
    category: C,
    checkKey: "ios_dead_code",
    label: "No commented-out code left in place",
    status: rawLines < MIN_LINES ? "SKIPPED" : codeLikePer1k <= 10 ? "PASS" : "WARN",
    detail:
      rawLines < MIN_LINES
        ? `Only ${rawLines} line${rawLines !== 1 ? "s" : ""} of Swift source available — too little to measure a meaningful density.`
        : `${codeLike} commented-out code line${codeLike !== 1 ? "s" : ""} across ${rawLines.toLocaleString()} sampled lines (${codeLikePer1k.toFixed(1)} per 1,000).${codeLikePer1k <= 10 ? " That is a low density." : " Version control already remembers deleted code, so commented-out blocks only cost reading time — and they actively mislead: a search for a symbol finds it in a block that never runs. (This scanner had exactly that bug: a check passed because the API it looked for appeared only in commented-out lines.) Nice-to-have."}`,
  });

  return checks;
}

// ── Security ────────────────────────────────────────────────────────────────

/**
 * Logging calls in shipped code whose ARGUMENTS carry a request or response body. Only
 * a custom static `Logger.` (capital L, a project type) or print/NSLog/debugPrint count:
 * Apple's os.Logger is an instance (`logger.log(…)`).
 */
export function loggedPayloadSites(shipped: string): number {
  let count = 0;
  for (const m of shipped.matchAll(/(?:\bLogger\s*\.\s*(?:log|logAPICall|logRequest|logResponse|debug|info)|(?<![\w.])(?:print|NSLog|debugPrint))\s*\(/g)) {
    const start = (m.index ?? 0) + m[0].length;
    let depth = 1;
    let end = start;
    while (end < shipped.length && end < start + 400 && depth > 0) {
      if (shipped[end] === "(") depth++;
      else if (shipped[end] === ")") depth--;
      end++;
    }
    const args = shipped.slice(start, end);
    if (/\b(?:httpBody|requestBody|responseBody|responseString|responseJSON|jsonObject|payload)\b|\bbody\b|\bparameters\b/.test(args)) count++;
  }
  return count;
}

/**
 * Where a token-named value is written to UserDefaults or @AppStorage, as "file: what",
 * or "" when nowhere. Judged per call: a UserDefaults call whose own arguments name a
 * token, or an enum case naming a token in a keys enum that is not a CodingKey, in a
 * file that uses UserDefaults.
 */
export function tokenInUserDefaults(files: Map<string, string>): string {
  const TOKEN = /(?:access|refresh|auth|id|bearer|session)[_-]?token|\bbearer\b/i;
  for (const [path, text] of files) {
    for (const m of text.matchAll(/\b(?:UserDefaults(?:\.standard)?|\w*[dD]efaults)\s*\.\s*(?:set|setValue|string|object|value)\s*\(([^)\n]{0,240})\)/g)) {
      if (TOKEN.test(m[1])) return `${path}: a UserDefaults call names a token`;
    }
    const appStorage = /@AppStorage\s*\(\s*"([^"]*token[^"]*)"/i.exec(text);
    if (appStorage) return `${path}: @AppStorage("${appStorage[1]}")`;
    if (!/UserDefaults|@AppStorage/.test(text)) continue;
    for (const e of text.matchAll(/\benum\s+(\w+)\s*:\s*([^{]*)\{([^}]*)\}/g)) {
      if (/\bCodingKey\b/.test(e[2]) || /CodingKeys?$/.test(e[1])) continue;
      if (/\bcase\s+\w*(?:accessToken|refreshToken|authToken|idToken)\w*\b/i.test(e[3])) return `${path}: ${e[1]} names a token key`;
    }
  }
  return "";
}

/** SwiftUI controls, and how many show only an image (no text title, no Label). */
export function swiftUiControls(shipped: string): { interactive: number; iconOnly: number } {
  let interactive = 0;
  let iconOnly = 0;
  for (const m of shipped.matchAll(/(?<![\w.])(Button|NavigationLink|Toggle|Menu)\s*([({])/g)) {
    interactive++;
    const rest = shipped.slice((m.index ?? 0) + m[0].length - 1, (m.index ?? 0) + m[0].length + 300);
    // A string (or a localized key / Text) as the first argument is a text title.
    if (/^\(\s*(?:"|LocalizedStringKey|String\(localized|Text\(|\w+\s*,\s*systemImage\s*:)/.test(rest)) continue;
    // Otherwise read the label content: the trailing closure or a `label:` closure.
    const content = rest.slice(0, 260);
    if (/\bImage\s*\(/.test(content) && !/\b(?:Text|Label)\s*\(/.test(content)) iconOnly++;
  }
  return { interactive, iconOnly };
}

function securityChecks(ctx: IosContext): PulseScanCheckInput[] {
  const checks: PulseScanCheckInput[] = [];
  const C = CATEGORIES.SECURITY;

  // Debug guards — the precondition for everything else being strippable.
  const debugGuards = countMatches(ctx.swift, /#if\s+DEBUG/);
  checks.push(
    absence(ctx, {
      category: C,
      checkKey: "ios_debug_guards",
      label: "Debug-only code is compile-gated (#if DEBUG)",
      status: debugGuards > 0 ? "PASS" : "WARN",
      detail:
        debugGuards > 0
          ? `${debugGuards} #if DEBUG guard${debugGuards !== 1 ? "s" : ""} found — debug-only code can be excluded from Release builds.`
          : "No #if DEBUG anywhere in the sampled source. Nothing in this app is compile-excluded from a Release build, so any diagnostic code ships to the App Store exactly as written.",
    }),
  );

  // Release logging — a logger with a hardcoded always-on flag and no build gate.
  const loggerAlwaysOn = /(isLoggingEnabled|loggingEnabled|isLogEnabled|enableLogging)\s*(:\s*Bool)?\s*=\s*true/i.test(ctx.swift);
  const printCalls = countMatches(ctx.swift, /(?:^|[^\w.])(?:print|NSLog|debugPrint)\s*\(/);
  // Only NSLog (and a custom logger) reaches the device's unified log; print()/debugPrint()
  // write to stdout, which nothing captures on a device unless Xcode's debugger is attached.
  const nslogCalls = countMatches(ctx.swift, /(?:^|[^\w.])NSLog\s*\(/);
  const loggingUnguarded = (loggerAlwaysOn || printCalls > 10) && debugGuards === 0;
  const reachesDeviceLog = loggerAlwaysOn || nslogCalls > 0;
  checks.push({
    category: C,
    checkKey: "ios_release_logging",
    label: "Console logging disabled in Release builds",
    status: loggingUnguarded ? (reachesDeviceLog ? "FAIL" : "WARN") : printCalls > 10 ? "WARN" : "PASS",
    detail: loggingUnguarded && !reachesDeviceLog
      ? `${printCalls} print()/debugPrint() call sites and no #if DEBUG guard anywhere. print() output goes to stdout, which is not written to the device's unified log and is only captured while Xcode's debugger is attached, so this is not a data leak on its own — but nothing is compile-gated, so the calls still run (and format their arguments) in every Release build, and the first switch to NSLog or os_log would put the same output in sysdiagnose bundles. Wrap diagnostic output in #if DEBUG.`
      : loggingUnguarded
      ? `Logging is on unconditionally in Release: ${loggerAlwaysOn ? "a logger flag is hardcoded to true" : `${printCalls} print/NSLog call sites`}, with no #if DEBUG guard anywhere. Device logs are readable by anyone with the phone and a Mac (Console.app, no jailbreak needed) and are captured in sysdiagnose bundles users email to support. Wrap the logger in #if DEBUG.`
      : printCalls > 10
        ? `${printCalls} print/NSLog call sites found. Some #if DEBUG guards exist — confirm the logging paths are inside them, since NSLog/os_log output is written to the device's unified log in Release (plain print() output goes to stdout, which is only captured while Xcode's debugger is attached).`
        : "No unconditional console logging detected in the sampled source.",
    evidence: loggerAlwaysOn ? "Logger flag hardcoded to true" : undefined,
  });

  // The escalation: request/response bodies logged where a credential model exists.
  // Judged on the ARGUMENTS of a logging call in shipped code. A case-insensitive
  // `Logger.log … body` across 400 characters matched Apple's os.Logger
  // (`logger.log("…")`) followed by SwiftUI's `var body: some View`.
  const logsPayload = loggedPayloadSites(ctx.shipped) > 0;
  const hasCredentialModel = /(struct|class)\s+\w*(Login|Auth|SignIn|Register|Credential)\w*[\s\S]{0,400}?\blet\s+password\b/i.test(ctx.shipped);
  const leaksCredentials = logsPayload && hasCredentialModel && debugGuards === 0;
  checks.push({
    category: C,
    checkKey: "ios_sensitive_payload_logging",
    label: "Request/response bodies not logged in Release",
    status: leaksCredentials ? "FAIL" : logsPayload ? "WARN" : "PASS",
    detail: leaksCredentials
      ? "CRITICAL: the networking layer logs full request and/or response bodies, a request model carries a plaintext `password` field, and there is no #if DEBUG guard. Every login therefore writes the user's credentials — and the tokens returned in the response — to the device console in the shipped build. This is a UK GDPR Art. 32 exposure, not just untidy logging. Redact auth payloads and gate the logger on #if DEBUG."
      : logsPayload
        ? "The networking layer logs request or response bodies. Confirm auth endpoints are redacted and the logging is Release-excluded — a body log is the usual way credentials and tokens reach the device console."
        : "No request/response body logging detected in the sampled networking code.",
    evidence: leaksCredentials ? "Body logging + a password-bearing request model + no #if DEBUG" : undefined,
  });

  // App Transport Security.
  const atsArbitrary = /<key>\s*NSAllowsArbitraryLoads\s*<\/key>\s*<true\s*\/>/i.test(ctx.plist);
  const atsInsecureException = /NSExceptionAllowsInsecureHTTPLoads\s*<\/key>\s*<true\s*\/>/i.test(ctx.plist);
  const hasPlist = ctx.plist.length > 0;
  checks.push({
    category: C,
    checkKey: "ios_ats_arbitrary_loads",
    label: "App Transport Security enforced",
    status: !hasPlist ? "SKIPPED" : atsArbitrary ? "FAIL" : atsInsecureException ? "WARN" : "PASS",
    detail: !hasPlist
      ? "No Info.plist could be read."
      : atsArbitrary
        ? "NSAllowsArbitraryLoads is true — App Transport Security is disabled app-wide, so the app will load plaintext HTTP and connect to servers that fail ATS's TLS requirements (TLS below 1.2, no forward secrecy); system certificate validation still applies. Unless the app must open arbitrary user-supplied URLs (a browser or feed reader), remove it and scope any genuine exception to a single domain."
        : atsInsecureException
          ? "An ATS exception domain permits insecure HTTP loads. Narrow it to the specific host and remove it once that host serves HTTPS."
          : "App Transport Security is enforced — no app-wide arbitrary loads and no insecure HTTP exceptions.",
  });

  // An ATS exception domain that weakens nothing. Tidiness, but the kind that
  // misleads a reader into thinking an exception is load-bearing when it is inert.
  const hasExceptionDomains = /<key>\s*NSExceptionDomains\s*<\/key>/i.test(ctx.plist);
  const weakensAnything =
    /(NSExceptionAllowsInsecureHTTPLoads|NSExceptionMinimumTLSVersion|NSExceptionRequiresForwardSecrecy|NSThirdPartyExceptionAllowsInsecureHTTPLoads|NSThirdPartyExceptionMinimumTLSVersion|NSRequiresCertificateTransparency)/i.test(
      ctx.plist,
    );
  checks.push({
    category: C,
    checkKey: "ios_ats_exception_noop",
    label: "No redundant ATS exception domains",
    status: !hasExceptionDomains ? "SKIPPED" : weakensAnything ? "PASS" : "WARN",
    detail: !hasExceptionDomains
      ? "No NSExceptionDomains declared."
      : weakensAnything
        ? "ATS exception domains declare an explicit policy, so their intent is legible."
        : "An NSExceptionDomains entry is declared but sets no policy key (only NSIncludesSubdomains), so it changes nothing — the default ATS rules already apply to that host. Nice-to-have: remove it, or state the intended policy explicitly, so a future reader doesn't assume the exception is doing work.",
  });

  // Certificate pinning — advisory: absence is common and defensible.
  // iOS pins in Info.plist (NSPinnedDomains) as well as in code.
  const pins = /NSPinnedDomains|\bTSKPinnedDomains\b/.test(ctx.plist) || /(urlSession\s*\(\s*_?\s*\w*\s*,\s*didReceive\s+challenge|SecTrustEvaluate|serverTrustPolicy|pinnedCertificates|publicKeyHashes)/i.test(ctx.swift);
  checks.push(
    absence(ctx, {
      category: C,
      checkKey: "ios_cert_pinning",
      label: "Certificate pinning on API traffic",
      status: pins ? "PASS" : "WARN",
      detail: pins
        ? "Server-trust evaluation / certificate pinning detected."
        : "No certificate pinning detected. ATS already prevents plaintext traffic, so this is a hardening step rather than a defect — worth adding for an app carrying subscription entitlements or payment state, since it defeats proxy interception on a compromised device.",
    }),
  );

  // A runtime-flipped environment switcher compiled into the shipped binary.
  const envSwitcher = /(static\s+var\s+\w*(isQAMode|qaMode|debugMode|environmentOverride)\w*\s*(:\s*Bool)?\s*=|enum\s+AppEnvironment|case\s+staging)/i.test(ctx.swift);
  const envPersisted = /UserDefaults[\s\S]{0,200}(SelectedEnvironment|selectedEnvironment|environment)/i.test(ctx.swift);
  // Reads the RAW source: this signal lives inside a comment by definition.
  const releaseTodo = /\/\/\s*TODO[^\n]{0,80}(before release|set environment|prod)/i.test(ctx.swiftRaw);
  const switcherShips = envSwitcher && debugGuards === 0;
  checks.push({
    category: C,
    checkKey: "ios_env_switcher_in_release",
    label: "Staging/QA environment switch excluded from Release",
    status: switcherShips ? "WARN" : "PASS",
    detail: switcherShips
      ? `A staging/QA environment switch is present with no #if DEBUG guard, so it is compiled into the App Store binary along with the staging hostnames.${envPersisted ? " The selection persists in UserDefaults, so a device switched to staging stays there across launches." : ""}${releaseTodo ? " A \"set environment before release\" TODO is also present — a release-critical manual step that will eventually be missed." : ""} Gate the switch and the staging URLs on #if DEBUG.`
      : "No ungated staging/QA environment switch detected in the shipped code path.",
    evidence: releaseTodo ? "Release-critical TODO on the environment default" : undefined,
  });

  return checks;
}

// ── Secrets & credential storage ────────────────────────────────────────────

function secretsChecks(ctx: IosContext): PulseScanCheckInput[] {
  const checks: PulseScanCheckInput[] = [];
  const C = CATEGORIES.SECRETS_KEYS;

  const usesKeychain = /(kSecClassGenericPassword|SecItemAdd|SecItemCopyMatching|KeychainAccess|KeychainSwift)/i.test(ctx.shipped);
  // Token-named keys written through UserDefaults / @AppStorage, judged at the call.
  // `case accessToken = "access_token"` is almost always a JSON CodingKeys entry and
  // says nothing about where the token is kept, so an enum case only counts when the
  // enum is not a CodingKey and its file actually uses UserDefaults.
  const tokenInDefaults = tokenInUserDefaults(ctx.shippedByPath);

  checks.push({
    category: C,
    checkKey: "ios_token_storage",
    label: "Auth tokens stored in the Keychain",
    status: tokenInDefaults ? "FAIL" : usesKeychain ? "PASS" : "INCONCLUSIVE",
    confidence: tokenInDefaults || usesKeychain ? "HIGH" : "LOW",
    detail: tokenInDefaults
      ? `Access/refresh token keys are persisted through UserDefaults or @AppStorage (${tokenInDefaults}). UserDefaults is an unencrypted plist inside the app container: it is included in unencrypted Finder/iTunes backups and readable on a jailbroken device.${usesKeychain ? " A Keychain wrapper already exists in this codebase, so move the tokens into it." : " Move them to the Keychain with kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly."}`
      : usesKeychain
        ? "Keychain APIs are used for credential storage and no token-named keys are written to UserDefaults or @AppStorage."
        : "No Keychain use and no token written to UserDefaults were found in the sampled source, so where the session token is kept is not established.",
    evidence: tokenInDefaults || undefined,
  });

  // Retaining the password itself is never necessary, Keychain or not. A WRITE of a
  // password-named value, in shipped code: test names such as
  // `testFetchPassword_hasStoredPassword_returnsPassword` (kickstarter/ios-oss) are not one.
  const passwordPersisted =
    /(KeychainStore|Keychain\w*|keychain)\s*\.\s*(save|set|store|add)\s*\(\s*[^)\n]{0,80}\bpassword\b/i.test(ctx.shipped) ||
    /\bUserDefaults(?:\.standard)?\s*\.\s*set(?:Value)?\s*\([^)\n]{0,160}\bpassword\b/i.test(ctx.shipped) ||
    /\b\w*[dD]efaults\s*\.\s*set(?:Value)?\s*\([^)\n]{0,160}\bpassword\b/i.test(ctx.shipped) ||
    /@AppStorage\s*\(\s*"[^"]*password[^"]*"/i.test(ctx.shipped);
  checks.push(absence(ctx, {
    category: C,
    checkKey: "ios_password_retention",
    label: "User password is not persisted on device",
    status: passwordPersisted ? "FAIL" : "PASS",
    detail: passwordPersisted
      ? "The user's password appears to be written to on-device storage (typically for a \"Remember me\" feature). A password never needs to be retained: keep a refresh token instead and re-authenticate with that. Retaining it widens the blast radius of any device compromise to the user's actual credential, which is very often reused elsewhere."
      : "No write of a password to the Keychain, UserDefaults or @AppStorage was found in the sampled app code.",
    evidence: passwordPersisted ? "Password written to Keychain/UserDefaults" : undefined,
  }));

  // Firebase config in git. Google's own position is that these ship in every binary
  // and are not secrets, so this is WARN, never FAIL — the actionable part is whether
  // the key is restricted, which cannot be seen from the repo.
  const firebaseKey = /<key>\s*API_KEY\s*<\/key>\s*<string>\s*AIza[\w-]{10,}/i.exec(ctx.googleServicePlist);
  const firebaseProject = /<key>\s*PROJECT_ID\s*<\/key>\s*<string>\s*([^<\s]+)/i.exec(ctx.googleServicePlist);
  checks.push({
    category: C,
    checkKey: "ios_firebase_config_committed",
    label: "Firebase config key is restricted",
    status: ctx.googleServicePlist === "" ? "SKIPPED" : firebaseKey ? "WARN" : "PASS",
    detail:
      ctx.googleServicePlist === ""
        ? "No GoogleService-Info.plist committed."
        : firebaseKey
          ? `GoogleService-Info.plist is committed with an API_KEY${firebaseProject ? ` for project \`${firebaseProject[1]}\`` : ""}. This is NOT a leak on its own — Google ships these in every app binary and treats them as public identifiers, so rotating it achieves nothing. The action is to confirm in the Google Cloud console that the key is restricted to this app's bundle ID and to the specific APIs it needs; an unrestricted key is callable from anywhere by anyone who unzips the app.`
          : "GoogleService-Info.plist is committed but carries no API key.",
  });

  // Keychain accessibility class — the weak ones survive device lock or migrate off-device.
  // Also the wrapper spellings: KeychainSwift `withAccess: .accessibleX` and
  // KeychainAccess `.accessibility(.x)`.
  const weakAccessible =
    /kSecAttrAccessible(?:Always|AlwaysThisDeviceOnly)\b|\.accessibleAlways(?:ThisDeviceOnly)?\b|\.accessibility\(\s*\.always(?:ThisDeviceOnly)?\b/.test(ctx.swift);
  const strongAccessible =
    /kSecAttrAccessible(?:WhenUnlocked|AfterFirstUnlock|WhenPasscodeSet)(?:ThisDeviceOnly)?\b|\.accessible(?:WhenUnlocked|AfterFirstUnlock|WhenPasscodeSet)(?:ThisDeviceOnly)?\b|\.accessibility\(\s*\.(?:whenUnlocked|afterFirstUnlock|whenPasscodeSet)/.test(ctx.swift);
  checks.push({
    category: C,
    checkKey: "ios_keychain_accessibility",
    label: "Keychain items use a restrictive accessibility class",
    status: !usesKeychain ? "SKIPPED" : weakAccessible ? "FAIL" : strongAccessible ? "PASS" : "WARN",
    detail: !usesKeychain
      ? "No Keychain usage detected."
      : weakAccessible
        ? "Keychain items use kSecAttrAccessibleAlways, which is deprecated and leaves the item readable while the device is locked. Use kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly (background-friendly) or WhenUnlockedThisDeviceOnly (strictest)."
        : strongAccessible
          ? "Keychain items specify a restrictive accessibility class."
          : "Keychain items do not specify kSecAttrAccessible, so they default to WhenUnlocked and will migrate to a new device via backup. Set it explicitly, with a ThisDeviceOnly variant for session material.",
  });

  return checks;
}

// ── App Store readiness ─────────────────────────────────────────────────────

/** iOS APIs that require a matching Info.plist usage-description string. */
const USAGE_DESCRIPTION_RULES: { api: RegExp; key: string; also?: string[]; what: string }[] = [
  // Capture, not mention. UIImagePickerController needs the camera key only for
  // `sourceType = .camera`; picking from the library needs no permission since iOS 11.
  {
    api: /AVCaptureDevice\s*\.\s*(?:requestAccess|authorizationStatus|default)|AVCaptureSession\s*\(|AVCaptureDeviceInput|sourceType\s*=\s*\.camera\b/,
    key: "NSCameraUsageDescription",
    what: "camera",
  },
  // PHPickerViewController runs out of process and needs no permission at all. Reading
  // the library does; adding to it needs either key.
  {
    api: /PHPhotoLibrary\s*\.\s*(?:requestAuthorization|authorizationStatus|shared\s*\(\s*\)\s*\.\s*performChanges)|PHAsset\s*\.\s*fetch|UIImageWriteToSavedPhotosAlbum/,
    key: "NSPhotoLibraryUsageDescription",
    also: ["NSPhotoLibraryAddUsageDescription"],
    what: "photo library",
  },
  // Recording only. A bare AVAudioSession reference is playback configuration and
  // needs NO microphone permission — treating it as recording made the check fail
  // on any app that merely plays audio.
  {
    api: /AVAudioRecorder|requestRecordPermission|setCategory\(\s*\.(?:record|playAndRecord)/,
    key: "NSMicrophoneUsageDescription",
    what: "microphone",
  },
  {
    api: /requestWhenInUseAuthorization|requestAlwaysAuthorization|startUpdatingLocation|requestLocation\s*\(/,
    key: "NSLocationWhenInUseUsageDescription",
    also: ["NSLocationAlwaysAndWhenInUseUsageDescription"],
    what: "location",
  },
  { api: /CNContactStore\s*\(/, key: "NSContactsUsageDescription", what: "contacts" },
  {
    api: /EKEventStore\s*\(/,
    key: "NSCalendarsUsageDescription",
    also: ["NSCalendarsFullAccessUsageDescription", "NSCalendarsWriteOnlyAccessUsageDescription", "NSRemindersUsageDescription", "NSRemindersFullAccessUsageDescription"],
    what: "calendar",
  },
  // CMMotionManager's raw accelerometer and gyroscope data need no permission; the
  // activity, pedometer and altimeter APIs do.
  { api: /CMPedometer|CMMotionActivityManager|CMAltimeter/, key: "NSMotionUsageDescription", what: "motion" },
  { api: /\.evaluatePolicy\s*\(\s*\.deviceOwnerAuthentication/, key: "NSFaceIDUsageDescription", what: "Face ID" },
  { api: /CBCentralManager|CBPeripheralManager/, key: "NSBluetoothAlwaysUsageDescription", what: "Bluetooth" },
];

/** Required-reason APIs that oblige a PrivacyInfo.xcprivacy declaration. */
const REQUIRED_REASON_APIS: { api: RegExp; category: string }[] = [
  { api: /UserDefaults|@AppStorage/, category: "NSPrivacyAccessedAPICategoryUserDefaults" },
  // File-attribute access only: a SwiftData/Core Data model property named
  // `creationDate` is not a required-reason API.
  {
    api: /FileAttributeKey|attributesOfItem|\[\s*\.(?:creationDate|modificationDate)\s*\]|\b(?:creationDate|contentModificationDate|contentAccessDate|attributeModificationDate)Key\b|NSURL(?:Creation|ContentModification|ContentAccess|AttributeModification)DateKey|fileModificationDate/,
    category: "NSPrivacyAccessedAPICategoryFileTimestamp",
  },
  { api: /systemUptime|mach_absolute_time/, category: "NSPrivacyAccessedAPICategorySystemBootTime" },
  { api: /os_proc_available_memory|activeProcessorCount/, category: "NSPrivacyAccessedAPICategoryDiskSpace" },
];

function storeReadinessChecks(ctx: IosContext): PulseScanCheckInput[] {
  const checks: PulseScanCheckInput[] = [];
  const C = CATEGORIES.APP_STORE;
  const hasPlist = ctx.plist.length > 0;

  // Privacy manifest — required, and a rejection risk as Apple tightens enforcement.
  const hasPrivacyManifest = ctx.snapshot.paths.some(
    (p) => /PrivacyInfo\.xcprivacy$/i.test(p) && !isVendoredPath(p),
  );
  const usedReasonApis = REQUIRED_REASON_APIS.filter((r) => r.api.test(ctx.swift)).map((r) => r.category);
  checks.push({
    category: C,
    checkKey: "ios_privacy_manifest",
    label: "Privacy manifest (PrivacyInfo.xcprivacy)",
    status: hasPrivacyManifest ? "PASS" : usedReasonApis.length > 0 ? "FAIL" : "WARN",
    detail: hasPrivacyManifest
      ? "PrivacyInfo.xcprivacy present — required-reason API usage and data collection are declared."
      : usedReasonApis.length > 0
        ? `No PrivacyInfo.xcprivacy, but the app uses ${usedReasonApis.length} required-reason API categor${usedReasonApis.length !== 1 ? "ies" : "y"}. Apple requires a privacy manifest declaring these; App Store Connect flags it on upload and enforcement is tightening. Add the manifest with an approved reason code for each.`
        : "No PrivacyInfo.xcprivacy found. Apple requires a privacy manifest for apps using required-reason APIs and for third-party SDK dependencies.",
    evidence: usedReasonApis.length > 0 ? usedReasonApis.slice(0, 3).join(", ") : undefined,
  });

  // Permission strings — a missing one is an automatic rejection AND a crash.
  // Projects with a generated Info.plist (GENERATE_INFOPLIST_FILE) keep these keys in
  // the build settings as INFOPLIST_KEY_<key>, not in any plist file.
  const declared = (key: string) => ctx.plist.includes(key) || ctx.pbxproj.includes(`INFOPLIST_KEY_${key}`);
  const plistKnown = hasPlist || /GENERATE_INFOPLIST_FILE\s*=\s*YES/.test(ctx.pbxproj);
  const missing = plistKnown
    ? USAGE_DESCRIPTION_RULES.filter((r) => r.api.test(ctx.shipped) && ![r.key, ...(r.also ?? [])].some(declared))
    : [];
  checks.push({
    category: C,
    checkKey: "ios_usage_descriptions",
    label: "Permission usage descriptions present",
    status: !plistKnown ? "SKIPPED" : missing.length > 0 ? "FAIL" : "PASS",
    detail: !plistKnown
      ? "No Info.plist could be read."
      : missing.length > 0
        ? `${missing.length} permission${missing.length !== 1 ? "s are" : " is"} requested in code with no usage description in Info.plist or the build settings: ${missing.map((m) => m.what).join(", ")}. iOS refuses the request (and for most of these terminates the app when it is made), and App Store review rejects the build.`
        : "Every permission the sampled code requests has a matching usage description.",
    evidence: missing.length > 0 ? missing.map((m) => m.key).join(", ") : undefined,
  });

  // Push environment — usually rewritten by Xcode on export, so WARN and say so.
  // A Debug entitlements file pinned to development is correct when a Release one
  // declares production (the usual per-configuration split), so only warn when no
  // committed entitlements file declares production.
  const apsDev =
    /<key>\s*aps-environment\s*<\/key>\s*<string>\s*development\s*<\/string>/i.test(ctx.entitlements) &&
    !/<key>\s*aps-environment\s*<\/key>\s*<string>\s*production\s*<\/string>/i.test(ctx.entitlements);
  const hasEntitlements = ctx.entitlements.length > 0;
  checks.push({
    category: C,
    checkKey: "ios_aps_environment",
    label: "Push notification environment",
    status: !hasEntitlements ? "SKIPPED" : apsDev ? "WARN" : "PASS",
    detail: !hasEntitlements
      ? "No .entitlements file could be read."
      : apsDev
        ? "aps-environment is set to `development` in the committed entitlements. Xcode's automatic signing normally substitutes `production` when exporting for the App Store, so this is often benign — but it is the first thing to check if production push silently stops working, and it is worth making explicit rather than relying on the export step."
        : "Push entitlement is not pinned to the development environment.",
  });

  // Declared background modes must be earned — unused ones get rejected.
  const declaredModes = Array.from(
    ctx.plist.matchAll(/<key>\s*UIBackgroundModes\s*<\/key>\s*<array>([\s\S]*?)<\/array>/gi),
  ).flatMap((m) => Array.from(m[1].matchAll(/<string>\s*([\w-]+)\s*<\/string>/g)).map((s) => s[1]));
  const modeEvidence: Record<string, RegExp> = {
    audio: /AVAudioSession|\.playback\b|MPNowPlayingInfoCenter/i,
    fetch: /BGAppRefreshTask|setMinimumBackgroundFetchInterval|performFetchWithCompletionHandler/i,
    "remote-notification": /didReceiveRemoteNotification|UNUserNotificationCenter|Messaging\.messaging/i,
    location: /allowsBackgroundLocationUpdates|startMonitoringSignificantLocationChanges/i,
    processing: /BGProcessingTask/i,
    "voip": /CXProvider|PKPushRegistry/i,
  };
  const unjustified = declaredModes.filter((m) => {
    const re = modeEvidence[m];
    return re ? !re.test(ctx.swift) : false;
  });
  checks.push(
    absence(ctx, {
      category: C,
      checkKey: "ios_background_modes_declared",
      label: "Declared background modes are actually used",
      status: declaredModes.length === 0 ? "SKIPPED" : unjustified.length > 0 ? "WARN" : "PASS",
      detail:
        declaredModes.length === 0
          ? "No UIBackgroundModes declared."
          : unjustified.length > 0
            ? `Declared background mode${unjustified.length !== 1 ? "s" : ""} with no matching implementation found: ${unjustified.join(", ")}. App Store review rejects background modes an app does not demonstrably use — either implement the handler or remove the entry.`
            : `All ${declaredModes.length} declared background mode${declaredModes.length !== 1 ? "s have" : " has"} matching implementation signals (${declaredModes.join(", ")}).`,
    }),
  );

  // Export-compliance declaration — its absence means a manual question every upload.
  // Generated-Info.plist projects declare it as a build setting instead.
  const hasEncryptionKey =
    /ITSAppUsesNonExemptEncryption/i.test(ctx.plist) ||
    /INFOPLIST_KEY_ITSAppUsesNonExemptEncryption\s*=/.test(ctx.pbxproj);
  checks.push({
    category: C,
    checkKey: "ios_encryption_declaration",
    label: "Export-compliance declaration (ITSAppUsesNonExemptEncryption)",
    status: !hasPlist ? "SKIPPED" : hasEncryptionKey ? "PASS" : "WARN",
    detail: !hasPlist
      ? "No Info.plist could be read."
      : hasEncryptionKey
        ? "ITSAppUsesNonExemptEncryption is declared — uploads skip the export-compliance prompt."
        : "ITSAppUsesNonExemptEncryption is not declared, so every upload stops on the export-compliance question and cannot be fully automated. Declare it (false is correct for apps using only HTTPS/system crypto).",
  });

  // Entitlements that Apple gates behind an approval request or a very recent OS.
  // A build fails outright if the provisioning profile lacks one, and the
  // approval-gated ones can sit unanswered for weeks — worth knowing before a release
  // is planned around them, not on the day the archive fails.
  const RESTRICTED_ENTITLEMENTS: { key: string; why: string }[] = [
    { key: "com.apple.developer.networking.multicast", why: "requires an approved request to Apple" },
    { key: "com.apple.developer.family-controls", why: "requires an approved request to Apple" },
    { key: "com.apple.developer.usernotifications.critical-alerts", why: "requires an approved request to Apple" },
    { key: "com.apple.developer.usernotifications.filtering", why: "requires an approved request to Apple" },
    { key: "com.apple.developer.carplay-audio", why: "requires CarPlay entitlement approval" },
    { key: "com.apple.developer.background-tasks.continued-processing", why: "very recent OS-version entitlement" },
    { key: "com.apple.developer.healthkit.recalibrate-estimates", why: "requires an approved request to Apple" },
  ];
  const restricted = RESTRICTED_ENTITLEMENTS.filter((e) => ctx.entitlements.includes(e.key));
  checks.push({
    category: C,
    checkKey: "ios_restricted_entitlements",
    label: "Restricted entitlements are provisioned",
    status: !hasEntitlements ? "SKIPPED" : restricted.length > 0 ? "WARN" : "PASS",
    detail: !hasEntitlements
      ? "No .entitlements file could be read."
      : restricted.length > 0
        ? `${restricted.length} restricted entitlement${restricted.length !== 1 ? "s" : ""} declared: ${restricted.map((r) => `${r.key.replace("com.apple.developer.", "")} (${r.why})`).join("; ")}. Confirm each is present in the distribution provisioning profile and, where Apple approval is needed, that it has been granted — an archive fails outright if the profile is missing one, and approvals are not quick.`
        : "No approval-gated or OS-restricted entitlements declared.",
    evidence: restricted.length > 0 ? restricted.map((r) => r.key).join(", ") : undefined,
  });

  // Info.plist keys that simply do not exist in iOS. Harmless — iOS ignores them —
  // but they mislead: someone added them believing a permission was being explained.
  const INVALID_PLIST_KEYS = [
    "NSUserNotificationsUsageDescription",
    "NSPushNotificationsUsageDescription",
    "NSRemoteNotificationsUsageDescription",
    "NSInternetUsageDescription",
    "NSNetworkUsageDescription",
    "NSStorageUsageDescription",
    "NSFileAccessUsageDescription",
    "NSPhotoLibraryUsageDescriptions",
  ];
  const invalidKeys = hasPlist ? INVALID_PLIST_KEYS.filter((k) => ctx.plist.includes(k)) : [];
  checks.push({
    category: C,
    checkKey: "ios_invalid_plist_keys",
    label: "No non-existent Info.plist keys",
    status: !hasPlist ? "SKIPPED" : invalidKeys.length > 0 ? "WARN" : "PASS",
    detail: !hasPlist
      ? "No Info.plist could be read."
      : invalidKeys.length > 0
        ? `${invalidKeys.length} Info.plist key${invalidKeys.length !== 1 ? "s that iOS does" : " that iOS does"} not recognise: ${invalidKeys.join(", ")}. iOS ignores them, so nothing breaks — but notification permission has no usage-description string, and a key like this usually means someone believed they were explaining a permission to the user when no prompt copy was ever shown. Nice-to-have: delete them.`
        : "No unrecognised usage-description keys in Info.plist.",
  });

  // Deployment target — how much of the install base is supported, and how much modern API is available.
  const targetMatch = ctx.pbxproj.match(/IPHONEOS_DEPLOYMENT_TARGET\s*=\s*([\d.]+)/);
  const target = targetMatch ? parseFloat(targetMatch[1]) : null;
  checks.push({
    category: C,
    checkKey: "ios_deployment_target",
    label: "iOS deployment target is current",
    // 15 is the oldest version the current Xcode builds for (https://developer.apple.com/support/xcode/),
    // and the line ios_x_deployment_target draws, so the two cannot disagree about one app.
    status: target === null ? "SKIPPED" : target >= 15 ? "PASS" : target >= 14 ? "WARN" : "FAIL",
    detail:
      target === null
        ? "Could not read IPHONEOS_DEPLOYMENT_TARGET from the project file."
        : target >= 15
          ? `Deployment target is iOS ${targetMatch![1]}, a version the current Xcode still builds for.`
          : `Deployment target is iOS ${targetMatch![1]}. Supporting versions this old blocks current SwiftUI, Swift Concurrency and privacy APIs while covering a very small additional share of active devices.`,
  });

  return checks;
}

// ── Accessibility ───────────────────────────────────────────────────────────

function accessibilityChecks(ctx: IosContext): PulseScanCheckInput[] {
  const C = CATEGORIES.ACCESSIBILITY;

  // UIKit counts too: UIFontMetrics / preferredFont(forTextStyle:) scale, and
  // [UIFont].systemFont(ofSize:) / UIFont(name:size:) are fixed. The shorthand
  // `.systemFont(ofSize:)` is the common spelling, so the UIFont prefix is optional.
  // adjustsFontForContentSizeCategory is NOT counted: it does nothing on a fixed font.
  const scaled = countMatches(ctx.swift, /(ScaledMetric|dynamicTypeSize|relativeTo:\s*\.|\.font\(\.(?:body|title|caption|headline|subheadline|callout|footnote)\b|UIFontMetrics|preferredFont\(\s*forTextStyle)/);
  const fixedFonts = countMatches(ctx.swift, /(\.font\(\s*\.custom\([^)]*size:|\.(?:systemFont|boldSystemFont|italicSystemFont|monospacedSystemFont|monospacedDigitSystemFont)\(\s*ofSize:|UIFont\(\s*name:[^)]*size:)/);
  const labels = countMatches(ctx.shipped, /accessibilityLabel/);
  // A control with a text title (`Button("Save")`, `Toggle("Notifications", …)`,
  // `Label(…)`) is already labelled by it. Only a control whose content is an image
  // and nothing else needs an explicit label.
  const { interactive, iconOnly } = swiftUiControls(ctx.shipped);

  // Ratio, not presence. Presence alone passed an app with 358 hardcoded sizes and a
  // single `.font(.title)`: technically "uses Dynamic Type", in practice none of the
  // text scales. What matters is how much of the type is fixed.
  const typed = scaled + fixedFonts;
  const scaledShare = typed === 0 ? 0 : scaled / typed;

  return [
    absence(ctx, {
      category: C,
      checkKey: "ios_dynamic_type",
      label: "Dynamic Type supported",
      status: typed === 0 ? "INCONCLUSIVE" : scaledShare >= 0.5 ? "PASS" : scaledShare >= 0.2 ? "WARN" : "FAIL",
      detail:
        typed === 0
          ? "No font declarations were found in the source read. SwiftUI text without one uses the body style, which follows the reader's text size, so this is not a problem in itself. Test the largest size in Settings, Accessibility."
          : scaledShare >= 0.5
            ? `${scaled} of ${typed} font usages scale with the user's font-size setting (${Math.round(scaledShare * 100)}%).`
            : `Only ${scaled} of ${typed} font usages scale with the user's font-size setting (${Math.round(scaledShare * 100)}%) — ${fixedFonts} use a hardcoded point size (.font(.custom(size:)), UIFont.systemFont(ofSize:) or UIFont(name:size:)). Text at a fixed point size ignores the system font-size setting entirely, so a user who raised it for legibility sees almost no change. Pass relativeTo: when declaring a custom font, or size it with @ScaledMetric.`,
    }),
    absence(ctx, {
      category: C,
      checkKey: "ios_accessibility_labels",
      label: "VoiceOver labels on interactive elements",
      status:
        interactive === 0 ? "SKIPPED" : iconOnly === 0 || labels >= iconOnly ? "PASS" : "WARN",
      detail:
        interactive === 0
          ? "No interactive SwiftUI elements found in the sampled source."
          : iconOnly === 0
            ? `${interactive} interactive element${interactive !== 1 ? "s" : ""} found, each with a text title, which VoiceOver reads as its label.`
            : labels >= iconOnly
              ? `${iconOnly} icon-only control${iconOnly !== 1 ? "s" : ""} and ${labels} accessibilityLabel${labels !== 1 ? "s" : ""} in the sampled source.`
              : `${iconOnly} control${iconOnly !== 1 ? "s show" : " shows"} only an image, and the sampled source has ${labels === 0 ? "no" : `only ${labels}`} accessibilityLabel${labels !== 1 ? "s" : ""}. VoiceOver reads an SF Symbol by its name at best ("square.and.arrow.up"), and a custom image not at all. Give each icon-only control a label that says what it does.`,
    }),
  ];
}

// ── Performance, caching & constrained networks ──────────────────────────────
//
// This group exists because "the app is slow on low data" is a report we actually
// received from a client. On a constrained network the usual causes are: no
// bitrate adaptation on video, no on-disk response/image cache, no downsampling of
// full-size images, and no adaptation to Low Data Mode. Each is checkable here.

function performanceChecks(ctx: IosContext): PulseScanCheckInput[] {
  const checks: PulseScanCheckInput[] = [];
  const C = CATEGORIES.PERFORMANCE;

  // Low Data Mode / constrained + expensive network adaptation.
  // NWPathMonitor is deliberately NOT a signal here: plain reachability tells you
  // whether you are online, not whether the connection is metered or constrained.
  // Counting it passed an app that had ordinary reachability and no adaptation at all.
  const constrained = /(allowsConstrainedNetworkAccess|allowsExpensiveNetworkAccess|\.isConstrained|\.isExpensive|lowDataMode)/i.test(ctx.swift);
  const largeFiles = movesLargeFiles(ctx.swift);
  checks.push(
    absence(ctx, {
      category: C,
      checkKey: "ios_low_data_mode",
      label: "Adapts to Low Data Mode / constrained networks",
      status: constrained ? "PASS" : largeFiles ? "WARN" : "SKIPPED",
      detail: constrained
        ? "Constrained/expensive-network signals are handled (Low Data Mode, cellular, or NWPathMonitor), so the app can reduce its demands on a poor connection."
        : !largeFiles
        ? NO_LARGE_TRANSFERS
        : "No handling of Low Data Mode or constrained networks detected. iOS exposes NWPath.isConstrained and allowsConstrainedNetworkAccess precisely so an app can drop to smaller assets and lower-bitrate media; without it the app makes identical full-size requests on a metered or weak connection and simply feels slow. This is the most direct cause of \"slow on low data\" reports.",
    }),
  );

  // Adaptive bitrate streaming — the big one for a video app on a weak connection.
  const playsVideo = /(AVPlayer|AVPlayerItem|AVKit|VideoPlayer|GSPlayer)/i.test(ctx.swift);
  // HLS URLs usually come from the API, so a `.m3u8` literal is rare; a model/API
  // field named `hls` or the HLS MIME type is the same evidence.
  const usesHls = /\.m3u8|\bhls\b|x-mpegurl/i.test(ctx.swift);
  const usesProgressive = /\.mp4/i.test(ctx.swift);
  const capsBitrate = /preferredPeakBitRate|preferredMaximumResolution/i.test(ctx.swift);
  checks.push(
    absence(ctx, {
      category: C,
      checkKey: "ios_adaptive_streaming",
      label: "Video uses adaptive-bitrate streaming (HLS)",
      status: !playsVideo ? "SKIPPED" : usesHls ? "PASS" : usesProgressive ? "FAIL" : "WARN",
      detail: !playsVideo
        ? "No video playback detected."
        : usesHls
          ? `HLS is referenced (a .m3u8 manifest, an \`hls\` field or the HLS MIME type) — the player can adapt bitrate to the available bandwidth.${capsBitrate ? " preferredPeakBitRate is also set, so cellular playback can be capped." : ""}`
          : usesProgressive
            ? "Video is played from progressive .mp4 URLs with no HLS manifest. A progressive file has ONE fixed bitrate, so on a weak or metered connection the player cannot step down — it just buffers. In a video-led app, that is what people on slow connections notice. Serve an HLS (.m3u8) ladder and set preferredPeakBitRate on cellular."
            : "Video playback detected but no media URLs found in the sampled source — confirm whether delivery is HLS.",
      evidence: playsVideo && usesProgressive && !usesHls ? "Progressive .mp4 playback, no .m3u8 manifest" : undefined,
    }),
  );

  // HTTP response cache. Requires a cache to be CONSTRUCTED or SIZED — merely
  // referencing URLSessionConfiguration passed an app whose only use of it was a
  // background download session, which caches no responses at all.
  // `urlCache = nil` and `.requestCachePolicy = .reloadIgnoring…CacheData` switch
  // caching OFF, so they must not count as configuring it (NetNewsWire sets exactly
  // those and was reported as "a cache policy is configured").
  const configuresCache = /(URLCache\s*\(|\.urlCache\s*=(?!\s*nil\b)|\.diskCapacity|\.memoryCapacity|\.requestCachePolicy\s*=(?![^\n]*reloadIgnoring))/i.test(ctx.swift);
  // Session-level disabling only. A per-request `cachePolicy: .reloadIgnoringLocalCacheData`
  // (e.g. pull-to-refresh) bypasses the cache for that one request and does NOT
  // disable it for the app.
  const disablesCache = /(\.urlCache\s*=\s*nil\b|\.requestCachePolicy\s*=\s*\.reloadIgnoring(?:Local|LocalAndRemote)?CacheData)/.test(ctx.swift);
  // A deliberate no-cache design that revalidates with conditional GET still avoids
  // re-downloading unchanged responses.
  const conditionalGet = /(If-None-Match|If-Modified-Since)/i.test(ctx.swift);
  const deliberateNoCache = !configuresCache && disablesCache && conditionalGet;
  const sharedOnly = /URLSession\.shared/.test(ctx.swift) && !/URLSession\s*\(\s*configuration:/.test(ctx.swift);
  checks.push(
    absence(ctx, {
      category: C,
      checkKey: "ios_url_cache",
      label: "HTTP response caching configured",
      status: configuresCache || deliberateNoCache ? "PASS" : "WARN",
      detail: configuresCache
        ? "A URLCache is constructed or sized, or a URLSessionConfiguration request cache policy is set."
        : deliberateNoCache
          ? "The session's URL response cache is deliberately disabled (urlCache = nil / requestCachePolicy = .reloadIgnoringLocalCacheData) and requests revalidate with conditional GET (If-None-Match / If-Modified-Since), so unchanged responses are not re-downloaded in full."
          : disablesCache
            ? "The session's URL response cache is explicitly disabled (urlCache = nil or requestCachePolicy = .reloadIgnoringLocalCacheData) and no conditional GET (If-None-Match / If-Modified-Since) was found in the sampled source, so cacheable responses are re-downloaded in full every time. If that is not intended for list and detail endpoints, give the session an on-disk URLCache."
            : `No URLCache or URLSessionConfiguration cache sizing found${sharedOnly ? " — the sampled networking code uses URLSession.shared" : ""}. Responses therefore go through the system's default shared URLCache, which is only a few megabytes; whether anything is reused also depends on the server's Cache-Control headers (no-store and POST responses are never cached). If your list and detail endpoints are cacheable, give a URLSessionConfiguration an explicit on-disk URLCache sized for them.`,
    }),
  );

  // Image caching.
  const imageCache = /(Kingfisher|SDWebImage|Nuke|NSCache|CachedAsyncImage|ImageCache)/i.test(ctx.swift) ||
    ctx.snapshot.paths.some((p) => /Kingfisher|SDWebImage|Nuke/i.test(p));
  const remoteImages = loadsRemoteImages(ctx.swift);
  checks.push(
    absence(ctx, {
      category: C,
      checkKey: "ios_image_cache",
      label: "Image caching in place",
      status: imageCache ? "PASS" : remoteImages ? "WARN" : "SKIPPED",
      detail: imageCache
        ? "An image cache is in use (caching library or NSCache), so images are not refetched on every appearance."
        : !remoteImages
        ? NO_REMOTE_IMAGES
        : "No image caching detected. SwiftUI's AsyncImage does not cache to disk, so every scroll back through a feed refetches full-size images — expensive on a metered or weak connection. Use a caching image loader or back AsyncImage with a URLCache.",
    }),
  );

  // Downsampling — decoding a 4000px JPEG into a 120px thumbnail is a common stall.
  const downsamples = /(downsampl|DownsamplingImageProcessor|ResizingImageProcessor|preparingThumbnail|thumbnail\(size|CGImageSourceCreateThumbnail|\.resize\()/i.test(ctx.swift);
  checks.push(
    absence(ctx, {
      category: C,
      checkKey: "ios_image_downsampling",
      label: "Images downsampled before display",
      status: !imageCache ? "SKIPPED" : downsamples ? "PASS" : "WARN",
      detail: !imageCache
        ? "No image loading pipeline detected to inspect."
        : downsamples
          ? "Images are downsampled/thumbnailed before display, so memory and decode cost track the display size."
          : "No image downsampling detected. Decoding full-resolution images into small views wastes bandwidth and memory and causes visible scroll stutter — add a downsampling processor sized to the view, or request a smaller asset variant from the CDN.",
    }),
  );

  // Explicit timeouts — the default 60s reads as a hang on a bad connection.
  const setsTimeout = /(timeoutIntervalForRequest|timeoutIntervalForResource|\.timeoutInterval\s*=)/i.test(ctx.swift);
  checks.push(
    absence(ctx, {
      category: C,
      checkKey: "ios_request_timeout",
      label: "Explicit network timeouts set",
      status: setsTimeout ? "PASS" : "WARN",
      detail: setsTimeout
        ? "Explicit request/resource timeouts are configured."
        : "No explicit network timeout found, so requests use the 60-second default. On a weak connection that reads to the user as a frozen screen rather than a failure — set timeoutIntervalForRequest to something the UI can honestly wait for, and surface a retry.",
    }),
  );

  // Offline / cache fallback when the network is unavailable.
  // An app-level persistent store (e.g. a Bodega/Boutique SQLite timeline cache) is
  // also a fallback: it renders last-known content without any HTTP cache policy.
  // `waitsForConnectivity` waits and `useProtocolCachePolicy` is the default: neither shows
  // anything while the phone is offline.
  const cacheFallback = /(returnCacheDataElseLoad|returnCacheDataDontLoad|SQLiteStorageEngine|NSPersistent(?:CloudKit)?Container|\bModelContainer\b|\bimport\s+(?:Bodega|Boutique|SwiftData|CoreData|RealmSwift|GRDB|SQLite|SQLiteData|FirebaseFirestore|FirebaseFirestoreSwift)\b)/i.test(ctx.swift);
  checks.push(
    absence(ctx, {
      category: C,
      checkKey: "ios_offline_cache_fallback",
      label: "Serves cached data when offline",
      status: cacheFallback ? "PASS" : "WARN",
      detail: cacheFallback
        ? "The app keeps a local copy of its data (a cache-first request policy or an on-device store), so earlier content can still be shown when the connection drops."
        : "No offline cache-fallback policy or app-level offline store detected. Without returnCacheDataElseLoad or a saved copy of the last response, a brief connection drop can empty the UI instead of showing the last-known content.",
    }),
  );

  return checks;
}

// ── Code quality & delivery ─────────────────────────────────────────────────

function codeQualityChecks(ctx: IosContext): PulseScanCheckInput[] {
  const checks: PulseScanCheckInput[] = [];
  const C = CATEGORIES.CODE_QUALITY;
  const paths = ctx.snapshot.paths;
  const hasPbxproj = ctx.pbxproj.length > 0;

  // Test targets — read from the project file, not a top-level folder.
  const unitTargets = countMatches(ctx.pbxproj, /PRODUCT_BUNDLE_IDENTIFIER[^\n;]*Tests\b/);
  const testBundles = countMatches(ctx.pbxproj, /com\.apple\.product-type\.bundle\.unit-test/);
  const uiTestBundles = countMatches(ctx.pbxproj, /com\.apple\.product-type\.bundle\.ui-testing/);
  const testFiles = paths.filter((p) => /Tests?\/.*\.swift$|.*Tests?\.swift$/i.test(p) && !isVendoredPath(p)).length;

  checks.push({
    category: C,
    checkKey: "ios_test_target",
    label: "Unit test target present",
    status: !hasPbxproj ? "SKIPPED" : testBundles > 0 || unitTargets > 0 || testFiles > 0 ? "PASS" : "FAIL",
    detail: !hasPbxproj
      ? "Could not read project.pbxproj."
      : testBundles > 0 || unitTargets > 0 || testFiles > 0
        ? `Unit test target detected (${testFiles} test file${testFiles !== 1 ? "s" : ""}).`
        : `No unit test target and no test files anywhere in the repository (${ctx.swiftTotal} Swift files). Nothing verifies a change before it reaches the App Store, and with no CI either, every release rests on manual checking.`,
  });

  checks.push({
    category: C,
    checkKey: "ios_ui_test_target",
    label: "UI test target present",
    status: !hasPbxproj ? "SKIPPED" : uiTestBundles > 0 ? "PASS" : "WARN",
    detail: !hasPbxproj
      ? "Could not read project.pbxproj."
      : uiTestBundles > 0
        ? "XCUITest UI test target detected."
        : "No XCUITest target. A handful of UI tests over the critical paths (launch, sign-in, purchase) catch the regressions that unit tests structurally cannot.",
  });

  // Dependency pinning — the lockfile question, in native terms.
  const hasPodfile = paths.some((p) => /(^|\/)Podfile$/i.test(p));
  const hasPodLock = paths.some((p) => /(^|\/)Podfile\.lock$/i.test(p));
  const hasSpm = paths.some((p) => /(^|\/)Package\.swift$/i.test(p)) || /XCRemoteSwiftPackageReference/.test(ctx.pbxproj);
  const hasSpmLock = paths.some((p) => /Package\.resolved$/i.test(p));
  const unpinned = (hasPodfile && !hasPodLock) || (hasSpm && !hasSpmLock);
  const anyDeps = hasPodfile || hasSpm;
  checks.push({
    category: C,
    checkKey: "ios_dependency_pinning",
    label: "Dependencies pinned (Podfile.lock / Package.resolved)",
    status: !anyDeps ? "SKIPPED" : unpinned ? "FAIL" : "PASS",
    detail: !anyDeps
      ? "No CocoaPods or Swift Package Manager dependencies detected."
      : unpinned
        ? `Dependencies are declared but not pinned — ${hasPodfile && !hasPodLock ? "Podfile.lock is missing" : "Package.resolved is missing"}. Two builds from the same commit can resolve different versions, so a release is not reproducible and a bad upstream release lands silently.`
        : `Dependencies are fully pinned (${[hasPodLock && "Podfile.lock", hasSpmLock && "Package.resolved"].filter(Boolean).join(" + ")}), so builds are reproducible.`,
  });

  // Vendored dependency trees committed to git.
  const vendoredFiles = paths.filter((p) => /^(Pods|Carthage)\//i.test(p)).length;
  checks.push({
    category: C,
    checkKey: "ios_vendored_deps_committed",
    label: "Dependency sources not committed",
    status: vendoredFiles === 0 ? "PASS" : vendoredFiles > 200 ? "WARN" : "PASS",
    detail:
      vendoredFiles === 0
        ? "No vendored dependency tree committed — dependencies are resolved from the lockfile."
        : `${vendoredFiles} files under Pods/ or Carthage/ are committed (${Math.round((vendoredFiles / Math.max(paths.length, 1)) * 100)}% of the repository). Committing the dependency tree is a defensible choice for build determinism, but it bloats clones and turns every dependency bump into a large, unreviewable diff. With the lockfile committed it is redundant.`,
  });

  // Swift linting.
  const hasSwiftLint = paths.some((p) => /(^|\/)\.swiftlint\.ya?ml$/i.test(p)) || /SwiftLint/i.test(ctx.pbxproj);
  const hasSwiftFormat = paths.some((p) => /(^|\/)\.swiftformat$/i.test(p));
  checks.push({
    category: C,
    checkKey: "ios_swiftlint",
    label: "Swift linter configured (SwiftLint / swift-format)",
    status: hasSwiftLint || hasSwiftFormat ? "PASS" : "WARN",
    detail:
      hasSwiftLint || hasSwiftFormat
        ? `Swift linting configured (${hasSwiftLint ? "SwiftLint" : "swift-format"}).`
        : "No SwiftLint or swift-format configuration. A linter is how the force-unwrap, force-cast and file-length rules below get enforced continuously instead of found in review.",
  });

  // Crash-risk density. Credit a clean result — a readout that can only subtract is not trusted.
  // Shipped code only: a try! in an XCTest case cannot crash the app.
  const forceTry = countMatches(ctx.shipped, /\btry!/);
  const forceCast = countMatches(ctx.shipped, /\sas!\s/);
  const fatal = countMatches(ctx.shipped, /fatalError\s*\(/);
  const forceUrl = countMatches(ctx.shipped, /URL\(string:[^)]*\)!/);
  const crashRisk = forceTry + forceCast + fatal + forceUrl;
  // Per 1,000 LINES, not per file — a per-file rate is meaningless because file size
  // varies by orders of magnitude. Below MIN_DENSITY_LINES there is too little source
  // to derive a rate at all, so the check skips rather than reporting noise.
  const MIN_DENSITY_LINES = 200;
  const lines = ctx.shipped === "" ? 0 : ctx.shipped.split("\n").length;
  const per1kLines = lines > 0 ? (crashRisk / lines) * 1000 : 0;
  const tooSmall = lines < MIN_DENSITY_LINES;
  checks.push({
    category: C,
    checkKey: "ios_force_unwrap_density",
    label: "Force-unwrap / force-cast density",
    status: tooSmall ? "SKIPPED" : per1kLines <= 3 ? "PASS" : per1kLines <= 10 ? "WARN" : "FAIL",
    detail: tooSmall
      ? `Only ${lines} line${lines !== 1 ? "s" : ""} of Swift source available — too little to measure a meaningful density.`
      : `${crashRisk} crash-prone construct${crashRisk !== 1 ? "s" : ""} across ${lines.toLocaleString()} sampled lines — ${per1kLines.toFixed(1)} per 1,000 lines (try! ${forceTry}, as! ${forceCast}, fatalError ${fatal}, forced URL ${forceUrl}).${per1kLines <= 3 ? " That is a low density: these are the constructs that turn an unexpected server response into a crash, and this codebase largely avoids them." : " Each of these turns an unexpected value into a crash; prefer guard let / try? with a real failure path."}`,
  });

  // A networking layer that throws away the status code can't handle 401.
  // `statusCode: nil` is correct where there IS no HTTP response (bad URL, transport
  // error). It only discards the status when the same shipped file never passes a
  // real one through. Judged per shipped file, with HTTPURLResponse initialisers
  // removed, so a test stub `HTTPURLResponse(url:statusCode:...)` or an unrelated
  // `log(statusCode: code)` elsewhere cannot mask a discarding networking layer.
  // Lowercase start keeps type annotations like `statusCode: Int?` from counting; a parenthesised
  // expression such as `(response as? HTTPURLResponse)?.statusCode` does count.
  const propagatesStatus = (src: string) =>
    /statusCode:\s*(?!nil\b)(?:[a-z_][\w.?]*|\(\s*[a-z_])/.test(
      src.replace(/HTTPURLResponse\(\s*url:[\s\S]{0,200}?statusCode:/g, "HTTPURLResponse("),
    );
  const discardsStatus = Array.from(ctx.shippedByPath.values()).some(
    (src) => /statusCode:\s*nil/.test(src) && !propagatesStatus(src),
  );
  const readsStatus = /(httpResponse|response)\.statusCode/.test(ctx.swift);
  const hasRefreshEndpoint = /(refreshToken|auth\/refresh|\/refresh)/i.test(ctx.swift);
  checks.push({
    category: C,
    checkKey: "ios_http_status_discarded",
    label: "HTTP status codes propagated to error handling",
    status: discardsStatus && readsStatus ? "FAIL" : discardsStatus ? "WARN" : "PASS",
    detail:
      discardsStatus && readsStatus
        ? `The networking layer reads httpResponse.statusCode but then constructs its errors with statusCode: nil, so the status never reaches the caller. Nothing downstream can distinguish a 401 from a 500${hasRefreshEndpoint ? ", even though a token-refresh endpoint exists" : ""} — so an expired session surfaces as a generic error instead of triggering a refresh-and-retry, and any "token expired" branch can only work by string-matching a server message.`
        : discardsStatus
          ? "Errors are constructed with statusCode: nil in places. Propagate the HTTP status so callers can handle 401 and 429 distinctly from a generic failure."
          : "HTTP status codes are propagated into the error model.",
    evidence: discardsStatus && readsStatus ? "statusCode: nil at error construction" : undefined,
  });

  // Editor/OS cruft that a .gitignore would have caught.
  const dsStore = paths.filter((p) => /(^|\/)\.DS_Store$/.test(p)).length;
  const xcuserdata = paths.filter((p) => /xcuserdata\//.test(p)).length;
  const junk = dsStore + xcuserdata;
  checks.push({
    category: C,
    checkKey: "ios_committed_junk",
    label: "No editor / OS cruft committed",
    status: junk === 0 ? "PASS" : junk > 10 ? "WARN" : "PASS",
    detail:
      junk === 0
        ? "No .DS_Store or xcuserdata files committed."
        : `${junk} cruft file${junk !== 1 ? "s" : ""} committed (${dsStore} .DS_Store, ${xcuserdata} xcuserdata). xcuserdata carries per-developer schemes and breakpoints, so it causes avoidable merge conflicts. Add the standard Swift .gitignore.`,
  });

  return checks;
}
