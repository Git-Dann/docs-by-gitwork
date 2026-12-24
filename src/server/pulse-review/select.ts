/**
 * Which files a review reads, and how they are packed. PURE.
 *
 * A review can afford a small part of a real repository, so the choice is most of the quality:
 *
 *   1. Rank by what a mistake would cost (rank.ts). Code that answers a request, moves money or
 *      decides who may see what comes first; screens and styles are not read.
 *   2. Bring the guards. The commonest false accusation is "this route has no check" about a
 *      check that lives in a helper the reviewer was never shown. Each batch carries the files its
 *      routes import, and every batch carries the app-wide gates and the database rules.
 *   3. Say what was left out, and why.
 *
 * Text passed in is already redacted (redact.ts).
 */

import type { PulseReviewArea, PulseReviewCoverage } from "@/types/pulse";
import { databaseRulesDigest, ownershipDigest } from "./digest";
import { APP_ENTRY, GATE_PATH, helperScore, isCodePath, rankFile, SIGNALS, type PathVerdict, type RankedFile } from "./rank";
import { definitionPattern, estimateTokens, excerptRanges, importedNames, isWhole, renderFile } from "./render";

export interface SourceFile {
  path: string;
  text: string;
}

export interface SelectLimits {
  /** Input tokens across every batch, helpers included, the shared part counted once. */
  totalTokens: number;
  batchTokens: number;
  sharedTokens: number;
  /** A longer file is read in excerpts around the risky lines. */
  fileTokens: number;
  helperTokens: number;
}

export const DEFAULT_LIMITS: SelectLimits = {
  totalTokens: 260_000,
  batchTokens: 42_000,
  sharedTokens: 20_000,
  fileTokens: 10_000,
  helperTokens: 4_000,
};

/** Below this a file is not worth the reader's money. */
const MIN_SCORE = 12;

export interface ReviewBatch {
  areas: PulseReviewArea[];
  /** Files to look for mistakes in. */
  review: string[];
  /** Files along so the reviewer can see what the others rely on. */
  context: string[];
  prompt: string;
  tokens: number;
}

export interface ReviewPlan {
  /** Sent with every batch and cached: the repository, its gates, its database rules. */
  shared: string;
  sharedFiles: string[];
  batches: ReviewBatch[];
  coverage: PulseReviewCoverage;
}

export type SkippedPaths = Partial<Record<Exclude<PathVerdict, "read">, string[]>>;

export interface SelectInput {
  repo: string;
  files: SourceFile[];
  /** Importing file to imported files. */
  edges: Map<string, Set<string>>;
  /** Paths that were never opened, by why. */
  skipped: SkippedPaths;
  limits?: Partial<SelectLimits>;
}

const STACK_DEPS =
  /^(next|react|vue|nuxt|svelte|@sveltejs\/kit|@remix-run\/.+|react-router|express|fastify|hono|koa|@nestjs\/core|@trpc\/server|@supabase\/.+|firebase|firebase-admin|@prisma\/client|drizzle-orm|mongoose|mongodb|next-auth|@auth\/.+|better-auth|@clerk\/.+|lucia|passport|iron-session|jsonwebtoken|jose|stripe|@stripe\/.+|@paddle\/.+|openai|@anthropic-ai\/sdk|ai|@ai-sdk\/.+|zod|helmet|csurf|express-rate-limit|@upstash\/ratelimit|resend|expo|react-native)$/;
const isManifest = (path: string) => /(^|\/)package\.json$/.test(path);

function stackOf(files: SourceFile[]): string {
  const deps = new Set<string>();
  for (const f of files.filter((x) => isManifest(x.path))) {
    try {
      const p = JSON.parse(f.text) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      for (const [name, v] of Object.entries({ ...p.devDependencies, ...p.dependencies })) if (STACK_DEPS.test(name) && /^[\w.^~<>=|* :/-]{1,40}$/.test(String(v))) deps.add(`${name}@${v}`);
    } catch {
      /* an unreadable manifest tells us nothing */
    }
  }
  return [...deps].sort().slice(0, 40).join(", ") || "not declared in a package.json";
}

