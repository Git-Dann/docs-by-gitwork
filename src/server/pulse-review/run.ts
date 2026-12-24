/**
 * Pulse Review: an AI code review of a repository scan (CLAUDE.md, Pulse).
 *
 * Pulse's checks are patterns. They cannot tell that a route never asks whether the record belongs
 * to the caller, or that a price came from the browser. This reads the code that decides those
 * things, asks the workspace's own AI model what is wrong, and then asks it again with the opposite
 * brief: refute this. Only what survives is kept.
 *
 *   download → choose the files → read them in parts → check each finding → save
 *
 * It never touches the score or the release gate, and everything that shows it says it is AI.
 */

import { randomUUID } from "node:crypto";
import { githubRequest, parseGithubRepo } from "@/lib/github";
import { CloneError, withCheckout } from "@/server/code-health/clone";
import type { ResolvedAiConfig } from "@/server/ai-provider";
import { withWorkspaceGithub } from "@/server/github-scope";
import type { PulseReview } from "@/types/pulse";
import { loadRepo, type LoadedRepo } from "./load";
import { ReviewModelError, reviewModel, type ReviewModel } from "./model";
import { bySeverity, groupRepeats, MAX_FINDINGS, mergeDuplicates, parseFindings, parseVerdicts, type Candidate, type Dropped } from "./parse";
import { reviewBlock, REVIEW_SYSTEM, sharedBlock, VERIFY_SYSTEM } from "./prompt";
import { buildReviewPlan, DEFAULT_LIMITS, type ReviewPlan, type SelectLimits } from "./select";
import { failed, saveReview } from "./store";
import { applyVerdicts, buildVerifyCalls } from "./verify";

const DEADLINE_MS = 25 * 60_000;
const HEARTBEAT_MS = 60_000;
const CONCURRENCY = 3;
const MAX_RULED_OUT = 40;

/** A model on somebody's own machine has a small window and a slow pen. */
export function limitsFor(provider: string): SelectLimits {
  return provider === "LOCAL" ? { totalTokens: 60_000, batchTokens: 12_000, sharedTokens: 5_000, fileTokens: 5_000, helperTokens: 2_000 } : DEFAULT_LIMITS;
}

export function newReview(repo: string, last: PulseReview | null = null, now = new Date()): PulseReview {
  return {
    status: "RUNNING",
    runId: randomUUID(),
    startedAt: now.toISOString(),
    updatedAt: now.toISOString(),
    completedAt: null,
    progress: { step: "downloading", done: 0, total: 1 },
    error: null,
    repo,
    commit: null,
    privateRepo: null,
    provider: null,
    model: null,
    findings: [],
    ruledOut: [],
    uncheckedCount: 0,
    coverage: null,
    usage: null,
    notes: [],
    previous: last?.status === "COMPLETED" ? { ...last, error: null, previous: null } : null,
  };
}

type Progress = NonNullable<PulseReview["progress"]>;

export interface ReviewOutcome {
  findings: PulseReview["findings"];
  ruledOut: PulseReview["ruledOut"];
  uncheckedCount: number;
  coverage: ReviewPlan["coverage"];
  notes: string[];
}

/** Run `work` over `items`, a few at a time. `work` never throws. */
async function pool<T>(items: T[], size: number, work: (item: T, i: number) => Promise<void>): Promise<void> {
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next++;
      await work(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, lane));
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The review itself, given the code and a model. No database, no network but the model's.
 * Throws only when nothing at all could be read.
 */
