// ─────────────────────────────────────────────────────────────────────────────
// ONE SCAN OF THE LIVE SITE AND THE CODE BEHIND IT.
//
// A URL scan cannot read source and a repository scan never opens the site, so each
// one left the other's questions unanswered. This runs both, side by side, and returns
// one list of checks with one answer each.
//
// Which answer wins, when both halves have one:
//   1. An answer beats no answer ("couldn't check", "skipped").
//   2. For a derived standards control, the worse answer: either half can show it is not met.
//   3. A confirmed failure beats a pass. A leaked key in the code is a leaked key,
//      whatever the site showed.
//   4. Otherwise the live site, because that is what visitors get.
//
// AI-free, like run-lite-scan.ts, and it makes no request that the two scans would not
// have made on their own.
// ─────────────────────────────────────────────────────────────────────────────

import type { PulseScanCheckInput } from "@/types/pulse";
import { calculateHealthScore } from "@/server/pulse-scan";
import { emptyRelevanceSummary, recordDecision, type RelevanceDecision, type RelevanceSummary } from "@/server/pulse-checks/check-relevance";
import { SOURCE_ONLY_COLLECTORS, URL_ONLY_COLLECTORS, collectorCompletenessCheck, type CollectorExecution } from "@/server/pulse-checks/collector-health";
import { annotateTrust } from "@/server/pulse-checks/confidence";
import { mergeFixFacts } from "@/lib/pulse-fix-kit/facts";
import { settleFromMigrations } from "@/server/pulse-checks/supabase-sql";
import { runLiteScan, type LiteScanInput, type LiteScanResult } from "./run-lite-scan";

export interface CombinedScanResult extends LiteScanResult {
  /** Checks whose first answer was already handed to `onChecks` and has since been bettered. */
  replaced: PulseScanCheckInput[];
}

const COMPLETENESS = "scan_collector_completeness";
/** Each half's note that the other half was not scanned. Untrue here, so never kept. */
const COVERAGE_NOTE = "platform_family_coverage";
const NO_ANSWER = new Set(["INCONCLUSIVE", "SKIPPED", "ERROR", "EVIDENCE_REQUIRED", "NOT_APPLICABLE"]);
const answers = (c: PulseScanCheckInput) => !NO_ANSWER.has(c.status);
const badness = (c: PulseScanCheckInput) => (c.status === "FAIL" ? 2 : c.status === "WARN" ? 1 : 0);

/** The better of two answers to one check. See the rules at the top of the file. */
export function betterAnswer(site: PulseScanCheckInput, code: PulseScanCheckInput): PulseScanCheckInput {
  if (answers(site) !== answers(code)) return answers(site) ? site : code;
  if (site.checkKey.startsWith("standards_")) return badness(code) > badness(site) ? code : site;
  if (code.status === "FAIL" && code.trustBucket === "CONFIRMED" && site.status !== "FAIL") return code;
  return site;
}

/** What each half ran. "Not part of this scan" is dropped for anything the other half did run. */
export function mergeCollectors(site: CollectorExecution[], code: CollectorExecution[]): CollectorExecution[] {
  const siteOnly = new Set<string>(URL_ONLY_COLLECTORS);
  const codeOnly = new Set<string>(SOURCE_ONLY_COLLECTORS);
  return [...site.filter((e) => !codeOnly.has(e.name)), ...code.filter((e) => !siteOnly.has(e.name))];
}

/** Set when GitHub would not let Pulse open the repository: nothing about the code is known. */
export function unreadableRepo(checks: PulseScanCheckInput[]): PulseScanCheckInput | undefined {
  return checks.find((c) => c.checkKey === "repo_accessible" && c.status === "FAIL");
}

/** What to tell the person who asked for the scan. The check's own detail is about server settings. */
export function unreadableRepoMessage(repo: string, detail: string | null | undefined): string {
  if (/API limit/i.test(detail ?? "")) return `GitHub is limiting how much Pulse can read right now, so ${repo} could not be opened. Try again in an hour.`;
  return `Pulse could not open ${repo}. Check the name, and if it is private, make sure GitHub is connected in Settings → Integrations with access to it. Then try again.`;
}

/**
 * On its own, a repository Pulse can't open is a failed scan. Beside a site that was read, it is
 * a gap: the site keeps its score (an unread subject caps it at 0), and the code half is
 * recorded as not having run, which the verdict and the coverage note both say.
 */
function withUnreadableRepoSaid(code: LiteScanResult): LiteScanResult {
  const unread = unreadableRepo(code.checks);
  if (!unread) return code;
  const sourceOnly = new Set<string>(SOURCE_ONLY_COLLECTORS);
  return {
    ...code,
    checks: [],
    collectorExecutions: code.collectorExecutions.map((e) => (sourceOnly.has(e.name) ? { name: e.name, outcome: "ERROR" as const, detail: "the repository could not be opened" } : e)),
  };
}

