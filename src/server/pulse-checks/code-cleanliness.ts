// ─────────────────────────────────────────────────────────────────────────────
// CODE CLEANLINESS — structural debt, measured rather than asserted.
//
// WHY THIS EXISTS. Pulse graded security, compliance and platform correctness,
// and treated maintainability as a checklist: is there a README, a linter, a CI
// file. Those are facts ABOUT a repo, not facts about its code. A project can
// have all three and still be a 4,000-line file nobody dares change.
//
// The prevalences below come from a 549-repo study of self-identified AI/vibe-
// coded projects (ogbuilds.ai, July 2026) — deterministic rules, re-runnable:
//
//     commented-out code    59.2%        cross-file duplication   46.4%
//     file past ~600 lines  56.1%        in-file repetition       41.2%
//     deep nesting          53.6%        file past ~1,200 lines   33.0%
//
// On the substantive subset (467 repos with 15+ files) it is worse: 70% dead
// code, 66% commented-out code, 63% duplicated logic. Pulse could see none of it.
//
// THIS IS THE PILLAR THAT PREDICTS COST, NOT RISK. A security finding is a
// question of exposure; these are a question of what the next change costs. For
// an agency that inherits client codebases, that is the more useful number more
// often — and it is the one nobody measures before quoting.
//
// EVERY THRESHOLD IS NAMED AND JUSTIFIED. A cleanliness check with an arbitrary
// limit is an opinion with a number attached; each constant below says what it is
// for and what happens either side of it. All are per-file or per-1,000-lines, so
// a large codebase is not penalised for being large (the §34.5 lesson).
// ─────────────────────────────────────────────────────────────────────────────

import { CATEGORIES } from "./categories";
import type { PulseScanCheckInput } from "@/types/pulse";
import type { RepoSnapshot } from "./native-mobile";
import { isVendoredPath, stripCStyleComments, sampleCoverage } from "./native-mobile";

/**
 * File-length bands.
 *
 * 600 lines is where a file stops fitting in a reviewer's head — you can no
 * longer hold what else is in it while changing one part, so changes get made
 * locally and defensively. 1,200 is where it stops fitting in a review at all and
 * becomes a place people append to rather than edit.
 *
 * These are the study's own bands, kept deliberately so the numbers are
 * comparable rather than being ours-only.
 */
const LARGE_FILE_LINES = 600;
const HUGE_FILE_LINES = 1200;

/**
 * Nesting depth at which a function stops being readable.
 *
 * At 5 levels the reader is tracking five simultaneous conditions to know why a
 * line runs. This is also the level at which most style guides stop, and where
 * an early return or an extracted function is nearly always available.
 */
const DEEP_NESTING = 5;

/** Duplicate-block window: 6 normalised lines. Short enough to catch a copied */
/*  handler, long enough that a shared import block or a switch arm is not a hit. */
const DUP_WINDOW = 6;

/** Densities need a denominator — below this a file SKIPs rather than guessing. */
const MIN_LINES_FOR_DENSITY = 200;

/** Findings quote at most this many files, so one rule cannot flood the report. */
const MAX_SITES_QUOTED = 5;

const SOURCE_RE = /\.(js|jsx|ts|tsx|mjs|cjs|py|rb|php|go|java|kt|cs|swift|dart)$/i;

/** Generated or vendored output — real code, but not the team's to maintain. */
function isGenerated(path: string): boolean {
  return (
    isVendoredPath(path) ||
    /\.(min|bundle|generated|g|freezed|pb)\.[a-z]+$/i.test(path) ||
    /(^|\/)(dist|build|out|coverage|__generated__|migrations)\//i.test(path) ||
    /\.(d\.ts|lock)$/i.test(path)
  );
}

/**
 * Committed dependency or build output?
 *
 * `__pycache__`, `.venv`, `.next`, `node_modules` and `dist` are never hand-written
 * source. `build` and `coverage` often are — a `build/` folder of packaging config
 * (mattermost-mobile), a `coverage/` analysis module (discourse) — so under those
 * only files that look generated count. Test FIXTURES are excluded: a fake
 * `node_modules/` is how package loading is tested (atom/atom spec/fixtures). That
 * exemption is deliberately narrower than isExampleOrFixturePath: a node_modules
 * committed under examples/ or e2e/ is still a committed dependency tree. A `.d.ts`
 * under `vendor/` is a hand-written type shim, not a vendored package.
 */