export async function reviewCode(args: {
  repo: string;
  loaded: LoadedRepo;
  model: ReviewModel;
  limits?: SelectLimits;
  concurrency?: number;
  deadline?: number;
  onProgress?: (p: Progress) => Promise<void> | void;
}): Promise<ReviewOutcome> {
  const { repo, loaded, model } = args;
  const limits = args.limits ?? DEFAULT_LIMITS;
  const lanes = args.concurrency ?? CONCURRENCY;
  const deadline = args.deadline ?? Date.now() + DEADLINE_MS;
  const report = async (p: Progress) => args.onProgress?.(p);

  await report({ step: "choosing", done: 0, total: 1 });
  const plan = buildReviewPlan({ repo, files: loaded.files, edges: loaded.edges, skipped: loaded.skipped, limits });
  if (!plan.batches.length) throw new ReviewModelError("There is no code in this repository that a review would read: no routes, database rules, sign-in or payment code was found.", true);
  const files = new Map(loaded.files.map((f) => [f.path, f.text]));
  const shared = sharedBlock(plan.shared);
  const notes: string[] = [];
  if (loaded.truncated) notes.push("This is a very large repository, so only the first 6,000 source files were looked at when choosing what to read.");

  // ── First read ──
  // Set inside callbacks, which TypeScript does not follow: the casts keep it from narrowing to null.
  let fatal = null as ReviewModelError | null;
  let last = null as ReviewModelError | null;
  const unread = new Set<number>();
  const candidates: Candidate[] = [];
  const dropped: Dropped[] = [];
  let done = 0;
  const outOfTime = () => Date.now() > deadline;
  // A provider that hangs must not hold the review open past its limit.
  const timeLeft = () => AbortSignal.timeout(Math.max(1_000, deadline - Date.now()));
  const read = async (i: number) => {
    const batch = plan.batches[i];
    if (fatal || outOfTime()) {
      unread.add(i);
      return;
    }
    try {
      const answer = await model.ask({ system: REVIEW_SYSTEM, shared, body: reviewBlock(batch.prompt, i + 1, plan.batches.length), operation: "review", signal: timeLeft() });
      const parsed = parseFindings(answer.text, files);
      if (answer.stop === "declined" || !parsed.readable) {
        unread.add(i);
        last = new ReviewModelError(answer.stop === "declined" ? "The AI model declined to read this code." : "The AI model's answer could not be read.", false);
      }
      candidates.push(...parsed.candidates);
      dropped.push(...parsed.dropped);
      if (answer.stop === "cut" && parsed.readable) notes.push(`The answer about ${count(batch.review.length, "file")} was cut short, so something there may be missing.`);
    } catch (e) {
      unread.add(i);
      last = e instanceof ReviewModelError ? e : new ReviewModelError("Something went wrong on our side while reading the code.", false);
      if (!(e instanceof ReviewModelError)) console.error("[pulse-review] part failed:", e);
      if (last.fatal) fatal = last;
    }
    await report({ step: "reading", done: ++done, total: plan.batches.length });
  };
  await report({ step: "reading", done: 0, total: plan.batches.length });
  // The first part on its own, so the ones after it find the shared part already cached.
  await read(0);
  await pool(plan.batches.slice(1), lanes, (_b, i) => read(i + 1));

  if (unread.size === plan.batches.length) throw last ?? new ReviewModelError("The review ran out of time before any code was read.", false);
  const coverage = withoutUnread(plan, unread);
  if (unread.size) {
    const why = (fatal ?? last)?.message ?? "The review ran out of time.";
    notes.push(`${count([...unread].reduce((s, i) => s + plan.batches[i].review.length, 0), "file")} could not be read. ${why}`);
  }

  // ── Second read ──
  const merged = mergeDuplicates(candidates).sort(bySeverity);
  const toCheck = merged.slice(0, MAX_FINDINGS);
  const out: ReviewOutcome = {
    findings: [],
    ruledOut: dropped.map((d) => ({ ...d })),
    uncheckedCount: merged.length - toCheck.length,
    coverage,
    notes,
  };
  const calls = buildVerifyCalls({ candidates: toCheck, files, edges: loaded.edges, sharedFiles: plan.sharedFiles, batchTokens: limits.batchTokens });
  done = 0;
  if (calls.length) await report({ step: "checking", done: 0, total: calls.length });
  await pool(calls, lanes, async (call) => {
    let verdicts: ReturnType<typeof parseVerdicts> = new Map();
    if (!fatal && !outOfTime()) {
      try {
        const answer = await model.ask({ system: VERIFY_SYSTEM, shared, body: call.prompt, operation: "review-verify", signal: timeLeft() });
        if (answer.stop !== "declined") verdicts = parseVerdicts(answer.text);
      } catch (e) {
        if (e instanceof ReviewModelError && e.fatal) fatal = e;
        else if (!(e instanceof ReviewModelError)) console.error("[pulse-review] check failed:", e);
      }
    }
    const r = applyVerdicts(call.claims, verdicts);
    out.findings.push(...r.findings);
    out.ruledOut.push(...r.ruledOut);
    out.uncheckedCount += r.unchecked;
    await report({ step: "checking", done: ++done, total: calls.length });
  });
  out.findings = groupRepeats(out.findings).sort(bySeverity);
  out.ruledOut = out.ruledOut.slice(0, MAX_RULED_OUT);
  if (out.uncheckedCount) {
    notes.push(`${count(out.uncheckedCount, "possible problem")} could not be checked a second time, so ${out.uncheckedCount === 1 ? "it is" : "they are"} not shown. Run the review again to check.`);
  }
  return out;
}

