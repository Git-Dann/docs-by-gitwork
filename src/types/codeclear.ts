export type PipelineStatus =
  | "SOURCED"
  | "INVITED"
  | "ASSESSMENT_IN_PROGRESS"
  | "CODECLEAR_COMPLETE"
  | "PLACED"
  | "RECHECK_DUE";

export type CodeClearTier = "TIER_1" | "TIER_2" | "TIER_3";

export type CandidateOrigin = "INTERNAL" | "EXTERNAL";

/** Organisational grouping on the Developers list. BENCH is the commercial
 * roster (default — counts in costings). PRO_BONO is for devs working with
 * Gitwork off-billing — they're rendered in a separate section and skipped
 * by cost rollups, but every other connection (placements, validations,
 * profile) stays the same. Extensible — add new values as needed. */
export type CandidateDevGroup = "BENCH" | "PRO_BONO";

export const DEV_GROUP_LABELS: Record<CandidateDevGroup, string> = {
  BENCH: "Bench",
  // The DB enum keeps PRO_BONO for stability — only the display label
  // changes. "Off Bench" reads cleaner than "Pro bono" (no legal vibe)
  // and mirrors the "Bench" group naturally.
  PRO_BONO: "Off Bench",
};

export type CandidateAvailability = "AVAILABLE" | "ENGAGED" | "UNAVAILABLE";

export type CodeClearCheckStatus = "PASS" | "WARN" | "FAIL" | "SKIPPED";

export type IdentityConfidence = "HIGH" | "MEDIUM" | "LOW" | "PENDING";

export type GitHubAnalysisStatus = "RUNNING" | "COMPLETED" | "FAILED";

export type GitHubAnalysisTriggerSource = "MANUAL" | "PLACEMENT";

export type GitHubAnalysisScope = "PROFILE" | "REPO";

export type CandidateSignalSource =
  | "GITHUB"
  | "LINKEDIN"
  | "CV"
  | "PORTFOLIO"
  | "INTERVIEW"
  | "REFERENCE"
  | "ASSESSMENT";

export type CandidateAnalysisState =
  | "NEVER_RUN"
  | "RUNNING"
  | "DRAFT_UPDATED"
  | "COMPLETE"
  | "FAILED";

export type CandidateSortField =
  | "createdAt"
  | "updatedAt"
  | "name"
  | "status"
  | "recheckDueAt"
  | "overallScore";

export type CandidateSortDirection = "asc" | "desc";

export type RecheckFilter = "ANY" | "SOON" | "OVERDUE";