/** Hidden only where neither half had a use for the check. */
function mergeRelevance(site: LiteScanResult, code: LiteScanResult, checks: PulseScanCheckInput[]): RelevanceSummary {
  const summary = emptyRelevanceSummary();
  const shown = new Set(checks.map((c) => c.checkKey));
  const hidden = new Map<string, RelevanceDecision>([...code.heldBack, ...site.heldBack]);
  for (const [key, decision] of hidden) if (!shown.has(key)) recordDecision(summary, decision);
  return { ...summary, shown: checks.length, target: site.relevance.target };
}

export async function runCombinedScan(input: LiteScanInput & { url: string; githubRepo: string }): Promise<CombinedScanResult> {
  // What has been handed to the caller so far, first answer wins, so a watching client
  // fills in live. Better answers found later are returned as `replaced`.
  const sent = new Map<string, PulseScanCheckInput>();
  let order = 0;
  const forward = async (batch: PulseScanCheckInput[]) => {
    if (unreadableRepo(batch)) return;
    const fresh: PulseScanCheckInput[] = [];
    for (const c of batch) {
      if (c.checkKey === COMPLETENESS || c.checkKey === COVERAGE_NOTE || sent.has(c.checkKey)) continue;
      const numbered = { ...c, sortOrder: order++ };
      sent.set(c.checkKey, numbered);
      fresh.push(numbered);
    }
    if (fresh.length > 0) await input.onChecks?.(fresh);
  };

  const [siteRun, codeRun] = await Promise.allSettled([
    runLiteScan({ ...input, inputType: "URL", onChecks: forward }),
    runLiteScan({ ...input, inputType: "GITHUB_REPO", onChecks: forward }),
  ]);
  // The site half only throws for a link Pulse will not open. That is the user's to fix.
  if (siteRun.status === "rejected") throw siteRun.reason;
  const site = siteRun.value;
  if (codeRun.status === "rejected") {
    const detail = codeRun.reason instanceof Error ? codeRun.reason.message.slice(0, 160) : "the repository could not be scanned";
    const collectorExecutions = mergeCollectors(site.collectorExecutions, SOURCE_ONLY_COLLECTORS.map((name) => ({ name, outcome: "ERROR" as const, detail })));
    const note = { ...annotateTrust(collectorCompletenessCheck(collectorExecutions)), sortOrder: order++ };
    await input.onChecks?.([note]);
    const checks = [...site.checks.filter((c) => c.checkKey !== COMPLETENESS && c.checkKey !== COVERAGE_NOTE), note];
    return { ...site, checks, collectorExecutions, replaced: [] };
  }
  const code = withUnreadableRepoSaid(codeRun.value);

  const best = new Map<string, PulseScanCheckInput>();
  for (const c of [...site.checks, ...code.checks]) {
    if (c.checkKey === COMPLETENESS || c.checkKey === COVERAGE_NOTE) continue;
    const other = best.get(c.checkKey);
    best.set(c.checkKey, other ? betterAnswer(other, c) : c);
  }
  // What neither half can say alone: an empty answer from the site, and rules in the migrations.
  const rls = best.get("supabase_rls_enforced");
  const migrations = best.get("web_supabase_rls_migrations");
  const settled = rls && migrations ? settleFromMigrations(rls, migrations) : null;
  if (settled) best.set(settled.checkKey, annotateTrust(settled));
  const replaced: PulseScanCheckInput[] = [];
  const checks = [...best.values()].map((c) => {
    const first = sent.get(c.checkKey);
    const kept = { ...c, sortOrder: first?.sortOrder ?? order++ };
    if (first && (first.status !== c.status || first.detail !== c.detail)) replaced.push(kept);
    return kept;
  }).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

  const collectorExecutions = mergeCollectors(site.collectorExecutions, code.collectorExecutions);
  const note = { ...annotateTrust(collectorCompletenessCheck(collectorExecutions)), sortOrder: order++ };
  await input.onChecks?.([note]);
  checks.push(note);

  return {
    ...site,
    checks,
    replaced,
    collectorExecutions,
    techStack: [...new Set([...site.techStack, ...code.techStack])],
    healthScore: calculateHealthScore(checks),
    codeInsights: code.codeInsights,
    codeHealth: code.codeHealth,
    fixFacts: mergeFixFacts(site.fixFacts, code.fixFacts),
    productMap: code.productMap,
    homepageUrl: code.homepageUrl,
    relevance: mergeRelevance(site, code, checks),
    heldBack: new Map(),
  };
}

/** The site, the code, or both together: whichever the input names. */
export async function runScan(input: LiteScanInput): Promise<CombinedScanResult> {
  const url = input.url?.trim();
  const githubRepo = input.githubRepo?.trim();
  if (input.inputType === "URL" && url && githubRepo) return runCombinedScan({ ...input, url, githubRepo });
  return { ...(await runLiteScan(input)), replaced: [] };
}