/** Files in a part that was never read were not read, whatever the plan said. */
function withoutUnread(plan: ReviewPlan, unread: Set<number>): ReviewPlan["coverage"] {
  if (!unread.size) return plan.coverage;
  const seen = new Set([...plan.sharedFiles, ...plan.batches.flatMap((b, i) => (unread.has(i) ? [] : [...b.review, ...b.context]))]);
  const lost = plan.batches.flatMap((b, i) => (unread.has(i) ? [...b.review, ...b.context] : [])).filter((p) => !seen.has(p));
  const gone = new Set(lost);
  const readFiles = plan.coverage.readFiles.filter((p) => !gone.has(p));
  const partlyReadFiles = plan.coverage.partlyReadFiles.filter((p) => !gone.has(p));
  return {
    ...plan.coverage,
    readFiles,
    partlyReadFiles,
    filesRead: readFiles.length,
    filesPartlyRead: partlyReadFiles.length,
    notRead: gone.size ? [{ reason: "Chosen, but the review could not finish them", count: gone.size, examples: [...gone].slice(0, 8) }, ...plan.coverage.notRead] : plan.coverage.notRead,
  };
}

const CLONE_WHY: Record<CloneError["code"], string> = {
  invalid_repo: "The scan's repository is not a GitHub owner/repo.",
  too_large: "The repository is too large to download.",
  not_found: "The repository could not be downloaded. It may be private and not shared with this business's GitHub connection.",
  timeout: "The repository took too long to download.",
  git_missing: "The scanner is missing a component it needs. This is on our side.",
  failed: "The repository could not be downloaded.",
};

/** Everything from the claim onwards. Never throws: the outcome, good or bad, is on the record. */
export async function runPulseReview(args: {
  scanId: string;
  workspaceId: string;
  userId: string | null;
  repoInput: string;
  aiConfig: ResolvedAiConfig;
  review: PulseReview;
  /** A guest may only review a public repository: a review quotes the source. */
  publicOnly: boolean;
}): Promise<PulseReview> {
  let review = args.review;
  let model: ReviewModel | null = null;
  // One write at a time, in order, so a slow progress write can never land after the result.
  let writes: Promise<unknown> = Promise.resolve();
  const save = (patch: Partial<PulseReview>) => {
    review = { ...review, ...patch, updatedAt: new Date().toISOString() };
    const snapshot = review;
    writes = writes.then(() => saveReview(args.scanId, snapshot, args.review.runId)).catch((e) => console.error("[pulse-review] save failed:", (e as Error).message));
    return writes;
  };
  const heartbeat = setInterval(() => void save({}), HEARTBEAT_MS);
  heartbeat.unref?.();
  const usage = () => (model ? { ...model.usage, costUsd: Math.round(model.usage.costUsd * 10_000) / 10_000 } : null);

  try {
    const parsed = parseGithubRepo(args.repoInput);
    if (!parsed) throw new CloneError("invalid_repo", "not a GitHub repository");
    const slug = `${parsed.owner}/${parsed.repo}`;
    const m = (model = await reviewModel(args.aiConfig, { workspaceId: args.workspaceId, userId: args.userId }));
    const { loaded, commit, privateRepo } = await withWorkspaceGithub(args.workspaceId, async () => {
      const meta = await githubRequest<{ size?: number; private?: boolean }>(`/repos/${slug}`).catch(() => null);
      const privateRepo = typeof meta?.private === "boolean" ? meta.private : null;
      if (args.publicOnly && privateRepo !== false) throw new ReviewModelError("Guests can only review public repositories, because a review quotes the code. Ask your Gitwork contact to run it.", true);
      return withCheckout(slug, { sizeKb: meta?.size ?? null }, async (c) => ({ loaded: await loadRepo(c.dir, c.files), commit: c.commit, privateRepo }));
    });
    await save({ commit, privateRepo, provider: m.provider, model: m.model });
    const result = await reviewCode({ repo: slug, loaded, model: m, limits: limitsFor(m.provider), concurrency: m.provider === "LOCAL" ? 1 : CONCURRENCY, onProgress: (progress) => save({ progress }).then(() => undefined) });
    clearInterval(heartbeat);
    await save({ ...result, status: "COMPLETED", completedAt: new Date().toISOString(), progress: null, model: m.model, usage: usage(), previous: null });
  } catch (error) {
    clearInterval(heartbeat);
    const why =
      error instanceof CloneError ? CLONE_WHY[error.code]
      : error instanceof ReviewModelError ? error.message
      : typeof (error as { status?: number })?.status === "number" && (error as Error).message ? (error as Error).message
      : "The review failed part-way. This is on our side.";
    console.error(`[pulse-review] ${args.scanId}: ${(error as Error)?.name}: ${(error as Error)?.message?.slice(0, 300)}`);
    await save(failed({ ...review, usage: usage() }, why));
  }
  return review;
}