export interface CodeClearCandidateRecord {
  id: string;
  workspaceId: string;
  rateCardPersonId: string | null;
  name: string;
  githubHandle: string;
  email: string | null;
  primaryStack: string;
  techStacks: string[];
  signalSources: CandidateSignalSource[];
  location: string | null;
  bio: string | null;
  /** Short wiki tagline (≤25 chars) shown on the client wiki team-avatar hover. */
  wikiBio: string | null;
  status: PipelineStatus;
  /** Derived tier snapshot — recomputed when score changes. */
  tier: CodeClearTier;
  /** Admin override. When set, UI shows this instead of `tier`. */
  tierManualOverride: CodeClearTier | null;
  /** Tier to show in the UI: override ?? derived. */
  effectiveTier: CodeClearTier;
  origin: CandidateOrigin;
  /** Organisational grouping — defaults to BENCH. Free to ignore on UI surfaces
   * that don't care about cost/visibility filtering. */
  devGroup: CandidateDevGroup;
  published: boolean;
  avatarUrl: string | null;
  linkedinUrl: string | null;
  cvUrl: string | null;
  portfolioUrl: string | null;
  yearsExperience: number | null;
  hourlyRate: number | null;
  currency: string | null;
  /** Monthly rate sourced from the linked rate-card row (Gitwork's
   * commercial pricing). Null when no rate-card link, the row is
   * archived, or the viewer lacks `code.viewRates`. Source of truth
   * lives on `RateCardPerson` — edit there to update everywhere. */
  monthlyRate: number | null;
  monthlyRateCurrency: string | null;
  timezone: string | null;
  availability: CandidateAvailability | null;
  recheckDueAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CodeClearCheckRecord {
  id: string;
  candidateId: string;
  runId: string | null;
  category: string;
  checkKey: string;
  label: string;
  status: CodeClearCheckStatus;
  detail: string | null;
  evidence: string | null;
  weight: number;
  sortOrder: number;
  createdAt: string;
}

export interface TechStackRecord {
  id: string;
  name: string;
  category: string | null;
  color: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CodeClearScoreRecord {
  id: string;
  candidateId: string;
  technicalDepth: number;
  codeQuality: number;
  aiFluency: number;
  deliveryReadiness: number;
  identityConfidence: IdentityConfidence;
  overallScore: number;
  taskScore: number | null;
  taskTimeSeconds: number | null;
  taskAiReview: string | null;
  verifiedAt: string | null;
  validUntil: string | null;
  reminderSentAt: string | null;
  expiredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CodeClearScoreDraftRecord {
  id: string;
  candidateId: string;
  technicalDepth: number | null;
  codeQuality: number | null;
  aiFluency: number | null;
  deliveryReadiness: number | null;
  identityConfidence: IdentityConfidence | null;
  overallScore: number | null;
  taskScore: number | null;
  taskTimeSeconds: number | null;
  taskAiReview: string | null;
  sourceRunId: string | null;
  lastAppliedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GitHubLanguageUsage {
  language: string;
  bytes: number;
}

export interface GitHubProfileSnapshot {
  login: string;
  name: string | null;
  bio: string | null;
  avatarUrl: string | null;
  htmlUrl: string;
  company: string | null;
  location: string | null;
  followers: number;
  following: number;
  publicRepos: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * Why a repo's file tree could not be read. Recorded so the drawer can say "Couldn't read
 * this repository: …" with the real cause instead of reporting no tests / CI / docs.
 */
export type RepoUnreadableReason =
  | "NO_TOKEN"
  | "NO_ACCESS"
  | "RATE_LIMITED"
  | "NOT_FOUND"
  | "REQUEST_FAILED";

export interface GitHubRepoSnapshot {
  name: string;
  fullName: string;
  htmlUrl: string;
  description: string | null;
  language: string | null;
  stars: number;
  forks: number;
  size: number;
  /** Null when the commits could not be read (not zero commits). */
  recentCommitCount: number | null;
  recentActivity: boolean;
  /** False when the repo's file tree could not be read (private / no token / rate
   *  limited). The has* flags below are then UNASSESSED, not negative — they are all
   *  false simply because nothing was observed. Never render them as findings when
   *  this is false. */
  treeReadable: boolean;
  /** Why the tree could not be read. Null/absent when it was read (and on older runs). */
  treeUnreadableReason?: RepoUnreadableReason | null;
  /** Null when the tree was not read (unknown). Older runs stored false; treeReadable governs. */
  hasReadme: boolean | null;
  hasDocs: boolean | null;
  hasTests: boolean | null;
  hasCi: boolean | null;
  hasLint: boolean | null;
  hasManifest: boolean | null;
  topics: string[];
  languages: GitHubLanguageUsage[];
  /** False when the language breakdown could not be read (`languages` is then empty, not "none"). */
  languagesReadable?: boolean;
  pushedAt: string;
  updatedAt: string;
  healthScore: number;
  /** Measured from the repo's actual source (Pulse code health). Absent on older runs and
   *  for repos that were not measured; `unavailable` says why when it was tried and failed. */
  codeHealth?: RepoCodeHealth | null;
}

export interface RepoCodeHealth {
  score: number | null;
  band: "good" | "fair" | "poor" | null;
  loc: number;
  complexLocShare: number;
  commit: string | null;
  languages: string[];
  topDebt: { kind: string; severity: string; path: string; line: number; symbol: string }[];
  unavailable: string | null;
}

export interface GitHubAnalysisMetrics {
  publicRepoCount: number;
  selectedRepoCount: number;
  totalStars: number;
  averageStars: number;
  /** Null when no sampled repo's languages could be read. */
  languageCount: number | null;
  topLanguages: GitHubLanguageUsage[];
  recentRepoRatio: number;
  /** Coverage over the repos whose tree was READ. Null when none could be read — unknown,
   *  never 0%, because "we could not look" is not "it isn't there". */
  docsCoverage: number | null;
  testsCoverage: number | null;
  ciCoverage: number | null;
  lintCoverage: number | null;
  manifestCoverage: number | null;
  /** Sampled repos whose tree could not be read, and why (distinct reasons). */
  unreadableRepoCount?: number;
  unreadableReasons?: RepoUnreadableReason[];
  /** Null when no sampled repo's commits could be read. */
  averageRecentCommitCount: number | null;
  averageHealthScore: number;
  /** Repos whose source was measured, and their average code health (null when none). */
  codeHealthMeasured?: number;
  averageCodeHealth?: number | null;
}

export interface GitHubAnalysisRunRecord {
  id: string;
  candidateId: string;
  status: GitHubAnalysisStatus;
  triggerSource: GitHubAnalysisTriggerSource;
  scope: GitHubAnalysisScope;
  /** When scope=REPO, the placement this scan was scoped to. */
  placementId: string | null;
  /** Snapshot of the repo URL that was scanned (audit-safe even if the client
   *  later changes their platform.repoUrl). */
  scopedRepoUrl: string | null;
  /** Snapshot of the paths filter at scan time. Empty array = whole repo. */
  scopedRepoPaths: string[];
  scopedRepoBranch: string | null;
  analysisVersion: string;
  startedAt: string;
  completedAt: string | null;
  profileSnapshot: GitHubProfileSnapshot | null;
  repoSnapshot: GitHubRepoSnapshot[] | null;
  metrics: GitHubAnalysisMetrics | null;
  redFlags: string[] | null;
  recommendedTechnicalDepth: number | null;
  recommendedCodeQuality: number | null;
  recommendedDeliveryReadiness: number | null;
  llmSummary: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CodeClearPlacementRecord {
  id: string;
  candidateId: string;
  clientId: string | null;
  clientName: string;
  projectName: string;
  startDate: string;
  endDate: string | null;
  /** Daily allocation 1–100. 100 = full day. */
  allocationPercent: number;
  notes: string | null;
  /** When set, the platform (web/iOS/etc.) this dev is working on. The
   *  platform's repoUrl is what the scoped GitHub scan targets. */
  clientPlatformId: string | null;
  clientPlatformName: string | null;
  clientPlatformRepoUrl: string | null;
  /** Directory ownership inside the platform repo. Empty = whole repo. */
  repoPaths: string[];
  repoBranch: string | null;
  /** Last time a scoped scan completed for this placement. */
  lastScopedScanAt: string | null;
  lastScopedScanRunId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CodeClearNoteRecord {
  id: string;
  candidateId: string;
  body: string;
  createdBy: string;
  createdAt: string;
}

export interface CodeClearActivityRecord {
  id: string;
  candidateId: string;
  eventType: string;
  metadata: unknown;
  createdAt: string;
  candidate?: {
    name: string;
    githubHandle: string;
  };
}

export interface CodeClearCandidateCurrentClient {
  id: string | null;
  name: string;
  slug: string | null;
}

export interface CodeClearCandidateListItem extends CodeClearCandidateRecord {
  score: CodeClearScoreRecord | null;
  scoreDraft: CodeClearScoreDraftRecord | null;
  latestGitHubAnalysis: GitHubAnalysisRunRecord | null;
  analysisState: CandidateAnalysisState;
  // Every current Portal client the dev is open against (derived from
  // open-ended placements). Empty array = unassigned. Order: alpha by name.
  currentClients: CodeClearCandidateCurrentClient[];
  /** Their Foundry profile photo, else the developer card's own. */
  photoUrl?: string | null;
  /** They have a Foundry login here that isn't archived. */
  signedIn?: boolean;
}

export interface CodeClearCandidateDetail extends CodeClearCandidateRecord {
  score: CodeClearScoreRecord | null;
  scoreDraft: CodeClearScoreDraftRecord | null;
  latestGitHubAnalysis: GitHubAnalysisRunRecord | null;
  githubAnalysisRuns: GitHubAnalysisRunRecord[];
  placements: CodeClearPlacementRecord[];
  notes: CodeClearNoteRecord[];
  activityLog: CodeClearActivityRecord[];
  checks: CodeClearCheckRecord[];
  analysisState: CandidateAnalysisState;
  /** Every current Portal client (derived from open-ended placements). */
  currentClients: CodeClearCandidateCurrentClient[];
}

export interface CandidateListParams {
  q: string;
  page: number;
  pageSize: number;
  status?: PipelineStatus;
  tier?: CodeClearTier;
  identityConfidence?: IdentityConfidence;
  recheckDue?: RecheckFilter;
  sortBy: CandidateSortField;
  sortDir: CandidateSortDirection;
  stack: string;
  scoreMin?: number;
  scoreMax?: number;
  /** Only developers whose person has left (archived in Settings → Team). Default is
   *  the active roster, which excludes them. See src/server/codeclear-archived.ts. */
  archived?: boolean;
  /** Only developers with no GitHub handle or no main stack. */
  missing?: boolean;
  /** Only developers with a Foundry login here that isn't archived (Pipeline, §358). */
  signedIn?: boolean;
}

export interface CandidateListResponse {
  items: CodeClearCandidateListItem[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    sortBy: CandidateSortField;
    sortDir: CandidateSortDirection;
    /** Active developers with no GitHub handle or no main stack, whatever the filters. */
    missingDetails?: number;
  };
  facets: {
    stacks: string[];
  };
}

export interface CodeClearStatsResponse {
  total: number;
  byStatus: Array<{ status: PipelineStatus; count: number }>;
  avgThis: number | null;
  avgLast: number | null;
  passRateThis: number | null;
  recheckDue: number;
  recentActivity: CodeClearActivityRecord[];
}

export const PIPELINE_STATUSES: Array<{ value: PipelineStatus; label: string }> = [
  { value: "SOURCED", label: "Sourced" },
  { value: "INVITED", label: "Invited" },
  { value: "ASSESSMENT_IN_PROGRESS", label: "Assessment" },
  { value: "CODECLEAR_COMPLETE", label: "Verified" },
  { value: "PLACED", label: "Placed" },
  { value: "RECHECK_DUE", label: "Re-check Due" },
];

export const CODECLEAR_TIERS: Array<{ value: CodeClearTier; label: string }> = [
  { value: "TIER_1", label: "Tier 1" },
  { value: "TIER_2", label: "Tier 2" },
  { value: "TIER_3", label: "Tier 3" },
];

export const IDENTITY_CONFIDENCE_LEVELS: IdentityConfidence[] = [
  "HIGH",
  "MEDIUM",
  "LOW",
  "PENDING",
];

export const CANDIDATE_SIGNAL_SOURCES: Array<{ value: CandidateSignalSource; label: string }> = [
  { value: "GITHUB", label: "GitHub" },
  { value: "LINKEDIN", label: "LinkedIn" },
  { value: "CV", label: "CV" },
  { value: "PORTFOLIO", label: "Website" },
  { value: "INTERVIEW", label: "Interview" },
  { value: "REFERENCE", label: "Reference" },
  { value: "ASSESSMENT", label: "Assessment" },
];

export const TECH_STACK_OPTIONS = [
  "iOS",
  "SwiftUI",
  "Swift",
  "React",
  "Next.js",
  "TypeScript",
  "Node.js",
  "Python",
  "AI",
  "PostgreSQL",
  "MongoDB",
  "AWS",
  "GCP",
  "Azure",
  "DevOps",
  "Kubernetes",
  "Flutter",
  "Android",
  "Vue",
  "Angular",
  "PHP",
  "Java",
  ".NET",
  "Design systems",
  "Product delivery",
];

export function statusLabel(status: PipelineStatus | string) {
  return PIPELINE_STATUSES.find((entry) => entry.value === status)?.label ?? status;
}

export function tierLabel(tier: CodeClearTier | string) {
  return CODECLEAR_TIERS.find((entry) => entry.value === tier)?.label ?? tier;
}

export function deriveCandidateAnalysisState(
  latestGitHubAnalysis: Pick<GitHubAnalysisRunRecord, "id" | "status"> | null,
  scoreDraft: Pick<CodeClearScoreDraftRecord, "sourceRunId" | "updatedAt"> | null,
  score: Pick<CodeClearScoreRecord, "updatedAt"> | null,
): CandidateAnalysisState {
  if (!latestGitHubAnalysis) {
    return "NEVER_RUN";
  }

  if (latestGitHubAnalysis.status === "RUNNING") {
    return "RUNNING";
  }

  if (latestGitHubAnalysis.status === "FAILED") {
    return "FAILED";
  }

  if (scoreDraft?.sourceRunId === latestGitHubAnalysis.id) {
    const draftUpdatedAt = new Date(scoreDraft.updatedAt).getTime();
    const scoreUpdatedAt = score ? new Date(score.updatedAt).getTime() : 0;

    if (!score || draftUpdatedAt > scoreUpdatedAt) {
      return "DRAFT_UPDATED";
    }
  }

  return "COMPLETE";
}

export function analysisStateLabel(state: CandidateAnalysisState) {
  switch (state) {
    case "RUNNING":
      return "Running";
    case "DRAFT_UPDATED":
      return "Draft updated";
    case "COMPLETE":
      return "Complete";
    case "FAILED":
      return "Failed";
    default:
      return "Never run";
  }
}
