/**
 * Public lite-scan runner + view shaping.
 *
 * Anonymous scans from the /embed/pulse widget run the AI-free core and persist
 * results onto the standalone PulseLiteScan row (checks stored inline as JSON).
 * A single throttled flusher writes snapshots while the scan runs so the widget
 * can fill category tiles live, then a final authoritative write lands the
 * de-duplicated, ordered set.
 */

import { unreadFromChecks } from "@/lib/pulse-unread";
import { prisma } from "@/lib/prisma";
import { runLiteScan } from "./run-lite-scan";
import { notifyLeadOfScanResult } from "./leads";
import { rankFindings } from "@/server/pulse-checks/priority";
import { recordScanInCorpus } from "./corpus";
import type { PulseScanCheckInput } from "@/types/pulse";
import { freeScanScore } from "@/server/pulse-lite/free-score";
import { splitByFreeSet } from "@/lib/pulse-free-tier";
import { guidanceFor } from "@/server/pulse-checks/guidance";

export interface LiteCategorySummary {
  category: string;
  pass: number;
  warn: number;
  fail: number;
  /** Ran, but could not establish an answer. Counted so a category is never shown as 0/0/0. */
  inconclusive: number;
}

/**
 * Statuses that mean "we asked and could not answer". Kept out of pass/warn/fail — an
 * inconclusive control is not a pass — but counted, because dropping them silently is how a
 * scan that measured three quarters of a page reports as if it measured all of it.
 */
const UNRESOLVED_STATUSES = new Set(["INCONCLUSIVE", "ERROR", "NOT_TESTED", "EVIDENCE_REQUIRED"]);

export interface PublicScanView {
  id: string;
  status: string;
  targetUrl: string;
  healthScore: number | null;
  /** True when the site couldn't be opened, so there is nothing to score. */
  unread?: boolean;
  techStack: string[];
  totalChecks: number;
  pass: number;
  warn: number;
  fail: number;
  /** Too little of the site was judged for the score to be more than a guide (free-score.ts). */
  scoreProvisional?: boolean;
  /** How much of what the scan set out to check it could judge, 0–100. */
  scoreCoverage?: number | null;
  /** Controls that ran without reaching a verdict — most often a client-rendered page whose
   *  content is not in the static HTML. Shown to the visitor so the score is read in context. */
  inconclusive: number;
  categories: LiteCategorySummary[];
  emailCaptured: boolean;
  /**
   * The triaged report. FREE and always present — the facts are not the gate.
   * What is gated is the AI interpretation ("what this means", the prioritised
   * roadmap, the fix brief) and the P3 advisory tail, which is where both the
   * token cost and the expertise actually sit.
   */
  triage: PublicTriage;
  /**
   * Full per-check array. Retained for the in-depth view; still gated, because
   * this is the ~960-row tail rather than the report.
   */
  checks: PulseScanCheckInput[] | null;
  errorMessage: string | null;
}

/**
 * Per-category + overall counts. SKIPPED and NOT_APPLICABLE are excluded entirely — the control
 * did not apply, so there is nothing to report. Everything else is counted somewhere.
 *
 * ⚠️ An unresolved status must never fall through into no bucket at all. It used to: only SKIPPED
 * was excluded, so an INCONCLUSIVE check was silently dropped from pass/warn/fail while still
 * counting toward `totalChecks` and still creating an all-zero category row. That was tolerable at
 * ~5 per scan and stopped being so the moment client-rendered pages started reclassifying ~24 SEO
 * controls — on the exact population this widget is aimed at.
 */
export function summarise(checks: PulseScanCheckInput[]): {
  categories: LiteCategorySummary[];
  pass: number;
  warn: number;
  fail: number;
  inconclusive: number;
} {
  const byCat = new Map<string, LiteCategorySummary>();
  let pass = 0;
  let warn = 0;
  let fail = 0;
  let inconclusive = 0;
  for (const c of checks) {
    if (c.status === "SKIPPED" || c.status === "NOT_APPLICABLE") continue;
    const s = byCat.get(c.category)
      ?? { category: c.category, pass: 0, warn: 0, fail: 0, inconclusive: 0 };
    if (c.status === "PASS") { s.pass++; pass++; }
    else if (c.status === "WARN") { s.warn++; warn++; }
    else if (c.status === "FAIL") { s.fail++; fail++; }
    else if (UNRESOLVED_STATUSES.has(c.status)) { s.inconclusive++; inconclusive++; }
    else continue; // a status nobody has taught this function about — do not invent a bucket
    byCat.set(c.category, s);
  }
  const categories = [...byCat.values()].sort((a, b) => (b.fail + b.warn) - (a.fail + a.warn));
  return { categories, pass, warn, fail, inconclusive };
}

