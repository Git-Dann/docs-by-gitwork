import { describe, expect, it } from "vitest";
import { issuePrompt } from "@/lib/pulse-fix-prompt";
import { buildIssues } from "@/lib/pulse-issues";
import { CHECKS_REGISTRY } from "@/server/checks-registry";
import { RETIRED_CHECKS } from "@/server/pulse-checks/catalogue-compat";
import { decideRelevance, relevanceRuleFor, type ProductFeature, type RepoShape } from "@/server/pulse-checks/check-relevance";
import { ECOSYSTEMS, ecosystemOf, type Ecosystem } from "@/server/pulse-checks/ecosystem";
import { ECOSYSTEM_FIXES, GUIDANCE, guidanceFor, withGuidance } from "@/server/pulse-checks/guidance";
import { nativeSkipReason } from "@/server/pulse-checks/native-mobile";
import type { PulsePlatform } from "@/server/pulse-checks/platform-applicability";

/** Tools and files that belong to one language only. A tool several languages use (Playwright, Semgrep) isn't here. */
const TOOLS: Record<Ecosystem, RegExp> = {
  js: /\b(npm|npx|pnpm|yarn|package\.json|package-lock|node_modules|Node|Next\.js|NextAuth|Express|express-rate-limit|Hono|ESLint|eslint|biome|Biome|Prettier|prettier|Zod|zod|Vitest|vitest|Jest|Husky|husky|lint-staged|jscpd|tsc|tsconfig|TypeScript|process\.env|pino|winston|helmet|multer|axios|AbortSignal|timingSafeEqual|jsonwebtoken|BullMQ|Prisma|Drizzle|React|knip|madge|evalite|setup-node|console\.log|useEffect|dangerouslySetInnerHTML|DOMPurify)\b/,
  python: /\b(Ruff|ruff|pytest|pyproject|requirements\.txt|pip|pip-audit|pip-compile|mypy|pyright|Django|django|Flask|FastAPI|Pydantic|pydantic|SQLAlchemy|Alembic|Celery|gunicorn|Gunicorn|Uvicorn|structlog|PyJWT|hmac\.compare_digest|PyPI|pypi|pylint|__pycache__|setup-python|manage\.py|os\.environ)\b/,
  php: /\b(Composer|composer|Packagist|packagist|PHPStan|phpstan|Larastan|Pint|pint|PHPUnit|phpunit|Pest|Psalm|psalm|Laravel|artisan|Symfony|Eloquent|Doctrine|Guzzle|Monolog|setup-php|php\.ini|PHP_CodeSniffer|PHPMD|hash_equals|GrumPHP)\b/,
  ruby: /\b(Rails|RuboCop|rubocop|Gemfile|RSpec|Brakeman|bundler-audit|Sidekiq|Rack::Attack|RubyGems)\b/,
  go: /\b(golangci-lint|govulncheck|go\.mod|go\.sum|gofmt|gomod|log\/slog|go (?:test|vet|build|mod))\b/,
  java: /\b(Spring|pom\.xml|Maven has|JUnit|Checkstyle|SpotBugs|Logback|Hibernate)\b/,
  dotnet: /\b(NuGet|dotnet|xUnit|ASP\.NET|Roslyn|csproj)\b/,
  rust: /\b(cargo|Cargo|clippy|rustfmt|crates\.io)\b/,
  android: /\b(Detekt|detekt|ktlint|ktfmt|gradlew|Gradle|Android Lint|libs\.versions\.toml|Timber|Jetpack Compose|composeTestRule|Play Console|build\.gradle)\b/,
  swift: /\b(SwiftLint|swiftlint|SwiftFormat|swift-format|xcodebuild|Xcode|CocoaPods|Podfile|Package\.swift|Package\.resolved|SwiftUI|DerivedData)\b/,
  dart: /\b(flutter|dart (?:format|fix)|pubspec|pub\.dev|analysis_options|flutter_lints|Melos)\b/,
};

/** Builds that contain another: a Flutter app has a Gradle and an Xcode project inside it, and Android tests run on JUnit. */
const SHARES: Partial<Record<Ecosystem, Ecosystem[]>> = { dart: ["android", "swift"], android: ["java"], java: ["android"] };
/** React Native too, but only in the checks about its two native projects. */
const NATIVE_HALF = /^rn_/;

