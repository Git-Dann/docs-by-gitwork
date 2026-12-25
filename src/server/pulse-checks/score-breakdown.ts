import type {
  PulseControlSeverity,
  PulseEvidenceStrength,
  PulseScanCheckInput,
  ScoreBreakdown,
  ScoreCategoryBreakdown,
} from "@/types/pulse";
import { issueIdOf } from "@/lib/pulse-issue-groups";
import { WEIGHTED_CATEGORIES } from "./categories";
import { NON_TECHNICAL_KEYS, defaultSeverity } from "./confidence";
import { computePriority } from "./priority";
import { isDerivedRestatement } from "./standards-derived";

const SCORE_VERSION = "pulse-score-v4" as const;
const POLICY_VERSION = "pulse-policy-v3" as const;

/**
 * Every `PulseScanCheck` field this module reads.
 *
 * Any caller that recomputes a score from a NARROWED database select must include
 * all of them. Omitting one does not fail — each falls back to a default — so the
 * result is a plausible number that quietly disagrees with the stored one. The
 * public Pulse badge shipped exactly that: it selected category, status and
 * confidence under a comment asserting those were all the maths touched, while
 * severity, evidenceStrength, scoreEligible, completenessEligible and controlId
 * were silently defaulted, so its domain bars could contradict the report they
 * link to.
 *
 * `score-input-contract.test.ts` fails if this list drifts from the fields the
 * code actually reads, and if a known recomputing caller stops selecting one.
 */
export const SCORE_INPUT_FIELDS = [
  "category",
  "checkKey",
  "completenessEligible",
  "confidence",
  "controlId",
  "evidenceStrength",
  "scoreEligible",
  "severity",
  "status",
  "trustBucket",
] as const;

const SEVERITY_WEIGHT: Record<PulseControlSeverity, number> = {
  CRITICAL: 8,
  HIGH: 5,
  MEDIUM: 3,
  LOW: 1,
  INFO: 0,
};

const EVIDENCE_WEIGHT: Record<PulseEvidenceStrength, number> = {
  VERIFIED: 1,
  STRONG: 0.8,
  HEURISTIC: 0.5,
  CLAIMED: 0.25,
};

const CONFIDENCE_WEIGHT = { HIGH: 1, MEDIUM: 0.75, LOW: 0.4 } as const;
export const UNKNOWN_STATUSES: ReadonlySet<string> = new Set(["INCONCLUSIVE", "ERROR", "NOT_TESTED", "EVIDENCE_REQUIRED"]);
export const EXCLUDED_STATUSES: ReadonlySet<string> = new Set(["SKIPPED", "NOT_APPLICABLE"]);

function severityFor(check: PulseScanCheckInput): PulseControlSeverity {
  return check.severity ?? defaultSeverity(check);
}

function evidenceFor(check: PulseScanCheckInput): PulseEvidenceStrength {
  if (check.evidenceStrength) return check.evidenceStrength;
  return check.confidence === "HIGH" ? "VERIFIED" : check.confidence === "LOW" ? "CLAIMED" : "HEURISTIC";
}

function confidenceFor(check: PulseScanCheckInput): keyof typeof CONFIDENCE_WEIGHT {
  return check.confidence ?? "MEDIUM";
}

function outcomeValue(check: PulseScanCheckInput): number | null {
  if (check.status === "PASS") return 1;
  if (check.status === "WARN") return 0.5;
  if (check.status === "FAIL") return 0;
  return null;
}

function rounded(value: number): number {
  return Math.round(value * 10) / 10;
}

/** What each open issue takes off the ceiling, and where the ceiling starts. */
export const CEILING = {
  /** Kept of the ceiling for each issue to fix first, and each to fix next. */
  fixFirst: 0.88,
  fixNext: 0.95,
  /** With anything to fix first the score is never green (green starts at 75). */
  withFixFirst: 74,
  /** With a confirmed critical failure, such as a live key in the code, it is red. */
  withCritical: 49,
} as const;

/**
 * The highest score a product can have with what is open on it.
 *
 * An average can't do this job. About 200 checks pass on almost any working site, so a site with
 * no HTTPS redirect, no CSP, no HSTS and no DMARC still averaged 98, and failing all four
 * outright only took it to 96. The ceiling counts problems the way the reader's list does: one
 * issue however many checks see it, and nice-to-haves never count.
 */
function ceilingFor(eligible: PulseScanCheckInput[]): { cap: number; reason: string; fixFirst: number; fixNext: number } {
  const tierOf = new Map<string, "P1" | "P2">();
  let critical = false;
  for (const check of eligible) {
    if (isDerivedRestatement(check.checkKey)) continue;
    const { tier } = computePriority(check);
    if (tier !== "P1" && tier !== "P2") continue;
    const issue = issueIdOf(check.checkKey);
    if (tier === "P1" || !tierOf.has(issue)) tierOf.set(issue, tier);
    const confirmed = check.trustBucket ? check.trustBucket === "CONFIRMED" : check.confidence === "HIGH";
    if (check.status === "FAIL" && confirmed && severityFor(check) === "CRITICAL") critical = true;
  }
  const fixFirst = [...tierOf.values()].filter((tier) => tier === "P1").length;
  const fixNext = tierOf.size - fixFirst;
  const cap = Math.min(
    critical ? CEILING.withCritical : fixFirst > 0 ? CEILING.withFixFirst : 100,
    Math.round(100 * CEILING.fixFirst ** fixFirst * CEILING.fixNext ** fixNext),
  );
  const open = [fixFirst > 0 && `${fixFirst} to fix first`, fixNext > 0 && `${fixNext} to fix next`].filter(Boolean).join(" and ");
  return { cap, reason: critical ? `${open}, one of them critical` : open, fixFirst, fixNext };
}

