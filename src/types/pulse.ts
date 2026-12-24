import type { ScanEvidence, ScanPages } from "@/types/pulse-evidence";
import type { CodeHealthReport } from "@/types/code-health";
import type { SpeedLab } from "@/types/pulse-speed";
import type { CookieInventory } from "@/types/pulse-privacy";
import type { Unread } from "@/lib/pulse-unread";
import type { CheckCategory } from "@/server/pulse-checks/categories";
import type { CheckGuidance } from "@/server/pulse-checks/guidance/types";
export type { CheckCategory };

export type PulseScanStatus = "RUNNING" | "COMPLETED" | "FAILED";
export type PulseScanInputType = "URL" | "GITHUB_REPO" | "FREE_TEXT";
export type PulseCheckStatus =
  | "PASS"
  | "WARN"
  | "FAIL"
  | "SKIPPED"
  | "NOT_APPLICABLE"
  | "INCONCLUSIVE"
  | "ERROR"
  | "NOT_TESTED"
  | "EVIDENCE_REQUIRED";
export type PulseControlSeverity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | "INFO";
export type PulseEvidenceStrength = "VERIFIED" | "STRONG" | "HEURISTIC" | "CLAIMED";
export type PulseUrgency = "CRITICAL" | "HIGH" | "MEDIUM";
export type PulseEffort = "S" | "M" | "L" | "XL";
export type PulseBusinessValue = "HIGH" | "MEDIUM" | "LOW";
export type PulseSeverity = "HIGH" | "MEDIUM" | "LOW";
export type TechStackPriority = "HIGH" | "MEDIUM" | "LOW";

export interface TechStackRecommendation {
  area: string;
  current: string | null;
  recommended: string;
  reason: string;
  priority: TechStackPriority;
}

export interface InfrastructureStack {
  frontend: string | null;
  backend: string | null;
  database: string | null;
  hosting: string | null;
  auth: string | null;
  payments: string | null;
  email: string | null;
  storage: string | null;
  caching: string | null;
  search: string | null;
  backgroundJobs: string | null;
  monitoring: string | null;
  analytics: string | null;
  cicd: string | null;
}

/** One layer of the recommended 2026 target architecture, with migration cost/risk. */
export interface TargetArchitectureLayer {
  layer: string;        // one of the InfrastructureStack keys (frontend, database, …)
  current: string | null;
  recommended: string;
  alternativeOptions: { name: string; pros: string[]; cons: string[]; approxCostPerMonthGbp: number }[];
  migration: { effort: PulseEffort; weeks: number; steps: string[]; blockers: string[] };
  risk: { level: "LOW" | "MEDIUM" | "HIGH"; concerns: string[]; mitigation: string };
  rationale: string;
  appliesAt: "MVP" | "GROWTH" | "SCALE";
}

export interface ArchitecturePhase {
  phase: number;
  duration: string;
  layers: string[];
  outcome: string;
}

export interface PulseTechStackAnalysis {
  assessment: string;
  detectedStack: InfrastructureStack;
  recommendations: TechStackRecommendation[];
  missingForProduction: string[];
  // Phase 2 (optional, additive): full target architecture + phased migration path.
  targetArchitecture?: TargetArchitectureLayer[];
  architecturePhases?: ArchitecturePhase[];
}

export interface PulseScanCheckRecord {
  id: string;
  scanId: string;
  category: string;
  checkKey: string;
  label: string;
  status: PulseCheckStatus;
  detail: string | null;
  evidence: string | null;
  sortOrder: number;
  createdAt: string;
  confidence: CheckConfidence | null;
  confidenceReason: string | null;
  trustBucket: TrustBucket | null;
  severity: PulseControlSeverity | null;
  evidenceStrength: PulseEvidenceStrength | null;
  scoreEligible: boolean;
  completenessEligible: boolean;
  controlId: string | null;
  detectorStatus: PulseCheckStatus | null;
  detectorDetail: string | null;
  /** The problem, why it matters and how to fix it. Attached by the server to failing and
   *  warning checks (`withGuidance`), never stored. Absent on an old demo record. */
  guidance?: CheckGuidance | null;
}