const GENERATED_OUTPUT_RE =
  /\.(map|class|dex|o|so|dylib|dll|jar|apk|aab|ipa|wasm|pyc|node)$|\.min\.(js|css)$|[.-][0-9a-f]{8,}(\.chunk)?\.(js|css)$|(^|\/)(bundle\.(js|css)|lcov\.info|coverage-final\.json|clover\.xml|cobertura\.xml|coverage\.xml|asset-manifest\.json|prettify\.(js|css)|sorter\.js|block-navigation\.js)$|\/lcov-report\/|(^|\/)coverage\/.*\.html$/i;

const ARTIFACT_FIXTURE_RE = /(^|\/)(fixtures?|__fixtures__|testdata)\//i;

function isCommittedArtifact(path: string): boolean {
  if (/(^|\/)(__pycache__|\.venv|\.next)\//i.test(path)) return true;
  if (ARTIFACT_FIXTURE_RE.test(path)) return false;
  if (/(^|\/)(node_modules|dist)\//i.test(path)) return true;
  if (/(^|\/)vendor\//i.test(path)) return !/\.d\.ts$/i.test(path);
  if (/(^|\/)(build|coverage)\//i.test(path)) return GENERATED_OUTPUT_RE.test(path);
  return false;
}

interface CleanContext {
  /** path → raw text, for the files we sampled (generated output excluded). */
  files: Map<string, string>;
  /** Total non-generated source lines in the sample. */
  lines: number;
  /** Sampled fraction of the repo's source files (0–1). */
  coverage: number;
  paths: string[];
}

function buildContext(snapshot: RepoSnapshot): CleanContext {
  const sourcePaths = snapshot.paths.filter((p) => SOURCE_RE.test(p) && !isGenerated(p));
  const files = new Map<string, string>();
  for (const [path, text] of snapshot.files) {
    if (SOURCE_RE.test(path) && !isGenerated(path)) files.set(path, text);
  }
  let lines = 0;
  for (const text of files.values()) lines += text.split("\n").length;
  return {
    files,
    lines,
    coverage: sampleCoverage(files.size, sourcePaths.length, snapshot.truncated),
    paths: snapshot.paths,
  };
}

function quote(paths: string[]): string {
  const shown = paths.slice(0, MAX_SITES_QUOTED);
  const more = paths.length - shown.length;
  return shown.join(", ") + (more > 0 ? ` (+${more} more)` : "");
}

// ── Pure analysers, each testable on its own ────────────────────────────────

/**
 * Lines that are commented-out CODE rather than prose.
 *
 * The distinction is the whole check. A comment explaining why is the most
 * valuable thing in a file; a commented-out block is a decision someone did not
 * make, left for the next reader to re-litigate. So a line only counts when what
 * follows the marker looks like code: it ends in a statement terminator or an
 * opening brace, or it is an assignment, call or control-flow keyword.
 */
export function commentedOutCodeLines(text: string, path?: string): number {
  // `#` opens a comment only in Python, Ruby and PHP. In Swift it is a macro or
  // directive (`#expect(…)`, `#if DEBUG`, `#Preview {`), in JS a private field —
  // counting those reported a Swift Testing suite as hundreds of dead lines.
  const hashIsComment = path === undefined || /\.(py|rb|php)$/i.test(path);
  let count = 0;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const m = /^(\/\/|#)\s*(.+)$/.exec(line);
    if (!m || (m[1] === "#" && !hashIsComment)) continue;
    const body = m[2].trim();
    // Doc-comment markers and prose punctuation are strong "this is writing" signals.
    if (/^(TODO|FIXME|NOTE|HACK|XXX|@|eslint|prettier|type:|noqa|pylint)/i.test(body)) continue;
    // A Markdown list item is documentation (atomdoc's "* `callback` {Function}"),
    // even when it happens to end in a brace. `*ptr = 1;` has no space and still counts.
    if (/^[*-]\s/.test(body)) continue;
    if (body.length < 4) continue;
    const looksLikeCode =
      /[;{}]$/.test(body) ||
      /^(if|for|while|return|const|let|var|function|def|class|import|from|await|async|print|console\.|await )/.test(body) ||
      /^[\w.$[\]]+\s*=[^=]/.test(body) ||
      /^[\w.$]+\([^)]*\)\s*;?$/.test(body);
    if (looksLikeCode) count++;
  }
  return count;
}

/**
 * Maximum block-nesting depth in a file.
 *
 * Brace-counting for C-family languages; for Python, indentation depth. Strings
 * and comments are stripped first so a brace inside a template literal does not
 * inflate the reading — which it otherwise does, badly, in JSX.
 */
export function maxNestingDepth(text: string, path: string): number {
  const isIndentBased = /\.(py|rb)$/i.test(path);
  const clean = stripCStyleComments(text);

  if (isIndentBased) {
    let max = 0;
    for (const line of clean.split("\n")) {
      if (!line.trim() || line.trim().startsWith("#")) continue;
      const indent = line.length - line.trimStart().length;
      // 4 spaces per level is the overwhelming convention; tabs count as one.
      max = Math.max(max, Math.floor(indent / 4) + (line.startsWith("\t") ? line.match(/^\t+/)![0].length : 0));
    }
    return max;
  }

  let depth = 0;
  let max = 0;
  let inString: string | null = null;
  // Only BLOCK braces are pushed; an object-literal brace is matched by a pop
  // that must not decrement the real depth, so the stack records which is which.
  const stack: boolean[] = [];

  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (inString) {
      if (c === "\\") { i++; continue; }
      if (c === inString) inString = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { inString = c; continue; }

    if (c === "{") {
      const isBlock = opensABlock(clean, i);
      stack.push(isBlock);
      if (isBlock) { depth++; max = Math.max(max, depth); }
    } else if (c === "}") {
      if (stack.pop() === true) depth = Math.max(0, depth - 1);
    }
  }
  return max;
}

/**
 * Is the `{` at `index` a control-flow or function BLOCK, rather than an object
 * literal?
 *
 * This distinction is the difference between a useful metric and a noisy one.
 * Counting every brace makes any config-heavy file read as deeply nested — an AWS
 * CDK stack, a webpack config, an SDK call with nested options objects — and it
 * makes every React component with nested style props look like tangled logic.
 * Validated against a real repository, both files this check flagged were exactly
 * that shape: nested CONFIG, with three levels of actual control flow.
 *
 * The check's own wording promises "a reader is tracking five or more
 * simultaneous CONDITIONS", so conditions are what it must count.
 *
 * A brace opens a block when what precedes it is `)` (`if (…) {`, `for (…) {`,
 * `function f() {`), an arrow, or one of the bare block keywords.
 */
function opensABlock(source: string, index: number): boolean {
  let i = index - 1;
  while (i >= 0 && /\s/.test(source[i])) i--;
  if (i < 0) return false;
  if (source[i] === ")") return true;
  if (source[i] === ">" && source[i - 1] === "=") return true; // arrow function
  const word = /([A-Za-z_$]+)$/.exec(source.slice(Math.max(0, i - 20), i + 1))?.[1];
  if (word !== undefined && /^(else|try|finally|do|abstract)$/.test(word)) return true;
  // Languages whose conditions take no parentheses — Go `if err != nil {`,
  // `for i := 0; i < n; i++ {`, `for _, x := range xs {`, Swift `if let x {`,
  // Kotlin `when {`. Without this every Go/Swift condition read as an object
  // literal, so a Go file with six real levels (cli/cli extension/command.go)
  // measured 2 and passed. Counted only when the brace ENDS a line that starts with
  // a control or function keyword, and never after `(`, `=`, `,`, `:`, `?` or
  // `return`, where a brace is a literal.
  // Bounded scans only: a bundled single-line file has thousands of braces on one
  // multi-megabyte line, and slicing that line per brace is quadratic.
  for (let j = index + 1; j < source.length && source[j] !== "\n"; j++) {
    if (!/\s/.test(source[j])) return false;
  }
  if (word === "return" || word === "struct" || word === "interface") return false; // Go `[]struct{` is a type literal
  if (!/[\w\]}>"'!+\-]/.test(source[i])) return false;
  const lineStart = source.lastIndexOf("\n", index - 1) + 1;
  return /^\s*(\}\s*)?(else\s+)?(if|for|while|switch|select|guard|func|fun|when|unless|match)\b/.test(
    source.slice(lineStart, Math.min(index, lineStart + 200)),
  );
}

/** Normalise a line for duplicate detection: no whitespace, no comments. */
function normaliseForDup(line: string): string {
  return line.replace(/\s+/g, "").trim();
}

export interface DuplicationReport {
  /** Windows appearing in two or more DIFFERENT files. */
  crossFile: number;
  /** Windows appearing more than once inside a single file. */
  inFile: number;
  /** Files involved in cross-file duplication. */
  files: string[];
}

/**
 * Duplicate-block detection by sliding-window hashing.
 *
 * Normalises each line (whitespace and comments removed), then hashes every
 * DUP_WINDOW-line window and looks for windows appearing more than once. This is
 * the standard approach and it is deterministic — the same repo always yields the
 * same number, which is what makes it safe to put in a score.
 *
 * Three deliberate exclusions, all learned from what produces false positives.
 * Windows that are entirely import/require lines (every file in a codebase shares
 * those); windows with fewer than 3 distinct normalised lines (a run of closing
 * braces, or a repeated `break;` in a switch); and — the one that matters most —
 * windows that do not contain enough SUBSTANTIVE lines.
 *
 * ⚠️ That third exclusion came from running this against a real 1,885-file
 * Next.js repository, where the check reported 853 cross-file duplicate blocks
 * across 58% of sampled files. Inspecting them, roughly half were framework
 * STRUCTURE rather than logic — the seam between two route handlers:
 *
 *     } catch (error) { return fromError(error); } }
 *     export async function POST(request: NextRequest) { try {
 *
 * — and the closing brackets of an `opengraph-image.tsx`. Every App Router file
 * that exports two handlers contains that seam verbatim; it is mandated by the
 * framework, not copy-pasted by anyone.
 *
 * This matters because of what the finding CLAIMS: "the next bug fix lands in
 * one copy, the others keep the bug". That is true of a copy-pasted helper and
 * false of `try {`. A duplication metric that counts framework glue reports every
 * Next.js, Rails and Django codebase as heavily duplicated, at which point the
 * number says nothing about the project and a real duplicated helper is buried
 * among hundreds of `}` windows.
 */
/**
 * Does this line carry logic, or is it structure the language or framework
 * requires? Only the first kind can hold a bug that a fix might miss in a copy.
 *
 * Exported because it is the discriminator the whole duplication metric rests
 * on, and it deserves to be asserted directly rather than only through the
 * aggregate.
 */
// Defined by EXCLUSION, not by inclusion. The first cut required a minimum
// length and an operator character, which read `return a1;`, `other(a1);` and
// `if (a1) {` as structure and broke three existing tests — short lines are
// still logic. Naming the small closed set of things that are NOT logic is both
// safer and easier to argue with.
export function isSubstantiveLine(line: string): boolean {
  // Closers, separators, JSX self-close — `}`, `);`, `),`, `/>`.
  if (/^[)}\]>;,/\s]+$/.test(line)) return false;
  // Bare scaffolding keywords: `try {`, `} catch (error) {`, `} else {`,
  // `do {`, `} finally {`. Note `if` and `return` are deliberately NOT here —
  // they carry a condition or a value, so they are logic.
  if (/^\}?\s*(try|else|do|finally)\b/.test(line)) return false;
  if (/^\}\s*catch\b/.test(line)) return false;
  return true;
}