/**
 * Score v4: an average of every check, held down by what is still open.
 *
 * The average: severity, evidence and confidence are symmetric for every outcome; correlated
 * controls share weight; categories are capped to a fixed contribution; unknown collector states
 * lower completeness instead of improving product health. The ceiling: see `ceilingFor`.
 */
export function computeScoreBreakdown(checks: PulseScanCheckInput[]): ScoreBreakdown {
  const eligible = checks.filter((check) =>
    check.scoreEligible !== false
    && check.category !== "Standards Verification"
    && !NON_TECHNICAL_KEYS.has(check.checkKey)
    && SEVERITY_WEIGHT[severityFor(check)] > 0,
  );
  const groupCounts = new Map<string, number>();
  for (const check of eligible) {
    const controlId = check.controlId ?? check.checkKey;
    groupCounts.set(controlId, (groupCounts.get(controlId) ?? 0) + 1);
  }

  const byCategoryAcc = new Map<string, ScoreCategoryBreakdown>();
  let observedPossible = 0;
  let observedEarned = 0;
  let unknownWeight = 0;
  let excludedCount = checks.length - eligible.length;

  for (const check of checks) {
    if (check.scoreEligible !== false || !check.completenessEligible || !UNKNOWN_STATUSES.has(check.status)) continue;
    unknownWeight += SEVERITY_WEIGHT[severityFor(check)]
      * EVIDENCE_WEIGHT[evidenceFor(check)]
      * CONFIDENCE_WEIGHT[confidenceFor(check)];
  }

  for (const check of eligible) {
    const categoryWeight = WEIGHTED_CATEGORIES.has(check.category) ? 2 : 1;
    let entry = byCategoryAcc.get(check.category);
    if (!entry) {
      entry = {
        category: check.category,
        weight: categoryWeight,
        pass: 0,
        warn: 0,
        fail: 0,
        skipped: 0,
        unknown: 0,
        earned: 0,
        possible: 0,
      };
      byCategoryAcc.set(check.category, entry);
    }

    if (EXCLUDED_STATUSES.has(check.status)) {
      entry.skipped++;
      excludedCount++;
      continue;
    }

    const independence = 1 / (groupCounts.get(check.controlId ?? check.checkKey) ?? 1);
    const controlWeight = SEVERITY_WEIGHT[severityFor(check)]
      * EVIDENCE_WEIGHT[evidenceFor(check)]
      * CONFIDENCE_WEIGHT[confidenceFor(check)]
      * independence;
    const value = outcomeValue(check);

    if (value === null || UNKNOWN_STATUSES.has(check.status)) {
      entry.unknown++;
      unknownWeight += controlWeight;
      continue;
    }

    entry.possible += controlWeight;
    entry.earned += controlWeight * value;
    observedPossible += controlWeight;
    observedEarned += controlWeight * value;
    if (check.status === "PASS") entry.pass++;
    else if (check.status === "WARN") entry.warn++;
    else entry.fail++;
  }

  // One category cannot dilute another merely by registering more controls.
  // Each applicable category contributes only its published fixed category weight.
  const scoredCategories = [...byCategoryAcc.values()].filter((entry) => entry.possible > 0);
  const categoryPossible = scoredCategories.reduce((sum, entry) => sum + entry.weight, 0);
  const categoryEarned = scoredCategories.reduce(
    (sum, entry) => sum + (entry.earned / entry.possible) * entry.weight,
    0,
  );
  const rawScore = categoryPossible === 0 ? 0 : Math.round((categoryEarned / categoryPossible) * 100);
  // Nothing about the subject was read: a site Pulse could not open, or a repository it
  // could not read (no access, missing, or GitHub's rate limit). Any score from the few
  // metadata checks that still ran would be a confident number about nothing — a
  // rate-limited repo scored 82 before this. Same cap, same reason, for both.
  const targetContentBlocked = checks.some(
    (check) => (check.checkKey === "target_content_accessible" || check.checkKey === "repo_accessible")
      && (check.status === "FAIL" || check.status === "INCONCLUSIVE"),
  );

  const ceiling = ceilingFor(eligible);
  const held = Math.min(rawScore, ceiling.cap);

  const knownAndUnknown = observedPossible + unknownWeight;
  const completeness = knownAndUnknown === 0 ? 0 : rounded((observedPossible / knownAndUnknown) * 100);
  const lowerBound = knownAndUnknown === 0 ? 0 : Math.round((observedEarned / knownAndUnknown) * 100);
  const upperBound = knownAndUnknown === 0 ? 0 : Math.round(((observedEarned + unknownWeight) / knownAndUnknown) * 100);

  return {
    rawScore,
    finalScore: targetContentBlocked ? 0 : held,
    totalWeight: observedPossible,
    earnedWeight: observedEarned,
    byCategory: [...byCategoryAcc.values()].sort((a, b) => b.possible - a.possible),
    capsApplied: targetContentBlocked ? [{ cap: 0, reason: checks.some((c) => c.checkKey === "repo_accessible" && c.status === "FAIL") ? "The repository could not be read" : "Target content was not inspectable" }]
      : ceiling.cap < rawScore ? [{ cap: ceiling.cap, reason: ceiling.reason }] : [],
    openIssues: { fixFirst: ceiling.fixFirst, fixNext: ceiling.fixNext },
    scoreVersion: SCORE_VERSION,
    policyVersion: POLICY_VERSION,
    completeness,
    lowerBound: targetContentBlocked ? 0 : Math.min(lowerBound, held),
    upperBound: targetContentBlocked ? 0 : Math.min(ceiling.cap, Math.max(upperBound, rawScore)),
    unknownWeight,
    excludedCount,
  };
}
