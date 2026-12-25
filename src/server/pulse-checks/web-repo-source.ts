// ─────────────────────────────────────────────────────────────────────────────
// WEB / SERVICE REPO SOURCE CHECKS — the blind spot at the centre of Pulse.
//
// WHY THIS EXISTS. Pulse reads SOURCE for seven repo shapes — iOS, Android,
// Flutter, React Native, Electron/Tauri, CLI and browser extension. For the
// eighth, and by far the most common one, it read none at all: a plain web or
// service repo resolved to shape "none" and the snapshot builder returned after
// the round-0 manifest probes. So a Next.js app, an Express API or a Django
// service was graded on its HTTP responses, its GitHub metadata, and a filename
// listing — and nothing whatsoever about the code inside it.
//
// That is precisely the population where AI-assisted development concentrates.
// A 549-repo study of self-identified AI/vibe-coded projects (ogbuilds.ai, July
// 2026) found `dangerouslySetInnerHTML` in 42.6%, injection-category findings in
// 47.5%, and a .gitignore that exists but does not cover .env in 35.7%. Pulse
// could see the third of those only as "a .gitignore file is present", and the
// other two not at all.
//
// WHAT THIS IS NOT. It is not a SAST engine, and it must not pretend to be. Every
// check here is a high-signal PATTERN with a documented reason to be wrong, in a
// codebase we are sampling rather than parsing. So:
//
//   • PRESENCE findings ("we found `eval(`") are sound on a sample — we saw it.
//   • ABSENCE findings self-downgrade to LOW confidence below the coverage
//     threshold, exactly as in every other family.
//   • Anything that needs dataflow to judge (is this innerHTML fed by user input?)
//     is reported as "here is the site, confirm the input is trusted", never as a
//     confirmed vulnerability. A scanner that cries wolf on template code is worse
//     than one that stays quiet.
//
// Comments are stripped before matching. A commented-out `eval()` is not live
// code, and that bug has now shipped three times in this codebase (§34.3, §34.6).
// ─────────────────────────────────────────────────────────────────────────────

import { inputReaches, sqlFromValues, trustsUncheckedToken, vueHtmlSites, type Sink } from "./web-injection";
import { CATEGORIES } from "./categories";
import type { PulseScanCheckInput } from "@/types/pulse";
import type { RepoSnapshot } from "./native-mobile";
import { isExampleOrFixturePath, isVendoredPath, stripCStyleComments, sampleCoverage } from "./native-mobile";
import { supabaseSqlCheck } from "./supabase-sql";
import { supabaseExtrasChecks } from "./supabase-functions";
import { anyDependency, parsePackageManifest, type PackageManifest } from "./project-shape";
import { runBodies, stripYamlComments, triggers as ciTriggers, withoutTrustedJobs, workflowRunIsTrusted } from "./ci-workflows";
import { dockerfiles, isDevContainerPath, nonRootVerdict } from "./containers";

/** Below this sampled-file coverage, absence findings self-downgrade to LOW. */
const SOUND_ABSENCE_COVERAGE = 0.3;

/**
 * Per-rule finding cap.
 *
 * A single noisy rule must not dominate the report — one file with forty
 * `innerHTML` assignments is ONE finding about that file, not forty findings about
 * the repo. Pulse's own §34.5 lesson (a raw count grows with any codebase and
 * fires on every large repo forever) is the same principle from the other end.
 */
const MAX_SITES_QUOTED = 5;

interface WebContext {
  /** Sampled source with comments stripped — for "is this live code?". */
  source: string;
  /** Same source, comments intact — for signals that live in comments. */
  sourceRaw: string;
  /** Per-file map of the sampled source, so findings can name a file. */
  files: Map<string, string>;
  /** .gitignore contents, if committed. */
  gitignore: string;
  /** README + shell scripts, where install instructions live. */
  docsAndScripts: string;
  /** CI workflows and audit-tool config, which are source evidence of a real gate. */
  automation: string;
  pkg: PackageManifest | null;
  /** Sampled fraction of the repo's source files (0–1). */
  coverage: number;
  paths: string[];
  /** GitHub Actions workflows read, by path, comments stripped. */
  workflows: Map<string, string>;
  /** Every CI definition read (Actions, GitLab, CircleCI, Azure, Bitbucket, Jenkins). */
  ciText: string;
  /** CI definitions present in the tree but not read, so an absence there is not established. */
  unreadCi: number;
  /** Test files read (unit, component and end-to-end), by path. */
  testFiles: Map<string, string>;
  /** The snapshot itself, for families that read Dockerfiles. */
  snapshot: RepoSnapshot;
}

const WORKFLOW_PATH = /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i;
const CI_PATH =
  /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$|(^|\/)\.gitlab-ci\.ya?ml$|(^|\/)\.circleci\/config\.ya?ml$|(^|\/)azure-pipelines\.ya?ml$|(^|\/)bitbucket-pipelines\.ya?ml$|(^|\/)Jenkinsfile$/i;
const TEST_PATH =
  /(?:^|\/)(?:__tests__|tests?|spec|e2e|playwright|cypress)\/|\.(?:test|spec|e2e|cy)\.[cm]?[jt]sx?$|(?:^|\/)test_[^/]*\.py$|_test\.py$|_spec\.rb$/i;
/** Browser UI in the repository: components, templates or pages a person looks at. */
const UI_PATH = /\.(?:jsx|tsx|vue|svelte|astro|html|erb|haml|slim|hbs|njk|blade\.php|twig|razor|cshtml)$/i;

const SOURCE_RE = /\.(js|jsx|ts|tsx|mjs|cjs|py|rb|php|go|java|cs)$/i;

/**
 * Third-party libraries copied into a served static tree (e.g. djangoproject's
 * `static/js/lib/require.js`) or shipped minified. They are not the project's own
 * code, so a finding there must not be attributed to it. Deliberately anchored to
 * the lib dir sitting directly in the static root (optionally under js/): Rails and
 * Ember keep FIRST-PARTY code at `app/assets/javascripts/<app>/app/lib/`, which a
 * looser `assets/.../lib/` match would silently drop.
 */