/** A finding as shown to the public — evidence included, no interpretation. */
export interface PublicFinding {
  checkKey: string;
  category: string;
  label: string;
  status: string;
  /** What we actually observed. Never an LLM paraphrase. */
  detail: string;
  tier: "P1" | "P2";
  /** The problem and what it means, in plain words (pulse-checks/guidance). How to fix it is in the emailed report. */
  problem?: string;
  why?: string;
}

/** A check that did not reach a verdict, and why. Shown FREE — this is the differentiator. */
export interface PublicNotEstablished {
  checkKey: string;
  category: string;
  label: string;
  reason: string;
}

export interface PublicTriage {
  /** P1/P2 — the defensible, actionable report. Free, in full, with evidence. */
  actionable: PublicFinding[];
  /**
   * Actionable findings held back by the workspace's free-set limit (see
   * `lib/pulse-free-tier.ts`). Counted and named by category only — never described.
   * 0 when no limit is set.
   */
  lockedCount: number;
  lockedByCategory: { category: string; count: number }[];
  /**
   * The SHAPE of the first few held-back findings — area, priority and result, nothing
   * that describes them. The widget draws these as blurred rows. The real label and
   * evidence never leave the server until the visitor unlocks the report, so the blur
   * is not a CSS trick over data already in the page.
   */
  lockedPreview: { category: string; tier: "P1" | "P2"; status: string }[];
  /** True when a free-set limit is in force. Drives wording like "All of it, free". */
  limited: boolean;
  /** P3 advisory count. The long tail belongs to the in-depth review. */
  advisoryCount: number;
  advisoryByCategory: { category: string; count: number }[];
  /** Could not be established, with reasons. Free. */
  notEstablished: PublicNotEstablished[];
}

/**
 * Split a full scan into what a stranger should see for free.
 *
 * ⚠️ Measured on real sites BEFORE designing this:
 *
 *   site                        score  FAIL  WARN   P1+P2    P3
 *   example.com (blank page)       72     5   716       -  ~700
 *   gitwork.co.uk                  71     3   635       -  ~630
 *   stripe.com                     90     2   603      14   591
 *
 * stripe.com — one of the best engineering organisations on the internet — emits
 * 603 warnings, of which 588 are LOW severity, 591 are P3, and 395 already do not
 * score at all. A number that barely moves between a blank placeholder (716) and
 * Stripe (603) is not a signal about the site; it is an artefact of carrying ~960
 * checks, most of which are advisory by nature.
 *
 * So "show everything" would be a wall of ~600 yellow rows on every site including
 * excellent ones — worse than useless, because it would discredit the score above
 * it. `rankFindings` grades severity × certainty × category weight, and the report
 * simply never used it.
 *
 * ⚠️ This comment used to certify the ranked output as verified: it named Stripe's
 * top 12 (privacy policy, terms, http_redirect, permissions_policy,
 * secure_cookie_attributes, cors_policy, COEP/CORP, rate-limit headers) and called
 * them "every one real and defensible". FOUR of those eight named items have since
 * been found wrong — `secure_cookie_attributes` (warned a site that sets no cookies
 * at all; fixed, see pulse-scan.ts), and then `permissions_policy`, `cors_policy`
 * and `rate_limiting_headers` in the July-2026 false-positive audit
 * (`FP-PLAN-SCRATCH.md`, items 4, 11, 13). RANKING IS NOT VALIDATION: putting a
 * finding at the top is orthogonal to whether the finding is true, and because this
 * file gates the FREE report, a wrong item here is the first thing a stranger reads.
 *
 * So: no all-clear is recorded here. The audit is the current statement of what is
 * known to be defective, and a check reaching this triage is not evidence it was
 * checked. Re-verify against a live response before trusting any row.
 *
 * Free therefore means the TRIAGED answer — typically 5–20 items with evidence —
 * plus an honest count of the advisory tail and an honest list of what could not
 * be established. That is more valuable than the wall, not less, which is exactly
 * what makes gating the interpretation fair rather than mean.
 */
function plainWords(check: PulseScanCheckInput): { problem?: string; why?: string } {
  const g = guidanceFor(check, null); // only the words that don't depend on the language
  return g ? { problem: g.problem, why: g.why } : {};
}

/** How many blurred placeholder rows the widget draws. Enough to show there is more. */
const LOCKED_PREVIEW_MAX = 5;