/**
 * Checks that are ABOUT one tool or framework, so its name in the fix is the subject and not a stray.
 * They only fail where that thing was found: TypeScript settings, an npm install script, a
 * committed `node_modules`, a browser bundle (any language's site can have one), Python's `pickle`.
 */
const ABOUT_ONE_TOOL = (key: string) => /^svc_(django|rails|laravel|spring|express)_/.test(key) || [
  "has_typescript", "vibe_node_modules_not_committed", "vibe_depth_strict_types", "vibe_depth_no_unexplained_type_suppression",
  "vibe_depth_ui_error_boundary", "pulse_install_lifecycle_risk", "web_security_headers_middleware", "obs_x_uncaught_handler",
  "perf_depth_web_vitals_telemetry", "perf_depth_route_code_splitting", "perf_depth_bundle_budget",
  "web_unsafe_deserialization", "web_debug_mode_enabled",
].includes(key);

const ALL_FEATURES: ReadonlySet<ProductFeature> = new Set<ProductFeature>([
  "payments", "accounts", "saas_multitenant", "ecommerce", "ai_features", "sends_email", "public_api",
  "marketing_content", "i18n", "user_content", "supabase", "firebase", "mobile_app",
]);

const SERVER: [PulsePlatform, RepoShape][] = [["WEB_APP", "web"], ["SAAS", "web"], ["API_BACKEND", "backend"]];
const WHERE: Record<Ecosystem, [PulsePlatform, RepoShape][]> = {
  js: [...SERVER, ["CLI_TOOL", "cli"], ["CROSS_PLATFORM_MOBILE", "react-native"], ["CHROME_EXTENSION", "chrome-extension"]], python: SERVER, php: SERVER, ruby: SERVER, go: SERVER, java: SERVER, dotnet: SERVER, rust: SERVER,
  android: [["ANDROID_APP", "android"]], swift: [["IOS_APP", "ios"]], dart: [["CROSS_PLATFORM_MOBILE", "flutter"], ["IOS_APP", "flutter"], ["ANDROID_APP", "flutter"]],
};

const active = CHECKS_REGISTRY.filter((r) => !r.key.startsWith("standards_") && !(r.key in RETIRED_CHECKS)).map((r) => r.key);

const canShow = (checkKey: string, [platform, shape]: [PulsePlatform, RepoShape]) => {
  const rule = relevanceRuleFor(checkKey);
  if (!rule?.surface.startsWith("REPO_") || nativeSkipReason(checkKey, shape === "ios" || shape === "android" || shape === "flutter" ? shape : null)) return false;
  return decideRelevance({ checkKey, status: "FAIL", confidence: "HIGH" }, rule, { platform, target: { kind: "repo", shape }, features: ALL_FEATURES }).show;
};
/** Every check that can come back failing on a repository of this kind. */
const shownOn = (where: [PulsePlatform, RepoShape][]) => active.filter((k) => where.some((w) => canShow(k, w)));

const fixOf = (checkKey: string, e: Ecosystem | null) => guidanceFor({ checkKey, status: "FAIL" }, e)?.fix ?? "";

function strayTools(where: [PulsePlatform, RepoShape][], e: Ecosystem | null): string[] {
  const own = e ? [e, ...(SHARES[e] ?? [])] : [];
  return shownOn(where).filter((k) => !ABOUT_ONE_TOOL(k)).flatMap((key) => {
    const fix = fixOf(key, e);
    return ECOSYSTEMS.filter((o) => !own.includes(o) && !(NATIVE_HALF.test(key) && (o === "android" || o === "swift")) && TOOLS[o].test(fix)).map((o) => `${key}: ${fix.match(TOOLS[o])![0]} (${o})`);
  });
}