function isBundledStaticLibrary(path: string): boolean {
  return (
    // JS only: a `public/lib/db.php` under a PHP webroot is first-party server code.
    (/\.(?:js|mjs|cjs)$/i.test(path) &&
      /(^|\/)(?:static|public|wwwroot)\/(?:(?:js|javascripts?|scripts)\/)?(?:lib|libs|vendor|vendors|third[-_]?party)\//i.test(path)) ||
    /\.min\.js$/i.test(path)
  );
}

function buildContext(snapshot: RepoSnapshot): WebContext {
  const sourcePaths = snapshot.paths.filter(
    (p) => SOURCE_RE.test(p) && !isVendoredPath(p) && !isBundledStaticLibrary(p),
  );
  const files = new Map<string, string>();
  let gitignore = "";
  let docsAndScripts = "";
  let automation = "";
  let pkgText: string | null = null;

  for (const [path, text] of snapshot.files) {
    if (/(^|\/)\.gitignore$/i.test(path)) gitignore += "\n" + text;
    else if (/^README(\.md|\.markdown|\.rst|\.txt)?$/i.test(path) || /\.(sh|bash)$/i.test(path)) {
      docsAndScripts += "\n" + text;
    } else if (
      /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i.test(path) ||
      /(^|\/)(Dockerfile|docker-compose[^/]*\.ya?ml)$/i.test(path) ||
      /(^|\/)(?:\.?security|\.?quality|\.?audit|\.?static[-_ ]analysis|\.?secret[-_ ]scan|\.?supply[-_ ]chain|\.?accessibility|\.?browser[-_ ]tests?|\.?dynamic[-_ ]security)\.(ya?ml|json|toml)$/i.test(path)
    ) {
      automation += "\n" + text;
    } else if (/(^|\/)package\.json$/i.test(path) && !path.includes("/")) pkgText = text;
    else if (SOURCE_RE.test(path) && !isVendoredPath(path) && !isBundledStaticLibrary(path)) files.set(path, text);
  }

  const sourceRaw = [...files.values()].join("\n");
  const workflows = new Map<string, string>();
  let ciText = "";
  const testFiles = new Map<string, string>();
  for (const [path, text] of snapshot.files) {
    if (WORKFLOW_PATH.test(path)) workflows.set(path, stripYamlComments(text));
    if (CI_PATH.test(path)) ciText += "\n" + stripYamlComments(text);
    if (TEST_PATH.test(path) && !isVendoredPath(path)) testFiles.set(path, text);
  }
  const unreadCi = snapshot.paths.filter((p) => CI_PATH.test(p) && !snapshot.files.has(p)).length;
  return {
    workflows,
    ciText,
    unreadCi,
    testFiles,
    snapshot,
    source: stripCStyleComments(sourceRaw),
    sourceRaw,
    files,
    gitignore,
    docsAndScripts,
    automation,
    pkg: parsePackageManifest(pkgText),
    coverage: sampleCoverage(files.size, sourcePaths.length, snapshot.truncated),
    paths: snapshot.paths,
  };
}

function absence(ctx: WebContext, check: Omit<PulseScanCheckInput, "confidence">): PulseScanCheckInput {
  const sound = ctx.coverage >= SOUND_ABSENCE_COVERAGE;
  return {
    ...check,
    confidence: sound ? "HIGH" : "LOW",
    detail: sound
      ? check.detail
      : check.status === "PASS"
        // Something was found, or nothing wrong was: how much was read is all there is to add.
        ? `${check.detail} (Pulse read ${Math.round(ctx.coverage * 100)}% of this project's source files.)`
        : `${check.detail} (Pulse read ${Math.round(ctx.coverage * 100)}% of this project's source files, too few to ` +
          `say it is not there at all, so treat this as inconclusive rather than a failure.)`,
  };
}

/**
 * Files whose comment-stripped contents match a pattern, capped and named.
 *
 * Naming the file is what turns "your app has an injection risk" into something a
 * developer can act on in the next thirty seconds — and it is what stops the
 * finding being argued with, because it can be checked.
 */
export function sitesMatching(ctx: WebContext, re: RegExp): { count: number; where: string; paths: string[] } {
  const hits: string[] = [];
  for (const [path, text] of ctx.files) {
    if (re.test(stripCStyleComments(text))) hits.push(path);
  }
  const shown = hits.slice(0, MAX_SITES_QUOTED);
  const more = hits.length - shown.length;
  return {
    count: hits.length,
    paths: hits,
    where: shown.join(", ") + (more > 0 ? ` (+${more} more)` : ""),
  };
}

/** An http:// address on a public host (not loopback, a private range or a dev-only name). */
const PUBLIC_HTTP =
  "http:\\/\\/(?!localhost\\b|127\\.|0\\.0\\.0\\.0|\\[::1\\]|10\\.|192\\.168\\.|172\\.(?:1[6-9]|2\\d|3[01])\\.|host\\.docker\\.internal|[^\\/\"'`\\s]*\\.(?:local|localhost|internal|test|example|invalid)\\b)[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.[a-z]{2,}";
/** A request made to that address: an HTTP call, or a client's base/API URL. */
const PLAINTEXT_REQUEST = new RegExp(
  `\\b(?:fetch|axios(?:\\.\\w+)?|got(?:\\.\\w+)?|ky(?:\\.\\w+)?|superagent\\.\\w+|requests\\.\\w+|httpx\\.\\w+|urlopen|http\\.(?:get|request)|Net::HTTP\\.\\w+|URI\\.open|curl_init)\\s*\\(\\s*["'\`]${PUBLIC_HTTP}` +
    `|\\b(?:baseURL|baseUrl|base_url|BASE_URL|[A-Z_]*API_(?:URL|BASE(?:_URL)?|ENDPOINT)|apiUrl|api_url|apiBase|apiEndpoint|endpoint)\\s*[:=]\\s*["'\`]${PUBLIC_HTTP}`,
  "i",
);

/** The shipped files a rule is true of. Test and fixture files are not the shipped product. */
function sitesWhere(ctx: WebContext, rule: (path: string, text: string) => boolean): { count: number; where: string } {
  const hits = [...ctx.files].filter(([path, text]) => !TEST_PATH.test(path) && rule(path, text)).map(([path]) => path);
  const more = hits.length - MAX_SITES_QUOTED;
  return { count: hits.length, where: hits.slice(0, MAX_SITES_QUOTED).join(", ") + (more > 0 ? ` (+${more} more)` : "") };
}

/** sitesMatching, but test and fixture files are not the shipped product. */
function sitesMatchingOutsideTests(ctx: WebContext, re: RegExp): { count: number; where: string } {
  const shipped = new Map([...ctx.files].filter(([path]) => !TEST_PATH.test(path) && !/(?:^|\/)(?:fixtures?|mocks?|__mocks__|examples?|docs?)\//i.test(path)));
  return sitesMatching({ ...ctx, files: shipped }, re);
}

/**
 * The rules here that need no context to be right: one line in one file settles each. They are
 * safe to run over every file of a full checkout (code-health/every-file.ts), and when that
 * happened its answer replaces the sampled one. They speak only when they find something.
 */
export const DANGEROUS_CODE_KEYS = [
  "web_tls_verification_disabled", "web_jwt_verification", "web_allowed_hosts_wildcard",
  "web_plaintext_api_calls", "pulse_open_redirect", "pulse_ssrf", "pulse_url_secret",
] as const;

const ONE_LINE_DANGER =
  /rejectUnauthorized|NODE_TLS_REJECT|InsecureSkipVerify|SSL_VERIFYPEER|\bverify\s*=\s*False|ALLOWED_HOSTS|\b(?:jwt|jsonwebtoken|jose)\.(?:decode|verify)|\b(?:jwtDecode|jwt_decode|decodeJwt)\(|(?:\(|[:=])\s*["'`]http:\/\/|[?&](?:api[_-]?key|access[_-]?token|auth(?:orization)?|password|secret)=/i;
/** A visitor's value and somewhere it could go: the redirect and request rules follow it across lines. */
const TAKES_INPUT = /\b(?:req|request)\b\s*(?:\.|->|\))|\bparams\[|\$_(?:GET|POST|REQUEST)|\bsearchParams\b/i;
const SENDS_ON = /\b(?:redirect|location|fetch|axios|got|requests|httpx|urlopen|file_get_contents|request|header|get|post)\b[^\n(]{0,20}\(/i;

/** A cheap first look: a file that cannot match any of those rules is never kept or parsed. */
export const MAYBE_DANGEROUS = {
  test: (text: string): boolean => ONE_LINE_DANGER.test(text) || (TAKES_INPUT.test(text) && SENDS_ON.test(text)),
};

/** Those rules, over whichever shipped source files are given. */
export function dangerousCodeChecks(files: Map<string, string>): PulseScanCheckInput[] {
  const keys = new Set<string>(DANGEROUS_CODE_KEYS);
  const paths = [...files.keys()];
  return evaluateWebSourceChecks({ owner: "", repo: "", paths, files, truncated: false, accessible: true }).filter((c) => keys.has(c.checkKey));
}

/** Source the project wrote and ships: what the rules above may be run over. */
export function isShippedSource(path: string): boolean {
  return SOURCE_RE.test(path) && !isVendoredPath(path) && !isExampleOrFixturePath(path) && !TEST_PATH.test(path) && !isBundledStaticLibrary(path);
}

export function evaluateWebSourceChecks(snapshot: RepoSnapshot): PulseScanCheckInput[] {
  if (!snapshot.accessible) return [];
  const ctx = buildContext(snapshot);
  // No source was read — say nothing rather than emitting a wall of passes we
  // cannot support. This is the §35 rule in its most literal form.
  if (ctx.files.size === 0 && ctx.gitignore === "" && ctx.docsAndScripts === "" && ctx.automation === "") return [];

  return [
    ...injectionChecks(ctx),
    ...credentialChecks(ctx),
    ...frameworkDefaultChecks(ctx),
    ...transportChecks(ctx),
    ...supplyChainChecks(ctx),
    ...automationChecks(ctx),
    ...deliverySafetyChecks(ctx),
    ...aiRepositorySafetyChecks(ctx),
    ...aiRepositoryReadinessChecks(ctx),
  ];
}

// ── AI repository checks ───────────────────────────────────────────────────
// Audit, Oct 2026: every rule here used to be one keyword regex over the whole
// concatenated repo, and four of them FAILed at HIGH from it. Three were simply
// wrong — a negative lookahead after `[\s\S]{0,180}` that always succeeds, a
// "client-readable" claim made about server route handlers, and any `fetch(`
// within 160 characters of `toolCall` read as an unsafe tool. The rules below say
// what they actually observed and no more: a concrete unsafe construct is named
// per file; anything that needs dataflow is a MEDIUM-confidence WARN that asks a
// person to confirm.

/** What a repo must DO to count as using an LLM — an SDK import or an API call, never a word. */
const AI_USAGE =
  /\bfrom\s+["'`](?:openai|@anthropic-ai\/sdk|ai|@ai-sdk\/[\w-]+|@google\/(?:generative-ai|genai)|@mistralai\/mistralai|cohere-ai|langchain|@langchain\/[\w-]+|llamaindex)["'`]|\brequire\(\s*["'`](?:openai|@anthropic-ai\/sdk|ai|@ai-sdk\/[\w-]+|@google\/(?:generative-ai|genai)|langchain|@langchain\/[\w-]+)["'`]\s*\)|^\s*(?:from\s+(?:openai|anthropic|langchain[\w.]*|llama_index[\w.]*|google\.generativeai|google\.genai)\s+import|import\s+(?:openai|anthropic))\b|\bchat\.completions\.create\s*\(|\bmessages\.create\s*\(|\bresponses\.create\s*\(|\bgenerateContent\s*\(|\b(?:generateText|streamText|generateObject|streamObject)\s*\(|\buseChat\s*\(|api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com/im;

/** Cap an absence finding at MEDIUM: a missing keyword is never more than that. */
function aiAbsence(ctx: WebContext, check: Omit<PulseScanCheckInput, "confidence">): PulseScanCheckInput {
  const result = absence(ctx, check);
  return result.confidence === "HIGH" ? { ...result, confidence: "MEDIUM" } : result;
}

function aiRepositoryReadinessChecks(ctx: WebContext): PulseScanCheckInput[] {
  const source = ctx.source;
  if (!/\b(?:openai|anthropic|chat\.completions|generateContent|useChat|languageModel)\b/i.test(source)) return [];
  const checks: PulseScanCheckInput[] = [];
  const signal = (key: string, label: string, pattern: RegExp, detail: string) => checks.push(aiAbsence(ctx, { category: CATEGORIES.AI_READINESS, checkKey: key, label, status: pattern.test(source) ? "PASS" : "WARN", detail }));
  signal("pulse_ai_retry_policy", "AI requests use bounded retry policy", /\b(?:retry|backoff|maxRetries)\b/i, "AI request paths need bounded retries with backoff evidence.");
  // Not `fallback`: React's <Suspense fallback={…}> is in nearly every React app.
  signal("pulse_ai_failure_fallback", "AI failures have a user-safe fallback", /\b(?:fallbackModel|fallback_model|modelFallback|try again|graceful(?:ly)?|provider unavailable)\b/i, "AI request paths need an explicit user-safe fallback.");
  signal("pulse_ai_stream_cancel", "Streaming AI responses can be cancelled", /\b(?:AbortController|abort\(|cancel(?:led)?\b)\b/i, "Streaming AI paths need cancellation evidence.");
  signal("pulse_ai_evaluation_fixture", "AI changes have versioned evaluation fixtures", /\b(?:evals?|golden(?:set)?|benchmark|testCases)\b/i, "AI code needs versioned evaluation fixtures or benchmark evidence.");
  // Not bare `span`: that is the JSX <span> element.
  signal("pulse_ai_monitoring", "AI requests emit operational telemetry", /\b(?:trace|startSpan|startActiveSpan|span\.end|metrics|observability|telemetry|experimental_telemetry|langfuse|helicone|langsmith)\b/i, "AI request paths need trace, metric, or telemetry evidence.");
  // max_tokens / maxOutputTokens are the real SDK parameter names.
  signal("pulse_ai_cost_budget", "AI requests enforce cost or token budgets", /\b(?:maxTokens|max_tokens|maxOutputTokens|max_output_tokens|max_completion_tokens|tokenBudget|costBudget|usageLimit)\b/i, "AI request paths need token or cost-budget evidence.");
  signal("pulse_ai_feedback_capture", "AI output feedback is captured for review", /\b(?:feedback|thumbs(?:Up|Down)?|rating|regenerate)\b/i, "AI output paths need feedback-capture evidence.");
  signal("pulse_ai_model_version", "AI model and prompt versions are recorded", /\b(?:modelVersion|promptVersion|model:\s*["'`])\b/i, "AI request paths need model or prompt version evidence.");
  return checks;
}

const SERVER_FRAMEWORK_DEPS = /^(?:next|express|fastify|koa|hono|@hapi\/hapi|@nestjs\/core|@remix-run\/(?:node|react)|nuxt|@sveltejs\/kit|astro|@builder\.io\/qwik-city)$/;
const SPA_BUNDLER_DEPS = /^(?:vite|react-scripts|@vitejs\/plugin-react|parcel)$/;

// The directive, after any comments. Each comment is matched one way only: up to the first `*/`, or
// to the end of its line. A looser pattern backtracks exponentially on `/**//**/…` or `//////…`
// with no directive after it, and the file is a stranger's (§435).
export const USE_CLIENT = /^\s*(?:\/\/[^\n]*\n\s*|\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/\s*)*["']use client["']/;

/**
 * Does this file ship to the browser? Only three things establish that from a
 * repo: a `"use client"` directive, a browser-only directory, or a pure SPA
 * (Vite / CRA with no server framework) where everything under src/ is bundled.
 * A Next/Express/SvelteKit route handler is server code, and a system prompt
 * there is exactly where it belongs.
 */
export function shipsToBrowser(path: string, text: string, pkg: PackageManifest | null): boolean {
  if (/\.(?:py|rb|php|go|java|cs)$/i.test(path)) return false;
  if (USE_CLIENT.test(text)) return true;
  if (/(^|\/)(?:public|static|client|frontend|browser)\//i.test(path)) return true;
  if (/(^|\/)(?:api|server|functions|lambda|backend)\//i.test(path) || /(^|\/)route\.[cm]?[jt]s$/i.test(path)) return false;
  const spa = anyDependency(pkg, SPA_BUNDLER_DEPS) && !anyDependency(pkg, SERVER_FRAMEWORK_DEPS);
  return spa && /(^|\/)src\//i.test(path) && /\.[cm]?[jt]sx?$/i.test(path);
}

/** Retrieval calls, and the window after each one in which a scope would be written. */
const RETRIEVAL_CALL = /(?:\b(?:similaritySearch(?:WithScore)?|maxMarginalRelevanceSearch|asRetriever|vectorStore\.(?:search|query)|(?:index|namespace|collection)\.query)|\.rpc(?=\s*\(\s*["'`]match_\w+))\s*\(/gi;
const RETRIEVAL_SCOPE = /\b(?:filter|where|namespace|tenant\w*|user_?id|userId|org(?:anization)?_?id|organizationId|workspace_?id|workspaceId|account_?id|accountId|owner_?id|ownerId|metadata)\b/i;

/** Files where a retrieval call has no scope term in the call that follows it. */
function unscopedRetrievalSites(ctx: WebContext): string[] {
  const hits: string[] = [];
  for (const [path, raw] of ctx.files) {
    const text = stripCStyleComments(raw);
    RETRIEVAL_CALL.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = RETRIEVAL_CALL.exec(text))) {
      // The call's own argument list, bounded: the scope belongs IN the query.
      const window = text.slice(m.index, m.index + m[0].length + 240);
      const close = callExtent(window, m[0].length);
      if (!RETRIEVAL_SCOPE.test(window.slice(0, close))) { hits.push(path); break; }
    }
  }
  return hits;
}

/** Index just past the `)` that closes the call opened at `openAt - 1`, or the window end. */
function callExtent(text: string, openAt: number): number {
  let depth = 1;
  for (let i = openAt; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i + 1;
  }
  return text.length;
}

function siteList(paths: string[]): string {
  const shown = paths.slice(0, MAX_SITES_QUOTED);
  const more = paths.length - shown.length;
  return shown.join(", ") + (more > 0 ? ` (+${more} more)` : "");
}

function aiRepositorySafetyChecks(ctx: WebContext): PulseScanCheckInput[] {
  if (!AI_USAGE.test(ctx.source)) return [];
  const checks: PulseScanCheckInput[] = [];

  // A provider key literal is observed, not inferred. Leading boundary so that
  // `risk-assessment-dashboard` is not read as `sk-assessment-dashboard`, and
  // AIzaSy is NOT here: that is every Firebase web config and Maps key, public by design.
  const secret = sitesMatching(ctx, /(?<![A-Za-z0-9_-])(?:sk-(?:proj-|ant-(?:api\d+-)?)?[A-Za-z0-9_-]{32,})(?![A-Za-z0-9_-])/);
  if (secret.count) checks.push({ category: CATEGORIES.AI_SAFETY, checkKey: "pulse_ai_client_secret", label: "AI provider credentials stay server-side", status: "FAIL", confidence: "HIGH", detail: "An OpenAI/Anthropic-format secret key is committed in application source. Rotate it and load it from server-side configuration.", evidence: secret.where });

  // A long system instruction is only "client-readable" in a file that ships to
  // the browser. In a route handler it is where it belongs, so say nothing.
  const PROMPT = /(?:role\s*:\s*["'`](?:system|developer)["'`]\s*,\s*content\s*:|\bsystem(?:Prompt|Message|Instruction)?\s*[:=])\s*["'`][^"'`]{80,}/i;
  const clientPromptFiles = [...ctx.files].filter(([path, text]) => shipsToBrowser(path, text, ctx.pkg) && PROMPT.test(stripCStyleComments(text))).map(([p]) => p);
  if (clientPromptFiles.length) checks.push({ category: CATEGORIES.AI_SAFETY, checkKey: "pulse_ai_client_prompt", label: "Long system instructions stay server-side", status: "WARN", confidence: "MEDIUM", detail: "A long system instruction sits in a file that ships to the browser, so any visitor can read it. Prompts are not secrets, but anything that relies on the user not seeing them (hidden rules, internal notes, the shape of a tool) should move to a server route.", evidence: siteList(clientPromptFiles) });

  // Model-chosen arguments handed straight to a shell or eval is the concrete
  // unsafe tool. Any other exec/spawn inside tool code is a "confirm" WARN.
  const unsafeDirect = sitesMatching(ctx, /\b(?:exec|execSync|spawn|spawnSync|eval)\s*\(\s*(?:(?:toolCall|call|tool|args|toolArgs|input|params)\.(?:args|arguments|input|command|cmd|code|function\.arguments)\b|JSON\.parse\(\s*[\w.]*arguments\s*\))/i);
  const toolExec = sitesMatching(ctx, /(?:\btoolCalls?\b|\bfunction_call\b|\btool\s*\(\s*\{|\bexecute\s*:\s*async)[\s\S]{0,240}\b(?:exec|execSync|spawn|spawnSync|eval)\s*\(/i);
  if (unsafeDirect.count) checks.push({ category: CATEGORIES.AI_SAFETY, checkKey: "pulse_ai_unsafe_tool", label: "AI tool calls validate arguments before execution", status: "FAIL", confidence: "MEDIUM", detail: "Arguments chosen by the model are passed directly to a shell or eval call. A prompt-injected instruction can run commands on the server. Validate the arguments against a strict schema and an allow-list first.", evidence: unsafeDirect.where });
  else if (toolExec.count) checks.push({ category: CATEGORIES.AI_SAFETY, checkKey: "pulse_ai_unsafe_tool", label: "AI tool calls validate arguments before execution", status: "WARN", confidence: "MEDIUM", detail: "AI tool code runs a shell or eval call. Pulse cannot follow the data to tell whether the model controls its input; confirm the arguments are validated and allow-listed before execution.", evidence: toolExec.where });

  const unscoped = unscopedRetrievalSites(ctx);
  if (unscoped.length) checks.push({ category: CATEGORIES.AI_SAFETY, checkKey: "pulse_ai_unscoped_retrieval", label: "AI retrieval applies user or tenant scope", status: "WARN", confidence: "MEDIUM", detail: "A vector/retrieval query passes no filter, namespace, or user/tenant scope in its arguments. If one index holds more than one customer's data, a user can retrieve another's. Confirm the scope is applied, or add a filter on the authenticated user/tenant.", evidence: siteList(unscoped) });

  if (/\b(?:toolCall|function_call)\b/i.test(ctx.source)) checks.push(aiAbsence(ctx, { category: CATEGORIES.AI_SAFETY, checkKey: "pulse_ai_tool_confirmation", label: "High-impact AI tool calls require confirmation", status: /\b(?:confirm|approval|humanReview)\b/i.test(ctx.source) ? "PASS" : "WARN", detail: "Tool-call code needs explicit confirmation or approval evidence for consequential actions." }));
  checks.push(aiAbsence(ctx, { category: CATEGORIES.AI_SAFETY, checkKey: "pulse_ai_output_schema", label: "AI outputs are schema-validated before use", status: /\b(?:zod|safeParse|schema\.parse|json_schema|structuredOutput|generateObject|streamObject)\b/i.test(ctx.source) ? "PASS" : "WARN", detail: "AI code needs schema-validation evidence before output is rendered, persisted, or executed." }));
  checks.push(aiAbsence(ctx, { category: CATEGORIES.AI_SAFETY, checkKey: "pulse_ai_budget_timeout", label: "AI requests have budget and timeout limits", status: /\b(?:maxTokens|max_tokens|maxOutputTokens|tokenBudget|timeout|AbortController|rateLimit)\b/i.test(ctx.source) ? "PASS" : "WARN", detail: "AI request paths need token-budget, timeout, or rate-limit evidence." }));
  checks.push(aiAbsence(ctx, { category: CATEGORIES.AI_SAFETY, checkKey: "pulse_ai_audit_log", label: "AI tool decisions create auditable records", status: /\b(?:auditLog|audit\.log|toolAudit|decisionLog)\b/i.test(ctx.source) ? "PASS" : "WARN", detail: "AI tool or decision paths need privacy-safe audit-record evidence." }));
  return checks;
}

/**
 * Raw-HTML sites (`dangerouslySetInnerHTML`, `.innerHTML =`, `insertAdjacentHTML`, Vue's `v-html`),
 * split by what they render. Safe: a string literal with no `${…}`, `JSON.stringify(…)`,
 * or a sanitiser call. Unsafe: anything else, which is a value built at runtime.
 */
export function rawHtmlSites(files: Map<string, string>): { safe: number; unsafe: { path: string }[] } {
  const SAFE_VALUE = /^(?:(["'])(?:\\.|(?!\1)[^\\\n])*\1|`[^`$]*`|JSON\.stringify\s*\(|(?:DOMPurify\s*\.\s*)?sanitize(?:Html)?\s*\(|sanitizeHtml\s*\(|xss\s*\()/;
  let safe = 0;
  const unsafe: { path: string }[] = [];
  for (const [path, raw] of files) {
    const text = stripCStyleComments(raw);
    const values: string[] = [];
    for (const m of text.matchAll(/dangerouslySetInnerHTML\s*=\s*\{\s*\{\s*__html\s*:\s*/g)) values.push(text.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 200));
    for (const m of text.matchAll(/\.(?:innerHTML|outerHTML)\s*=(?!=)\s*/g)) values.push(text.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 200));
    for (const m of text.matchAll(/insertAdjacentHTML\s*\(\s*[^,]+,\s*/g)) values.push(text.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 200));
    for (const v of values) {
      if (SAFE_VALUE.test(v.trim())) safe++;
      else unsafe.push({ path });
    }
    const vue = vueHtmlSites(text);
    safe += vue.safe;
    for (let i = 0; i < vue.unsafe; i++) unsafe.push({ path });
  }
  return { safe, unsafe };
}

// ── Injection & unsafe code ─────────────────────────────────────────────────
function injectionChecks(ctx: WebContext): PulseScanCheckInput[] {
  const checks: PulseScanCheckInput[] = [];

  // The single most common finding in AI-built React apps. Deliberately NOT a
  // FAIL on its own: rendering trusted, sanitised markup this way is legitimate,
  // and a scanner that fails every use is one people learn to ignore.
  // Judged per site (rawHtmlSites): markup that is a constant, JSON.stringify output
  // (the standard Next.js JSON-LD `<script type="application/ld+json">` pattern), or
  // passed through a sanitiser cannot carry a user's HTML, so it is not counted.
  // Vue components are read here only: they are not in SOURCE_RE, so they never count as source left unread.
  const vue = [...ctx.snapshot.files].filter(([path]) => /\.vue$/i.test(path) && !isVendoredPath(path) && !TEST_PATH.test(path));
  const html = rawHtmlSites(new Map([...ctx.files, ...vue]));
  if (html.unsafe.length > 0) {
    const sanitises = /DOMPurify|sanitize-html|xss\b|sanitizeHtml/i.test(
      ctx.source + JSON.stringify(ctx.pkg?.dependencies ?? {}),
    );
    const files = [...new Set(html.unsafe.map((h) => h.path))];
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "web_raw_html_injection",
      label: "Raw HTML is sanitised before rendering",
      status: sanitises ? "WARN" : "FAIL",
      confidence: "MEDIUM",
      detail: sanitises
        ? `Raw HTML is rendered from a value built at runtime in ${files.length} file(s), and a sanitiser (DOMPurify / ` +
          `sanitize-html) is present in this project. Confirm EVERY site that can receive user or remote content ` +
          `passes through it — a sanitiser in the dependency list is not the same as a sanitiser on this code path.`
        : `\`dangerouslySetInnerHTML\`, \`v-html\` or a raw \`innerHTML\` assignment renders a value built at runtime in ` +
          `${files.length} file(s), with no HTML sanitiser anywhere in the project. If any of that markup can contain ` +
          `something a user typed (a comment, a profile field, a name, anything round-tripped through your API), it ` +
          `is a cross-site-scripting hole, and the attacker's script runs with your users' session. Render text as ` +
          `text, and pass unavoidable HTML through DOMPurify.`,
      evidence: files.slice(0, 5).join(", ").slice(0, 200) || undefined,
    });
  } else if (html.safe > 0) {
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "web_raw_html_injection",
      label: "Raw HTML is sanitised before rendering",
      status: "PASS",
      confidence: "MEDIUM",
      detail: `${html.safe} raw HTML site(s) found, each rendering a constant, \`JSON.stringify\` output or a ` +
        `sanitised value, none of which can carry a user's markup.`,
    });
  }

  // ── SQL assembled by string building ───────────────────────────────────────
  //
  // ⚠️ Three rules here, all learned by running this family against a real
  // TypeScript codebase rather than a fixture. As first written it reported
  // three Prisma-only API routes as SQL injection, at FAIL, in Security — which
  // under the release gate can BLOCK a launch on a false positive.
  //
  // 1. THE BODY CANNOT CROSS A NEWLINE. `[^"']*` had no bound, so the "string
  //    literal" it believed it was inside ran for hundreds of lines of ordinary
  //    code. A single- or double-quoted string cannot contain a raw newline in
  //    any of these languages, so excluding it is not a heuristic — it is the
  //    grammar. Template literals may span lines, so those are length-bounded
  //    instead.
  //
  // 2. THE `f` PREFIX NEEDS A WORD BOUNDARY. `f["']` matched the closing quote
  //    of any string ending in the letter f — `role: "STAFF"` being the
  //    commonest possible case in a web app. A Python f-string prefix is a
  //    standalone token.
  //
  // 3. ONE SQL KEYWORD IS NOT EVIDENCE OF SQL. `where`, `from`, `select`,
  //    `update`, `delete` and `values` are all ordinary words in web code:
  //    Prisma's `where:`/`select:`, `import … from`, a `<select>` element, a
  //    `deleteUser()` helper. So the rule requires a STATEMENT SHAPE — the
  //    keyword pairings that essentially only co-occur in SQL. That trades a
  //    little recall for precision on purpose: a scanner that fires on every
  //    React app is worse than no scanner, and a bare `" WHERE id = " + id`
  //    fragment is the recall this deliberately gives up.
  // 4. THE OTHER QUOTE CHARACTER IS ORDINARY CONTENT. `[^"']` cannot cross the
  //    apostrophe in `"… WHERE email = '" + email`, which is the single
  //    commonest real injection shape there is — so the strict class silently
  //    dropped the true positive it most needed to catch. Built per quote style
  //    instead, exactly as §34.6 had to learn for Dart.
  //
  // 5. THE INTERPOLATION MUST LAND IN A VALUE POSITION. Fixing (4) alone lets
  //    ordinary English through: `"Select an item from the list " + name` has
  //    SELECT…FROM in a concatenated string and is a UI label. Real SQL breaks
  //    at a value — after `=`, `(`, `,`, `FROM`, `INTO`, `IN (`, `LIKE`, `SET`,
  //    `VALUES (`. Prose breaks mid-sentence. That is the discriminator, and it
  //    is why the tests below carry as many negative cases as positive ones.
  //
  // 6. WHAT LANDS THERE MATTERS (web-injection.ts). A list of placeholders, a constant, a number,
  //    an escaped value or a name picked from a list in the code is not a stranger's text, and a
  //    tagged template (`sql`, `Prisma.sql`, `$queryRaw`) sends each value separately anyway.
  const sqlKinds = new Set<string>();
  const sqlSites = sitesWhere(ctx, (path, text) => {
    const kind = sqlFromValues(path, text);
    if (kind) sqlKinds.add(kind);
    return kind !== null;
  });
  if (sqlSites.count > 0) {
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "web_sql_string_building",
      label: "SQL queries are parameterised",
      status: "FAIL",
      confidence: "MEDIUM",
      detail:
        `SQL appears to be assembled by ${[...sqlKinds].join(" and ")} in ${sqlSites.count} file(s). ` +
        `Any value interpolated that way becomes part of the query rather than data, so a single crafted input can ` +
        `read other users' rows, or drop the table. Pass values as query PARAMETERS (\`?\` / \`$1\` placeholders, or ` +
        `your ORM's binding) — the driver then sends them separately from the statement and no escaping is needed. ` +
        `Note that "user input" here includes anything your own API returned, not just form fields.`,
      evidence: sqlSites.where.slice(0, 200) || undefined,
    });
  }

  // Dynamic code execution. Presence is the finding — there is essentially no
  // benign reason for eval on a web service.
  // `.eval(` on an arbitrary object is a method (Redis Lua EVAL, torch model.eval()),
  // not the language's eval. Bare eval and the receivers that ARE the global/binding
  // eval stay matched — not `self`, which in Python is any instance (`self.eval()` on a
  // torch Module, an interpreter's own `self.eval(expr, env)`), and never a zero-argument
  // `eval()`, which evaluates nothing. Same for `.exec("…")`: `/re/.exec("x")` is a regex match, not
  // Python's exec.
  const evalSites = sitesMatching(
    ctx,
    /(?<![\w.$])eval\s*\((?!\s*\))|\b(?:window|globalThis|top|parent|Kernel|binding|TOPLEVEL_BINDING|builtins|__builtins__)\.eval\s*\((?!\s*\))|new\s+Function\s*\(|(?<![\w.$])exec\s*\(\s*["'`]/,
  );
  // In a browser-only file ("use client") the code runs in the visitor's page, not on the
  // server, so the worst case is a script running as that visitor.
  const evalPaths = [...ctx.files].filter(([path]) => evalSites.paths.includes(path));
  const browserOnly = evalPaths.length > 0 && evalPaths.every(([, text]) => USE_CLIENT.test(text));
  // Next.js renders "use client" components on the server as well, so what the page's address
  // carries can reach this code there.
  const isNext = Boolean(ctx.pkg?.dependencies?.next ?? ctx.pkg?.devDependencies?.next);
  const fromAddress = evalPaths.some(([, text]) => /(?<![\w.$])(?:eval|new\s+Function)\s*\([^)\n]*\b(?:searchParams|params|query)\b/.test(text));
  const visitorOnly = browserOnly && !(isNext && fromAddress);
  if (evalSites.count > 0) {
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "web_dynamic_code_execution",
      label: "No dynamic code execution",
      status: visitorOnly ? "WARN" : "FAIL",
      confidence: "MEDIUM",
      detail: visitorOnly
        ? `\`eval\` or \`new Function\` appears in ${evalSites.count} browser-side file(s). Any text from outside ` +
          `that reaches it runs as the signed-in visitor. ` +
          (isNext ? `Next.js also renders these components on the server, so call it only after a click or in an effect, never while rendering. ` : "") +
          `If running typed code is the point (a playground or a test runner), keep it in a sandboxed iframe or a Web Worker.`
        : `\`eval\` or \`new Function\` (or \`exec\` on a string) appears in ${evalSites.count} file(s). If any part ` +
        `of that string can be influenced from outside, it is arbitrary code execution in your process — with your ` +
        `database credentials and your environment. Almost every real use has a direct replacement: \`JSON.parse\` ` +
        `for data, a lookup table for dispatch, a real parser for expressions.`,
      evidence: evalSites.where.slice(0, 200) || undefined,
    });
  }

  // Shell execution built from a variable.
  //
  // ⚠️ Bounded on purpose, and this is the general rule the SQL bug above
  // taught. A pattern that OPENS on a quote and TERMINATES on something that is
  // not the matching quote — `${` here, `{` there — is never bounded by quote
  // parity, so an unbounded body runs until it happens to find the terminator
  // anywhere later in the file. (Patterns that close on their own quote are
  // self-limiting: with one quote character the quotes alternate, so the span
  // can only end at the literal's own closing quote. That is why the same shape
  // in the mobile families is not a live defect and was left alone.)
  const nodeShell = sitesMatching(
    ctx,
    /child_process[\s\S]{0,60}\bexec\s*\(\s*[`'"][^`'"\n]{0,200}?\$\{|\bexec\s*\(\s*`[^`]{0,200}?\$\{/,
  );
  const pyShell = [...ctx.files].filter(([path, text]) => /\.py$/i.test(path) && pythonShellFromValue(text)).map(([path]) => path);
  const shellSites = {
    count: nodeShell.count + pyShell.length,
    where: [nodeShell.where, ...pyShell.slice(0, MAX_SITES_QUOTED)].filter(Boolean).join(", "),
  };
  if (shellSites.count > 0) {
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "web_shell_injection",
      label: "Shell commands are not built from variables",
      status: "FAIL",
      confidence: "MEDIUM",
      detail:
        `A shell command appears to be built from an interpolated value (\`shell=True\`, \`os.system\`, or ` +
        `\`exec\` with a template literal) in ${shellSites.count} file(s). The shell then interprets metacharacters, ` +
        `so a value containing \`;\`, \`|\` or backticks runs a second command as your service. Use the argument-array ` +
        `form — \`execFile\`/\`spawn\` in Node, \`subprocess.run([...])\` without \`shell=True\` in Python — which ` +
        `passes arguments to the program directly and never involves a shell.`,
      evidence: shellSites.where.slice(0, 200) || undefined,
    });
  }

  // Unsafe deserialisation — pickle and yaml.load are remote code execution by
  // design when fed untrusted data.
  const deserialise = sitesMatching(ctx, /pickle\.loads?\s*\(|yaml\.load\s*\((?![^)]*SafeLoader)|marshal\.loads?\s*\(/);
  if (deserialise.count > 0) {
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "web_unsafe_deserialization",
      label: "Deserialisation is safe by construction",
      status: "FAIL",
      confidence: "MEDIUM",
      detail:
        `\`pickle.load\`, \`marshal.load\` or \`yaml.load\` without \`SafeLoader\` appears in ${deserialise.count} ` +
        `file(s). These formats can encode arbitrary Python objects, so deserialising untrusted data executes ` +
        `attacker-chosen code — it is not a parsing bug, it is the documented behaviour. Use \`yaml.safe_load\`, and ` +
        `JSON instead of pickle for anything that crosses a trust boundary.`,
      evidence: deserialise.where.slice(0, 200) || undefined,
    });
  }

  return checks;
}

// ── Credentials in the repository ───────────────────────────────────────────
function credentialChecks(ctx: WebContext): PulseScanCheckInput[] {
  const checks: PulseScanCheckInput[] = [];

  // A .gitignore that EXISTS but does not cover .env. Pulse could previously only
  // see whether the file was present, which passes this case — and it is the
  // second most common finding in AI-built repos.
  if (ctx.gitignore) {
    const coversEnv = /^\s*\*?\.?env/im.test(ctx.gitignore) || /^\s*\*\.env/im.test(ctx.gitignore);
    const envPaths = ctx.paths.filter((p) => /(^|\/)\.env($|\.[a-z]+$)/i.test(p) && !/\.example$|\.sample$|\.template$/i.test(p));
    // Two committed shapes whose CONTENTS we have not read and which are usually not secrets:
    // a path the .gitignore deliberately re-includes with `!path` (cal.com's
    // `!packages/prisma/.env` is a symlink to the ignored root .env), and `.env.test`, which
    // frameworks such as Next.js document as safe to commit. Reported as "confirm", not "rotate".
    const reIncluded = (p: string) =>
      ctx.gitignore.split("\n").some((l) => l.trim().startsWith("!") && l.trim().replace(/^!\/?/, "") === p);
    const envCommitted = envPaths.some((p) => !reIncluded(p) && !/(^|\/)\.env\.test$/i.test(p));
    const envDeliberate = envPaths.length > 0 && !envCommitted;
    checks.push({
      category: CATEGORIES.SECRETS_KEYS,
      checkKey: "web_gitignore_covers_env",
      label: ".gitignore excludes environment files",
      status: envCommitted ? "FAIL" : envDeliberate ? "WARN" : coversEnv ? "PASS" : "WARN",
      confidence: "HIGH",
      detail: envCommitted
        ? `A \`.env\` file is committed to this repository. Everything in it should be treated as public — git history ` +
          `preserves it even after deletion, and forks and clones already have it. Rotate every credential it ` +
          `contains at the provider, then add \`.env\` to .gitignore and remove it with \`git rm --cached\`.`
        : envDeliberate
          ? `An environment file is tracked (${envPaths.slice(0, 3).join(", ")}), but only as a test-config file or a ` +
            `path the .gitignore deliberately re-includes — often a symlink to the ignored real file. Its contents were ` +
            `not read: confirm it holds no live credentials.`
        : coversEnv
          ? `\`.gitignore\` covers environment files.`
          : `A \`.gitignore\` exists but has no \`.env\` rule. Nothing is exposed today, but the next person to create ` +
            `a local \`.env\` — or the next AI-assisted change that scaffolds one — commits it without a warning. ` +
            `Add \`.env\` and \`.env.*\` (excepting \`.env.example\`).`,
    });
  }

  // A password literal in source. Distinct from the secret scanner's key formats:
  // a password has no recognisable prefix, so entropy/format rules miss it.
  const pwSites = sitesMatching(
    ctx,
    /(password|passwd|pwd)\s*[:=]\s*["'][^"'\s]{6,}["']/i,
  );
  if (pwSites.count > 0) {
    const looksLikePlaceholder = /["'](changeme|password|your[_-]?password|xxx+|\.\.\.|<[^>]+>|example)["']/i.test(ctx.source);
    checks.push({
      category: CATEGORIES.SECRETS_KEYS,
      checkKey: "web_hardcoded_password",
      label: "No hardcoded passwords in source",
      status: looksLikePlaceholder ? "WARN" : "FAIL",
      confidence: "MEDIUM",
      detail: looksLikePlaceholder
        ? `Password literals appear in ${pwSites.count} file(s), and at least one looks like a placeholder. Confirm ` +
          `none of the others is real — a placeholder next to a live credential is the usual shape of this finding.`
        : `A password literal appears in ${pwSites.count} file(s). Unlike an API key, a password has no distinctive ` +
          `prefix, so it slips past secret-scanning rules that look for known formats — which is why these survive in ` +
          `repositories long after the keys have been cleaned up. Move it to an environment variable, and rotate it ` +
          `first if this repository is public or has ever been.`,
      evidence: pwSites.where.slice(0, 200) || undefined,
    });
  }

  // Supabase RLS from the REPO side. Pulse already checks this from a live URL;
  // this catches it in the migrations, before anything is deployed.
  const usesSupabase = anyDependency(ctx.pkg, /^@supabase\//) || /supabase/i.test(ctx.source);
  // The SQL has its own budget in the snapshot; without one, whatever SQL was read stands in.
  const read = ctx.snapshot.sql ?? { files: new Map([...ctx.snapshot.files].filter(([p]) => /\.sql$/i.test(p) && !isVendoredPath(p))), unread: 0 };
  if (usesSupabase && read.files.size > 0) {
    const usedByApp = new Set([...ctx.source.matchAll(/\.from\(\s*["'`]([A-Za-z_]\w*)["'`]\s*\)/g)].map((m) => m[1]));
    checks.push(supabaseSqlCheck({ files: read.files, unread: read.unread, usedByApp }), ...supabaseExtrasChecks(read.files, read.unread));
  }

  return checks;
}

// ── Framework defaults left in production ───────────────────────────────────
function frameworkDefaultChecks(ctx: WebContext): PulseScanCheckInput[] {
  const checks: PulseScanCheckInput[] = [];

  // Debug mode. Its production cost is a full stack trace and often an
  // interactive console on every error page.
  // A settings module that is dev/local/test BY NAME is where `DEBUG = True` belongs
  // (djangoproject.com: settings/dev.py has it, settings/prod.py reads an env var that
  // defaults to false). Only files that can reach production are evidence.
  // NOT `settings_local.py` / `local_settings.py`: by convention that is the per-deployment
  // override file, which is exactly what runs in production.
  const DEV_ONLY_SETTINGS = /(^|\/)(?:dev|development|local|test|tests|testing|settings_(?:dev|test))\.py$/i;
  const debugOn = sitesMatching(
    { ...ctx, files: new Map([...ctx.files].filter(([p]) => /\.py$/i.test(p) && !DEV_ONLY_SETTINGS.test(p))) },
    // Python only: the same words in another language are a string or a message.
    /DEBUG\s*=\s*True|debug\s*=\s*True|app\.run\([^)]*debug\s*=\s*True/,
  );
  if (debugOn.count > 0) {
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "web_debug_mode_enabled",
      label: "Framework debug mode is off",
      status: "FAIL",
      confidence: "MEDIUM",
      detail:
        `\`DEBUG = True\` appears in ${debugOn.count} committed file(s). In Django and Flask this turns every error ` +
        `into a full traceback with local variables and settings — and Flask's debugger exposes an interactive Python ` +
        `console on the error page. Both leak your configuration to anyone who can trigger an exception. Drive it ` +
        `from an environment variable that defaults to OFF, so forgetting to set it fails safe rather than open.`,
      evidence: debugOn.where.slice(0, 200) || undefined,
    });
  }

  // ALLOWED_HOSTS = ['*'] permits Host-header attacks (cache poisoning, password
  // reset links pointing at an attacker's domain).
  if (/ALLOWED_HOSTS\s*=\s*\[[^\]]*["']\*["']/.test(ctx.source)) {
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "web_allowed_hosts_wildcard",
      label: "ALLOWED_HOSTS is not a wildcard",
      status: "WARN",
      confidence: "HIGH",
      detail:
        `\`ALLOWED_HOSTS = ['*']\` accepts any Host header. Django uses that header to build absolute URLs — so a ` +
        `request with a forged Host produces a password-reset email pointing at the attacker's domain, and poisons ` +
        `any cache keyed on the response. List your real domains instead.`,
    });
  }

  // JWT verification disabled, read only at a JWT call. The withheld version matched
  // any `verify=False`, which is Python requests' TLS flag, and any JS `{ verify: false }`.
  // Accepting the `none` algorithm is never right (FAIL). Decoding with signature
  // verification switched off is sometimes done on purpose, to read a key id before
  // verifying, so it is a WARN to confirm.
  const jwtNone = sitesMatchingOutsideTests(
    ctx,
    /\bjwt\.(?:decode|verify)\([^;\n]{0,300}\balgorithms\s*[=:]\s*\[[^\]\n]*["']none["']/i,
  );
  const jwtUnverified = sitesMatchingOutsideTests(
    ctx,
    /\bjwt\.decode\([^;\n]{0,300}(?:\bverify\s*=\s*False\b|["']verify_signature["']\s*:\s*False\b)|\bjwt\.decode\([^;\n]{0,300}\boptions\s*=\s*\{[^}\n]{0,120}["']verify_signature["']\s*:\s*False/,
  );
  // `jwt.decode(token).sub` in JavaScript never checks the signature at all.
  const jwtTrusted = sitesWhere(ctx, trustsUncheckedToken);
  if (jwtNone.count > 0 || jwtUnverified.count > 0 || jwtTrusted.count > 0) {
    checks.push({
      category: CATEGORIES.AUTHENTICATION,
      checkKey: "web_jwt_verification",
      label: "JWT signatures are verified",
      status: jwtNone.count > 0 ? "FAIL" : "WARN",
      confidence: "HIGH",
      detail: jwtNone.count > 0
        ? `A JWT call accepts the \`none\` algorithm in ${jwtNone.where}. A token with alg "none" carries no signature, ` +
          `so anyone can mint one claiming to be any user, including an administrator. Remove "none" from the ` +
          `algorithm list.`
        : jwtTrusted.count > 0
        ? `A token from the request is decoded without checking its signature in ${jwtTrusted.where}, and what it says ` +
          `is used to decide who the person is. Decoding only reads a token, so anyone can write one naming another ` +
          `user. Use a call that verifies it (\`jwt.verify\`, or \`jwtVerify\` in jose), unless something in front of ` +
          `this code has already done so.`
        : `A JWT is decoded with signature verification switched off in ${jwtUnverified.where}. That is safe only if ` +
          `the claims read this way choose which key to verify with and are never trusted on their own; otherwise ` +
          `anyone can edit the payload and be believed. Confirm the token is verified before its claims are used.`,
      evidence: (jwtNone.count > 0 ? jwtNone.where : jwtTrusted.count > 0 ? jwtTrusted.where : jwtUnverified.where).slice(0, 200) || undefined,
    });
  }

  // Wildcard CORS with credentials, read from SOURCE. The API-behaviour family
  // probes a live URL; this catches it in a repo that is not deployed yet.
  // Both halves have to be in the same file: a wildcard on a public API and an HTTP client
  // that sends credentials somewhere else are not one configuration.
  const CORS_WILDCARD = /origin\s*[:=]\s*["']\*["']|cors\s*\(\s*\{[^}]*origin\s*:\s*true/i;
  const corsBoth = [...ctx.files]
    .map(([path, text]) => [path, stripCStyleComments(text)] as const)
    .filter(([, text]) => CORS_WILDCARD.test(text) && /credentials\s*[:=]\s*(true|True)/.test(text))
    .map(([path]) => path);
  const corsWildcard = CORS_WILDCARD.test(ctx.source);
  const corsCredentials = corsBoth.length > 0;
  if (corsWildcard) {
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "web_cors_source_config",
      label: "CORS configuration names specific origins",
      status: corsCredentials ? "FAIL" : "WARN",
      confidence: "MEDIUM",
      detail: corsCredentials
        ? `The CORS configuration allows any origin AND enables credentials. That combination means any website a ` +
          `logged-in user visits can call your API as them and read the response. Replace the wildcard with an ` +
          `explicit allow-list — a permissive callback such as \`origin: true\` reflects whatever was sent, which is ` +
          `the same hole written differently.`
        : `The CORS configuration allows any origin. That is acceptable for genuinely public, unauthenticated data — ` +
          `confirm nothing behind this API relies on cookies or an Authorization header, because switching ` +
          `credentials on later turns this into a full account-data exposure with no other change.`,
      evidence: corsCredentials
        ? corsBoth.slice(0, MAX_SITES_QUOTED).join(", ")
        : sitesMatching(ctx, CORS_WILDCARD).where.slice(0, 200) || undefined,
    });
  }

  // Express without helmet: no security headers at all by default.
  const isExpress = anyDependency(ctx.pkg, /^(express|fastify|koa)$/);
  if (isExpress) {
    const hasHelmet = anyDependency(ctx.pkg, /^(helmet|@fastify\/helmet|koa-helmet)$/) || /helmet\s*\(/.test(ctx.source);
    checks.push(absence(ctx, {
      category: CATEGORIES.SECURITY,
      checkKey: "web_security_headers_middleware",
      label: "Security-header middleware is installed",
      status: hasHelmet ? "PASS" : "WARN",
      detail: hasHelmet
        ? `Security-header middleware (helmet) is present.`
        : `This is an Express/Fastify/Koa service with no \`helmet\` middleware. These frameworks send NO security ` +
          `headers by default — no CSP, no HSTS, no \`X-Content-Type-Options\`, and Express additionally advertises ` +
          `itself via \`X-Powered-By\`. One \`app.use(helmet())\` sets a sensible baseline for all of them.`,
    }));
  }

  return checks;
}

// ── Transport ───────────────────────────────────────────────────────────────
function transportChecks(ctx: WebContext): PulseScanCheckInput[] {
  const checks: PulseScanCheckInput[] = [];

  // `verify=False` is Python's, spelt with a capital: in lower case it is any variable. In a
  // jwt.decode call it is the signature check, which `web_jwt_verification` reports. Straight after
  // a backtick it is a sentence about the setting (this file's own guidance), not the setting.
  // Code that asks for the other side's certificate is inspecting it, which needs a bad one let in.
  const tlsOff = sitesMatchingOutsideTests(
    { ...ctx, files: new Map([...ctx.files].filter(([, text]) => !/\bgetPeerCertificate\s*\(/.test(text))) },
    /(?<!\bjwt\.decode\([^\n]{0,200})(?<!`)\bverify\s*=\s*False\b|(?<!`)\brejectUnauthorized\s*:\s*false\b|(?<!`)NODE_TLS_REJECT_UNAUTHORIZED["']?\]?\s*=\s*["']?0|\bInsecureSkipVerify\s*:\s*true\b|CURLOPT_SSL_VERIFYPEER\s*(?:,|=>)\s*(?:false|FALSE|0)/,
  );
  if (tlsOff.count > 0) {
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "web_tls_verification_disabled",
      label: "TLS certificate verification is enabled",
      status: "FAIL",
      confidence: "HIGH",
      detail:
        `Certificate verification is disabled in ${tlsOff.count} file(s) (\`verify=False\`, ` +
        `\`rejectUnauthorized: false\`, \`InsecureSkipVerify\` or equivalent). This removes the entire point of ` +
        `HTTPS for those requests: the connection is still encrypted, but to whoever answered — so anyone on the ` +
        `network path can substitute themselves and read and rewrite the traffic. It is nearly always added to get ` +
        `past a self-signed certificate in development; add that certificate to the trust store instead.`,
      evidence: tlsOff.where.slice(0, 200) || undefined,
    });
  }

  // A plain http:// URL counts only where a REQUEST is made to it: a fetch/axios/requests
  // call, an HTTP client's base URL, or an API/base URL setting. The withheld version
  // matched every http:// string, so the SVG namespace on every inline icon and the
  // JSON-LD "@context": "http://schema.org" read as network calls. Private and
  // development hosts are excluded.
  const plainHttp = sitesMatchingOutsideTests(ctx, PLAINTEXT_REQUEST);
  if (plainHttp.count > 0) {
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "web_plaintext_api_calls",
      label: "Outbound API calls use HTTPS",
      status: "WARN",
      confidence: "HIGH",
      detail:
        `A request is made to a plain \`http://\` address on an external host in ${plainHttp.where}. Anything sent ` +
        `that way, including whatever API key or token it carries, can be read and changed by anyone on the ` +
        `network path. Use the https:// address.`,
      evidence: plainHttp.where.slice(0, 200) || undefined,
    });
  }

  return checks;
}

// ── Supply chain ────────────────────────────────────────────────────────────
function supplyChainChecks(ctx: WebContext): PulseScanCheckInput[] {
  const checks: PulseScanCheckInput[] = [];

  // curl | sh in the README or a setup script.
  if (/curl\s+[^\n|]*\|\s*(sudo\s+)?(ba)?sh|wget\s+[^\n|]*\|\s*(sudo\s+)?(ba)?sh/i.test(ctx.docsAndScripts)) {
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "web_curl_pipe_shell",
      label: "Setup does not pipe a remote script into a shell",
      status: "WARN",
      confidence: "HIGH",
      detail:
        `The setup instructions or a committed script pipe a downloaded file straight into a shell ` +
        `(\`curl … | sh\`). Whoever controls that URL — today, or after it expires and is re-registered — runs code ` +
        `on the machine of everyone who follows your README, with their privileges. It also cannot be reviewed or ` +
        `pinned. Download to a file, pin a version and a checksum, or install through a package manager.`,
    });
  }

  // Unpinned dependency specifiers.
  const deps = { ...(ctx.pkg?.dependencies ?? {}), ...(ctx.pkg?.devDependencies ?? {}) };
  const loose = Object.entries(deps).filter(([, v]) =>
    typeof v === "string" && (v === "*" || v === "latest" || /^(git\+|https?:)/.test(v)),
  );
  if (ctx.pkg) {
    const hasLockfile = ctx.paths.some((p) => /^(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/i.test(p));
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "web_dependency_pinning",
      label: "Dependencies are pinned and locked",
      status: loose.length > 0 ? "WARN" : hasLockfile ? "PASS" : "WARN",
      confidence: "HIGH",
      detail: loose.length > 0
        ? `${loose.length} dependency specifier(s) are unpinned — \`*\`, \`latest\`, or a raw git/http URL ` +
          `(${loose.slice(0, 3).map(([k]) => k).join(", ")}). ` +
          (hasLockfile
            ? `The committed lockfile holds today's resolution, but the next lockfile refresh pulls whatever is newest, ` +
              `so a compromised release arrives as a lockfile diff nobody reads. A raw URL is worse `
            : `Two builds of the same commit can then produce different applications, and a compromised release is ` +
              `pulled in with no diff to review. A raw URL is worse `) +
          `again: it has no registry integrity check at all.`
        : hasLockfile
          ? `Dependency versions are pinned and a lockfile is committed.`
          : `No lockfile is committed. Every install resolves ranges afresh, so the code CI tested is not necessarily ` +
            `the code that ships, and a compromised patch release of a transitive dependency arrives silently. ` +
            `Commit the lockfile and use \`npm ci\`.`,
      evidence: loose.length > 0 ? loose.slice(0, 5).map(([k, v]) => `${k}@${v}`).join(", ") : undefined,
    });
  }

  return checks;
}

/** Code that RECEIVES a file upload. */
const FILE_UPLOAD =
  /\bmulter\s*\(|\bbusboy\b|\bformidable\b|express-fileupload|@fastify\/multipart|\bFileInterceptor\(|\bFilesInterceptor\(|\bUploadedFile\b|\brequest\.FILES\b|\brequest\.files\b|\bUploadFile\b|\bMultipartFile\b|has_(?:one|many)_attached\b|createUploadthing\(|\bformData\(\)[\s\S]{0,300}?(?:instanceof\s+File\b|as\s+File\b|\.arrayBuffer\(\))/;
/** An explicit byte limit in the upload code. */
const UPLOAD_LIMIT =
  /\bfileSize\s*:|\blimits\s*:\s*\{|\bmaxFileSize\b|\bmax_file_size\b|\bMAX_CONTENT_LENGTH\b|\bmaxSize\s*:|\.size\s*>\s*[\w(]|\bcontent[-_]length\b|\bbyte_size\b[^\n]{0,40}(?:<|>|less_than|greater_than)|\bsize\s*:\s*\{\s*less_than/i;
/** A byte limit set in framework configuration (Spring, Flask, nginx). Django has none for files. */
const UPLOAD_LIMIT_CONFIG =
  /spring\.servlet\.multipart\.max-(?:file|request)-size|max-file-size\s*:|MAX_CONTENT_LENGTH|client_max_body_size/i;
/** Libraries that cap a file's size when no limit is given. */
const DEFAULT_CAPPED_UPLOAD = /\bformidable\b|\bMultipartFile\b|createUploadthing\(/;

/** A handler that RECEIVES webhooks: a webhook route or a provider's signature header. */
const WEBHOOK_RECEIVER =
  /\.webhooks\.constructEvent|stripe-signature|x-hub-signature|x-slack-signature|x-shopify-hmac|x-twilio-signature|svix-signature|webhook-signature|@octokit\/webhooks|\b(?:post|route|router\.\w+|app\.\w+)\(\s*["'`][^"'`\n]*webhook/i;
/** The file reads an incoming request, so it is a handler rather than code that SENDS webhooks. */
const HANDLES_REQUEST =
  /\b(?:req|request|ctx\.request)\.(?:(?:body|headers|rawBody|get_data|data|META)\b|(?:text|json|arrayBuffer)\(\))|export\s+(?:async\s+)?function\s+POST\b|@(?:app|router)\.post\(/;
/** Provider SDKs that verify the signature AND reject an old timestamp. */
const SIGNATURE_AND_WINDOW =
  /\.webhooks\.constructEvent(?:Async)?\(|\bfrom\s+["']svix["']|require\(\s*["']svix["']\)|\bstandardwebhooks\b|@slack\/bolt|\bverifySlackRequest\(|\bisValidSlackRequest\(/;
/** Signature verification without a built-in timestamp window. */
const SIGNATURE_ONLY =
  /\bcreateHmac\(|\bhmac\.new\(|\bcompare_digest\(|\btimingSafeEqual\(|@octokit\/webhooks|\bwebhooks\.verify\(|\bvalidateRequest\(|\bverify\w*(?:Signature|Webhook|Request)\s*\(/i;
/** A replay defence written by hand: a timestamp tolerance, or de-duplication by delivery id. */
const REPLAY_DEFENCE =
  /\bMath\.abs\([^)\n]*(?:Date\.now|now|time)[^)\n]*\)\s*[<>]|\btolerance\b|\breplay\b|\bx-github-delivery\b|\bidempoten|\b(?:delivery|event|webhook)_?[iI]d\b[^\n]{0,60}\b(?:unique|exists|findUnique|processed|seen|has)\b/;

/**
 * Inbound webhook handlers read, each judged in its own file. Null when no handler was
 * read. The withheld version passed if "timestamp" appeared anywhere in the codebase.
 */
function webhookVerdict(ctx: WebContext): Pick<PulseScanCheckInput, "status" | "confidence" | "detail" | "evidence"> | null {
  const handlers = [...ctx.files].filter(
    ([path, text]) => !TEST_PATH.test(path) && HANDLES_REQUEST.test(text) && (WEBHOOK_RECEIVER.test(text) || /webhook/i.test(path)),
  );
  if (handlers.length === 0) return null;
  const unsigned: string[] = [];
  const noWindow: string[] = [];
  for (const [path, raw] of handlers) {
    const text = stripCStyleComments(raw);
    if (SIGNATURE_AND_WINDOW.test(text)) continue;
    if (!SIGNATURE_ONLY.test(text)) unsigned.push(path);
    else if (!REPLAY_DEFENCE.test(text)) noWindow.push(path);
  }
  if (unsigned.length === 0 && noWindow.length === 0) {
    return { status: "PASS", confidence: "HIGH", detail: "Every webhook handler read verifies the sender's signature and rejects old or repeated deliveries (a provider SDK with a timestamp window, or a hand-written tolerance or delivery-id check)." };
  }
  const name = (list: string[]) => list.slice(0, MAX_SITES_QUOTED).join(", ") + (list.length > MAX_SITES_QUOTED ? ` (+${list.length - MAX_SITES_QUOTED} more)` : "");
  return {
    status: "WARN",
    confidence: "MEDIUM",
    detail: unsigned.length > 0
      ? `No signature check was found in the webhook handler ${name(unsigned)}. Unless it is verified in shared middleware, anyone who learns the URL can send events that look like the provider's. Verify the provider's signature over the raw body (for Stripe, stripe.webhooks.constructEvent).`
      : `The webhook handler ${name(noWindow)} checks a signature but not the timestamp or delivery id, so a captured request can be replayed later and is accepted again. Reject deliveries older than a few minutes, or record each delivery id and ignore repeats.`,
    evidence: name(unsigned.length > 0 ? unsigned : noWindow),
  };
}

/** A checkout (or fetch) of the pull request's own code, as opposed to the base branch. */
const PR_HEAD_CHECKOUT =
  // The head ref may sit inside a conditional (`event_name == 'pull_request_target' &&
  // github.event.pull_request.head.sha || github.ref`, amazon-kinesis-client-python).
  /\bref\s*:\s*["']?\$\{\{[^}\n]*\b(?:github\.event\.pull_request\.head\.(?:sha|ref)|github\.head_ref|github\.event\.workflow_run\.head_(?:sha|branch))\b|refs\/pull\/\$\{\{|\brepository\s*:\s*["']?\$\{\{[^}\n]*\bgithub\.event\.pull_request\.head\.repo\.full_name|\bgh\s+pr\s+checkout\b|\bgit\s+fetch\b[^\n]*\bpull\/\$\{\{/i;
/** Pull-request text expanded straight into a shell step. */
const PR_TEXT_IN_RUN =
  /\$\{\{\s*(?:github\.event\.pull_request\.(?:title|body|head\.ref|head\.label)|github\.head_ref|github\.event\.(?:issue|comment|review)\.(?:title|body)|github\.event\.workflow_run\.head_branch)\b/i;

/**
 * Workflows where contributor-controlled code runs in a privileged context, one file at
 * a time. `checkout`: a privileged trigger (pull_request_target, workflow_run) that
 * checks out the pull request's code. `privileged`: contributor-controlled code (that
 * checkout, or PR text in a run step) in a workflow that ALSO declares write
 * permissions or reads a repository secret other than GITHUB_TOKEN.
 */
export function untrustedWorkflowFindings(workflows: Map<string, string>): { checkout: string[]; privileged: string[] } {
  const checkout: string[] = [];
  const privileged: string[] = [];
  for (const [path, whole] of workflows) {
    const name = path.replace(/^.*\.github\/workflows\//, "");
    const triggers = ciTriggers(whole);
    const fromFork = triggers.includes("pull_request_target") || (triggers.includes("workflow_run") && !workflowRunIsTrusted(whole, workflows));
    if (!fromFork) continue;
    // Judged on the jobs a pull request can reach. That condition reads the workflow_run event,
    // so it only holds jobs back when that is what started the workflow.
    const text = triggers.includes("pull_request_target") ? whole : withoutTrustedJobs(whole).text;
    const checksOutPr = PR_HEAD_CHECKOUT.test(text);
    const injects = runBodies(text).some((body) => PR_TEXT_IN_RUN.test(body));
    if (checksOutPr) checkout.push(name);
    const writes = /\bpermissions\s*:\s*write-all\b|^\s+[\w-]+\s*:\s*write\b/m.test(text);
    const secrets = /\$\{\{\s*secrets\.(?!GITHUB_TOKEN\b)\w+/.test(text);
    if ((checksOutPr || injects) && (writes || secrets)) privileged.push(name);
  }
  return { checkout, privileged };
}

// ── Delivery controls read from what actually runs ─────────────────────────
// Five of the gates below were one keyword regex over CI, config AND application
// source together, so a comment saying "data flow" passed code-flow analysis and a
// repo with no workflows passed browser journeys on the word "e2e". Each now reads
// the specific evidence its label names: a CI step that runs the tool, or a test
// assertion that exercises the behaviour. Where the control can live outside the
// repository (GitHub's default CodeQL setup leaves no file), absence is not a finding.

type DeliveryVerdict = Pick<PulseScanCheckInput, "status" | "confidence" | "detail">;

/** A CI step or package script that runs a dependency or image vulnerability scanner. */
const SUPPLY_CHAIN_SCANNER =
  /\b(?:npm|pnpm|yarn|bun)\s+(?:npm\s+)?audit\b|\baudit-ci\b|actions\/dependency-review-action|aquasecurity\/trivy-action|\btrivy\s+(?:fs|filesystem|image|repo|repository|config|sbom|rootfs)\b|snyk\/actions|\bsnyk\s+(?:test|monitor|container)\b|google\/osv-scanner-action|\bosv-scanner\b|\bpip-audit\b|\bbundle(?:r)?[-\s]audit\b|\bgovulncheck\b|\bcargo\s+(?:audit|deny)\b|anchore\/scan-action|\bgrype\b|dependency-check|\bsafety\s+(?:check|scan)\b|\bcomposer\s+audit\b|\b(?:dependency|iac|artifact)[-_ ]scan\b/i;
/** Code-flow (dataflow) analysers: CodeQL, Snyk Code, Semgrep's cross-file Pro engine. */
const CODE_FLOW_ANALYSER = /github\/codeql-action\/(?:init|analyze|autobuild)\b|\bcodeql\s+database\s+(?:create|analyze)\b|\bsnyk\s+code\s+test\b|\bsemgrep\b[^\n]*--pro\b/i;
/** A browser test runner in the dependencies. */
const BROWSER_RUNNER_DEP = /^(?:@playwright\/test|playwright|cypress|puppeteer|webdriverio|@wdio\/cli|selenium-webdriver|nightwatch|testcafe)$/;
/** A browser test runner's config file, anywhere in the tree (monorepos keep e2e in a package). */
const BROWSER_RUNNER_CONFIG = /(?:^|\/)(?:playwright\.config|cypress\.config|wdio\.conf)\.[cm]?[jt]s$|(?:^|\/)cypress\.json$/i;
/** A CI step that runs browser tests directly. */
const BROWSER_RUN_IN_CI =
  /\bplaywright\s+test\b|cypress-io\/github-action|\bcypress\s+run\b|\bwdio\s+run\b|\btestcafe\s|\bnightwatch\b|\brails\s+test:system\b|\bpytest\b[^\n]*--browser\b/i;
/** A test that operates the UI from the keyboard or asserts where focus is. */
const KEYBOARD_ASSERTION =
  /\buserEvent\.(?:tab|keyboard)\(|\.keyboard\.(?:press|type|down)\(|\.press\(\s*["'`](?:Tab|Shift\+Tab|Enter|Escape|Space|ArrowDown|ArrowUp|ArrowLeft|ArrowRight)["'`]|\bcy\.(?:realPress|tab|press)\(|\bfireEvent\.keyDown\(|\btoHaveFocus\(|\btoBeFocused\(|\bdocument\.activeElement\b/;
/** A test that checks roles, accessible names or runs an accessibility engine (axe checks contrast). */
const SEMANTICS_ASSERTION =
  /\btoHaveNoViolations\b|\bcheckA11y\(|\binjectAxe\(|\bAxeBuilder\b|@axe-core\/|\bjest-axe\b|\bvitest-axe\b|\bcypress-axe\b|\bpa11y\b|\b(?:get|find|query)(?:All)?ByRole\(|\btoHaveAccessibleName\(|\btoHaveAccessibleDescription\(|\btoHaveRole\(|\btoMatchAriaSnapshot\(/;

/** A test that runs an accessibility engine: the part of SEMANTICS_ASSERTION that is a tool. */
const ACCESSIBILITY_ENGINE =
  /\btoHaveNoViolations\b|\bcheckA11y\(|\binjectAxe\(|\bAxeBuilder\b|@axe-core\/|\bjest-axe\b|\bvitest-axe\b|\bcypress-axe\b|\bpa11y\b/;
/** A CI step or script that runs one directly. */
const ACCESSIBILITY_RUN_IN_CI = /\bpa11y(?:-ci)?\b|\baxe\s+(?:https?:|--)|\baccessibility[-_ ]test\b|\ba11y[-_ ]test\b/i;
/** Analysers whose command exits non-zero on a finding, so the CI job goes red. */
const BLOCKING_ANALYSER =
  /\bsemgrep\s+ci\b|\/semgrep-action@|\bsemgrep\b[^\n]*--error\b|\bbandit\s+-|\bgosec\b|\bbrakeman\b|\bsnyk\s+code\s+test\b|\b(?:sast|static[-_ ]analysis)\b[^\n]{0,240}\b(?:fail|block|threshold)\b/i;
/** Analysers that upload findings; what blocks is decided outside the repository. */
const HOSTED_ANALYSER = /github\/codeql-action\/|\bsonar(?:cloud|qube)?-|\bSonarSource\//i;
/** The step's failure is thrown away. */
const IGNORES_EXIT = /\|\|\s*(?:true\b|:|exit\s+0\b)|\s--exit-zero\b|\s-no-fail\b|\s--no-exit-on-warn\b/;

/** The CI text without steps and jobs told to carry on when they fail (`continue-on-error: true`,
 *  GitLab's `allow_failure: true`). Shell lines continued with a backslash are joined. */
function failingSteps(ciText: string): string {
  const lines = ciText.replace(/\\\r?\n\s*/g, " ").split("\n");
  const drop = new Set<number>();
  // Where a line's key starts: `- run:` holds its key two columns in.
  const keyColumn = (l: string) => /^\s*(?:-\s+)?/.exec(l)![0].length;
  const isItem = (l: string) => /^\s*-\s/.test(l);
  lines.forEach((line, at) => {
    if (!/^\s*(?:-\s+)?(?:continue-on-error|allow_failure)\s*:\s*["']?true\b/.test(line)) return;
    const column = keyColumn(line);
    let from = at;
    while (from > 0 && !(isItem(lines[from]) && keyColumn(lines[from]) === column)) {
      const above = lines[from - 1];
      from--;
      if (above.trim() !== "" && !isItem(above) && keyColumn(above) < column) break;
    }
    let to = at + 1;
    while (to < lines.length && (lines[to].trim() === "" || (/^\s*/.exec(lines[to])![0].length >= column))) to++;
    for (let i = from; i < to; i++) drop.add(i);
  });
  return lines.filter((_, i) => !drop.has(i)).join("\n");
}

function scriptsRunning(ctx: WebContext, re: RegExp): string[] {
  return Object.entries(ctx.pkg?.scripts ?? {})
    .filter(([, cmd]) => typeof cmd === "string" && re.test(cmd))
    .map(([name]) => name);
}

/** Does CI run one of these package scripts (`npm run x`, `pnpm x`, `yarn x`)? */
function ciRunsScript(ctx: WebContext, names: string[]): boolean {
  return names.some((n) =>
    new RegExp(`\\b(?:npm\\s+run|pnpm(?:\\s+run)?|yarn(?:\\s+run)?|bun\\s+run)\\s+${n.replace(/[.*+?^${}()|[\]\\:]/g, "\\$&")}\\b`).test(ctx.ciText),
  );
}

const hasUi = (ctx: WebContext) => ctx.paths.some((p) => UI_PATH.test(p) && !isVendoredPath(p));
const unreadTests = (ctx: WebContext) =>
  ctx.paths.filter((p) => TEST_PATH.test(p) && /\.[cm]?[jt]sx?$/.test(p) && !ctx.testFiles.has(p) && !isVendoredPath(p)).length;

const DELIVERY_EVIDENCE: Record<string, (ctx: WebContext) => DeliveryVerdict> = {
  pulse_supply_chain_gate: (ctx) => {
    const scripts = scriptsRunning(ctx, SUPPLY_CHAIN_SCANNER);
    const inCi = SUPPLY_CHAIN_SCANNER.test(ctx.ciText) || ciRunsScript(ctx, scripts);
    if (inCi) return { status: "PASS", confidence: "HIGH", detail: "A CI step runs a dependency or image vulnerability scanner (npm audit, Trivy, dependency review, OSV-Scanner, Snyk or similar)." };
    if (ctx.unreadCi > 0) return { status: "INCONCLUSIVE", confidence: "LOW", detail: `No dependency scanner was found in the CI files read, but ${ctx.unreadCi} more were not read, so this is not established.` };
    return {
      status: "WARN",
      confidence: "HIGH",
      detail:
        "No CI step runs a dependency or image vulnerability scanner. Add one to every pull request: " +
        "actions/dependency-review-action, `npm audit --audit-level=high`, Trivy or OSV-Scanner. Dependabot alerts " +
        "are separate and do not block a merge.",
    };
  },
  pulse_code_flow_gate: (ctx) => {
    if (CODE_FLOW_ANALYSER.test(ctx.ciText)) return { status: "PASS", confidence: "HIGH", detail: "A CI step runs a code-flow analyser (CodeQL, Snyk Code or Semgrep Pro), which follows data across functions to find injection paths a pattern match cannot see." };
    return {
      status: "INCONCLUSIVE",
      confidence: "LOW",
      detail:
        "No code-flow analyser was found in the CI files read. GitHub's default CodeQL setup is switched on in the " +
        "repository settings and leaves no file, so its absence here is not established. If it is not on, enable " +
        "CodeQL default setup or add the codeql-action workflow.",
    };
  },
  pulse_browser_journeys: (ctx) => {
    if (!hasUi(ctx)) return { status: "SKIPPED", detail: "No browser UI (components, pages or templates) was found in this repository, so browser journeys do not apply." };
    const runnerDep = Object.keys({ ...(ctx.pkg?.dependencies ?? {}), ...(ctx.pkg?.devDependencies ?? {}) }).some((d) => BROWSER_RUNNER_DEP.test(d));
    const runnerConfig = ctx.paths.some((p) => BROWSER_RUNNER_CONFIG.test(p) && !isVendoredPath(p));
    const scripts = scriptsRunning(ctx, /\b(?:playwright\s+test|cypress\s+run|wdio\s+run|testcafe|nightwatch)\b/i);
    const inCi = BROWSER_RUN_IN_CI.test(ctx.ciText) || ciRunsScript(ctx, scripts);
    // A suite can install the runner in the CI job itself, so it never appears in package.json.
    const INSTALLS = /\b(?:npm|pnpm|yarn|bun)\s+(?:i|install|add)\b[^\n]*\b(?:playwright(?:-core)?|@playwright\/test|cypress|puppeteer(?:-core)?)\b/i;
    // Installing it is not using it: mermaid and PDF tools need Puppeteer too. After the install,
    // something named like a test has to run.
    const RUNS_TEST = /\b(?:node|npx|tsx|ts-node|bun|deno|python3?|pytest|npm|pnpm|yarn|bash|sh)\b[^\n]*(?:\b|[_/-])(?:e2e|smoke|journeys?|specs?|tests?|browser)(?:\b|[_-])/i;
    const ciFiles = ctx.workflows.size > 0 ? [...ctx.workflows.values()] : [ctx.ciText];
    const installing = ciFiles.filter((t) => INSTALLS.test(t));
    const drives = installing.some((t) => t.split("\n").slice(t.split("\n").findIndex((l) => INSTALLS.test(l))).some((l) => !INSTALLS.test(l) && RUNS_TEST.test(l)));
    if (drives && !inCi) return { status: "PASS", confidence: "MEDIUM", detail: "A CI job installs a browser automation tool (Playwright, Cypress or Puppeteer) and then runs a test script with it." };
    if (inCi) return { status: "PASS", confidence: "HIGH", detail: "A CI step runs browser tests (Playwright, Cypress or similar), so user journeys are exercised in a real browser before release." };
    if (ctx.unreadCi > 0) return { status: "INCONCLUSIVE", confidence: "LOW", detail: `No CI step running browser tests was found in the CI files read, but ${ctx.unreadCi} more were not read.` };
    if (installing.length > 0) return { status: "INCONCLUSIVE", confidence: "LOW", detail: "A CI job installs a browser automation tool (Playwright, Cypress or Puppeteer), but Pulse could not see it being used to test the product. Some tools install one to draw diagrams or PDFs." };
    if (runnerDep || runnerConfig) {
      return { status: "WARN", confidence: "HIGH", detail: "A browser test runner is set up, but no CI step runs it, so the journeys it covers are not checked before release. Run it in the pull-request workflow." };
    }
    return { status: "WARN", confidence: "HIGH", detail: "This repository has a browser UI and no browser test runner (Playwright, Cypress or similar). Critical journeys such as sign-in and checkout are then only checked by hand." };
  },
  pulse_static_analysis_blocking: (ctx) => {
    const ciText = failingSteps(ctx.ciText).split("\n").filter((l) => !IGNORES_EXIT.test(l)).join("\n");
    const scripts = scriptsRunning(ctx, BLOCKING_ANALYSER).filter((n) => !IGNORES_EXIT.test(` ${ctx.pkg?.scripts?.[n] ?? ""}`));
    const blocking = ciText.split("\n").some((l) => BLOCKING_ANALYSER.test(l)) || ciRunsScript({ ...ctx, ciText }, scripts);
    if (blocking) return { status: "PASS", confidence: "MEDIUM", detail: "A CI step runs a static analyser that fails the job when it finds a problem (for example `semgrep ci` or `semgrep --error`). Make that job a required status check so a red result also stops the merge." };
    if (HOSTED_ANALYSER.test(ctx.ciText)) return { status: "INCONCLUSIVE", confidence: "LOW", detail: "A static analyser runs in CI, but it reports its findings to a dashboard. Whether they block a merge is set in the repository's branch rules or the tool's quality gate, which are not in the code. Check that the rule is on." };
    if (ctx.unreadCi > 0) return { status: "INCONCLUSIVE", confidence: "LOW", detail: `No blocking static analysis was found in the CI files read, but ${ctx.unreadCi} more were not read, so this is not established.` };
    return { status: "WARN", confidence: "HIGH", detail: "No CI step runs a static analyser that fails the job on a finding. Run one on every pull request (for example `semgrep scan --error`, or CodeQL with a branch rule that blocks on alerts)." };
  },
  pulse_secret_history_scope: (ctx) => {
    const files = ctx.workflows.size > 0 ? [...ctx.workflows.values()] : [ctx.ciText];
    const scanned = files.some((t) => /\bgitleaks\b|\btrufflehog\b/i.test(t) && (/\bfetch-depth\s*:\s*["']?0\b/.test(t) || /\bGIT_DEPTH\s*:\s*["']?0\b/.test(t)));
    if (scanned) return { status: "PASS", confidence: "HIGH", detail: "CI runs a secret scanner (gitleaks or TruffleHog) on a full checkout (`fetch-depth: 0`), so earlier commits are covered as well as the latest." };
    const keyword = /\b(?:secret[-_ ]scan|secret[-_ ]detection|credential[-_ ]scan)\b[\s\S]{0,240}\b(?:history|full[-_ ]repo|all[-_ ]commits|pull[-_ ]request)\b/i.test(ctx.automation);
    if (keyword) return { status: "PASS", confidence: "MEDIUM", detail: "The CI configuration describes a secret scan that covers repository history or pull requests." };
    return { status: "INCONCLUSIVE", confidence: "LOW", detail: "No secret scan of the full history was found in the CI files read. GitHub secret scanning is switched on in the repository settings and leaves no file, so this is not established." };
  },
  pulse_accessibility_assertions: (ctx) =>
    ACCESSIBILITY_RUN_IN_CI.test(ctx.ciText) || ciRunsScript(ctx, scriptsRunning(ctx, ACCESSIBILITY_RUN_IN_CI))
      ? { status: "PASS", confidence: "HIGH", detail: "A CI step runs an accessibility check against the rendered pages." }
      : uiAssertionVerdict(ctx, ACCESSIBILITY_ENGINE, "engine", "run an accessibility engine against the rendered page (AxeBuilder, cypress-axe, jest-axe, pa11y)"),
  pulse_accessibility_keyboard: (ctx) => uiAssertionVerdict(ctx, KEYBOARD_ASSERTION, "keyboard", "operate the UI from the keyboard or assert where focus is (userEvent.tab, keyboard.press, toHaveFocus)"),
  pulse_accessibility_semantics: (ctx) => uiAssertionVerdict(ctx, SEMANTICS_ASSERTION, "semantics", "check roles and accessible names or run an accessibility engine (getByRole, toHaveAccessibleName, axe)"),
};

function uiAssertionVerdict(ctx: WebContext, re: RegExp, what: "keyboard" | "semantics" | "engine", how: string): DeliveryVerdict {
  if (!hasUi(ctx)) return { status: "SKIPPED", detail: "No browser UI (components, pages or templates) was found in this repository, so UI accessibility tests do not apply." };
  const hit = [...ctx.testFiles].find(([, text]) => re.test(text));
  if (hit) {
    return {
      status: "PASS",
      confidence: "HIGH",
      detail: what === "keyboard"
        ? `UI tests exercise keyboard operation or focus (for example in ${hit[0]}).`
        : what === "engine"
        ? `UI tests run an accessibility engine (for example in ${hit[0]}).`
        : `UI tests check accessible roles and names or run an accessibility engine (for example in ${hit[0]}).`,
    };
  }
  const unread = unreadTests(ctx);
  if ((ctx.testFiles.size === 0 && unread > 0) || unread > ctx.testFiles.size) {
    return { status: "INCONCLUSIVE", confidence: "LOW", detail: `No tests that ${how.split(" (")[0]} were found in the ${ctx.testFiles.size} test files read, but ${unread} more were not read, so this is not established.` };
  }
  return {
    status: "WARN",
    confidence: "HIGH",
    detail: ctx.testFiles.size === 0
      ? `This repository has a browser UI and no tests. Add UI tests that ${how}.`
      : `None of the ${ctx.testFiles.size} test files read ${how.split(" (")[0]}. Add UI tests that ${how}.`,
  };
}

// ── Pulse audit controls ───────────────────────────────────────────────────
// A package name alone is never evidence. Each Pulse control looks for an
// executable workflow, checked-in policy, or real test assertion. That is the
// difference between declaring an intention and protecting a release.
function automationChecks(ctx: WebContext): PulseScanCheckInput[] {
  if (!ctx.pkg && !ctx.automation && !ctx.sourceRaw) return [];
  const evidence = `${ctx.automation}\n${ctx.sourceRaw}\n${JSON.stringify(ctx.pkg?.devDependencies ?? {})}`;
  const has = (pattern: RegExp) => pattern.test(evidence);
  const checks: PulseScanCheckInput[] = [];

  const gates: Array<[string, string, RegExp, string, string]> = [
    ["pulse_static_analysis_gate", "Static analysis runs in CI", /\b(?:static[-_ ]analysis|sast|source[-_ ]analysis)\b|\bcodeql-action\/analyze\b|\bsemgrep(?:\/semgrep-action|\s+(?:ci|scan))\b|\bsonar(?:cloud|qube)?-(?:github-)?(?:scan|action)\b/i, "Static analysis is wired into the delivery workflow.", "No CI evidence of static analysis. We recommend running a source analyser (CodeQL, Semgrep, a linter with security rules) on every pull request."],
    ["pulse_static_analysis_policy", "Static-analysis rules are versioned", /\b(?:static[-_ ]analysis|sast)\b[\s\S]{0,240}\b(?:rules|policy|config(?:uration)?)\b|\b(?:rules|policy|config(?:uration)?)\b[\s\S]{0,240}\b(?:static[-_ ]analysis|sast)\b/i, "A checked-in static-analysis policy is present.", "No checked-in static-analysis policy evidence. Keep reviewable rules with the repository."],
    ["pulse_static_analysis_blocking", "Static-analysis findings block unsafe changes", /\b(?:static[-_ ]analysis|sast)\b[\s\S]{0,240}\b(?:fail|block|threshold|severity|critical|high)\b/i, "The static-analysis workflow includes blocking criteria.", "No evidence that static-analysis findings block a merge or release."],
    ["pulse_secret_scan_gate", "Secret scanning runs in CI", /\b(?:secret[-_ ]scan|secret[-_ ]detection|credential[-_ ]scan)\b|\bgitleaks(?:\/gitleaks-action|\s+(?:detect|protect|git|dir))\b|\btrufflesecurity\/trufflehog\b|\btrufflehog\s+(?:git|filesystem|github)\b/i, "A secret-scanning workflow is present.", "No CI evidence of secret scanning. We recommend a secret scanner (gitleaks, TruffleHog, GitHub secret scanning) on every pull request."],
    ["pulse_secret_history_scope", "Secret scanning covers repository history", /\b(?:secret[-_ ]scan|secret[-_ ]detection|credential[-_ ]scan)\b[\s\S]{0,240}\b(?:history|full[-_ ]repo|all[-_ ]commits|pull[-_ ]request)\b/i, "The secret scan includes repository-history or pull-request coverage.", "No evidence that secret scanning covers history or pull requests."],
    ["pulse_secret_remediation", "Secret findings have a remediation path", /\b(?:secret[-_ ]scan|secret[-_ ]detection|credential[-_ ]scan)\b[\s\S]{0,240}\b(?:revoke|rotate|redact|remediate|incident)\b/i, "The repository documents how a secret finding is contained.", "No evidence of a documented revoke, rotation, or remediation path for secret findings."],
    ["pulse_supply_chain_gate", "Supply-chain risk scanning runs in CI", /\b(?:supply[-_ ]chain|dependency[-_ ]scan|iac[-_ ]scan|artifact[-_ ]scan)\b/i, "A supply-chain risk scan is wired into delivery.", "No CI evidence of dependency, infrastructure, or artifact risk scanning."],
    ["pulse_supply_chain_inventory", "A release inventory is generated", /\b(?:sbom|software[-_ ]bill[-_ ]of[-_ ]materials|release[-_ ]inventory)\b/i, "Release inventory generation is configured.", "No evidence that a release inventory is generated for shipped artifacts."],
    ["pulse_supply_chain_blocking", "Supply-chain risk has blocking thresholds", /\b(?:supply[-_ ]chain|dependency[-_ ]scan|iac[-_ ]scan|artifact[-_ ]scan)\b[\s\S]{0,240}\b(?:fail|block|threshold|severity|critical|high)\b|\b(?:npm|yarn(?: npm)?|pnpm|bun) audit\b(?![^\n]*\|\|\s*(?:true\b|:|exit\s+0\b))[^\n]*--(?:audit-level|severity)\b|\bfail-on-severity\s*:|\bsnyk test\b(?![^\n]*\|\|\s*(?:true\b|:|exit\s+0\b))[^\n]*--severity-threshold\b|\brun:\s*(?:[|>][-+]?\s*)?(?:pip-audit|osv-scanner)\b(?![^\n]*\|\|\s*(?:true\b|:|exit\s+0\b))/i, "Supply-chain workflow includes blocking criteria.", "No evidence that high-risk supply-chain findings block a release."],
    ["pulse_code_flow_gate", "Code-flow analysis runs in CI", /\b(?:code[-_ ]flow|data[-_ ]flow|interprocedural|query[-_ ]analysis)\b|\bcodeql-action\/analyze\b/i, "A code-flow analysis workflow is present.", "No CI evidence of code-flow analysis for paths that simple pattern matching cannot judge."],
    ["pulse_code_flow_sources", "Code-flow analysis models untrusted inputs", /\b(?:code[-_ ]flow|data[-_ ]flow|interprocedural|query[-_ ]analysis)\b[\s\S]{0,240}\b(?:source|untrusted|input|taint)\b|\bcodeql-action\/analyze\b/i, "The code-flow policy includes untrusted-input modelling.", "No evidence that code-flow analysis models untrusted inputs."],
    ["pulse_code_flow_sinks", "Code-flow analysis protects sensitive operations", /\b(?:code[-_ ]flow|data[-_ ]flow|interprocedural|query[-_ ]analysis)\b[\s\S]{0,240}\b(?:sink|database|shell|html|network)\b|\bcodeql-action\/analyze\b/i, "The code-flow policy includes sensitive-operation coverage.", "No evidence that code-flow analysis covers sensitive operations."],
    ["pulse_browser_journeys", "Browser journeys run before release", /\b(?:browser[-_ ]test|browser[-_ ]journey|end[-_ ]to[-_ ]end|e2e)\b/i, "Browser journey tests are wired into delivery.", "No CI evidence that critical user journeys run in a real browser."],
    ["pulse_browser_failure_evidence", "Browser failures retain diagnostic evidence", /\b(?:browser[-_ ]test|browser[-_ ]journey|end[-_ ]to[-_ ]end|e2e)\b[\s\S]{0,240}\b(?:trace|screenshot|video|network[-_ ]log)\b(?!\s*:\s*["']?(?:off|false|never)\b)|\b(?:trace|screenshot|video)\s*:\s*["'](?:on|retain-on-failure|on-first-retry|on-all-retries|only-on-failure)["']|\bscreenshotOnRunFailure\s*:\s*true\b|\bupload-artifact\b[\s\S]{0,240}\b(?:playwright-report|blob-report|cypress\/(?:screenshots|videos))\b/i, "Browser failures retain reproducible diagnostic evidence.", "No evidence that browser failures retain traces, screenshots, video, or network logs."],
    ["pulse_browser_release_coverage", "Browser tests cover release-critical paths", /\b(?:browser[-_ ]test|browser[-_ ]journey|end[-_ ]to[-_ ]end|e2e)\b[\s\S]{0,240}(?<![\w.-]|name:[ \t]*|(?:docker|podman|npm|az|helm|oras|auth)[ \t]+)(?:login|checkout|payment|signup|onboarding|critical)\b(?![-@\/])/i, "Browser tests name release-critical paths.", "No evidence that browser tests cover login, onboarding, payments, or other critical paths."],
    ["pulse_accessibility_assertions", "Accessibility assertions run with UI tests", /\b(?:accessibility[-_ ]assertion|accessibility[-_ ]test|a11y[-_ ]test|toHaveNoViolations)\b/i, "Automated accessibility assertions run with UI tests.", "No CI evidence of automated accessibility assertions against rendered UI."],
    ["pulse_accessibility_keyboard", "UI tests verify keyboard operation", /\b(?:accessibility[-_ ]assertion|accessibility[-_ ]test|a11y[-_ ]test|keyboard[-_ ]navigation|focus[-_ ]order)\b/i, "UI-test evidence includes keyboard or focus validation.", "No evidence that UI tests verify keyboard navigation or focus order."],
    ["pulse_accessibility_semantics", "UI tests verify accessible semantics", /\b(?:accessibility[-_ ]assertion|accessibility[-_ ]test|a11y[-_ ]test|accessible[-_ ]name|role[-_ ]assertion|contrast[-_ ]check)\b/i, "UI-test evidence includes semantic or contrast validation.", "No evidence that UI tests verify accessible names, roles, or contrast."],
    ["pulse_dynamic_security_gate", "Dynamic security baseline runs before release", /\b(?:dynamic[-_ ]security|dynamic[-_ ]scan|dast|web[-_ ]api[-_ ]baseline)\b/i, "A dynamic web or API security baseline is wired into delivery.", "No CI evidence of dynamic web or API security testing before release. We recommend a DAST baseline (for example OWASP ZAP) against a staging or preview deployment, including signed-in paths."],
    ["pulse_dynamic_security_auth", "Dynamic security checks authenticated paths", /\b(?:dynamic[-_ ]security|dynamic[-_ ]scan|dast|web[-_ ]api[-_ ]baseline)\b[\s\S]{0,240}\b(?:auth(?:enticated)?|session|token|role)\b/i, "Dynamic security configuration covers authenticated behaviour.", "No evidence that dynamic security checks cover authenticated sessions or roles."],
    ["pulse_dynamic_security_isolation", "Dynamic security tests run against a safe target", /\b(?:dynamic[-_ ]security|dynamic[-_ ]scan|dast|web[-_ ]api[-_ ]baseline)\b[\s\S]{0,240}\b(?:staging|preview|sandbox|test[-_ ]environment)\b/i, "Dynamic security tests target an isolated environment.", "No evidence that dynamic security tests run against a safe staging, preview, sandbox, or test environment."],
  ];

  // A browser-test FILE named for a critical flow (login.e2e.ts, e2e/checkout.spec.ts)
  // is direct evidence of release-path coverage; keyword proximity in a workflow
  // (actions/checkout, docker/login-action) is not.
  const criticalBrowserTestPath = ctx.paths.some((p) => !isVendoredPath(p) &&
    /(?:^|\/)(?:e2e|playwright|cypress)\/(?:[^/]+\/)*[^/]*(?:login|sign-?up|checkout|payment|onboarding)[^/]*\.[jt]sx?$|(?:login|sign-?up|checkout|payment|onboarding)[^/]*\.(?:e2e|cy)\.[jt]sx?$/i.test(p));
  const staticAnalysisConfigPath = ctx.paths.some((p) => !isVendoredPath(p) &&
    /(^|\/)(?:\.eslintrc(?:\.(?:js|cjs|json|ya?ml))?|eslint\.config\.[cm]?[jt]s|\.rubocop\.yml|\.?ruff\.toml|\.semgrep\.ya?ml|\.golangci\.ya?ml|\.pylintrc|\.flake8|biome\.jsonc?|phpstan\.neon(?:\.dist)?|psalm\.xml)$/i.test(p));
  // One absent DAST step is one finding. The two follow-on controls describe HOW a
  // dynamic scan is configured, so with no dynamic scan there is nothing for them to
  // judge — they defer to the gate instead of repeating its finding twice more.
  const dastGate = gates.find(([key]) => key === "pulse_dynamic_security_gate")!;
  const hasDast = has(dastGate[2]);
  const journeys = DELIVERY_EVIDENCE.pulse_browser_journeys(ctx);
  const noBrowserTests = journeys.status === "WARN" && /no browser test runner/.test(journeys.detail ?? "");
  for (const [checkKey, label, pattern, passDetail, warnDetail] of gates) {
    const specific = DELIVERY_EVIDENCE[checkKey];
    if (specific) {
      checks.push({ category: CATEGORIES.CODE_QUALITY, checkKey, label, ...specific(ctx) });
      continue;
    }
    if (!hasDast && (checkKey === "pulse_dynamic_security_auth" || checkKey === "pulse_dynamic_security_isolation")) {
      checks.push({
        category: CATEGORIES.CODE_QUALITY,
        checkKey,
        label,
        status: "SKIPPED",
        detail: "Not assessed: no dynamic security scan was found in CI, so there is no scan configuration to check. See \"Dynamic security baseline runs before release\" (pulse_dynamic_security_gate).",
      });
      continue;
    }
    const enabled = has(pattern) ||
      (checkKey === "pulse_browser_release_coverage" && criticalBrowserTestPath) ||
      // A checked-in analyzer config IS a reviewable static-analysis policy (discourse:
      // .rubocop.yml + eslint.config.mjs; supabase: apps/*/eslint.config.cjs). Path-based,
      // so it does not depend on which files the sampler happened to read. Formatter-only
      // configs (.prettierrc, tsconfig.json) do not count.
      (checkKey === "pulse_static_analysis_policy" && staticAnalysisConfigPath);
    if (!enabled && noBrowserTests && (checkKey === "pulse_browser_failure_evidence" || checkKey === "pulse_browser_release_coverage")) {
      checks.push({ category: CATEGORIES.CODE_QUALITY, checkKey, label, status: "SKIPPED", detail: "Not assessed: this repository has no browser tests, which is reported on its own." });
      continue;
    }
    checks.push(absence(ctx, {
      category: CATEGORIES.CODE_QUALITY,
      checkKey,
      label,
      status: enabled ? "PASS" : "WARN",
      detail: enabled
        ? passDetail
        : warnDetail,
    }));
  }

  return checks;
}

// ── Executable delivery and abuse safeguards ───────────────────────────────

/** An install hook that fetches something, or runs code written on the command line. A shell
 *  script committed in the repository (`sh scripts/setup.sh`) is neither. */
const REMOTE_OR_INLINE =
  /\b(?:curl|wget|iwr|irm|Invoke-WebRequest)\b|\bpowershell\b(?![^&|;]*-File\b)|\b(?:ba|z)?sh\s+-\w*c\b|\|\s*(?:sudo\s+)?(?:ba|z)?sh\b|\bnode\s+(?:-e|-p|--eval|--print)\b/i;

/** ARG/ENV pairs on every Dockerfile line, continuations joined. An empty value declares a
 *  name and embeds nothing; `*_FILE` holds a path; `MAX_TOKENS=4096` is a count. */
function embedsSecretInLayer(docker: string): boolean {
  for (const line of docker.replace(/\\\r?\n/g, " ").split("\n")) {
    const declared = /^\s*(?:ARG|ENV)\s+(.*)$/i.exec(line)?.[1];
    if (!declared) continue;
    for (const [, name, raw] of declared.matchAll(/([A-Za-z_]\w*)=("[^"]*"|'[^']*'|[^\s"']*)/g)) {
      const value = raw.replace(/^["']|["']$/g, "").trim();
      if (!/SECRET|TOKEN|PASSWORD|API_KEY/i.test(name) || value === "") continue;
      if (/_(?:FILE|PATH|DIR|NAME|HEADER)$/i.test(name) || (/TOKENS|_(?:TTL|LIMIT|LENGTH|TIMEOUT|EXPIRY)$/i.test(name) && /^\d+$/.test(value))) continue;
      return true;
    }
  }
  return false;
}

/** Python runs a shell command built from a value: `os.system(...)` or `shell=True` whose
 *  command is anything other than a fixed string. */
function pythonShellFromValue(text: string): boolean {
  const code = text.replace(/^[ \t]*#.*$/gm, "");
  // The first closing `"""` ends it: a later one belongs to the next string.
  const FIXED = /^\s*[rRbB]?("""(?:(?!""")[\s\S])*"""|'''(?:(?!''')[\s\S])*'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')\s*(?=[,)])/;
  for (const m of code.matchAll(/\bos\.system\s*\(/g)) {
    const arg = code.slice(m.index! + m[0].length, m.index! + m[0].length + 600);
    // `"cls" if os.name == "nt" else "clear"` picks between fixed strings.
    const choice = /^\s*(?:"[^"\n]*"|'[^'\n]*')\s+if\s+(?:os\.name|sys\.platform|platform\.system\(\))[^"'\n]*(?:"[^"\n]*"|'[^'\n]*')\s+else\s+(?:"[^"\n]*"|'[^'\n]*')\s*\)/;
    if (!FIXED.test(arg) && !choice.test(arg)) return true;
  }
  for (const m of code.matchAll(/\bshell\s*=\s*True\b/g)) {
    const before = code.slice(Math.max(0, m.index! - 800), m.index!);
    const calls = [...before.matchAll(/\b(?:run|call|check_call|check_output|Popen|getoutput|create_subprocess_shell)\s*\(/g)];
    const call = calls.at(-1);
    if (!call || !FIXED.test(before.slice(call.index! + call[0].length))) return true;
  }
  return false;
}
function deliverySafetyChecks(ctx: WebContext): PulseScanCheckInput[] {
  const checks: PulseScanCheckInput[] = [];
  const workflow = ctx.automation;
  // The untrusted-contribution pair is judged one GitHub Actions workflow at a time.
  // `workflow` also holds Dockerfiles and audit configs, so a repo with no workflows
  // at all used to PASS both ("no unsafe pattern found in scanned workflows" when none
  // were scanned), and a trigger in one file paired with a checkout in another.
  if (ctx.workflows.size > 0) {
    const untrusted = untrustedWorkflowFindings(ctx.workflows);
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "pulse_ci_untrusted_checkout",
      label: "Privileged CI does not check out contributor-controlled code",
      status: untrusted.checkout.length > 0 ? "FAIL" : ctx.unreadCi > 0 ? "INCONCLUSIVE" : "PASS",
      confidence: untrusted.checkout.length > 0 ? "HIGH" : ctx.unreadCi > 0 ? "LOW" : "HIGH",
      detail: untrusted.checkout.length > 0
        ? `These workflows run on a trigger that carries the project's own access (pull_request_target or workflow_run) and check out the pull request's own code: ${untrusted.checkout.join(", ")}. That code then runs with the base repository's secrets and token. A protected environment that holds each run for a maintainer's approval reduces this, but Pulse cannot see whether one is enforced. Keep fork code in a plain pull_request workflow.`
        : ctx.unreadCi > 0
          ? `None of the ${ctx.workflows.size} workflows read check out pull-request code under pull_request_target, but ${ctx.unreadCi} CI files were not read.`
          : `None of the ${ctx.workflows.size} workflows check out the pull request's code under pull_request_target.`,
      ...(untrusted.checkout.length > 0 ? { evidence: untrusted.checkout.slice(0, MAX_SITES_QUOTED).join(", ") } : {}),
    });
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "pulse_ci_untrusted_privilege",
      label: "Untrusted CI code cannot access write privileges or secrets",
      status: untrusted.privileged.length > 0 ? "FAIL" : ctx.unreadCi > 0 ? "INCONCLUSIVE" : "PASS",
      confidence: untrusted.privileged.length > 0 ? "HIGH" : ctx.unreadCi > 0 ? "LOW" : "HIGH",
      detail: untrusted.privileged.length > 0
        ? `These workflows run contributor-controlled code (a checked-out pull request, or pull-request text in a shell step) under pull_request_target or workflow_run, and also grant write permissions or read repository secrets: ${untrusted.privileged.join(", ")}. Split the review step from the privileged step into separate workflows.`
        : ctx.unreadCi > 0
          ? `No workflow read combines contributor-controlled code with write permissions or secrets, but ${ctx.unreadCi} CI files were not read.`
          : `None of the ${ctx.workflows.size} workflows combine contributor-controlled code with write permissions or repository secrets.`,
      ...(untrusted.privileged.length > 0 ? { evidence: untrusted.privileged.slice(0, MAX_SITES_QUOTED).join(", ") } : {}),
    });
  }
  if (workflow) {
    const mutableAction = /\buses:\s*[^\s@]+@(?![a-f0-9]{40}\b)[^\s#]+/i.test(workflow);
    const immutableActions: Omit<PulseScanCheckInput, "confidence"> = { category: CATEGORIES.CODE_QUALITY, checkKey: "pulse_ci_immutable_actions", label: "CI actions are pinned to immutable revisions", status: mutableAction ? "WARN" : "PASS", detail: mutableAction ? "At least one CI action is referenced by a mutable tag. Pin release-critical actions to an immutable revision and review updates deliberately." : "Scanned CI action references are immutable." };
    // A mutable ref we SAW is a presence finding: sound at any sample coverage.
    checks.push(mutableAction ? { ...immutableActions, confidence: "HIGH" } : absence(ctx, immutableActions));
    const floatingImage = /\bimage:\s*[^\s#]+:latest\b/i.test(workflow);
    const immutableImages: Omit<PulseScanCheckInput, "confidence"> = { category: CATEGORIES.CODE_QUALITY, checkKey: "pulse_ci_immutable_images", label: "CI container images avoid floating latest tags", status: floatingImage ? "WARN" : "PASS", detail: floatingImage ? "A CI container image uses a floating latest tag, so the same workflow can execute different code over time." : "No floating latest container image found in scanned workflows." };
    // A floating tag we SAW is a presence finding: sound at any sample coverage.
    checks.push(floatingImage ? { ...immutableImages, confidence: "HIGH" } : absence(ctx, immutableImages));
    const remoteBootstrap = /\b(?:curl|wget)\b[^\n|]{0,200}\|\s*(?:ba)?sh\b/i.test(workflow);
    checks.push({ category: CATEGORIES.SECURITY, checkKey: "pulse_ci_remote_shell", label: "CI does not pipe remote downloads into a shell", status: remoteBootstrap ? "FAIL" : "PASS", confidence: "HIGH", detail: remoteBootstrap ? "A workflow pipes a remote download directly into a shell. Fetch, checksum, review, and execute a pinned artifact instead." : "No remote-download-to-shell pattern found in scanned workflows." });
  }

  const docker = workflow;
  // Judged from the Dockerfiles themselves, with the same rule as docker_nonroot_user so
  // the two can never disagree. The withheld version fired on the word "from" in any
  // workflow step ("Download artifact from build job") in repos with no container at all.
  const images = dockerfiles(ctx.snapshot)
    .filter((d) => !isDevContainerPath(d.path))
    .map((d) => ({ path: d.path, ...nonRootVerdict(d) }));
  if (images.length > 0) {
    const rootImages = images.filter((i) => i.verdict === "root");
    const unknownImages = images.filter((i) => i.verdict === "unknown");
    checks.push({
      category: CATEGORIES.SECURITY,
      checkKey: "pulse_container_nonroot",
      label: "Container runtime does not default to root",
      status: rootImages.length > 0 ? "WARN" : unknownImages.length > 0 ? "INCONCLUSIVE" : "PASS",
      confidence: rootImages.length > 0 || unknownImages.length === 0 ? "HIGH" : "LOW",
      detail: rootImages.length > 0
        ? `${rootImages.slice(0, MAX_SITES_QUOTED).map((i) => `${i.path} (${i.reason})`).join(", ")}, so the container runs as root. Add a non-root USER to the final stage.`
        : unknownImages.length > 0
          ? `${unknownImages.slice(0, MAX_SITES_QUOTED).map((i) => `${i.path}: ${i.reason}`).join(", ")}, so whether it runs as root is not established. Set USER explicitly in the final stage.`
          : "Every Dockerfile runs as a non-root user, set by USER or by a base image that defaults to one.",
    });
  }
  if (/\bFROM\b/i.test(docker)) {
    const secretLayer = embedsSecretInLayer(docker);
    checks.push({ category: CATEGORIES.SECRETS_KEYS, checkKey: "pulse_container_secret_layer", label: "Container layers do not embed secrets", status: secretLayer ? "FAIL" : "PASS", confidence: "HIGH", detail: secretLayer ? "A container build argument or environment layer appears to embed a secret." : "No secret-like container layer declaration found." });
  }
  const checksSource = ctx.source;
  // The label is about WRITING. `createBucket("avatars", { public: true })` publishes files for
  // reading, which is how avatars and product images are normally served, so on its own it
  // proves nothing about who can upload.
  const openWrites = sitesMatching(ctx, /(?:storage|bucket)[\s\S]{0,400}?\ballow\s+[\w\s,]*\b(?:write|create|update|delete)\b[\w\s,]*(?::\s*if\s+true\b|;)/i);
  const publicBuckets = sitesMatching(ctx, /(?:storage|bucket)[\s\S]{0,120}\bpublic\s*:\s*true/i);
  if (openWrites.count > 0) {
    checks.push({ category: CATEGORIES.SECURITY, checkKey: "pulse_public_storage_policy", label: "Storage policies do not expose public write access", status: "FAIL", confidence: "HIGH", detail: "A storage rule lets anyone write, with no condition on who they are. Anyone can then upload, replace or delete files. Require a signed-in user and check that they own the path.", evidence: openWrites.where });
  } else if (publicBuckets.count > 0) {
    checks.push({ category: CATEGORIES.SECURITY, checkKey: "pulse_public_storage_policy", label: "Storage policies do not expose public write access", status: "INCONCLUSIVE", confidence: "LOW", detail: "A storage bucket is created as public, so anyone with a link can read its files. That is normal for avatars and other published images. Who can write to it is set in the storage policies, which were not found in the code read. Check that uploads need a signed-in user and that nothing private is stored there.", evidence: publicBuckets.where });
  }
  // A user-SUPPLIED value (query string, form body, route param), not the request's own
  // path: djangoproject.com's `redirect(request.path[:-6])` trims "index/" off the current
  // URL and took a HIGH FAIL as an open redirect.
  // Both rules follow one step through a variable, and stop at anything that looks at the value.
  const addSink = (key: string, label: string, sink: Sink, detail: string) => {
    const sites = sitesWhere(ctx, (_, text) => inputReaches(text, sink));
    if (sites.count > 0) checks.push({ category: CATEGORIES.SECURITY, checkKey: key, label, status: "FAIL", confidence: "HIGH", detail, evidence: sites.where });
  };
  addSink("pulse_open_redirect", "Redirect targets are allow-listed", "redirect", "A redirect target appears to come directly from request input (a query, form or route parameter).");
  // Only named user input counts: `fetch(request.clone())` and `fetch(request.url)` are how a
  // service worker or a proxy passes on the request it was given.
  addSink("pulse_ssrf", "Server-side fetch targets are not user-controlled", "request", "A server-side request target appears to come directly from request input.");
  const webhook = webhookVerdict(ctx);
  if (webhook) checks.push({ category: CATEGORIES.SECURITY, checkKey: "pulse_webhook_replay", label: "Webhooks verify signatures and replay windows", ...webhook });
  // `tools:` alone is any config object; a tool CALL is the trigger. The label names
  // four controls, so all four must be evidenced to pass — one stray `timeout: 5000`
  // in a fetch config used to pass it outright.
  if (/\b(?:toolCalls?|tool_calls|function_call)\b/i.test(checksSource)) {
    const controls: Array<[string, RegExp]> = [
      ["approval", /\b(?:approval|approve|confirm(?:ation)?|humanReview|needsApproval)\b/i],
      ["budget", /\b(?:budget|maxTokens|max_tokens|maxOutputTokens|maxSteps|stopWhen|max_iterations)\b/i],
      ["timeout", /\b(?:timeout|AbortController|abortSignal)\b/i],
      ["audit", /\b(?:audit\w*|decisionLog|toolLog)\b/i],
    ];
    const missing = controls.filter(([, re]) => !re.test(checksSource)).map(([name]) => name);
    checks.push(aiAbsence(ctx, { category: CATEGORIES.AI_READINESS, checkKey: "pulse_ai_tool_controls", label: "AI tool calls require approval, budget, timeout, and audit controls", status: missing.length === 0 ? "PASS" : "WARN", detail: missing.length === 0 ? "Approval, budget, timeout and audit evidence were all found around AI tool-call handling." : `AI tool-call handling shows no evidence of: ${missing.join(", ")}. Consequential tools should need approval, run within a step/token budget and a timeout, and leave an audit record.` }));
  }

  const scripts = ctx.pkg?.scripts ?? {};
  const riskyLifecycle = Object.entries(scripts).some(([name, command]) => /^(?:preinstall|install|postinstall|prepare)$/i.test(name) && REMOTE_OR_INLINE.test(command));
  if (Object.keys(scripts).length > 0) checks.push({ category: CATEGORIES.SECURITY, checkKey: "pulse_install_lifecycle_risk", label: "Install lifecycle hooks avoid remote or inline execution", status: riskyLifecycle ? "FAIL" : "PASS", confidence: "HIGH", detail: riskyLifecycle ? "An install lifecycle hook performs remote or inline execution. Treat it as release code: pin inputs, review it, or remove it." : "No risky install lifecycle execution found in package scripts." });

  const urlSecret = sitesMatching(ctx, /https?:\/\/[^\s"'`]+[?&](?:api[_-]?key|access[_-]?token|auth(?:orization)?|password|secret)=/i);
  if (urlSecret.count > 0) checks.push({ category: CATEGORIES.SECRETS_KEYS, checkKey: "pulse_url_secret", label: "Credentials are not placed in URLs", status: "FAIL", confidence: "HIGH", detail: "A credential-like value appears in a URL query string. URLs leak through browser history, proxies, server logs, and referrers; use an authorization header or request body.", evidence: urlSecret.where });

  const hasServer = /\b(?:express\s*\(|fastify\s*\(|createServer\s*\(|app\.(?:post|put|patch)|router\.(?:post|put|patch))\b/i.test(ctx.source);
  const bodyLimit = /\b(?:express\.json|bodyParser\.(?:json|urlencoded)|json)\s*\(\s*\{[^}]*\blimit\s*:/i.test(ctx.source);
  // body-parser (and express.json/urlencoded/raw/text, which wrap it) caps every body at 100kb when no limit is passed.
  const defaultBodyLimit = !bodyLimit && /\b(?:express|bodyParser)\.(?:json|urlencoded|raw|text)\s*\(/.test(ctx.source);
  if (hasServer) checks.push(absence(ctx, { category: CATEGORIES.API_QUALITY, checkKey: "pulse_request_body_limit", label: "Server request bodies have explicit size limits", status: bodyLimit || defaultBodyLimit ? "PASS" : "WARN", detail: bodyLimit ? "An explicit request-body limit is configured in scanned server source." : defaultBodyLimit ? "Request bodies are parsed with body-parser/Express defaults, which cap each body at 100kb." : "No explicit request-body size limit found in scanned server source. Bound request parsing before allocating attacker-controlled payloads." }));
  // File uploads, recognised by the libraries and APIs that RECEIVE a file. The withheld
  // version counted any `.single(` (Supabase), `.array(` (Zod) or `formData` (a plain
  // text form) as upload handling, so nearly every Zod or Supabase app was warned.
  const uploadSites = [...ctx.files].filter(([path, raw]) => !TEST_PATH.test(path) && FILE_UPLOAD.test(stripCStyleComments(raw)));
  if (uploadSites.length > 0) {
    const uploadSource = uploadSites.map(([, t]) => stripCStyleComments(t)).join("\n");
    const explicitLimit = UPLOAD_LIMIT.test(uploadSource) || UPLOAD_LIMIT_CONFIG.test(ctx.sourceRaw + ctx.automation);
    const defaultCapped = DEFAULT_CAPPED_UPLOAD.test(uploadSource);
    const where = uploadSites.slice(0, MAX_SITES_QUOTED).map(([p]) => p).join(", ");
    checks.push({
      ...absence(ctx, {
        category: CATEGORIES.SECURITY,
        checkKey: "pulse_upload_limit",
        label: "File uploads enforce size limits",
        status: explicitLimit || defaultCapped ? "PASS" : "WARN",
        detail: explicitLimit
          ? "File uploads are received with an explicit size limit."
          : defaultCapped
            ? "File uploads are received by a library that applies a size cap by default (formidable, Spring multipart or UploadThing)."
            : `File uploads are received in ${where} with no size limit found. The libraries used here (multer, busboy, express-fileupload, FastAPI UploadFile, Flask or Active Storage) accept a file of any size by default, so one request can fill the disk or memory. Set a byte limit before the file is stored or decompressed.`,
      }),
      evidence: where,
    });
  }
  return checks;
}