const mountsMiddleware = (f: SourceFile) =>
  APP_ENTRY.test(f.path) &&
  /\b(express|fastify|Hono|koa|FastAPI|Flask)\b|MIDDLEWARE\s*=/.test(f.text) &&
  /\.use\(|register\(|MIDDLEWARE|add_middleware|before_request|\.(get|post)\(/.test(f.text);

/** Everything the packing steps look things up in. */
class Repo {
  readonly source: SourceFile[];
  readonly byPath: Map<string, SourceFile>;
  readonly ranked: RankedFile[];
  readonly rankOf: Map<string, RankedFile>;
  readonly primaries: RankedFile[];
  /** Files put in front of the reviewer, and whether all of each was. */
  readonly shown = new Map<string, boolean>();
  private readonly scores = new Map<string, number>();

  constructor(input: SelectInput, readonly edges: Map<string, Set<string>>) {
    this.source = input.files.filter((f) => !isManifest(f.path));
    this.byPath = new Map(this.source.map((f) => [f.path, f]));
    this.ranked = this.source.map(rankFile).sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    this.rankOf = new Map(this.ranked.map((r) => [r.path, r]));
    this.primaries = this.ranked.filter((r) => r.score >= MIN_SCORE);
  }

  helper(path: string): number {
    let s = this.scores.get(path);
    if (s === undefined) this.scores.set(path, (s = helperScore(path, this.byPath.get(path)?.text ?? "")));
    return s;
  }

  imports(path: string): string[] {
    return [...(this.edges.get(path) ?? [])].filter((t) => this.byPath.has(t));
  }

  /** Render a file and remember how much of it was shown. */
  render(path: string, maxTokens: number, focus: RegExp[], role: string): string {
    const text = this.byPath.get(path)!.text;
    const ranges = excerptRanges(text, maxTokens, focus);
    this.shown.set(path, isWhole(ranges, text) || this.shown.get(path) === true);
    return renderFile(path, text, ranges, role);
  }

  cost(path: string, max: number): number {
    return Math.min(this.rankOf.get(path)!.tokens, max) + 20;
  }
}

/** The part every batch starts with: what the repository is, its gates, its database rules. */
function buildShared(repo: Repo, input: SelectInput, limits: SelectLimits) {
  const digest = databaseRulesDigest(repo.source);
  const ownership = ownershipDigest(repo.source);
  const entries = repo.ranked.filter((r) => r.entry).map((r) => r.path).sort();
  const parts = [
    `Repository: ${input.repo}`,
    `Libraries: ${stackOf(input.files)}`,
    `Files that answer requests (${entries.length}${entries.length > 120 ? ", first 120 shown" : ""}):\n${entries.slice(0, 120).join("\n") || "none recognised"}`,
  ];
  if (digest) parts.push(`DATABASE RULES, worked out by replaying the SQL files in order. This is the end state, not a history.\n${digest.text}`);
  if (ownership) parts.push(`FIELDS THAT SAY WHO OWNS A ROW OR WHAT IT IS WORTH, by Prisma model:\n${ownership}`);

  // How many risky files lean on each helper: the ones most of them share belong here.
  const importers = new Map<string, number>();
  for (const p of repo.primaries) for (const t of repo.imports(p.path)) importers.set(t, (importers.get(t) ?? 0) + 1);
  const picks = [
    ...repo.source.filter((f) => GATE_PATH.test(f.path) || mountsMiddleware(f)).map((f) => f.path),
    ...[...importers]
      .filter(([p, n]) => n >= 3 && repo.helper(p) >= 25)
      .sort((a, b) => b[1] * repo.helper(b[0]) - a[1] * repo.helper(a[0]) || a[0].localeCompare(b[0]))
      .map(([p]) => p),
  ];
  // What the gates themselves rely on, so "the middleware calls updateSession" can be followed.
  for (const p of [...picks]) picks.push(...repo.imports(p).filter((t) => repo.helper(t) >= 30));

  const names = definitionPattern(repo.primaries.flatMap((p) => importedNames(p.text)));
  const files: string[] = [];
  let tokens = estimateTokens(parts.join("\n\n"));
  for (const path of new Set(picks)) {
    if (tokens + repo.cost(path, limits.helperTokens) > limits.sharedTokens) continue;
    const block = repo.render(path, limits.helperTokens, names, "used across the app");
    tokens += estimateTokens(block);
    parts.push(block);
    files.push(path);
  }
  return { text: parts.join("\n\n"), files, tokens, digestFiles: digest?.files ?? [] };
}

/** Best first, until the budget runs out. Each file brings the helpers it leans on. */
function choose(repo: Repo, inShared: Set<string>, startTokens: number, limits: SelectLimits) {
  const helpersOf = (path: string): string[] => {
    const direct = repo
      .imports(path)
      .filter((t) => repo.helper(t) > 0)
      .sort((a, b) => repo.helper(b) - repo.helper(a) || a.localeCompare(b))
      .slice(0, 5);
    const picked = [...direct];
    // One step further, for guards only: a route calls a service, the service calls the check.
    for (const d of direct) for (const t of repo.imports(d)) if (picked.length < 8 && !picked.includes(t) && t !== path && repo.helper(t) >= 50) picked.push(t);
    return picked.filter((t) => !inShared.has(t));
  };
  const chosen: RankedFile[] = [];
  const helpers = new Map<string, string[]>();
  const counted = new Set<string>();
  const over: string[] = [];
  let used = startTokens;
  for (const p of repo.primaries) {
    if (inShared.has(p.path) && repo.shown.get(p.path)) continue; // already in front of every batch
    const beside = helpersOf(p.path);
    const fresh = beside.filter((h) => !counted.has(h));
    const cost = (counted.has(p.path) ? 0 : repo.cost(p.path, limits.fileTokens)) + fresh.reduce((s, h) => s + repo.cost(h, limits.helperTokens), 0);
    if (used + cost > limits.totalTokens) {
      over.push(p.path);
      continue;
    }
    used += cost;
    chosen.push(p);
    helpers.set(p.path, beside);
    [p.path, ...fresh].forEach((x) => counted.add(x));
  }
  return { chosen, helpers, over };
}

/** Same area together and neighbours side by side, so a batch reads as one part of the app. */
function pack(repo: Repo, chosen: RankedFile[], helpers: Map<string, string[]>, limits: SelectLimits): ReviewBatch[] {
  const best = new Map<PulseReviewArea, number>();
  for (const c of chosen) best.set(c.area, Math.max(best.get(c.area) ?? 0, c.score));
  const ordered = [...chosen].sort((a, b) => best.get(b.area)! - best.get(a.area)! || a.area.localeCompare(b.area) || a.path.localeCompare(b.path));

  type Draft = { review: string[]; context: Set<string>; tokens: number };
  const drafts: Draft[] = [];
  for (const p of ordered) {
    const beside = helpers.get(p.path) ?? [];
    const need = (d: Draft) =>
      repo.cost(p.path, limits.fileTokens) -
      (d.context.has(p.path) ? repo.cost(p.path, limits.helperTokens) : 0) +
      beside.filter((h) => !d.context.has(h) && !d.review.includes(h)).reduce((s, h) => s + repo.cost(h, limits.helperTokens), 0);
    let d = drafts[drafts.length - 1];
    if (!d || (d.review.length > 0 && d.tokens + need(d) > limits.batchTokens)) drafts.push((d = { review: [], context: new Set(), tokens: 0 }));
    d.tokens += need(d);
    d.review.push(p.path);
    d.context.delete(p.path);
    for (const h of beside) if (!d.review.includes(h)) d.context.add(h);
  }

  const risky = SIGNALS.map((s) => s.re);
  return drafts.map((d) => {
    const names = definitionPattern(d.review.flatMap((p) => importedNames(repo.byPath.get(p)!.text)));
    const prompt = [
      ...d.review.map((p) => repo.render(p, limits.fileTokens, risky, "review this")),
      ...[...d.context].map((p) => repo.render(p, limits.helperTokens, names, "context: the files above use it")),
    ].join("\n\n");
    return {
      areas: [...new Set(d.review.map((p) => repo.rankOf.get(p)!.area))],
      review: d.review,
      context: [...d.context],
      prompt,
      tokens: estimateTokens(prompt),
    };
  });
}

function coverageOf(repo: Repo, skipped: SkippedPaths, over: string[], digestFiles: string[]): PulseReviewCoverage {
  const readFiles = [...repo.shown].filter(([, whole]) => whole).map(([p]) => p).sort();
  const partlyReadFiles = [...[...repo.shown].filter(([, whole]) => !whole).map(([p]) => p), ...digestFiles.filter((p) => !repo.shown.has(p))].sort();
  const seen = new Set([...readFiles, ...partlyReadFiles]);
  const overBudget = new Set(over.filter((p) => !seen.has(p)));
  const notRead = [
    { reason: "Risky enough to read, but past the size of one review", paths: [...overBudget] },
    { reason: "Screens, styles, types and helpers with no sign of risk", paths: repo.ranked.map((r) => r.path).filter((p) => !seen.has(p) && !overBudget.has(p)) },
    { reason: "Tests", paths: skipped.test ?? [] },
    { reason: "Generated, built, very large or third-party code", paths: skipped.generated ?? [] },
    { reason: "Examples and fixtures", paths: skipped.example ?? [] },
    { reason: "Files that may hold secrets, which are never sent", paths: skipped.secret ?? [] },
  ];
  const areas = new Map<PulseReviewArea, number>();
  for (const p of seen) {
    const a = repo.rankOf.get(p)?.area ?? "data";
    areas.set(a, (areas.get(a) ?? 0) + 1);
  }
  return {
    sourceFiles: repo.source.length,
    filesRead: readFiles.length,
    filesPartlyRead: partlyReadFiles.length,
    readFiles,
    partlyReadFiles,
    notRead: notRead.filter((g) => g.paths.length > 0).map((g) => ({ reason: g.reason, count: g.paths.length, examples: g.paths.filter(isCodePath).concat(g.paths.filter((p) => !isCodePath(p))).slice(0, 8) })),
    areas: [...areas].map(([area, files]) => ({ area, files })).sort((a, b) => b.files - a.files || a.area.localeCompare(b.area)),
  };
}

export function buildReviewPlan(input: SelectInput): ReviewPlan {
  const limits = { ...DEFAULT_LIMITS, ...input.limits };
  const repo = new Repo(input, input.edges);
  const shared = buildShared(repo, input, limits);
  const { chosen, helpers, over } = choose(repo, new Set(shared.files), shared.tokens, limits);
  const batches = pack(repo, chosen, helpers, limits);
  return { shared: shared.text, sharedFiles: shared.files, batches, coverage: coverageOf(repo, input.skipped, over, shared.digestFiles) };
}