export interface PulseStrength {
  title: string;
  detail: string;
}

export interface PulseCriticalGap {
  category: string;
  gap: string;
  impact: string;
  urgency: PulseUrgency;
}

export interface PulseBuildOpportunity {
  title: string;
  description: string;
  estimatedEffort: PulseEffort;
  businessValue: PulseBusinessValue;
  category: string;
}

export interface PulseScalingPhase {
  phase: number;
  title: string;
  duration: string;
  goals: string[];
}

export interface PulseTechDebt {
  area: string;
  description: string;
  severity: PulseSeverity;
}

export type ProductionReadinessStatus = "DONE" | "MISSING" | "PARTIAL";

export interface ProductionReadinessItem {
  category: string;
  item: string;
  status: ProductionReadinessStatus;
  notes: string;
}

// Pre-production blockers — things the client cannot go live without
export interface ProductionBlocker {
  category: string;
  blocker: string;      // what's missing / broken
  why: string;          // business/legal/operational risk if not fixed
  recommendedService?: string;  // specific named service Gitwork recommends, e.g. "Resend", "Mailgun", "Sentry"
  urgency: "CRITICAL" | "HIGH";
}

export interface PulseProjectClassification {
  type: string;           // e.g. "E-commerce", "SaaS", "Marketplace", "Service Business"
  subtype: string | null; // e.g. "B2B SaaS", "Caravan / RV aftermarket", "Booking platform"
  confidence: "HIGH" | "MEDIUM" | "LOW";
  signals: string[];          // scan signals that led to this classification
  verticalInsights: string[]; // 3–5 vertical-specific recommendations for this project type
}

export interface PulseAnalysisOutput {
  projectClassification: PulseProjectClassification;
  executiveSummary: string;
  healthNarrative: string;
  strengths: PulseStrength[];
  criticalGaps: PulseCriticalGap[];
  buildOpportunities: PulseBuildOpportunity[];
  scalingRoadmap: PulseScalingPhase[];
  techDebt: PulseTechDebt[];
  proposalHook: string;
  productionBlockers: ProductionBlocker[];
  productionReadinessChecklist: ProductionReadinessItem[];
  techStackAnalysis: PulseTechStackAnalysis;
  aiMaturityScore?: number; // 0–4: Prototype / Functional / Production / Robust / Mature
  competitorSuggestions?: { url: string; name: string | null; reason: string }[]; // AI-suggested benchmarks (Wave D3)
  engagementEstimate?: EngagementEstimate | null; // F3 — effort/cost/timeline to production
  intakeAssessment?: IntakeAssessment | null; // F2 — stage / market / regulatory / feasibility
}

// F2 — idea/prototype intake assessment
export interface IntakeRegulatoryFlag {
  area: string;
  note: string;
  severity: "HIGH" | "MEDIUM" | "LOW";
}
export interface IntakeAssessment {
  stage: "IDEA" | "PROTOTYPE" | "MVP" | "PRODUCTION";
  marketSignal: string;
  feasibility: string;
  riskiestAssumption: string;
  regulatoryFlags: IntakeRegulatoryFlag[];
}

// F3 — indicative effort/cost/timeline to take the product to production (seeds a proposal)
export interface EngagementPhase {
  name: string;
  weeks: number;
  outcome: string;
}
export interface EngagementEstimate {
  summary: string;
  weeksLow: number;
  weeksHigh: number;
  priceLow: number;   // indicative GBP
  priceHigh: number;
  confidence: "LOW" | "MEDIUM" | "HIGH";
  phases: EngagementPhase[];
}

export const AI_MATURITY_LABELS: readonly string[] = ["Prototype", "Functional", "Production", "Robust", "Mature"];

/** A pricing/timeline tier for a given team size — deterministic, GBP, rate-card-grounded. */
export interface PricingBand {
  devs: number;          // 1 | 2 | 3
  weeksLow: number;      // calendar weeks for this team size
  weeksHigh: number;
  priceLowGbp: number;
  priceHighGbp: number;
  blendedDayRateGbp: number;
  rationale: string;     // e.g. "2 devs · ~6 wks · coordination overhead applied"
}

