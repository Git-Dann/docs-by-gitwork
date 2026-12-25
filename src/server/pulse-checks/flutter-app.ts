// ─────────────────────────────────────────────────────────────────────────────
// FLUTTER APP CHECK FAMILY — production readiness for a Dart/Flutter repo.
//
// Built from a hand review of a real client app (Fellas Android, 1,113 Dart files
// / 90,681 LOC, live on Google Play). Two of its findings are the reason this
// family exists at all, because both are invisible to every generic repo check and
// both recurred across three separate Fellas codebases:
//
//   1. The API host is selected by COMMENTING OUT lines in a Dart constants file.
//      The branch that ships had production commented out and staging active.
//   2. Auth tokens sit in SharedPreferences while flutter_secure_storage is present
//      in the same repo — used for the user's PASSWORD instead. The same inversion
//      appears in the native iOS app (Keychain holding the password, tokens in
//      UserDefaults), which is what makes it a house pattern worth a check.
//
// Same evidence model as ios-app.ts: config files are always read, Dart sources are
// sampled and relevance-ranked, and ABSENCE findings drop to LOW confidence (and so
// out of the score) when coverage is thin. See ios-app.ts for the full rationale.
// ─────────────────────────────────────────────────────────────────────────────

import { CATEGORIES } from "./categories";
import type { PulseScanCheckInput } from "@/types/pulse";
import { playTargetFloor, PLAY_TARGET_SDK_FLOOR } from "./android-app";
import { isVendoredPath, stripCStyleComments, type RepoSnapshot } from "./native-mobile";
import { loadsRemoteImages, movesLargeFiles, NO_LARGE_TRANSFERS, NO_REMOTE_IMAGES } from "./heavy-use";

const SOUND_ABSENCE_COVERAGE = 0.3;
const INCONCLUSIVE_NOTE =
  " (Based on a partial source sample, so this result is inconclusive and is not counted toward the score.)";

/**
 * Flutter 3 stable releases, newest first. Minor numbers skip (3.32, 3.35, 3.38…), so "how far
 * behind" is counted in releases, never by subtracting minors.
 * https://docs.flutter.dev/release/release-notes (read 23 Dec 2026)
 */
export const FLUTTER_STABLE_MINORS = [50, 47, 44, 41, 38, 35, 32, 29, 27, 24, 22, 19, 16, 13, 10, 7, 3, 0];
/** Stable releases behind before a pin is called stale. */
const FLUTTER_STALE_RELEASES = 3;

/**
 * What `flutter.targetSdkVersion` resolves to in a given Flutter 3 minor, from the Flutter
 * Gradle plugin at each release tag (packages/flutter_tools/gradle in github.com/flutter/flutter):
 * 34 in 3.24, 35 from 3.27, 36 from 3.35.
 */
function flutterDefaultTargetSdk(minor: number): number {
  return minor >= 35 ? 36 : minor >= 27 ? 35 : 34;
}

interface FlutterVersion {
  major: number;
  minor: number;
  /** An exact pin (FVM), or only the oldest version the pubspec allows. */
  exact: boolean;
}