describe("advice fits the project's language", () => {
  it.each(ECOSYSTEMS.map((e) => [e]))("%s: no fix names a tool that belongs only to another language", (e) => {
    expect(shownOn(WHERE[e]).length).toBeGreaterThan(50);
    expect(strayTools(WHERE[e], e)).toEqual([]);
  });

  it("when the language is unknown or mixed, the general text names no one language's tools", () => {
    expect(strayTools(SERVER, null)).toEqual([]);
  });

  it("no advice is written for a check that language can never see", () => {
    const dead = Object.entries(ECOSYSTEM_FIXES).flatMap(([e, fixes]) => {
      const shown = new Set(shownOn(WHERE[e as Ecosystem]));
      return Object.keys(fixes).filter((k) => !shown.has(k)).map((k) => `${e}: ${k}`);
    });
    expect(dead).toEqual([]);
  });

  it("each language's text follows the same house rules as the rest", () => {
    const banned = /—|–|\b(crucial|vital|uncover|journey|embark|unleash|dive|delve|discover|plethora|unlock|unveil|elevate|navigate|daunting|seamless|leverage|robust)\b/i;
    const bad = Object.entries(ECOSYSTEM_FIXES).flatMap(([e, fixes]) => Object.entries(fixes)
      .filter(([k, fix]) => !GUIDANCE.has(k) || fix.length < 40 || fix.length > 620 || banned.test(fix.replace(/`[^`]*`/g, "")) || !/[.)]$/.test(fix))
      .map(([k]) => `${e}: ${k}`));
    expect(bad).toEqual([]);
  });

  it("the first things a team is told to fix are written for each language", () => {
    const first = ["dependency_osv_vulnerabilities", "runtime_end_of_life", "code_health_complex_functions", "code_health_long_functions", "clean_duplication_cross_file", "ci_cd_present", "ci_runs_tests", "has_dependabot", "has_renovate", "save_errors_swallowed"];
    for (const e of ["js", "python", "php", "swift", "android", "dart"] as const) expect(first.filter((k) => !ECOSYSTEM_FIXES[e]?.[k])).toEqual([]);
  });
});

describe("guidanceFor", () => {
  const fail = { checkKey: "has_dependabot", status: "FAIL" };

  it("gives a Swift project the Swift fix, and everything else about the check unchanged", () => {
    const swift = guidanceFor(fail, "swift")!;
    const general = guidanceFor(fail, null)!;
    expect(swift.fix).toContain('package-ecosystem: "swift"');
    expect(general.fix).not.toBe(swift.fix);
    expect({ ...swift, fix: "" }).toEqual({ ...general, fix: "" });
  });

  it("falls back to the general text for a language with none of its own", () => {
    expect(guidanceFor(fail, "ruby")).toEqual(guidanceFor(fail, null));
  });

  it("never sends every language's text along with the one chosen", () => {
    expect(guidanceFor(fail, "php")).not.toHaveProperty("fixFor");
    expect(withGuidance([fail], null)[0]!.guidance).not.toHaveProperty("fixFor");
  });
});

describe("the prompt copied for a coding agent", () => {
  it("asks for the project's own tools", () => {
    const check = { checkKey: "clean_indentation_consistency", label: "Formatting", category: "Code Quality", status: "WARN", detail: "Mixed.", evidence: null };
    const prompt = (e: Ecosystem | null) => issuePrompt(buildIssues(withGuidance([check], e))[0]!, { projectName: "Shop", inputGithubRepo: "acme/shop" } as never);
    expect(prompt("php")).toContain("vendor/bin/pint");
    expect(prompt("dart")).toContain("dart format");
    expect(prompt(null)).not.toMatch(/prettier|ruff/i);
  });
});

describe("ecosystemOf", () => {
  it.each([
    [{ techStack: ["iOS", "Swift", "Swift Package Manager"], platform: "IOS_APP" }, "swift"],
    [{ techStack: ["Android", "Jetpack Compose"], platform: "ANDROID_APP" }, "android"],
    [{ techStack: ["Flutter", "iOS", "Android"], platform: "CROSS_PLATFORM_MOBILE" }, "dart"],
    [{ techStack: ["React Native", "TypeScript"], platform: "CROSS_PLATFORM_MOBILE" }, "js"],
    [{ techStack: ["Python"], platform: "API_BACKEND" }, "python"],
    [{ techStack: ["PHP", "Tailwind CSS"], platform: "WEB_APP" }, "php"],
    [{ techStack: ["Next.js", "TypeScript", "Prisma"], platform: "WEB_APP" }, "js"],
    [{ techStack: [], platform: "IOS_APP" }, "swift"],
  ])("%j is %s", (scan, expected) => expect(ecosystemOf(scan)).toBe(expected));

  it.each([
    ["two languages", { techStack: ["PHP", "Vue"], platform: "WEB_APP" }],
    ["an iPhone app and an Android app in one repository", { techStack: ["iOS", "Android"], platform: "IOS_APP" }],
    ["nothing known", { techStack: [], platform: "WEB_APP" }],
    ["an old scan with no stack stored", { techStack: null, platform: null }],
  ])("%s gets the general advice", (_, scan) => expect(ecosystemOf(scan)).toBeNull());
});