/** Workspace-level Pulse pricing config (stored on Workspace.pulsePricingConfig). */
export interface PulsePricingConfig {
  fxFromUsd: number;            // USD→GBP multiplier for rate-card conversion (e.g. 0.79)
  dayRateOverrideGbp?: number;  // if set, used instead of the rate-card blend
  seniority?: "mid" | "senior"; // which band of the rate card to blend
}

/** One requirement that a selected jurisdiction expects but the scan didn't satisfy. */
export interface ComplianceGapItem {
  checkKey: string;
  label: string;
  detail: string;
}

/** Per-jurisdiction compliance breakdown — deterministic, computed from the checks.
 *  `jurisdiction` is a JurisdictionCode (kept as string here to avoid coupling the
 *  shared types file to the server-side taxonomy module). */
export interface JurisdictionScorecardEntry {
  jurisdiction: string;
  label: string;
  primaryLaw: string;
  requiredChecks: number;
  passing: number;
  failing: number;
  missing: ComplianceGapItem[];
  compliancePct: number;
}

/** "Why this score" breakdown — mirrors calculateHealthScore so the explanation
 *  can never drift from the headline number. */
export interface ScoreCategoryBreakdown {
  category: string;
  weight: number;
  pass: number;
  warn: number;
  fail: number;
  skipped: number;
  unknown: number;
  earned: number;
  possible: number;
}
export interface ScoreCap {
  cap: number;
  reason: string;
}
export interface ScoreBreakdown {
  rawScore: number;
  finalScore: number;
  totalWeight: number;
  earnedWeight: number;
  byCategory: ScoreCategoryBreakdown[];
  /** What held the score below its average. A cap of 0 means the target could not be read. */
  capsApplied: ScoreCap[];
  /** The open issues that count against the score. Absent on scans before v4. */
  openIssues?: { fixFirst: number; fixNext: number };
  /** v4 holds the average down by what is still open, so it can't be compared with v3. */
  scoreVersion: "pulse-score-v3" | "pulse-score-v4";
  policyVersion: "pulse-policy-v3";
  completeness: number;
  lowerBound: number;
  upperBound: number;
  unknownWeight: number;
  excludedCount: number;
  /**
   * Which collectors ran, failed, or could not run — the EXPLANATION of
   * `completeness`, which is otherwise a percentage with no account of itself.
   * Optional: scans recorded before this existed have none, and a missing value
   * must read as "not recorded", never as "everything ran".
   */
  collectors?: {
    completed: number;
    failed: number;
    notApplicable: number;
    failedNames: string[];
    unavailable: { name: string; reason: string }[];
    /** Why each failed collector failed. Optional: older scans did not record it. */
    failedDetails?: { name: string; detail: string }[];
    /**
     * Which collectors completed. Optional: older scans recorded only a count, so a
     * policy's required collector could be "not recorded" and read as present.
     */
    completedNames?: string[];
  };
  /**
   * What the relevance gate kept and left out (check-relevance.ts). Checks that are not
   * about this artefact, this platform or a feature the product has are never stored; this
   * is the one record that they existed. Optional: scans before the gate have none.
   */
  relevance?: {
    /** What the scan turned out to be looking at — website, api, store or repo. */
    target?: "website" | "api" | "store" | "repo" | "none";
    shown: number;
    hidden: number;
    byReason: Partial<Record<"not_this_artefact" | "not_this_platform" | "feature_absent" | "needs_evidence" | "not_applicable" | "withheld" | "sign_in_page", number>>;
    byFeature: Partial<Record<string, number>>;
  };
  /**
   * The release decision — READY / CONDITIONAL / BLOCKED / INCONCLUSIVE — under a
   * named, versioned policy. Optional: scans predating the gate have none, and a
   * missing value must read as "no decision was taken", never as READY.
   */
  gate?: GateEvaluationRecord;
}