function flutterVersion(ctx: Pick<FlutterContext, "fvm" | "pubspec">): FlutterVersion | null {
  const pin = /"(?:flutterSdkVersion|flutter)"\s*:\s*"(\d+)\.(\d+)/.exec(ctx.fvm) ?? /^\s*(\d+)\.(\d+)\.\d+\s*$/m.exec(ctx.fvm);
  if (pin) return { major: Number(pin[1]), minor: Number(pin[2]), exact: true };
  const environment = /^environment:[ \t]*\n((?:[ \t]+[^\n]*\n?|[ \t]*\n)+)/m.exec(ctx.pubspec)?.[1] ?? "";
  const lower = /^[ \t]+flutter:[ \t]*["']?(>=|\^)?[ \t]*(\d+)\.(\d+)/m.exec(environment);
  return lower ? { major: Number(lower[2]), minor: Number(lower[3]), exact: lower[1] === undefined } : null;
}

interface FlutterContext {
  snapshot: RepoSnapshot;
  /** Sampled Dart with comments stripped — use for CODE patterns. */
  dart: string;
  /** Sampled Dart verbatim — for signals that live IN comments (commented-out code, TODOs). */
  dartRaw: string;
  pubspec: string;
  pubspecLock: string;
  analysisOptions: string;
  androidManifest: string;
  buildGradle: string;
  fvm: string;
  dartTotal: number;
  dartRead: number;
  coverage: number;
}

function buildContext(snapshot: RepoSnapshot): FlutterContext {
  const isDart = (p: string) => /\.dart$/i.test(p) && !isVendoredPath(p);
  const dartTotal = snapshot.paths.filter(isDart).length;
  const read: string[] = [];
  let pubspec = "";
  let pubspecLock = "";
  let analysisOptions = "";
  let androidManifest = "";
  let buildGradle = "";
  let fvm = "";

  for (const [path, text] of snapshot.files) {
    if (isDart(path)) read.push(text);
    else if (/(^|\/)pubspec\.lock$/i.test(path)) pubspecLock += `\n${text}`;
    else if (/(^|\/)pubspec\.ya?ml$/i.test(path)) pubspec += `\n${text}`;
    else if (/(^|\/)analysis_options\.ya?ml$/i.test(path)) analysisOptions += `\n${text}`;
    else if (/(^|\/)AndroidManifest\.xml$/i.test(path)) androidManifest += `\n${text}`;
    else if (/(^|\/)build\.gradle(\.kts)?$/i.test(path)) buildGradle += `\n${text}`;
    else if (/(fvm_config\.json|\.fvmrc)$/i.test(path)) fvm += `\n${text}`;
  }

  const dartRaw = read.join("\n");
  return {
    snapshot,
    dart: stripCStyleComments(dartRaw),
    dartRaw,
    pubspec,
    pubspecLock,
    analysisOptions,
    androidManifest,
    buildGradle,
    fvm,
    dartTotal,
    dartRead: read.length,
    coverage: dartTotal === 0 ? 0 : read.length / dartTotal,
  };
}

function countMatches(haystack: string, re: RegExp): number {
  const m = haystack.match(new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`));
  return m ? m.length : 0;
}

function absence(ctx: FlutterContext, check: PulseScanCheckInput): PulseScanCheckInput {
  if (check.status === "PASS" || ctx.coverage >= SOUND_ABSENCE_COVERAGE) return check;
  return {
    ...check,
    detail: `${check.detail ?? ""}${INCONCLUSIVE_NOTE}`,
    confidence: "LOW",
    confidenceReason: `Read ${ctx.dartRead} of ${ctx.dartTotal} Dart files — not enough to prove an absence.`,
  };
}

/** Dependencies declared under `dependencies:` (not dev_dependencies). */
function productionDependencies(pubspec: string): string[] {
  const start = pubspec.search(/^dependencies:\s*$/m);
  if (start === -1) return [];
  const rest = pubspec.slice(start);
  const end = rest.search(/^(dev_dependencies|dependency_overrides|flutter):\s*$/m);
  const block = end === -1 ? rest : rest.slice(0, end);
  return Array.from(block.matchAll(/^ {2}([a-z0-9_]+):/gim)).map((m) => m[1]);
}

// ─────────────────────────────────────────────────────────────────────────────

export function evaluateFlutterChecks(snapshot: RepoSnapshot): PulseScanCheckInput[] {
  const ctx = buildContext(snapshot);
  return [
    ...environmentChecks(ctx),
    ...credentialChecks(ctx),
    ...releaseChecks(ctx),
    ...performanceChecks(ctx),
    ...qualityChecks(ctx),
  ];
}

// ── Environment & transport ─────────────────────────────────────────────────

function environmentChecks(ctx: FlutterContext): PulseScanCheckInput[] {
  const checks: PulseScanCheckInput[] = [];
  const C = CATEGORIES.SECURITY;

  // THE headline check. Look for a baseUrl-ish const whose value is a non-production
  // host, and for the tell-tale stack of commented-out alternatives beside it.
  const baseUrlDecl = /^\s*(?:const|final|static\s+const)\s+String\s+\w*[bB]aseU\w*\s*=\s*'([^']+)'/m.exec(ctx.dart);
  const activeHost = baseUrlDecl?.[1] ?? null;
  const commentedAlternatives = countMatches(
    ctx.dartRaw,
    /^\s*\/\/\s*(?:const|final|static\s+const)\s+String\s+\w*[bB]aseU\w*\s*=/m,
  );
  const NON_PROD = /(staging|\.test\.|test\.|dev\.|\.local|localhost|127\.0\.0\.1|ngrok|preprod|uat|sandbox)/i;
  const activeIsNonProd = activeHost !== null && NON_PROD.test(activeHost);
  const switchedByComment = commentedAlternatives > 0;

  checks.push({
    category: C,
    checkKey: "flutter_env_baseurl",
    label: "API environment is not selected by editing source",
    status: activeHost === null ? "SKIPPED" : activeIsNonProd ? "FAIL" : switchedByComment ? "WARN" : "PASS",
    detail:
      activeHost === null
        ? "No baseUrl constant found in the sampled Dart source."
        : activeIsNonProd
          ? `The active API base URL is a NON-PRODUCTION host: \`${activeHost}\`${switchedByComment ? `, with ${commentedAlternatives} alternative host${commentedAlternatives !== 1 ? "s" : ""} commented out beside it` : ""}. If a release was built from this state the app is talking to staging. Selecting the environment by editing a source line makes every release depend on someone remembering to swap it back — use --dart-define or Flutter flavors so the environment is a build input, not a code edit.`
          : switchedByComment
            ? `The API base URL points at production (\`${activeHost}\`), but ${commentedAlternatives} alternative host${commentedAlternatives !== 1 ? "s are" : " is"} commented out beside it — so the environment is chosen by editing source. That works until someone forgets to swap it back before a release. Move it to --dart-define or a flavor.`
            : `API base URL is a single production value (\`${activeHost}\`) with no commented-out alternatives.`,
    evidence: activeIsNonProd ? `Active baseUrl: ${activeHost}` : undefined,
  });

  // Cleartext HTTP, the Android counterpart of iOS's NSAllowsArbitraryLoads.
  const hasManifest = ctx.androidManifest.length > 0;
  const cleartext = /android:usesCleartextTraffic\s*=\s*"true"/i.test(ctx.androidManifest);
  const networkConfig = /android:networkSecurityConfig/i.test(ctx.androidManifest);
  checks.push({
    category: C,
    checkKey: "flutter_cleartext_traffic",
    label: "Cleartext HTTP disabled on Android",
    status: !hasManifest ? "SKIPPED" : cleartext ? "FAIL" : "PASS",
    detail: !hasManifest
      ? "No AndroidManifest.xml could be read."
      : cleartext
        ? `\`android:usesCleartextTraffic="true"\` permits plaintext HTTP app-wide, so any request can be downgraded and read on a hostile network.${networkConfig ? " A networkSecurityConfig is also present — scope the exception there and drop the blanket flag." : " Remove it, or scope a single host with a networkSecurityConfig."} Worth checking against the iOS side, which usually has ATS enforced — the two drifting apart is the common case.`
        : "Cleartext HTTP is not enabled app-wide.",
  });

  // Logging that is not compile-excluded from release.
  // `print` and `debugPrint` both write to the device log in a release build. `log()` from
  // dart:developer does not: a release runtime returns from it without writing anything
  // (Developer_log in the Dart SDK's runtime/lib/developer.cc), and a bare `log(` is as often the
  // one from dart:math.
  const logCalls = countMatches(ctx.dart, /(?:^|[^\w.])(?:print|debugPrint)\s*\(/);
  const debugGuards = countMatches(ctx.dart, /kDebugMode|kReleaseMode|kProfileMode/);
  const unguarded = logCalls > 10 && debugGuards === 0;
  checks.push(
    absence(ctx, {
      category: C,
      checkKey: "flutter_release_logging",
      label: "Logging excluded from release builds",
      status: unguarded ? "FAIL" : "PASS",
      detail: unguarded
        ? `${logCalls} \`print\`/\`debugPrint\` call sites and no kDebugMode/kReleaseMode guard anywhere. Neither is removed from a release build, so whatever they print is written to the device log. Wrap diagnostics in \`if (kDebugMode)\`, or use \`log()\` from \`dart:developer\`, which does nothing in release.`
        : "Few or no `print` calls, or they sit behind a build-mode flag.",
    }),
  );

  // Development endpoints left in shipped source.
  const devEndpoints: string[] = [];
  if (/ngrok(-free)?\.(app|io)/i.test(ctx.dartRaw)) devEndpoints.push("an ngrok tunnel URL");
  if (/https?:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)/i.test(ctx.dartRaw)) devEndpoints.push("a localhost endpoint");
  checks.push({
    category: C,
    checkKey: "flutter_dev_endpoints",
    label: "No development endpoints in shipped source",
    status: ctx.dartRaw === "" ? "SKIPPED" : devEndpoints.length > 0 ? "WARN" : "PASS",
    detail:
      ctx.dartRaw === ""
        ? "No Dart source could be read."
        : devEndpoints.length > 0
          ? `Development endpoints present in source: ${devEndpoints.join("; ")}. Even commented out these are worth removing — they document the team's internal hosts to anyone who unpacks the app, and they are exactly what gets uncommented by accident.`
          : "No ngrok or localhost endpoints found in the sampled source.",
  });

  return checks;
}