/**
 * How many of a window's lines must carry logic for it to count as duplicated
 * LOGIC rather than repeated structure. Four of six: measured against the real
 * repository above, this drops the framework seams and the JSX tails while
 * keeping a genuinely copy-pasted six-line helper, which has five or six.
 */
const MIN_SUBSTANTIVE_LINES = 4;

export function detectDuplication(files: Map<string, string>): DuplicationReport {
  const seen = new Map<string, Set<string>>();
  const inFileCounts = new Map<string, number>();

  for (const [path, text] of files) {
    const lines = stripCStyleComments(text)
      .split("\n")
      .map(normaliseForDup)
      .filter((l) => l.length > 0);
    const localSeen = new Set<string>();

    for (let i = 0; i + DUP_WINDOW <= lines.length; i++) {
      const window = lines.slice(i, i + DUP_WINDOW);
      if (window.every((l) => /^(import|from|require|using|#include|package)/.test(l))) continue;
      if (new Set(window).size < 3) continue;
      if (window.filter(isSubstantiveLine).length < MIN_SUBSTANTIVE_LINES) continue;

      const key = window.join("");
      if (localSeen.has(key)) inFileCounts.set(path, (inFileCounts.get(path) ?? 0) + 1);
      localSeen.add(key);

      let owners = seen.get(key);
      if (!owners) { owners = new Set(); seen.set(key, owners); }
      owners.add(path);
    }
  }

  const crossFileKeys = [...seen.entries()].filter(([, owners]) => owners.size > 1);
  const involved = new Set<string>();
  for (const [, owners] of crossFileKeys) for (const o of owners) involved.add(o);

  return {
    crossFile: crossFileKeys.length,
    inFile: [...inFileCounts.values()].reduce((a, b) => a + b, 0),
    files: [...involved],
  };
}

// ── The family ──────────────────────────────────────────────────────────────

export function evaluateCleanlinessChecks(snapshot: RepoSnapshot): PulseScanCheckInput[] {
  if (!snapshot.accessible) return [];
  const ctx = buildContext(snapshot);
  // Nothing read — say nothing. A wall of passes over files we never fetched is
  // the "we could not look" → "it is fine" failure in its purest form.
  if (ctx.files.size === 0) return [];

  return [
    ...sizeChecks(ctx),
    ...complexityChecks(ctx),
    ...duplicationChecks(ctx),
    ...leftoverChecks(ctx),
    ...consistencyChecks(ctx),
  ];
}

// ── Structure & size ────────────────────────────────────────────────────────
function sizeChecks(ctx: CleanContext): PulseScanCheckInput[] {
  const large: string[] = [];
  const huge: string[] = [];
  for (const [path, text] of ctx.files) {
    const n = text.split("\n").length;
    if (n >= HUGE_FILE_LINES) huge.push(`${path} (${n.toLocaleString()} lines)`);
    else if (n >= LARGE_FILE_LINES) large.push(`${path} (${n} lines)`);
  }

  return [{
    category: CATEGORIES.CODE_QUALITY,
    checkKey: "clean_file_size",
    label: "Files stay a readable length",
    status: huge.length > 0 ? "FAIL" : large.length > 0 ? "WARN" : "PASS",
    confidence: "HIGH",
    detail: huge.length > 0
      ? `${huge.length} file(s) exceed ${HUGE_FILE_LINES.toLocaleString()} lines${large.length > 0
          ? `, and ${large.length} more exceed ${LARGE_FILE_LINES}` : ""}. Past this size a file stops being edited ` +
        `and starts being appended to: nobody reads the whole thing before changing part of it, so the same logic ` +
        `gets re-implemented further down and the two copies drift. It is also where code review stops being real — ` +
        `a diff in a 2,000-line file gets approved on the diff alone. Split by responsibility, not by line count.`
      : large.length > 0
        ? `${large.length} file(s) exceed ${LARGE_FILE_LINES} lines. That is the point where a file no longer fits in ` +
          `a reviewer's head — you cannot hold what else is in it while changing one part, so changes get made ` +
          `defensively and locally. Worth splitting before it reaches ${HUGE_FILE_LINES.toLocaleString()}.`
        : `No file in the sample exceeds ${LARGE_FILE_LINES} lines.`,
    evidence: quote([...huge, ...large]) || undefined,
  }];
}

// ── Readability & complexity ────────────────────────────────────────────────
function complexityChecks(ctx: CleanContext): PulseScanCheckInput[] {
  const deep: string[] = [];
  for (const [path, text] of ctx.files) {
    const d = maxNestingDepth(text, path);
    if (d > DEEP_NESTING) deep.push(`${path} (depth ${d})`);
  }
  const ratio = ctx.files.size === 0 ? 0 : deep.length / ctx.files.size;

  return [{
    category: CATEGORIES.CODE_QUALITY,
    checkKey: "clean_nesting_depth",
    label: "Logic is not deeply nested",
    status: ratio > 0.25 ? "FAIL" : deep.length > 0 ? "WARN" : "PASS",
    confidence: "HIGH",
    detail: deep.length === 0
      ? `No file in the sample nests deeper than ${DEEP_NESTING} levels.`
      : `${deep.length} of ${ctx.files.size} sampled file(s) nest deeper than ${DEEP_NESTING} levels ` +
        `(${Math.round(ratio * 100)}%). At that depth a reader is tracking five or more simultaneous conditions to ` +
        `know why a line runs, which is where "I'll just add another if" becomes the cheapest option and the ` +
        `structure degrades further. An early return or one extracted function usually removes two levels at a time.`,
    evidence: quote(deep) || undefined,
  }];
}

// ── Duplication ─────────────────────────────────────────────────────────────
function duplicationChecks(ctx: CleanContext): PulseScanCheckInput[] {
  const dup = detectDuplication(ctx.files);
  const checks: PulseScanCheckInput[] = [];

  checks.push({
    category: CATEGORIES.CODE_QUALITY,
    checkKey: "clean_duplication_cross_file",
    label: "Logic is not copy-pasted between files",
    status: dup.crossFile > 20 ? "FAIL" : dup.crossFile > 0 ? "WARN" : "PASS",
    confidence: "MEDIUM",
    detail: dup.crossFile === 0
      ? `No blocks of ${DUP_WINDOW}+ lines appear in more than one file.`
      : `${dup.crossFile} ${DUP_WINDOW}-line window(s) appear in more than one file, across ${dup.files.length} ` +
        `file(s). Windows overlap, so one copied block of N lines counts N-${DUP_WINDOW - 1} times — this measures ` +
        `duplicated lines, not distinct copies. Duplicated logic is not a style problem — it is a correctness one ` +
        `with a delay on it: the next bug ` +
        `fix lands in one copy, the others keep the bug, and nothing tells you they exist. This is the single most ` +
        `expensive thing to inherit in a codebase, because the cost only appears when you change something.`,
    evidence: quote(dup.files) || undefined,
  });

  if (dup.inFile > 0) {
    checks.push({
      category: CATEGORIES.CODE_QUALITY,
      checkKey: "clean_duplication_in_file",
      label: "Blocks are not repeated within a file",
      status: dup.inFile > 15 ? "WARN" : "PASS",
      confidence: "MEDIUM",
      detail:
        `${dup.inFile} repeated ${DUP_WINDOW}-line window(s) within single files (windows overlap, so one repeated ` +
        `block of N lines counts N-${DUP_WINDOW - 1} times). In-file repetition is usually ` +
        `the cheapest duplication to remove — the two copies are visible on one screen — and leaving it is what ` +
        `teaches the next contributor that copy-paste is how this codebase is extended.`,
    });
  }

  return checks;
}

// ── Dead code & leftovers ───────────────────────────────────────────────────
function leftoverChecks(ctx: CleanContext): PulseScanCheckInput[] {
  const checks: PulseScanCheckInput[] = [];

  // Commented-out code, per 1,000 lines — a raw count grows with any codebase.
  if (ctx.lines >= MIN_LINES_FOR_DENSITY) {
    let commented = 0;
    const worst: Array<{ path: string; n: number }> = [];
    for (const [path, text] of ctx.files) {
      const n = commentedOutCodeLines(text, path);
      commented += n;
      if (n > 0) worst.push({ path, n });
    }
    worst.sort((a, b) => b.n - a.n);
    const per1k = (commented / ctx.lines) * 1000;

    checks.push({
      category: CATEGORIES.CODE_QUALITY,
      checkKey: "clean_commented_out_code",
      label: "No commented-out code left behind",
      status: per1k > 15 ? "FAIL" : per1k > 4 ? "WARN" : "PASS",
      confidence: "HIGH",
      detail: commented === 0
        ? `No commented-out code detected in the sample.`
        : `${commented} line(s) of commented-out code across ${ctx.lines.toLocaleString()} sampled lines ` +
          `(${per1k.toFixed(1)} per 1,000). This is distinct from comments that explain WHY, which are the most ` +
          `valuable thing in a file. Commented-out code is a decision someone did not make: the next reader cannot ` +
          `tell whether it is a rollback plan, a half-finished feature or forgotten, so they leave it — and it ` +
          `accumulates. Git already remembers it; delete it.`,
      evidence: quote(worst.map((w) => `${w.path} (${w.n})`)) || undefined,
    });
  }

  // Debug statements left in shipped code.
  const debugFiles: string[] = [];
  for (const [path, text] of ctx.files) {
    // Tests, benchmarks and root build scripts are not shipped, and printing is how
    // they report progress — counting them made "left in shipped code" untrue
    // (flutter/gallery test_benchmarks, cal.com __tests__, atom script/lib).
    if (/(^|\/)(__tests__|tests?|specs?|test_[\w-]+|benchmarks?|e2e)\/|^scripts?\/|[._-](test|spec)\.[a-z]+$|(^|\/)test_[^/]+\.py$/i.test(path)) continue;
    const clean = stripCStyleComments(text);
    if (/console\.(log|debug|dir)\s*\(|\bprint\s*\(|var_dump\s*\(|fmt\.Println\s*\(|debugger;/.test(clean)) {
      debugFiles.push(path);
    }
  }
  const debugRatio = ctx.files.size === 0 ? 0 : debugFiles.length / ctx.files.size;
  checks.push({
    category: CATEGORIES.CODE_QUALITY,
    checkKey: "clean_debug_statements",
    label: "Debug output is not left in shipped code",
    status: debugRatio > 0.4 ? "WARN" : debugFiles.length > 0 ? "WARN" : "PASS",
    confidence: "HIGH",
    detail: debugFiles.length === 0
      ? `No stray debug output in the sample.`
      : `Debug output (\`console.log\`, \`print\`, \`debugger\`) appears in ${debugFiles.length} of ` +
        `${ctx.files.size} sampled file(s). Beyond the noise, this is a routine way that request bodies, tokens and ` +
        `personal data end up in logs that are retained far longer than anyone intends — and on a client's machine ` +
        `in the browser console. Use a logger with levels, and strip debug output at build time.`,
    evidence: quote(debugFiles) || undefined,
  });

  // Committed build output or dependencies.
  // `go mod vendor` is a supported way to ship a Go service, and Go checks it against go.sum.
  const goVendor = ctx.paths.filter((p) => /(^|\/)vendor\/modules\.txt$/.test(p)).map((p) => p.slice(0, -"modules.txt".length));
  const artifacts = ctx.paths.filter((p) => isCommittedArtifact(p) && !goVendor.some((dir) => p.startsWith(dir)));
  // `vendor/` is a package manager's folder only where one installs into it (Composer, or
  // Bundler's vendor/bundle). Anywhere else it is a copy somebody chose to keep.
  const managedVendor = ctx.paths.some((p) =>
    /(^|\/)vendor\/(?:autoload\.php|composer\/|bundle\/)/.test(p));
  const copiedIn = !managedVendor && artifacts.length > 0 && artifacts.every((p) => /(^|\/)vendor\//i.test(p));
  if (artifacts.length > 0) {
    const dirs = [...new Set(artifacts.map((p) => p.split("/").find((s) => /^(node_modules|vendor|\.next|dist|build|coverage|__pycache__|\.venv)$/i.test(s)) ?? p.split("/")[0]))];
    checks.push({
      category: CATEGORIES.CODE_QUALITY,
      checkKey: "clean_committed_artifacts",
      label: "Build output and dependencies are not committed",
      status: copiedIn ? "WARN" : dirs.some((d) => /node_modules|vendor|\.venv/i.test(d)) ? "FAIL" : "WARN",
      confidence: "HIGH",
      detail: copiedIn
        ? `${artifacts.length.toLocaleString("en-GB")} committed file(s) live under vendor, and no package manager here ` +
          `installs into it, so this looks like other people's code copied in on purpose. Nothing will tell you when the ` +
          `original gets a security fix. Record where each copy came from and its version, and check for updates.`
        : `${artifacts.length.toLocaleString("en-GB")} committed file(s) live under ${dirs.join(", ")}. Committed dependencies ` +
        `or build output make every diff unreadable, inflate clone times, and — the part that actually bites — mean ` +
        `the repository's dependency tree is whatever was on one person's machine on one day, rather than what the ` +
        `lockfile resolves. Add these to .gitignore and remove them with \`git rm -r --cached\`.`,
      evidence: dirs.join(", "),
    });
  }

  return checks;
}

// ── Consistency & style ─────────────────────────────────────────────────────
function consistencyChecks(ctx: CleanContext): PulseScanCheckInput[] {
  const checks: PulseScanCheckInput[] = [];

  // Filename convention. Mixed casing is the clearest sign of a codebase written
  // by several hands (or several prompts) with no agreement between them. Mixing
  // does not itself break a build; an import whose case differs from the file's
  // does (it resolves on macOS/Windows and fails on case-sensitive CI).
  const basenames = [...ctx.files.keys()].map((p) => p.split("/").pop() ?? "").filter(Boolean);
  const styles = {
    kebab: basenames.filter((b) => /^[a-z0-9]+(-[a-z0-9]+)+\./.test(b)).length,
    snake: basenames.filter((b) => /^[a-z0-9]+(_[a-z0-9]+)+\./.test(b)).length,
    pascal: basenames.filter((b) => /^[A-Z][a-zA-Z0-9]*\./.test(b)).length,
    camel: basenames.filter((b) => /^[a-z][a-zA-Z0-9]*[A-Z][a-zA-Z0-9]*\./.test(b)).length,
  };
  const used = Object.entries(styles).filter(([, n]) => n >= 2);
  if (basenames.length >= 10 && used.length >= 3) {
    checks.push({
      category: CATEGORIES.CODE_QUALITY,
      checkKey: "clean_filename_consistency",
      label: "Filenames follow one convention",
      status: "WARN",
      confidence: "HIGH",
      detail:
        `${used.length} filename conventions are in use across the sample (` +
        `${used.map(([k, n]) => `${k}: ${n}`).join(", ")}). Some mixing is idiomatic — React components are ` +
        `conventionally PascalCase and hooks camelCase — but without an agreed rule per file type, contributors have ` +
        `to guess a file's name before they can import it. Mixed conventions do not by themselves break builds; an ` +
        `import whose case differs from the file's does, resolving on macOS and Windows and failing on case-sensitive ` +
        `CI. Agree a convention per file type and rename in a single commit.`,
      evidence: used.map(([k, n]) => `${k}: ${n}`).join(", "),
    });
  }

  // Indentation. Mixed tabs and spaces inside the SAME file is the real finding —
  // across files it is often just different languages with different conventions.
  const mixedFiles = [...ctx.files.entries()]
    .filter(([, text]) => {
      // Multi-line string literals and comments are blanked first. The indentation
      // INSIDE a Go raw string or a template literal is data (help text, YAML
      // fixtures) that gofmt and prettier deliberately leave alone; counting it
      // flagged gofmt-clean Go tests (cli/cli login_test.go) as mixing tabs and spaces.
      const code = stripCStyleComments(
        text.replace(/`[^`]*`|"""[\s\S]*?"""|'''[\s\S]*?'''/g, (s) => s.replace(/[^\n]/g, "")),
      );
      const lines = code.split("\n").filter((l) => /^\s+\S/.test(l));
      if (lines.length < 20) return false;
      const tabs = lines.filter((l) => l.startsWith("\t")).length;
      const spaces = lines.filter((l) => l.startsWith(" ")).length;
      // Both present in meaningful quantity — not one stray line.
      return tabs > 3 && spaces > 3;
    })
    .map(([p]) => p);

  if (mixedFiles.length > 0) {
    checks.push({
      category: CATEGORIES.CODE_QUALITY,
      checkKey: "clean_indentation_consistency",
      label: "Indentation is consistent within a file",
      status: "WARN",
      confidence: "HIGH",
      detail:
        `${mixedFiles.length} file(s) mix tabs and spaces for indentation. The file then renders differently for ` +
        `every reader depending on their tab width, which makes alignment misleading — and in Python it is a ` +
        `runtime error rather than a style issue. An \`.editorconfig\` plus a formatter in CI fixes this permanently ` +
        `and stops it recurring.`,
      evidence: quote(mixedFiles),
    });
  }

  return checks;
}