export type ReleaseDecisionState = "READY" | "CONDITIONAL" | "BLOCKED" | "INCONCLUSIVE";

export interface GateReasonRecord {
  code: string;
  summary: string;
  checkKeys: string[];
}

export interface GateEvaluationRecord {
  decision: ReleaseDecisionState;
  policy: { id: string; version: string; label: string };
  blocking: GateReasonRecord[];
  conditional: GateReasonRecord[];
  unverified: GateReasonRecord[];
  metrics: { health: number; coverage: number };
}

export interface PulseScanRecord {
  id: string;
  workspaceId: string;
  clientId: string | null;
  clientName: string | null;
  /** For opening the client's own Dispatch chat from the scan page. */
  clientSlug?: string | null;
  projectName: string;
  inputType: PulseScanInputType;
  inputUrl: string | null;
  inputGithubRepo: string | null;
  inputDescription: string | null;
  platform: string | null;
  status: PulseScanStatus;
  scanVersion: string;
  startedAt: string;
  completedAt: string | null;
  checksCompletedAt: string | null;
  /** Null while it runs, for a description, and when Pulse could not open the target (`unread`). */
  healthScore: number | null;
  previousHealthScore: number | null;
  /** Set when Pulse could not open the target, so there is no score. src/lib/pulse-unread.ts. */
  unread?: Unread | null;
  /** The scan before this one was scored by older rules, so the two scores aren't compared. */
  scoringChanged?: boolean;
  techStack: string[] | null;
  llmAnalysis: PulseAnalysisOutput | null;
  discoveryKit: DiscoveryKit | null;
  codeInsights: CodeAgentInsights | null;
  /** Full-checkout code measure, repo scans only. Null for URL scans and older scans. */
  codeHealth: CodeHealthReport | null;
  deployInsights: DeployAgentInsights | null;
  browserInsights: BrowserAgentInsights | null;
  /** Pulse's own speed measurement. Null on a repo scan, an older scan, or when it could not run. */
  speedLab?: SpeedLab | null;
  /** What the site stores on a visitor's device: names and lifetimes, never values. */
  cookies?: CookieInventory | null;
  /** Where on the page each problem is. Null on a repo scan and on scans from before §476. */
  evidence?: ScanEvidence | null;
  /** Every page the crawl read. Null in the same cases. */
  pages?: ScanPages | null;
  visualInsights: VisualAgentInsights | null;
  aiError: string | null;
  competitorUrls: string[] | null;
  competitorData: CompetitorData | null;
  /** Jurisdiction codes the user declared this product serves (null = legacy/auto-only). */
  targetMarkets: string[] | null;
  /** Jurisdiction codes auto-detected during the scan (audit + legacy fallback). */
  detectedMarkets: string[] | null;
  /** Deterministic per-market required/missing compliance breakdown. */
  complianceScorecard: JurisdictionScorecardEntry[] | null;
  /** "Why this score" — per-category contribution + any hard caps applied. */
  scoreBreakdown: ScoreBreakdown | null;
  /** Deterministic dev-tier pricing/timeline bands (1/2/3 devs), GBP. */
  pricingBands: PricingBand[] | null;
  shareToken: string | null;
  isShared: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  generatedProposalId: string | null;
  /** Optional Study launched to validate this scan's assumptions (Study is a Pulse tool). */
  linkedStudyId: string | null;
  /** Optional Starter (Prompt→Production building block) adopted from this scan. */
  linkedStarterId: string | null;
  checks: PulseScanCheckRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface PulseScanListItem {
  id: string;
  workspaceId: string;
  clientId: string | null;
  clientName: string | null;
  projectName: string;
  inputType: PulseScanInputType;
  inputUrl: string | null;
  inputGithubRepo: string | null;
  status: PulseScanStatus;
  healthScore: number | null;
  /** Set when Pulse could not open the target, so there is no score. */
  unread?: Unread | null;
  /** The rules the score was worked out by. Scores from different rules aren't compared. */
  scoreVersion?: string | null;
  generatedProposalId: string | null;
  /** Whether the tokenised public report (and therefore the score badge) is live. */
  isShared: boolean;
  /**
   * Only populated while `isShared` — an unshared scan's token is never handed
   * out, and unsharing clears it in the database anyway. Once shared this is no
   * more secret than the /report/[token] link it belongs to.
   */
  shareToken: string | null;
  createdAt: string;
  updatedAt: string;
}

// ── Portfolio (dashboard, client-grouped) ─────────────────────────────────────
// One row per client (or per standalone target for unassigned scans). Aggregated
// server-side in a single pass so the dashboard scales to 100s of clients without
// an N+1 of per-target history fetches.
export interface PulsePortfolioEntry {
  key: string;                 // stable group key (client:<id> | target:<url|repo|name>)
  clientId: string | null;
  label: string;               // client name, or the project name for standalone scans
  scanCount: number;
  latestScanId: string | null;
  latestScore: number | null;  // most-recent scan's health (null while running / never completed)
  latestUnread?: Unread | null; // the latest scan could not open its target
  latestStatus: PulseScanStatus | null;
  lastScannedAt: string | null;
  delta: number | null;        // latest completed score − previous completed score (same group)
  scoringChanged?: boolean;    // no delta, because the two were scored by different rules
  sparkline: number[];         // up to 8 most-recent completed scores, chronological
  worstScore: number | null;   // lowest current score across the group's targets (attention signal)
  monitor: { active: boolean; alerting: boolean } | null; // null when no monitor watches any target
  running: boolean;            // a scan in this group is currently RUNNING
}

// ── Industry benchmarks (Wave E3) ─────────────────────────────────────────────
export interface IndustryBenchmark {
  projectType: string;   // the segment this scan was benchmarked within
  peerCount: number;     // other completed scans in that segment
  yourScore: number;     // this scan's health score
  percentile: number;    // 0–100: % of peers this scan scores at or above
  median: number;        // median peer health score
  best: number;          // best peer health score
  // True when the platform segment was too small and we widened to the whole
  // corpus. The reader must be told: different project types have different
  // achievable ceilings, so a cross-type ranking is indicative, not a fact.
  widened?: boolean;
  // One sentence naming the corpus. Travels WITH the figure rather than beside
  // it, because a percentile gets screenshotted and outlives its context.
  caveat?: string;
}

export type CheckConfidence = "HIGH" | "MEDIUM" | "LOW";
export type TrustBucket = "CONFIRMED" | "LIKELY" | "VERIFIED_WORKING" | "INCONCLUSIVE";

export interface ScanDiffItem {
  checkKey: string;
  label: string;
  category: string;
  status: PulseCheckStatus;
  prevStatus?: PulseCheckStatus;
}

/**
 * A finding this scan can no longer speak to. `status` is nullable here and
 * nowhere else, because the commonest case is a control that produced no row at
 * all — and a made-up status would be exactly the fiction this bucket exists to
 * prevent. Shapes match `pulse-checks/scan-diff.ts`, which computes them.
 */
export interface UnverifiedDiffItem {
  checkKey: string;
  label: string;
  category: string;
  status: PulseCheckStatus | null;
  prevStatus: PulseCheckStatus;
  reason: "CHECK_ABSENT" | "PROBE_INCONCLUSIVE" | "CHECK_DISABLED" | "NOT_APPLICABLE_NOW" | "PASS_NOT_PROVEN";
  detail: string;
}

export interface PulseScanDiff {
  previousScanId: string;
  previousCompletedAt: string | null;
  previousScore: number | null;
  currentScore: number | null;
  currentCompletedAt: string | null;
  /** One plain sentence: what got fixed, what is new, what got worse. */
  summary: string;
  /** Current less previous. Null when either has no score, or the rules changed between them. */
  scoreChange: number | null;
  scoringChanged?: boolean;
  fixed: ScanDiffItem[];     // was an issue, now passing WITH PROOF
  regressed: ScanDiffItem[]; // was PASS, now FAIL/WARN
  newIssues: ScanDiffItem[]; // FAIL/WARN checkKey not present last time
  /**
   * Was an issue, and this scan cannot say whether it still is — the control
   * did not run, was switched off, stopped applying, or passed on evidence too
   * weak to count. NOT a fix. Left out of a diff, these findings simply vanish,
   * which is how "we stopped looking" reads as "we sorted it".
   */
  unverified: UnverifiedDiffItem[];
}

export interface PulseScanCheckInput {
  // Typed to the canonical union so a typo'd / unregistered category is a compile
  // error. The single source of truth is src/server/pulse-checks/categories.ts.
  category: CheckCategory;
  checkKey: string;
  label: string;
  status: PulseCheckStatus;
  detail?: string;
  evidence?: string;
  sortOrder?: number;
  // Trust layer — how sure we are this check is true, and which bucket it falls in.
  confidence?: CheckConfidence;
  confidenceReason?: string;
  trustBucket?: TrustBucket;
  severity?: PulseControlSeverity;
  evidenceStrength?: PulseEvidenceStrength;
  /** False for diagnostics, manual evidence and product-growth observations. */
  scoreEligible?: boolean;
  /** Diagnostic unknowns can reduce scan completeness without changing health. */
  completenessEligible?: boolean;
  /** Shared by controls backed by the same underlying signal. */
  controlId?: string;
  /**
   * What the detector concluded before workspace policy was applied. Set only when
   * policy changed the verdict, so `null`/absent means `status` is the detector's
   * own. Never write this from a check module — `applyCheckPolicy` owns it.
   */
  detectorStatus?: PulseCheckStatus;
  detectorDetail?: string;
}

// ── Agent intelligence outputs ────────────────────────────────────────────────

export interface CodeAgentInsights {
  vulnerabilities: { severity: string; packageName: string; description: string }[];
  branchProtected: boolean;
  requiresReviews: boolean;
  prReviewRate: number | null;    // 0–1, % of merged PRs that had at least 1 review
  commitVelocity: number | null;  // commits per week (last 30 days)
  uniqueContributors: number | null;
  homepageUrl: string | null;
  exposedSecrets?: { file: string; type: string }[]; // Wave B — secrets found in committed source
}

export interface DeployAgentInsights {
  platform: "vercel" | "netlify" | "railway" | "other" | null;
  recentDeployments: number | null;
  failedDeployments: number | null;
  avgBuildMs: number | null;
  buildWarnings: string[];
  recentErrorPatterns: string[];
}

export interface BrowserAgentInsights {
  performanceScore: number | null;  // 0–100
  accessibilityScore: number | null;
  seoScore: number | null;
  bestPracticesScore: number | null;
  lcp: number | null;   // ms
  cls: number | null;
  fcp: number | null;   // ms
  tbt: number | null;   // ms
  cruxCategory: string | null;
}

// Wave D1 — Visual Quality (vision-AI scan of the above-the-fold screenshot)
export interface VisualAgentInsights {
  visualQualityScore: number | null;  // 0–100 overall design polish
  valuePropClarity: number | null;    // 0–100
  ctaProminence: number | null;       // 0–100
  trustSignals: number | null;        // 0–100
  mobileFriendly: boolean | null;
  visualNarrative: string | null;     // 1–2 sentence biggest win + biggest gap
  a11yViolations?: number | null;     // F4 — total axe-core violations
  a11ySerious?: number | null;        // F4 — serious + critical violations
}

// ── Competitor benchmarking ───────────────────────────────────────────────────

export interface CompetitorScanSummary {
  url: string;
  /** Null when Pulse could not open the site. Older scans stored 0: read it with `rivalScore`. */
  healthScore: number | null;
  checksPass: number;
  checksWarn: number;
  checksFail: number;
  techStack: string[];
}

export interface CompetitorComparison {
  summary: string;
  advantages: string[];    // where user's project leads
  gaps: string[];          // where competitors lead
  recommendation: string;
}

export interface CompetitorData {
  scans: CompetitorScanSummary[];
  comparison: CompetitorComparison | null;
}

// ── Discovery call kit ────────────────────────────────────────────────────────

export interface DiscoveryQuestion {
  question: string;
  context: string;    // why this question, based on scan findings
  followUp: string;
}

export interface DiscoveryObjection {
  objection: string;
  response: string;
}

export interface DiscoveryKit {
  openingStatement: string;
  wowFinding: { finding: string; impact: string };
  questions: DiscoveryQuestion[];
  anticipatedObjections: DiscoveryObjection[];
  pricingAnchor: { low: number; high: number; rationale: string };
  talkingPoints: string[];
}

// ── Pulse Review: the AI code review of a repository scan ─────────────────────
// Stored on `agentData.review`. Never a check: it does not touch the score or the
// release gate. Anything that shows it must say it was written by AI.

export type PulseReviewSeverity = "CRITICAL" | "HIGH" | "MEDIUM";

export type PulseReviewArea =
  | "auth"
  | "payments"
  | "webhooks"
  | "database"
  | "uploads"
  | "admin"
  | "ai"
  | "api"
  | "data"
  | "config"
  | "client";

export interface PulseReviewFinding {
  /** Stable for the same file, title and quote, so a decision can follow it. */
  id: string;
  severity: PulseReviewSeverity;
  /** The problem as a headline. */
  title: string;
  area: PulseReviewArea;
  file: string;
  /** Where the quote really is in the file, worked out from the quote, not from the model. */
  line: number;
  endLine: number;
  /** The code itself, copied from the file with any secret removed. */
  quote: string;
  /** Who does what, and what they get. */
  scenario: string;
  why: string;
  fix: string;
  /** CONFIRMED: the second read traced it end to end. LIKELY: one named thing was not visible. */
  confidence: "CONFIRMED" | "LIKELY";
  /** What the second read found, in a sentence. */
  verification: string;
  /** Other places with the same mistake, as `path` or `path:line`. */
  alsoIn: string[];
}

export interface PulseReviewRuledOut {
  title: string;
  file: string;
  line: number | null;
  reason: string;
}

export interface PulseReviewCoverage {
  /** Source files in the repository, leaving out tests, examples and generated code. */
  sourceFiles: number;
  /** Files read from the first line to the last. */
  filesRead: number;
  /** Long files where only the parts around the risky code were read. */
  filesPartlyRead: number;
  readFiles: string[];
  partlyReadFiles: string[];
  /** Why the rest were not read, with a few names for each reason. */
  notRead: Array<{ reason: string; count: number; examples: string[] }>;
  areas: Array<{ area: PulseReviewArea; files: number }>;
}

export interface PulseReviewProgress {
  step: "downloading" | "choosing" | "reading" | "checking";
  done: number;
  total: number;
}

export interface PulseReviewUsage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  /** At list prices, like every AI cost Foundry shows. */
  costUsd: number;
}

export interface PulseReview {
  status: "RUNNING" | "COMPLETED" | "FAILED";
  runId: string;
  startedAt: string;
  /** Touched at every step; a run that stops touching it has died. */
  updatedAt: string;
  completedAt: string | null;
  progress: PulseReviewProgress | null;
  error: string | null;
  repo: string;
  commit: string | null;
  /** GitHub's own answer; null when it would not say. A guest never sees a private one. */
  privateRepo: boolean | null;
  provider: string | null;
  model: string | null;
  findings: PulseReviewFinding[];
  ruledOut: PulseReviewRuledOut[];
  /** Possible problems the second read could not be run on. Counted, never shown as findings. */
  uncheckedCount: number;
  coverage: PulseReviewCoverage | null;
  usage: PulseReviewUsage | null;
  /** Plain sentences on what cut the review short, if anything did. */
  notes: string[];
  /** The last finished review, kept while a new one runs and put back if that one fails. */
  previous?: PulseReview | null;
}

export interface PulseReviewResponse {
  review: PulseReview | null;
  /** Why there is nothing to show or run, when that is not simply "nobody has run it". */
  note: string | null;
}