// ── Credential storage ──────────────────────────────────────────────────────

function credentialChecks(ctx: FlutterContext): PulseScanCheckInput[] {
  const checks: PulseScanCheckInput[] = [];
  const C = CATEGORIES.SECRETS_KEYS;

  const hasSecureStorage =
    /flutter_secure_storage|FlutterSecureStorage/.test(ctx.dart) || /flutter_secure_storage/.test(ctx.pubspec);
  const tokenInPrefs =
    /(?:sharedPreferences|prefs|_prefs)\s*\.\s*(?:get|set)String\s*\(\s*'[^']*(?:access|refresh|auth|id)[Tt]oken/i.test(ctx.dart) ||
    /SharedPreferences[\s\S]{0,200}?(accessToken|refreshToken|authToken)/i.test(ctx.dart);

  checks.push({
    category: C,
    checkKey: "flutter_token_storage",
    label: "Auth tokens stored in secure storage",
    status: tokenInPrefs ? "FAIL" : hasSecureStorage ? "PASS" : "WARN",
    detail: tokenInPrefs
      ? `Auth token keys are read from or written to SharedPreferences. On Android that is a plaintext XML file in app-private storage — readable on a rooted device and via ADB backup where allowed; on iOS it is a plist in the app container, included in unencrypted backups.${hasSecureStorage ? " `flutter_secure_storage` is ALREADY a dependency in this project, so the secure store exists and the tokens simply were not moved into it — a migration that was started and left unfinished." : " Add `flutter_secure_storage` and keep session material there."}`
      : hasSecureStorage
        ? "flutter_secure_storage is in use and no token keys were found in SharedPreferences."
        : ctx.pubspec === ""
          ? "pubspec.yaml could not be read, and neither flutter_secure_storage nor token persistence was located in the sampled Dart source — confirm where the session token is kept."
          : "No secure storage package and no token persistence located in the sampled source — confirm where the session token is kept.",
    evidence: tokenInPrefs ? "Token key accessed via SharedPreferences" : undefined,
  });

  // Retaining the password is never necessary, secure store or not.
  const passwordPersisted =
    /(?:write|setString|save)\s*\([^)]{0,120}(?:password|_kSavedPassword|remember_password)/i.test(ctx.dart) ||
    /(?:key\s*:\s*)?['"][\w.]*(?:saved|remember)[\w.]*password[\w.]*['"]/i.test(ctx.dart);
  checks.push({
    category: C,
    checkKey: "flutter_password_retention",
    label: "User password is not persisted on device",
    status: passwordPersisted ? "FAIL" : "PASS",
    detail: passwordPersisted
      ? "The user's password appears to be written to on-device storage, typically for a \"remember me\" feature. Secure storage is the right place for secrets, but a password never needs to be retained at all: keep a refresh token and re-authenticate with that. Retaining it widens the blast radius of any device compromise to the user's actual credential, which is very often reused elsewhere."
      : "No on-device password persistence detected.",
    evidence: passwordPersisted ? "Password written to on-device storage" : undefined,
  });

  // Firebase config committed — not a leak, but the key wants restricting.
  const firebaseConfigCommitted = ctx.snapshot.paths.some(
    (p) => /(^|\/)(google-services\.json|GoogleService-Info\.plist)$/i.test(p) && !isVendoredPath(p),
  );
  checks.push({
    category: C,
    checkKey: "flutter_firebase_config_committed",
    label: "Firebase config keys are restricted",
    status: firebaseConfigCommitted ? "WARN" : "PASS",
    detail: firebaseConfigCommitted
      ? "A Firebase config file (google-services.json / GoogleService-Info.plist) is committed. This is NOT a leak — Google ships these in every app binary and treats them as public identifiers, so rotating achieves nothing. The action is confirming in the Google Cloud console that the API key is restricted to this app's package/bundle id and to the APIs it actually needs; an unrestricted key is callable by anyone who unpacks the app."
      : "No Firebase config files committed.",
  });

  return checks;
}

// ── Release / store readiness ───────────────────────────────────────────────

function releaseChecks(ctx: FlutterContext): PulseScanCheckInput[] {
  const checks: PulseScanCheckInput[] = [];
  const C = CATEGORIES.APP_STORE;
  const hasGradle = ctx.buildGradle.length > 0;

  // Play's target-API floor is a hard upload gate.
  // Read from the app module when it was fetched: a plugin's own build.gradle does not set
  // what the store sees.
  const appGradle = [...ctx.snapshot.files].filter(([p]) => /(^|\/)android\/app\/build\.gradle(\.kts)?$/i.test(p)).map(([, t]) => t).join("\n");
  const gradle = stripCStyleComments(appGradle || ctx.buildGradle);
  const { floor, device } = playTargetFloor(ctx.androidManifest);
  const targetMatch = /targetSdk(?:Version)?\s*[= (]\s*(\d+)/.exec(gradle);
  const inheritsFromFlutter = /targetSdk(?:Version)?\s*[= (]\s*flutter\.targetSdkVersion/.test(gradle);
  const version = flutterVersion(ctx);
  const versionName = version ? `${version.major}.${version.minor}` : "";
  const inherited = version && version.major === 3 ? flutterDefaultTargetSdk(version.minor) : version && version.major > 3 ? null : version ? 33 : null;
  // `flutter: ">=3.24.0"` is the oldest version allowed, not the one the release was built with:
  // enough to pass on, not enough to fail on.
  const inheritedKnown = inherited !== null && (version!.exact || inherited >= floor);
  const target = targetMatch ? Number(targetMatch[1]) : inheritsFromFlutter && inheritedKnown ? inherited : null;
  const source = targetMatch ? "" : ` (the default of Flutter ${versionName}${version?.exact ? "" : " and later"})`;
  checks.push({
    category: C,
    checkKey: "flutter_target_sdk",
    label: "Android targetSdk meets Play's floor",
    status: !hasGradle
      ? "SKIPPED"
      : target === null
        ? inheritsFromFlutter ? "INCONCLUSIVE" : "SKIPPED"
        : target >= floor ? "PASS" : "FAIL",
    detail: !hasGradle
      ? "No build.gradle could be read."
      : target === null
        ? inheritsFromFlutter
          ? `targetSdk comes from the Flutter version used to build (\`flutter.targetSdkVersion\`), and the code does not say which version that is. Google Play requires ${PLAY_TARGET_SDK_FLOOR} for updates, which is the default from Flutter 3.35. Check the version your release build uses.`
          : "No targetSdk declaration found."
        : target >= floor
          ? `targetSdk ${target}${source} meets Google Play's current floor of ${floor}${device ? ` for ${device}` : ""}.`
          : `targetSdk ${target}${source} is below Google Play's floor of ${floor}${device ? ` for ${device}` : ""}. Play REJECTS app updates below the floor, so no release can be shipped until this rises — which for a Flutter app usually means upgrading the Flutter SDK first.`,
  });

  // Flutter SDK currency, from an FVM pin or the environment constraint.
  const pinned = version?.exact ? version : null;
  const behind = pinned === null || pinned.major > 3
    ? null
    : pinned.major < 3
      ? FLUTTER_STABLE_MINORS.length
      : FLUTTER_STABLE_MINORS.filter((m) => m > pinned.minor).length;
  const stale = behind !== null && behind >= FLUTTER_STALE_RELEASES;
  checks.push({
    category: C,
    checkKey: "flutter_sdk_currency",
    label: "Flutter SDK pin is current",
    status: pinned === null ? "SKIPPED" : stale ? "WARN" : "PASS",
    detail:
      pinned === null
        ? "No pinned Flutter SDK version found (no FVM config)."
        : stale
          ? `Flutter is pinned to ${versionName}.x, ${behind} stable releases behind. An old pin caps the Android targetSdk the toolchain will produce, which is how a project ends up unable to upload to Play, and leaves engine-level security fixes unapplied.`
          : `Flutter is pinned to ${versionName}.x, which is ${behind ? `${behind} stable release${behind === 1 ? "" : "s"} behind the newest` : "current"}.`,
  });

  // R8 / resource shrinking on release.
  const explicitShrink = /minifyEnabled\s+true|isMinifyEnabled\s*=\s*true|shrinkResources\s+true/i.test(ctx.buildGradle);
  // The Flutter Gradle plugin itself sets isMinifyEnabled = true and isShrinkResources
  // on the release build type (FlutterPlugin.kt, unless built with --no-shrink), so a
  // module applying it that never sets minifyEnabled false IS shrunk.
  const flutterPluginDefault =
    /dev\.flutter\.flutter-gradle-plugin|flutter_tools\/gradle\/flutter\.gradle/.test(ctx.buildGradle) &&
    !/minifyEnabled\s*(?:=\s*)?false|isMinifyEnabled\s*=\s*false/i.test(ctx.buildGradle);
  const shrinks = explicitShrink || flutterPluginDefault;
  checks.push({
    category: C,
    checkKey: "flutter_release_shrinking",
    label: "Release build shrinks code and resources",
    status: !hasGradle ? "SKIPPED" : shrinks ? "PASS" : "WARN",
    detail: !hasGradle
      ? "No build.gradle could be read."
      : shrinks
        ? "Release builds enable R8 minification and/or resource shrinking."
        : "The release build type sets neither `minifyEnabled true` nor `shrinkResources true`. Dart is AOT-compiled so the Dart side is unaffected, but the Java/Kotlin layer and unused resources ship at full size — a straightforward download-size win, and it strips plugin class names from the artefact.",
  });

  return checks;
}

// ── Performance, caching & metered networks ─────────────────────────────────
//
// This group exists because a client reported the app was slow on low data. On
// Flutter the usual causes are: no HTTP response cache, no image cache, progressive
// video instead of HLS, and no adaptation to a metered connection.

function performanceChecks(ctx: FlutterContext): PulseScanCheckInput[] {
  const checks: PulseScanCheckInput[] = [];
  const C = CATEGORIES.PERFORMANCE;

  const cacheInterceptor = /dio_cache|DioCacheInterceptor|CacheOptions|CacheInterceptor|HiveCacheStore/i.test(
    `${ctx.dart}\n${ctx.pubspec}`,
  );
  checks.push(
    absence(ctx, {
      category: C,
      checkKey: "flutter_response_cache",
      label: "HTTP response caching configured",
      status: cacheInterceptor ? "PASS" : "WARN",
      detail: cacheInterceptor
        ? "An HTTP response cache is configured on the client."
        : "No HTTP response cache found. Without one, every screen refetches the same list and detail payloads on each visit — cheap on wifi, and the main reason an app feels slow on a weak or metered connection. `dio_cache_interceptor` with a disk store is the usual fix.",
    }),
  );

  const imageCache = /cached_network_image|CachedNetworkImage|flutter_cache_manager/i.test(
    `${ctx.dart}\n${ctx.pubspec}`,
  );
  const remoteImages = loadsRemoteImages(ctx.dart);
  checks.push(
    absence(ctx, {
      category: C,
      checkKey: "flutter_image_cache",
      label: "Image caching in place",
      status: imageCache ? "PASS" : remoteImages ? "WARN" : "SKIPPED",
      detail: imageCache
        ? "A caching image loader is in use, so images are not refetched on every appearance."
        : !remoteImages
        ? NO_REMOTE_IMAGES
        : "No image caching detected. Flutter's `Image.network` caches only in memory, so scrolling back through a feed refetches full-size images — expensive on a metered connection. Use `cached_network_image`.",
    }),
  );

  const playsVideo = /video_player|VideoPlayerController|better_player|chewie|AVPlayer/i.test(
    `${ctx.dart}\n${ctx.pubspec}`,
  );
  const usesHls = /\.m3u8|hls_parser|HlsPlaylist/i.test(`${ctx.dart}\n${ctx.pubspec}`);
  const usesProgressive = /\.mp4/i.test(ctx.dart);
  checks.push(
    absence(ctx, {
      category: C,
      checkKey: "flutter_adaptive_streaming",
      label: "Video uses adaptive-bitrate streaming (HLS)",
      status: !playsVideo ? "SKIPPED" : usesHls ? "PASS" : usesProgressive ? "FAIL" : "WARN",
      detail: !playsVideo
        ? "No video playback detected."
        : usesHls
          ? "HLS playback detected — the player can adapt bitrate to available bandwidth."
          : usesProgressive
            ? "Video is played from progressive .mp4 URLs with no HLS manifest. A progressive file has ONE fixed bitrate, so on a weak or metered connection the player cannot step down — it just buffers. In a video-led app, that is what people on slow connections notice."
            : "Video playback detected but no media URLs found in the sampled source — confirm whether delivery is HLS.",
    }),
  );

  // Metered-connection handling, including the case where the guard was commented out.
  const checksConnectivity = /Connectivity\(\)|connectivity_plus|ConnectivityResult/i.test(ctx.dart);
  const guardsCellular =
    /ConnectivityResult\.mobile|isMobileData|allowMobileData|meteredConnection|useCellular\w*|hasCellular|isUnmetered|NetworkCapability\.(?:cellular|unmetered)/i.test(ctx.dart);
  // Count commented-out guards independently of live ones. Reporting only
  // "commented AND no live guard" hid the real defect on a real app: the download
  // path's guard was commented out while an unrelated screen still had one, so the
  // check passed and the "used all my data" cause stayed invisible. Partial
  // disablement is its own state and deserves its own verdict.
  const commentedGuards = countMatches(
    ctx.dartRaw,
    /^\s*\/\/[^\n]*(ConnectivityResult\.mobile|isMobileData|MobileData)/im,
  );
  const largeFiles = movesLargeFiles(ctx.dart, ctx.pubspec);
  const status = commentedGuards > 0 && !guardsCellular
    ? "FAIL"
    : commentedGuards > 0
      ? "WARN"
      : guardsCellular
        ? "PASS"
        : largeFiles
          ? "WARN"
          : "SKIPPED";
  checks.push(
    absence(ctx, {
      category: C,
      checkKey: "flutter_metered_network",
      label: "Adapts to metered / cellular connections",
      status,
      detail:
        commentedGuards > 0 && !guardsCellular
          ? `A cellular/metered-data guard exists in the source but is COMMENTED OUT (${commentedGuards} line${commentedGuards !== 1 ? "s" : ""}), and no live guard remains — so the shipped app ignores the user's mobile-data setting entirely and downloads proceed on cellular regardless. This is the most direct cause of a "used all my data" or "slow on low data" complaint, and it is invisible to any check that only reads live code.`
          : commentedGuards > 0
            ? `Cellular/metered guards are present in some paths but COMMENTED OUT in others (${commentedGuards} commented line${commentedGuards !== 1 ? "s" : ""}). Metered-data handling is therefore partial: whichever path had its guard disabled — typically downloads — now transfers on cellular regardless of the user's setting, while other screens still respect it. Inconsistent is worse than either, because the setting appears to work.`
            : guardsCellular
              ? "Cellular/metered connections are detected and gated on before heavy transfers."
              : !largeFiles
              ? NO_LARGE_TRANSFERS
              : checksConnectivity
                ? "Connectivity is checked, but only for online/offline — nothing distinguishes a metered cellular link from wifi, so large downloads and high-bitrate playback proceed identically on both."
                : "No connectivity or metered-network handling detected. Large transfers will behave identically on wifi and cellular.",
      evidence: commentedGuards > 0 ? `${commentedGuards} cellular guard line(s) commented out` : undefined,
    }),
  );

  return checks;
}

// ── Quality & delivery ──────────────────────────────────────────────────────

function qualityChecks(ctx: FlutterContext): PulseScanCheckInput[] {
  const checks: PulseScanCheckInput[] = [];
  const C = CATEGORIES.CODE_QUALITY;
  const paths = ctx.snapshot.paths;

  // Tests, measured against codebase size — one template file is not a test suite.
  const testFiles = paths.filter((p) => /^test\/.*_test\.dart$|_test\.dart$/i.test(p) && !isVendoredPath(p)).length;
  const onlyTemplate =
    testFiles <= 1 && paths.some((p) => /^test\/widget_test\.dart$/i.test(p));
  checks.push({
    category: C,
    checkKey: "flutter_test_coverage",
    label: "Test suite proportionate to the codebase",
    status: ctx.dartTotal === 0 ? "SKIPPED" : testFiles === 0 || onlyTemplate ? "FAIL" : testFiles < ctx.dartTotal / 50 ? "WARN" : "PASS",
    detail:
      ctx.dartTotal === 0
        ? "No Dart source found."
        : testFiles === 0
          ? `No test files against ${ctx.dartTotal} Dart files. Nothing verifies a change before it reaches the store.`
          : onlyTemplate
            ? `The only test file is Flutter's generated \`test/widget_test.dart\`, against ${ctx.dartTotal} Dart files — so there is effectively no test suite, and the one file present makes it look like there is.`
            : `${testFiles} test file${testFiles !== 1 ? "s" : ""} against ${ctx.dartTotal} Dart files.`,
  });

  // Lockfile.
  const hasLock = paths.some((p) => /(^|\/)pubspec\.lock$/i.test(p));
  checks.push({
    category: C,
    checkKey: "flutter_dependency_pinning",
    label: "Dependencies pinned (pubspec.lock committed)",
    status: ctx.pubspec === "" && !hasLock ? "SKIPPED" : hasLock ? "PASS" : "FAIL",
    detail:
      ctx.pubspec === "" && !hasLock
        ? "No pubspec found."
        : hasLock
          ? "pubspec.lock is committed, so builds resolve identical dependency versions."
          : "pubspec.lock is not committed. Two builds from the same commit can resolve different package versions, so a release is not reproducible and a bad upstream publish lands silently. Applications should always commit the lockfile.",
  });

  // Git dependencies tracking a moving branch.
  const gitRefs = Array.from(ctx.pubspec.matchAll(/ref:\s*([\w.\-/]+)/g)).map((m) => m[1]);
  const movingRefs = gitRefs.filter((r) => !/^[0-9a-f]{7,40}$/i.test(r) && !/^v?\d+\.\d+/.test(r));
  checks.push({
    category: C,
    checkKey: "flutter_unpinned_git_dep",
    label: "Git dependencies pinned to a commit",
    status: ctx.pubspec === "" ? "SKIPPED" : movingRefs.length > 0 ? "WARN" : "PASS",
    detail:
      ctx.pubspec === ""
        ? "No pubspec found."
        : movingRefs.length > 0
          ? `${movingRefs.length} git dependenc${movingRefs.length !== 1 ? "ies track" : "y tracks"} a moving branch rather than a commit or tag (${movingRefs.slice(0, 3).join(", ")}). pubspec.lock pins the resolved commit today, so builds are reproducible — but the next \`pub upgrade\` silently takes whatever that branch has become, from a repository you do not control.`
          : "No git dependencies, or all are pinned to a commit or tag.",
    evidence: movingRefs.length > 0 ? `ref: ${movingRefs.slice(0, 3).join(", ")}` : undefined,
  });

  // Test/mock libraries shipping in the production dependency set.
  const TEST_ONLY = ["faker", "mockito", "mocktail", "test", "flutter_test", "build_runner", "fake_async"];
  const prodDeps = productionDependencies(ctx.pubspec);
  const leaked = prodDeps.filter((d) => TEST_ONLY.includes(d));
  checks.push({
    category: C,
    checkKey: "flutter_dev_deps_in_prod",
    label: "No test-only packages in production dependencies",
    status: ctx.pubspec === "" ? "SKIPPED" : leaked.length > 0 ? "WARN" : "PASS",
    detail:
      ctx.pubspec === ""
        ? "No pubspec found."
        : leaked.length > 0
          ? `${leaked.length} test-only package${leaked.length !== 1 ? "s are" : " is"} declared under \`dependencies\` rather than \`dev_dependencies\`: ${leaked.join(", ")}. They are compiled into the shipped app, adding size and, in the case of fake-data generators, making it possible for placeholder content to reach a real screen.`
          : "No test-only packages in the production dependency set.",
  });

  // Dart analyzer configuration — the Dart equivalent of a linter config.
  const hasLints = /include:\s*package:(flutter_lints|lints|very_good_analysis)/i.test(ctx.analysisOptions);
  const hasRules = /^\s*rules:/m.test(ctx.analysisOptions);
  // Present in the tree but not read (config cap, fetch failure) is not "missing".
  const analysisOptionsUnread =
    ctx.analysisOptions === "" &&
    ctx.snapshot.paths.some((p) => /(^|\/)analysis_options\.ya?ml$/i.test(p) && !isVendoredPath(p));
  checks.push({
    category: C,
    checkKey: "flutter_analyzer_lints",
    label: "Dart analyzer lint set configured",
    status: analysisOptionsUnread ? "INCONCLUSIVE" : ctx.analysisOptions === "" ? "FAIL" : hasLints || hasRules ? "PASS" : "WARN",
    detail:
      ctx.analysisOptions === ""
        ? analysisOptionsUnread
          ? "analysis_options.yaml exists in the repository but could not be read in this scan, so its lint configuration was not checked."
          : "No analysis_options.yaml. The Dart analyzer runs with defaults only, so the lint rules that would catch unawaited futures, dead null-aware operators and unused imports are off."
        : hasLints || hasRules
          ? "analysis_options.yaml configures a lint set."
          : "analysis_options.yaml exists but includes no lint package and defines no rules, so it is not actually enforcing anything.",
  });

  // Screen-reader support.
  const semantics = countMatches(ctx.dart, /Semantics\s*\(|semanticsLabel\s*:|semanticLabel\s*:/);
  const interactive = countMatches(
    ctx.dart,
    /(?:^|[^\w])(?:GestureDetector|InkWell|ElevatedButton|TextButton|IconButton|OutlinedButton)\s*\(/,
  );
  checks.push(
    absence(ctx, {
      category: CATEGORIES.ACCESSIBILITY,
      checkKey: "flutter_semantics",
      label: "Screen-reader labels on interactive elements",
      status:
        interactive === 0 ? "SKIPPED" : semantics === 0 ? "FAIL" : semantics / interactive >= 0.2 ? "PASS" : "WARN",
      detail:
        interactive === 0
          ? "No interactive widgets found in the sampled source."
          : semantics === 0
            ? `${interactive} interactive widget${interactive !== 1 ? "s" : ""} found with no Semantics or semanticLabel in the sampled source. TalkBack and VoiceOver will announce icon-only controls as unlabelled buttons, which makes the app effectively unusable with a screen reader.`
            : semantics / interactive >= 0.2
              ? `${semantics} semantic label${semantics !== 1 ? "s" : ""} across ${interactive} interactive widgets.`
              : `Only ${semantics} semantic label${semantics !== 1 ? "s" : ""} across ${interactive} interactive widgets. Icon-only controls need an explicit label or a screen reader announces them as just "button".`,
    }),
  );

  // Feature code commented out in shipped source — a behaviour change hiding as a diff.
  const commentedFeature = countMatches(
    ctx.dartRaw,
    // The TODO must sit above commented-out code (up to two continuation comment
    // lines between). Matching the TODO text alone counted notes like
    // '// TODO: Temporary typedef ...' above live code, contradicting the detail.
    /^\s*\/\/\s*TODO[^\n]{0,120}(re-?enable|reenable|restore|uncomment|temporar)[^\n]*\n(?:[ \t]*\/\/[^\n]*\n){0,2}?\s*\/\/\s*(?:[\w$<>?,]+\s+){0,2}[\w.$]+\s*[(=:]/im,
  );
  checks.push({
    category: C,
    checkKey: "flutter_commented_features",
    label: "No disabled features left commented out",
    status: ctx.dartRaw === "" ? "SKIPPED" : commentedFeature > 0 ? "WARN" : "PASS",
    detail:
      ctx.dartRaw === ""
        ? "No Dart source could be read."
        : commentedFeature > 0
          ? `${commentedFeature} "re-enable later" TODO${commentedFeature !== 1 ? "s" : ""} found beside commented-out code. Disabling a feature by commenting it out changes shipped behaviour while leaving no trace in the UI, no flag to flip and nothing that expires — so it survives far longer than intended, and the next person reading the file finds the logic and assumes it runs. Use a feature flag or remote config instead.`
          : "No commented-out features awaiting re-enablement.",
    evidence: commentedFeature > 0 ? `${commentedFeature} re-enable TODO(s)` : undefined,
  });

  return checks;
}