export function triage(checks: PulseScanCheckInput[], freeKeys: ReadonlySet<string> | null = null): PublicTriage {
  const allActionable: PublicFinding[] = [];
  let advisoryCount = 0;
  const advisoryCats = new Map<string, number>();

  for (const { check, priority } of rankFindings(checks)) {
    if (priority.tier === "P1" || priority.tier === "P2") {
      allActionable.push({
        checkKey: check.checkKey,
        category: check.category,
        label: check.label,
        status: check.status,
        detail: check.detail ?? "",
        tier: priority.tier,
        ...plainWords(check),
      });
    } else if (priority.tier === "P3") {
      advisoryCount++;
      advisoryCats.set(check.category, (advisoryCats.get(check.category) ?? 0) + 1);
    }
  }

  // Only checks that say WHY. A bare SKIPPED with no reason is not informative, and
  // shipping it would recreate the silence this section exists to remove.
  const notEstablished: PublicNotEstablished[] = checks
    .filter((c) =>
      (c.status === "SKIPPED" || c.status === "NOT_APPLICABLE" || UNRESOLVED_STATUSES.has(c.status))
      && (c.detail ?? "").trim().length > 0,
    )
    .map((c) => ({
      checkKey: c.checkKey,
      category: c.category,
      label: c.label,
      reason: (c.detail ?? "").trim(),
    }));

  // The free-set limit applies HERE and nowhere else, so the page, the markdown report,
  // the widget and the email cannot disagree about what a stranger may see.
  const { shown, lockedCount, lockedByCategory, limited } = splitByFreeSet(allActionable, freeKeys);

  const shownKeys = new Set(shown.map((f) => f.checkKey));
  const lockedPreview = allActionable
    .filter((f) => !shownKeys.has(f.checkKey))
    .slice(0, LOCKED_PREVIEW_MAX)
    .map(({ category, tier, status }) => ({ category, tier, status }));

  return {
    actionable: shown,
    lockedCount,
    lockedByCategory,
    lockedPreview,
    limited,
    advisoryCount,
    advisoryByCategory: [...advisoryCats.entries()]
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count),
    notEstablished,
  };
}

export async function runPublicLiteScan(liteScanId: string, url: string): Promise<void> {
  const acc: PulseScanCheckInput[] = [];
  let dirty = false;
  let inFlight: Promise<void> | null = null;

  // Single throttled writer → no read-modify-write races on the JSON column.
  // ⚠️ Only while the scan is still RUNNING, and the final write waits for any write in
  // flight: an interval flush that started just before the end could otherwise commit
  // AFTER the COMPLETED update and overwrite the full result with a partial list.
  const flush = async () => {
    if (!dirty || inFlight) return;
    dirty = false;
    inFlight = (async () => {
      try {
        await prisma.pulseLiteScan.updateMany({
          where: { id: liteScanId, status: "RUNNING" },
          data: { checks: acc as unknown as object },
        });
      } catch {
        /* transient — next flush retries */
      } finally {
        inFlight = null;
      }
    })();
    await inFlight;
  };
  const flusher = setInterval(() => { void flush(); }, 1500);
  const stopFlushing = async () => {
    clearInterval(flusher);
    if (inFlight) await inFlight;
  };

  try {
    const result = await runLiteScan({
      inputType: "URL",
      url,
      includePageSpeed: false, // public path stays fast + avoids PSI quota pressure
      onChecks: (batch) => { acc.push(...batch); dirty = true; },
    });
    await stopFlushing();
    const unread = unreadFromChecks(result.checks);
    const updated = await prisma.pulseLiteScan.update({
      where: { id: liteScanId },
      data: {
        status: "COMPLETED",
        checks: result.checks as unknown as object,
        // The cautious free-scan score (half marks for what it couldn't judge), so the
        // lead, the list and our email all carry the same number the widget showed.
        // A site that couldn't be opened has none.
        healthScore: unread ? null : freeScanScore(result.checks).score,
        techStack: result.techStack as unknown as object,
      },
      select: { leadId: true },
    });

    // Fold this scan into the anonymous corpus BEFORE anything can prune the raw row.
    // Done here rather than in the reconcile cron on purpose: several crons in this
    // deployment have never run, and a corpus that depends on one stays empty. Holds
    // no URL, host, IP or email — see corpus.ts.
    // segment: null → the all-segments row. `LiteScanResult` does not surface the
    // resolved project shape, and recording a GUESSED segment would be worse than
    // recording none — a percentile is only meaningful if the cohort is real. The
    // column and the widening logic are in place for when the shape is threaded
    // through; until then every scan lands in the honest cross-segment bucket.
    if (!unread) void recordScanInCorpus({ score: result.healthScore, segment: null }).catch(() => {});

    // Email is now OPTIONAL, so a lead exists only when the visitor asked for the
    // in-depth review — either up front or later via the enquiry endpoint. This is
    // where the visitor + internal notifications fire, with real results.
    if (updated.leadId) void notifyLeadOfScanResult(updated.leadId).catch(() => {});
  } catch (e) {
    await stopFlushing();
    await prisma.pulseLiteScan
      .update({
        where: { id: liteScanId },
        data: { status: "FAILED", errorMessage: e instanceof Error ? e.message : "Scan failed" },
      })
      .catch(() => {});
  }
}
