import type { CodeHealthReport } from "@/types/code-health";
import { fixFactsForAgentData, type FixFacts } from "@/lib/pulse-fix-kit/facts";
import type { SpeedLab } from "@/types/pulse-speed";
import type { CookieInventory } from "@/types/pulse-privacy";
import { assertSafeAiBaseUrl } from "@/server/outbound-url";
import { enrichCodeHealth } from "@/server/code-health/enrich";
import { NotFoundError, canSeeAllClients, type EffectiveUser, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { Prisma } from "@prisma/client";
import { resolveDocumentOwnerName, type DocumentOwnerIdentity } from "@/lib/document-owner";
import { prisma } from "@/lib/prisma";
import { withoutTracking } from "@/lib/pulse-clean-url";
import { assignedClientIds } from "@/server/tasks";
import { dispatchNotification } from "@/server/notifications";
import { ensureBaseRecords } from "@/server/bootstrap";
import { starterTemplateFor } from "@/server/documents-scope";
import {
  getDefaultSectionPayload,
  getDefaultCostsPayload,
  getDefaultTimelinePayload,
  getDefaultLinkPayload,
  getDefaultCtaPayload,
  getDefaultAssetPayload,
} from "@/server/proposals";
import { calculateHealthScore, SCAN_VERSION } from "@/server/pulse-scan";
import { ecosystemOf } from "@/server/pulse-checks/ecosystem";
import { guidanceFor } from "@/server/pulse-checks/guidance";
import { resolveTargetMarkets, isJurisdictionCode, type JurisdictionCode } from "@/server/pulse-checks/jurisdictions";
import { computeComplianceScorecard } from "@/server/pulse-checks/compliance-scorecard";
import { computeScoreBreakdown } from "@/server/pulse-checks/score-breakdown";
import { collectorCoverage, type CollectorExecution } from "@/server/pulse-checks/collector-health";
import { evaluateReleaseGate, resolveGatePolicy } from "@/server/pulse-checks/release-decision";
import { detectStoreTarget, isPlaceholderStoreName, provisionalStoreProjectName, resolveScanPlatform } from "@/lib/pulse-store-url";
import { describeDiff, diffChecks } from "@/server/pulse-checks/scan-diff";
import { applyFindingCounts, buildProjects, comparableScans, sortProjects, targetKey, type PulseProject } from "@/lib/pulse-projects";
import { computePricingBandsForWorkspace } from "@/server/pulse-pricing";
import { analyseWithClaude, generateDiscoveryKit, generateCompetitorComparison } from "@/server/pulse-ai";
import { runScan, unreadableRepo, unreadableRepoMessage } from "@/server/pulse-lite/combined-scan";
import { runAuthAgent } from "@/server/pulse-agents/auth-agent";
import type { AuthPageContent } from "@/server/pulse-agents/auth-agent";
import { runUrlChecks } from "@/server/pulse-scan";
import { reconcilePulseTasksAfterScan } from "@/server/tasks";
import { projectWork, sortWork, type WorkItem } from "@/lib/pulse-work";
import { countOpenFindingsForScans, issuesForScans } from "@/server/pulse-findings";
import { seesScan, viewerFromScope, type ProjectViewer } from "@/server/pulse-project-access";
import { realScore, scoreFacts, type ScoreFacts } from "@/server/pulse-score-facts";
import { scoringChanged, unreadFromCaps, unreadFromChecks } from "@/lib/pulse-unread";
import {
  sendPulseScanCompletedPush,
  sendPulseScanFailedPush,
} from "@/server/push/notifications";
import type {
  PulseScanRecord,
  PulseScanCheckRecord,
  PulseScanListItem,
  PulseScanCheckInput,
  PulseAnalysisOutput,
  DiscoveryKit,
  CodeAgentInsights,
  DeployAgentInsights,
  BrowserAgentInsights,
  VisualAgentInsights,
  CompetitorData,
  CompetitorScanSummary,
  IndustryBenchmark,
  JurisdictionScorecardEntry,
  ScoreBreakdown,
  PricingBand,
  PulseScanDiff,
  CheckCategory,
} from "@/types/pulse";
import type { ProductMap } from "@/types/pulse-map";
import type { CapturedImage, ScanEvidence, ScanPages } from "@/types/pulse-evidence";
import { saveScanImages } from "@/server/pulse-evidence/store";
import { runVisualAgent } from "@/server/pulse-agents/visual-agent";
import { modelFor } from "@/server/ai-provider";
import { aiKeyFor } from "@/server/ai-keys";
import { loadCheckPolicy } from "@/server/check-config";
import { assertScannableUrl } from "@/server/pulse-lite/url-guard";
import { readSecret } from "@/server/stored-secret";
import { isGitworkWorkspace } from "@/server/workspaces/home";

export const pulseInclude = {
  client: {
    select: { id: true, name: true, slug: true },
  },
  checks: {
    orderBy: { sortOrder: "asc" as const },
  },
} satisfies Prisma.PulseScanInclude;

export type PulseScanDbRecord = Prisma.PulseScanGetPayload<{
  include: typeof pulseInclude;
}>;

function asJson<T>(value: Prisma.JsonValue | null | undefined, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  return value as T;
}

export function serializePulseScan(record: PulseScanDbRecord): PulseScanRecord {
  const unread = unreadFromChecks(record.checks) ?? unreadFromCaps((record.scoreBreakdown as { capsApplied?: unknown } | null)?.capsApplied);
  return {
    id: record.id,
    workspaceId: record.workspaceId,
    clientId: record.clientId,
    clientName: record.client?.name ?? null,
    clientSlug: record.client?.slug ?? null,
    projectName: record.projectName,
    inputType: record.inputType,
    inputUrl: record.inputUrl,
    inputGithubRepo: record.inputGithubRepo,
    inputDescription: record.inputDescription,
    platform: record.platform ?? null,
    status: record.status,
    scanVersion: record.scanVersion,
    startedAt: record.startedAt.toISOString(),
    completedAt: record.completedAt?.toISOString() ?? null,
    checksCompletedAt: record.checksCompletedAt?.toISOString() ?? null,
    // Scans stored before this was settled carry 0 for something Pulse never opened.
    healthScore: unread ? null : record.healthScore,
    previousHealthScore: record.previousHealthScore ?? null,
    unread,
    scoringChanged: (record.agentData as { scoringChanged?: boolean } | null)?.scoringChanged ?? false,
    techStack: asJson<string[] | null>(record.techStack, null),
    llmAnalysis: asJson<PulseAnalysisOutput | null>(record.llmAnalysis, null),
    discoveryKit: (record.discoveryData as DiscoveryKit | null) ?? null,
    codeInsights: ((record.agentData as { codeInsights?: CodeAgentInsights | null } | null)?.codeInsights) ?? null,
    codeHealth: ((record.agentData as { codeHealth?: CodeHealthReport | null } | null)?.codeHealth) ?? null,
    deployInsights: ((record.agentData as { deployInsights?: DeployAgentInsights | null } | null)?.deployInsights) ?? null,
    browserInsights: ((record.agentData as { browserInsights?: BrowserAgentInsights | null } | null)?.browserInsights) ?? null,
    speedLab: ((record.agentData as { speedLab?: SpeedLab | null } | null)?.speedLab) ?? null,
    cookies: ((record.agentData as { cookies?: CookieInventory | null } | null)?.cookies) ?? null,
    evidence: ((record.agentData as { evidence?: ScanEvidence | null } | null)?.evidence) ?? null,
    pages: ((record.agentData as { pages?: ScanPages | null } | null)?.pages) ?? null,
    visualInsights: ((record.agentData as { visualInsights?: VisualAgentInsights | null } | null)?.visualInsights) ?? null,
    aiError: ((record.agentData as { aiError?: string | null } | null)?.aiError) ?? null,
    competitorUrls: asJson<string[] | null>(record.competitorUrls, null),
    competitorData: asJson<CompetitorData | null>(record.competitorData, null),
    targetMarkets: asJson<string[] | null>(record.targetMarkets, null),
    detectedMarkets: asJson<string[] | null>(record.detectedMarkets, null),
    complianceScorecard: asJson<JurisdictionScorecardEntry[] | null>(record.complianceScorecard, null),
    scoreBreakdown: asJson<ScoreBreakdown | null>(record.scoreBreakdown, null),
    pricingBands: asJson<PricingBand[] | null>(record.pricingBands, null),
    shareToken: record.shareToken,
    isShared: record.isShared,
    errorCode: record.errorCode,
    errorMessage: record.errorMessage,
    generatedProposalId: record.generatedProposalId,
    linkedStudyId: record.linkedStudyId,
    linkedStarterId: record.linkedStarterId,
    checks: record.checks.map((check: typeof record.checks[number]) => ({
      id: check.id,
      scanId: check.scanId,
      category: check.category,
      checkKey: check.checkKey,
      label: check.label,
      status: check.status,
      detail: check.detail,
      evidence: check.evidence,
      sortOrder: check.sortOrder,
      createdAt: check.createdAt.toISOString(),
      confidence: (check.confidence as PulseScanCheckRecord["confidence"]) ?? null,
      confidenceReason: check.confidenceReason ?? null,
      trustBucket: (check.trustBucket as PulseScanCheckRecord["trustBucket"]) ?? null,
      severity: (check.severity as PulseScanCheckRecord["severity"]) ?? null,
      evidenceStrength: (check.evidenceStrength as PulseScanCheckRecord["evidenceStrength"]) ?? null,
      scoreEligible: check.scoreEligible,
      completenessEligible: check.completenessEligible,
      controlId: check.controlId ?? null,
      detectorStatus: (check.detectorStatus as PulseScanCheckRecord["detectorStatus"]) ?? null,
      detectorDetail: check.detectorDetail ?? null,
      guidance: guidanceFor(check, ecosystemOf(record)),
    })),
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

/** The columns a list row is made of. Everything else on a scan is JSON, megabytes of it across a list. */
export const pulseListSelect = {
  id: true, workspaceId: true, clientId: true, projectName: true, inputType: true, inputUrl: true, inputGithubRepo: true,
  status: true, healthScore: true, generatedProposalId: true, isShared: true, shareToken: true, createdAt: true, updatedAt: true,
  client: { select: { name: true } },
} satisfies Prisma.PulseScanSelect;

export function serializePulseScanListItem(
  record: Prisma.PulseScanGetPayload<{ select: typeof pulseListSelect }>,
  facts?: ScoreFacts,
): PulseScanListItem {
  return {
    id: record.id,
    workspaceId: record.workspaceId,
    clientId: record.clientId,
    clientName: record.client?.name ?? null,
    projectName: record.projectName,
    inputType: record.inputType,
    inputUrl: record.inputUrl,
    inputGithubRepo: record.inputGithubRepo,
    status: record.status,
    healthScore: realScore(record.healthScore, facts),
    unread: facts?.unread ?? null,
    scoreVersion: facts?.scoreVersion ?? null,
    generatedProposalId: record.generatedProposalId,
    isShared: record.isShared,
    // Gated on isShared so an unshared scan's token never leaves the server, even
    // though unsharing already nulls it. Once shared it is exactly as public as
    // the /report/[token] link — and the badge studio needs it to build a snippet.
    shareToken: record.isShared ? record.shareToken : null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

/** `clientIds: null/undefined` → unscoped (admins / trusted API_KEY callers).
 *  `clientIds: string[]` → restrict to those clients (an empty array sees nothing,
 *  the same impossible-filter convention used by the task client scope). */
export async function listPulseScans(workspaceId: string, params?: {
  clientId?: string;
  clientIds?: string[] | null;
  /** Also include scans this user started, whatever client they belong to. */
  triggeredByUserId?: string | null;
}): Promise<PulseScanListItem[]> {
  const workspace = await prisma.workspace.findFirst({
    where: { id: workspaceId },
    select: { id: true },
  });
  if (!workspace) return [];

  // Scoping is "scans for a client I'm assigned to, OR a scan I ran myself".
  //
  // ⚠️ The second half is load-bearing and was missing. A standalone URL scan has NO
  // clientId, so a viewer scoped by `clientIds` could never see one — and a guest, who
  // has no client assignments at all, matched `clientId IN ("__none__")` and saw an
  // empty list however many scans they had just run. Prospecting from a URL is the
  // whole point of a Pulse guest, so "I ran it" has to be a way in.
  const mine = params?.triggeredByUserId;
  const scopedByClient =
    params?.clientIds != null
      ? { clientId: { in: params.clientIds.length ? params.clientIds : ["__none__"] } }
      : null;

  const scans = await prisma.pulseScan.findMany({
    where: {
      workspaceId: workspace.id,
      ...(params?.clientId ? { clientId: params.clientId } : {}),
      ...(scopedByClient
        ? mine
          ? { OR: [scopedByClient, { triggeredByUserId: mine }] }
          : scopedByClient
        : {}),
    },
    select: pulseListSelect,
    orderBy: { createdAt: "desc" },
  });

  const facts = await scoreFacts(scans.map((s) => s.id));
  return scans.map((s) => serializePulseScanListItem(s, facts.get(s.id)));
}

/**
 * May this user read this scan?
 *
 * Mirrors `listPulseScans`' scoping exactly — assigned client, or you ran it — because
 * a list that hides a row and a detail route that serves it are the same bug wearing
 * two hats. Reads the two authorisation fields straight from the row rather than the
 * serialized record, so `triggeredByUserId` never has to be added to a DTO that ships
 * to the browser.
 *
 * A null user is the trusted API_KEY / server caller and passes, matching every other
 * gate in this codebase.
 */
/**
 * Throw unless this caller may act on this scan.
 *
 * ⚠️ Every `/api/pulse/scans/[scanId]/*` sub-route took the id from the URL and acted on
 * it with no check at all — retry, cancel, re-analyse, diff, history, benchmarks,
 * generate-proposal. Gating the parent GET alone was pointless: the siblings are the
 * ones that SPEND tokens and WRITE. One shared guard, so a new sub-route inherits the
 * rule instead of having to remember it.
 *
 * 404, not 403 — the id is the only thing being probed, so confirming a scan exists is
 * itself the disclosure.
 */
/**
 * The one line a scan sub-route needs: resolve the caller, check they may touch this
 * scan, throw 404 if not.
 *
 * Wraps `assertPulseScanAccess` so a route does not repeat the user resolution and the
 * assigned-clients closure. The first cut of this pasted eight lines into thirteen
 * routes, and `code-cleanliness` correctly flagged it as duplicated logic.
 */
export async function requireScanAccess(request: Request, scanId: string): Promise<void> {
  const user = await getEffectiveUserOrNull(request);
  await assertPulseScanAccess(user, scanId, async () => (user ? assignedClientIds(user) : []));
}

export async function assertPulseScanAccess(
  user: EffectiveUser | null,
  scanId: string,
  assignedIds: () => Promise<string[]>,
): Promise<void> {
  if (!user) return;
  // Another business's scan reads as not found, whatever the caller's role here.
  const inWorkspace = await prisma.pulseScan.count({ where: { id: scanId, workspaceId: user.workspaceId } });
  if (!inWorkspace) throw new NotFoundError("Scan not found.");
  if (canSeeAllClients(user)) return;
  if (await canViewPulseScan(user, scanId, assignedIds)) return;
  throw new NotFoundError("Scan not found.");
}

export async function canViewPulseScan(
  user: EffectiveUser | null,
  scanId: string,
  assignedIds: () => Promise<string[]>,
): Promise<boolean> {
  if (!user) return true;
  const row = await prisma.pulseScan.findFirst({
    where: { id: scanId, workspaceId: user.workspaceId },
    select: { clientId: true, triggeredByUserId: true },
  });
  if (!row) return false;
  if (row.triggeredByUserId === user.id) return true;
  if (!row.clientId) return false; // a standalone scan someone else ran
  return (await assignedIds()).includes(row.clientId);
}

/** The target a trend / monitor is keyed on: one rule everywhere (src/lib/pulse-projects.ts). */
const scanTargetKey = targetKey;

/**
 * Completed scans of the same target as `scan`, oldest first, matched with the shared
 * `targetKey` rule. History and diff used to match the raw URL exactly, so a scan of
 * `example.com/` had no history with `Example.com`.
 *
 * Only the scans `viewer` may see: a guest's scan of a client's address used to be given the
 * team's own scores and findings as its history. Ones Pulse could not open are left out.
 */
async function sameTargetScans(viewer: ProjectViewer, scan: { id?: string; workspaceId: string; inputType: string; inputUrl: string | null; inputGithubRepo: string | null; projectName: string }) {
  const key = targetKey(scan);
  const rows = await prisma.pulseScan.findMany({
    where: { workspaceId: scan.workspaceId, status: "COMPLETED", inputType: scan.inputType as Prisma.PulseScanWhereInput["inputType"] },
    orderBy: { completedAt: "asc" },
    select: { id: true, completedAt: true, healthScore: true, inputUrl: true, inputGithubRepo: true, projectName: true, clientId: true, triggeredByUserId: true },
  });
  const same = rows.filter((r) => targetKey(r) === key && seesScan(viewer, r));
  const facts = await scoreFacts(same.map((r) => r.id));
  // A site scanned with its code answers far more than the site alone, so the two are
  // one project but not one trend: only like is compared with like.
  return same
    .map((r) => ({ ...r, unread: facts.get(r.id)?.unread ?? null, scoreVersion: facts.get(r.id)?.scoreVersion ?? null }))
    .filter((r) => comparableScans(r, { inputGithubRepo: scan.inputGithubRepo }));
}

/** Every project (one per scanned target), most urgent first, scoped like the scan list. */
export async function getPulseProjects(workspaceId: string, params?: { clientIds?: string[] | null; triggeredByUserId?: string | null }): Promise<PulseProject[]> {
  return withOpenFindings(buildProjects(await listPulseScans(workspaceId, params)), viewerFromScope(params));
}

/** The serious open issues of every project, in the order to do them (src/lib/pulse-work.ts). */
export async function getPulseWork(workspaceId: string, params: { clientIds?: string[] | null; triggeredByUserId?: string | null; viewerId: string | null }): Promise<WorkItem[]> {
  const projects = buildProjects(await listPulseScans(workspaceId, params));
  const issues = await issuesForScans(projects.map((p) => p.latestCompletedScanId).filter((x): x is string => Boolean(x)), viewerFromScope(params));
  const taskIds = [...new Set([...issues.values()].flat().flatMap((i) => i.findings.map((f) => f.task?.id)).filter((x): x is string => Boolean(x)))];
  const mine = params.viewerId && taskIds.length
    ? new Set((await prisma.task.findMany({ where: { id: { in: taskIds }, assignees: { some: { id: params.viewerId } } }, select: { id: true } })).map((t) => t.id))
    : new Set<string>();
  return sortWork(projects.flatMap((p) => projectWork(p, issues.get(p.latestCompletedScanId ?? "") ?? [], mine)));
}

/** Each project's open-findings figure, for its newest completed scan, in one batched read. */
async function withOpenFindings(projects: PulseProject[], viewer: ProjectViewer): Promise<PulseProject[]> {
  const ids = projects.map((p) => p.latestCompletedScanId).filter((x): x is string => Boolean(x));
  const counts = await countOpenFindingsForScans(ids, viewer);
  return sortProjects(projects.map((p) => applyFindingCounts(p, p.latestCompletedScanId ? counts.get(p.latestCompletedScanId) ?? null : null)));
}

/** Every scan of one project, newest first, scoped like the scan list. Null when the project is not visible. */
export async function getProjectScans(
  workspaceId: string,
  key: string,
  params?: { clientIds?: string[] | null; triggeredByUserId?: string | null },
): Promise<{ project: PulseProject; scans: PulseScanListItem[] } | null> {
  const scans = (await listPulseScans(workspaceId, params)).filter((s) => targetKey(s) === key);
  if (scans.length === 0) return null;
  return { project: (await withOpenFindings(buildProjects(scans), viewerFromScope(params)))[0], scans };
}

/**
 * Client-grouped portfolio for the Pulse dashboard. One pass over the (scoped)
 * workspace scans + one monitors read — no per-target history fetch — so it holds
 * up at 100s of clients. Standalone scans with no client are grouped by target.
 * Pre-sorted by attention: alerting first, then lowest current score, then recency.
 */
export async function getPulsePortfolio(
  workspaceId: string,
  params?: { clientIds?: string[] | null; triggeredByUserId?: string | null },
): Promise<import("@/types/pulse").PulsePortfolioEntry[]> {
  const workspace = await prisma.workspace.findFirst({
    where: { id: workspaceId },
    select: { id: true },
  });
  if (!workspace) return [];

  // Same scoping as `listPulseScans`: an assigned client, OR a scan this person ran. Without
  // the second half a scoped viewer's own standalone scans were missing from the overview
  // while the scan list showed them.
  const mine = params?.triggeredByUserId;
  const scopedByClient =
    params?.clientIds != null
      ? { clientId: { in: params.clientIds.length ? params.clientIds : ["__none__"] } }
      : null;

  const [rows, monitors] = await Promise.all([
    prisma.pulseScan.findMany({
      where: {
        workspaceId: workspace.id,
        ...(scopedByClient ? (mine ? { OR: [scopedByClient, { triggeredByUserId: mine }] } : scopedByClient) : {}),
      },
      select: { id: true, clientId: true, projectName: true, inputType: true, inputUrl: true, inputGithubRepo: true, status: true, healthScore: true, createdAt: true, client: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.pulseMonitor.findMany({
      where: { workspaceId: workspace.id },
      select: { inputUrl: true, inputGithubRepo: true, isActive: true, lastHealthScore: true, lastScanId: true },
    }),
  ]);
  const facts = await scoreFacts([...new Set([...rows.map((r) => r.id), ...monitors.flatMap((m) => (m.lastHealthScore === 0 && m.lastScanId ? [m.lastScanId] : []))])]);
  const scans = rows.map((r) => ({ ...r, healthScore: realScore(r.healthScore, facts.get(r.id)), unread: facts.get(r.id)?.unread ?? null, scoreVersion: facts.get(r.id)?.scoreVersion ?? null }));

  // Monitor status indexed by target key (OR-combined when several watch one target).
  // ⚠️ Keyed with the same `targetKey` rule as the scans below. It used to be the lower-cased
  // raw URL, which never equals a `url:host/path` scan key, so every entry's monitor was null.
  const monitorByTarget = new Map<string, { active: boolean; alerting: boolean }>();
  for (const m of monitors) {
    if (!m.inputUrl && !m.inputGithubRepo) continue;
    const key = targetKey({ inputUrl: m.inputUrl, inputGithubRepo: m.inputGithubRepo, projectName: "" });
    const prev = monitorByTarget.get(key) ?? { active: false, alerting: false };
    prev.active = prev.active || m.isActive;
    // alertThreshold is a drop-tolerance: a low last score means the watched target is unhealthy.
    // A 0 from a night it could not be opened is not a low score.
    const last = realScore(m.lastHealthScore, m.lastScanId ? facts.get(m.lastScanId) : undefined);
    prev.alerting = prev.alerting || (m.isActive && last !== null && last < 50);
    monitorByTarget.set(key, prev);
  }

  // Group scans (already newest-first) by client, or by target when unassigned.
  const groups = new Map<string, typeof scans>();
  for (const scan of scans) {
    const key = scan.clientId ? `client:${scan.clientId}` : `target:${scanTargetKey(scan)}`;
    const list = groups.get(key) ?? [];
    list.push(scan);
    groups.set(key, list);
  }

  const entries: import("@/types/pulse").PulsePortfolioEntry[] = [];
  for (const [key, groupScans] of groups) {
    const latest = groupScans[0]; // newest-first
    const completed = [...groupScans]
      .filter((s) => s.status === "COMPLETED" && s.healthScore !== null)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const scores = completed.map((s) => s.healthScore as number);
    const [before, newest] = completed.slice(-2);
    const newRules = completed.length >= 2 && scoringChanged(before.scoreVersion, newest.scoreVersion);
    const delta = completed.length >= 2 && !newRules ? scores[scores.length - 1] - scores[scores.length - 2] : null;

    // Lowest *current* score across the group's distinct targets (attention signal).
    const latestByTarget = new Map<string, number>();
    for (const s of completed) {
      latestByTarget.set(scanTargetKey(s), s.healthScore as number); // completed asc → last write is newest
    }
    const currentScores = [...latestByTarget.values()];
    const worstScore = currentScores.length ? Math.min(...currentScores) : null;

    // Monitor across the group's distinct targets (OR-combined).
    const targetKeys = new Set(groupScans.map(scanTargetKey));
    let hasMonitor = false;
    let monitorActive = false;
    let monitorAlerting = false;
    for (const t of targetKeys) {
      const m = monitorByTarget.get(t);
      if (!m) continue;
      hasMonitor = true;
      monitorActive = monitorActive || m.active;
      monitorAlerting = monitorAlerting || m.alerting;
    }
    const monitor = hasMonitor ? { active: monitorActive, alerting: monitorAlerting } : null;

    entries.push({
      key,
      clientId: latest.clientId,
      label: latest.clientId ? (latest.client?.name ?? "Client") : latest.projectName,
      scanCount: groupScans.length,
      latestScanId: latest.id,
      latestScore: latest.healthScore,
      latestUnread: latest.unread,
      latestStatus: latest.status,
      lastScannedAt: latest.createdAt.toISOString(),
      delta,
      scoringChanged: newRules,
      sparkline: scores.slice(-8),
      worstScore,
      monitor,
      running: groupScans.some((s) => s.status === "RUNNING"),
    });
  }

  // Attention sort: alerting first → lowest current score → most recent.
  entries.sort((a, b) => {
    const alert = Number(b.monitor?.alerting ?? false) - Number(a.monitor?.alerting ?? false);
    if (alert !== 0) return alert;
    const aw = a.worstScore ?? 999;
    const bw = b.worstScore ?? 999;
    if (aw !== bw) return aw - bw;
    return new Date(b.lastScannedAt ?? 0).getTime() - new Date(a.lastScannedAt ?? 0).getTime();
  });

  return entries;
}

/** A scan in `workspaceId`; another business's id reads as null (not found). */
export async function getPulseScan(id: string, workspaceId: string): Promise<PulseScanRecord | null> {
  const record = await prisma.pulseScan.findFirst({
    where: { id, workspaceId },
    include: pulseInclude,
  });
  if (!record) return null;
  return serializePulseScan(record);
}

export async function deletePulseScan(id: string, workspaceId: string): Promise<void> {
  await prisma.pulseScan.deleteMany({ where: { id, workspaceId } });
}

export async function renamePulseScan(id: string, workspaceId: string, projectName: string): Promise<PulseScanRecord> {
  const owned = await prisma.pulseScan.count({ where: { id, workspaceId } });
  if (!owned) throw new NotFoundError("Scan not found.");
  const record = await prisma.pulseScan.update({
    where: { id },
    data: { projectName },
    include: pulseInclude,
  });
  return serializePulseScan(record);
}

/** Health-score history for the same target (URL / repo) in the workspace — powers
 *  the score-over-time trend. Read-only over existing scans; chronological. */
export async function getScanHistory(scanId: string, viewer: ProjectViewer): Promise<{ id: string; completedAt: string | null; healthScore: number | null; newScoring?: boolean }[]> {
  const scan = await prisma.pulseScan.findUnique({
    where: { id: scanId },
    select: { workspaceId: true, inputType: true, inputUrl: true, inputGithubRepo: true, projectName: true },
  });
  if (!scan || scan.inputType === "FREE_TEXT") return [];
  const rows = (await sameTargetScans(viewer, scan)).filter((r) => r.healthScore !== null).slice(-12);
  return rows.map((r, i) => ({
    id: r.id, completedAt: r.completedAt?.toISOString() ?? null, healthScore: r.healthScore,
    // From here on the scores were worked out by newer rules.
    ...(i > 0 && scoringChanged(rows[i - 1].scoreVersion, r.scoreVersion) ? { newScoring: true } : {}),
  }));
}

/**
 * Closed-loop proof that a Starter helped: called once a scan finishes (from runAnalysis). If the
 * previous COMPLETED scan of the same target (url/repo) had a Starter linked, and this scan has a
 * final healthScore, records the before→after score delta as a StarterOutcome — the evidence a
 * Starter's card shows ("+18 avg health score after adoption, n=4"). Best-effort: never throws,
 * so a recording hiccup can't fail the scan it's attached to. Idempotent via the
 * (beforeScanId, afterScanId) unique constraint — a re-run of the same completion is a no-op.
 */
export async function recordStarterOutcomeIfApplicable(scanId: string): Promise<void> {
  try {
    const current = await prisma.pulseScan.findUnique({
      where: { id: scanId },
      select: {
        workspaceId: true, inputType: true, inputUrl: true, inputGithubRepo: true,
        completedAt: true, healthScore: true,
      },
    });
    if (!current || !current.completedAt || current.healthScore === null) return;
    const target =
      current.inputType === "URL" && current.inputUrl ? { inputUrl: current.inputUrl } :
      current.inputType === "GITHUB_REPO" && current.inputGithubRepo ? { inputGithubRepo: current.inputGithubRepo } :
      null;
    if (!target) return;

    const prev = await prisma.pulseScan.findFirst({
      where: {
        workspaceId: current.workspaceId,
        status: "COMPLETED",
        completedAt: { lt: current.completedAt },
        linkedStarterId: { not: null },
        healthScore: { not: null },
        ...target,
      },
      orderBy: { completedAt: "desc" },
      select: { id: true, healthScore: true, linkedStarterId: true },
    });
    if (!prev || prev.healthScore === null || !prev.linkedStarterId) return;
    // A scan nothing could open, or scored by other rules, proves nothing about the Starter.
    const facts = await scoreFacts([prev.id, scanId]);
    if (facts.get(prev.id)?.unread || facts.get(scanId)?.unread || scoringChanged(facts.get(prev.id)?.scoreVersion, facts.get(scanId)?.scoreVersion)) return;

    await prisma.starterOutcome.upsert({
      where: { beforeScanId_afterScanId: { beforeScanId: prev.id, afterScanId: scanId } },
      create: {
        workspaceId: current.workspaceId,
        starterId: prev.linkedStarterId,
        beforeScanId: prev.id,
        beforeScore: prev.healthScore,
        afterScanId: scanId,
        afterScore: current.healthScore,
        delta: current.healthScore - prev.healthScore,
      },
      update: {},
    });
  } catch {
    /* closed-loop recording is non-critical — never break scan completion over it */
  }
}

/**
 * Diff this scan against the previous COMPLETED scan of the same target — what
 * got fixed, what regressed, what's new, and what this scan can no longer speak
 * to. Null when there's no prior scan.
 *
 * The comparison itself is pure and unit-tested in `pulse-checks/scan-diff.ts`.
 * ⚠️ `confidence` is part of the contract, not an optional extra: without it a
 * probe that could not complete would be able to close a finding. `DiffCheck`
 * requires it so narrowing this select is a compile error.
 */
export async function getScanDiff(scanId: string, againstScanId: string | null, viewer: ProjectViewer): Promise<PulseScanDiff | null> {
  const checkSelect = { select: { checkKey: true, label: true, category: true, status: true, confidence: true } } as const;
  const current = await prisma.pulseScan.findUnique({
    where: { id: scanId },
    select: {
      workspaceId: true, inputType: true, inputUrl: true, inputGithubRepo: true, projectName: true, completedAt: true, healthScore: true,
      checks: checkSelect,
    },
  });
  if (!current || !current.completedAt || current.inputType === "FREE_TEXT") return null;

  // Against a chosen scan (any two can be compared), or else the one just before this one.
  let prevId: string | null = null;
  if (againstScanId) {
    prevId = againstScanId;
  } else {
    const earlier = (await sameTargetScans(viewer, current)).filter((r) => r.completedAt && r.completedAt < current.completedAt!);
    prevId = earlier[earlier.length - 1]?.id ?? null;
  }
  if (!prevId) return null;
  const prev = await prisma.pulseScan.findFirst({
    where: { id: prevId, workspaceId: current.workspaceId, status: "COMPLETED" },
    select: { id: true, completedAt: true, healthScore: true, checks: checkSelect },
  });
  if (!prev) return null;

  const diff = diffChecks(prev.checks, current.checks);
  const facts = await scoreFacts([prev.id, scanId]);
  const [previousScore, currentScore] = [realScore(prev.healthScore, facts.get(prev.id)), realScore(current.healthScore, facts.get(scanId))];
  const newRules = scoringChanged(facts.get(prev.id)?.scoreVersion, facts.get(scanId)?.scoreVersion);

  return {
    previousScanId: prev.id,
    previousCompletedAt: prev.completedAt?.toISOString() ?? null,
    previousScore,
    currentScore,
    currentCompletedAt: current.completedAt.toISOString(),
    summary: describeDiff(diff),
    scoreChange: previousScore === null || currentScore === null || newRules ? null : currentScore - previousScore,
    scoringChanged: newRules && previousScore !== null && currentScore !== null,
    fixed: diff.fixed,
    regressed: diff.regressed,
    newIssues: diff.newIssues,
    unverified: diff.unverified,
  };
}

export interface PulseStatsResponse {
  totalScans: number;
  completedScans: number;
  avgHealthScore: number | null;
  awaitingFollowUp: number;
  totalCriticalGaps: number;
  healthTiers: {
    green: number;   // 75-100
    amber: number;   // 50-74
    red: number;     // 0-49
  };
  recentScans: PulseScanListItem[];
}

export async function getPulseStats(workspaceId: string): Promise<PulseStatsResponse> {
  const workspace = await prisma.workspace.findFirst({
    where: { id: workspaceId },
    select: { id: true },
  });
  if (!workspace) {
    return {
      totalScans: 0,
      completedScans: 0,
      avgHealthScore: null,
      awaitingFollowUp: 0,
      totalCriticalGaps: 0,
      healthTiers: { green: 0, amber: 0, red: 0 },
      recentScans: [],
    };
  }

  type ScanSummary = {
    id: string;
    status: string;
    healthScore: number | null;
    generatedProposalId: string | null;
    llmAnalysis: Prisma.JsonValue;
    inputUrl: string | null;
    inputGithubRepo: string | null;
    projectName: string;
    createdAt: Date;
  };

  const [allScans, recentScansRaw] = await Promise.all([
    prisma.pulseScan.findMany({
      where: { workspaceId: workspace.id },
      select: {
        id: true,
        status: true,
        healthScore: true,
        generatedProposalId: true,
        llmAnalysis: true,
        inputUrl: true,
        inputGithubRepo: true,
        projectName: true,
        createdAt: true,
      },
    }) as Promise<ScanSummary[]>,
    prisma.pulseScan.findMany({
      where: { workspaceId: workspace.id },
      select: pulseListSelect,
      orderBy: { createdAt: "desc" },
      take: 5,
    }),
  ]);
  const facts = await scoreFacts(allScans.map((s) => s.id));

  const completedAll = (allScans as ScanSummary[]).filter((s: ScanSummary) => s.status === "COMPLETED");
  // Each project counts once, at its latest score. Averaging every scan let a site scanned
  // ten times count ten times, so the portfolio average tracked how often people re-scanned.
  const latestPerTarget = new Map<string, ScanSummary>();
  for (const sc of completedAll) {
    const k = targetKey(sc);
    const cur = latestPerTarget.get(k);
    if (!cur || sc.createdAt > cur.createdAt) latestPerTarget.set(k, sc);
  }
  const completed = [...latestPerTarget.values()];
  const withScore = completed.filter((s: ScanSummary) => realScore(s.healthScore, facts.get(s.id)) !== null);

  const avgHealthScore = withScore.length
    ? Math.round(withScore.reduce((sum: number, s: ScanSummary) => sum + (s.healthScore ?? 0), 0) / withScore.length)
    : null;

  const healthTiers = { green: 0, amber: 0, red: 0 };
  for (const scan of withScore) {
    const score = scan.healthScore!;
    if (score >= 75) healthTiers.green++;
    else if (score >= 50) healthTiers.amber++;
    else healthTiers.red++;
  }

  let totalCriticalGaps = 0;
  for (const scan of completed) {
    const analysis = asJson<PulseAnalysisOutput | null>(scan.llmAnalysis, null);
    totalCriticalGaps += analysis?.criticalGaps?.filter((g) => g.urgency === "CRITICAL").length ?? 0;
  }

  return {
    totalScans: allScans.length,
    completedScans: completedAll.length,
    avgHealthScore,
    awaitingFollowUp: completed.filter((s: ScanSummary) => !s.generatedProposalId).length,
    totalCriticalGaps,
    healthTiers,
    recentScans: recentScansRaw.map((s) => serializePulseScanListItem(s, facts.get(s.id))),
  };
}

/**
 * Wave E3 — Industry benchmarks. Ranks this scan's health score against other
 * COMPLETED scans of the SAME project classification type in the workspace.
 * Returns null until there are enough peers to be meaningful (≥4 others).
 */
import { benchmarkCaveat } from "./pulse-checks/benchmark-math";

const BENCHMARK_MIN_PEERS = 4;
/** Scans older than this are excluded — the web moves, and so do Pulse's checks. */
const BENCHMARK_WINDOW_DAYS = 365;



/**
 * Where this scan sits among comparable projects.
 *
 * A bare score has no anchor: a client told "your app scores 61" cannot tell
 * whether that is normal, so the number gets argued with instead of acted on.
 * "Bottom 20% of the web apps we have scanned" is a fact about a population and
 * is the sentence that moves a delivery conversation.
 *
 * Four honesty rules, because a fabricated percentile is worse than none:
 *
 *   1. MINIMUM CORPUS — below BENCHMARK_MIN_PEERS there is no percentile. A
 *      ranking off a handful of scans is noise wearing a statistic's clothes.
 *   2. SEGMENTED, OR SAID SO — comparing an iOS app against web apps ranks two
 *      different achievable ceilings. We segment by PLATFORM, and when that
 *      segment is too small we widen to the whole corpus and set `widened` so
 *      the report says which happened.
 *   3. THE CORPUS IS NAMED — `caveat` states what was compared and how many, so
 *      a reader can discount it themselves.
 *   4. FAILURE IS SILENT, NOT INVENTED — no default, no estimate, no placeholder.
 *
 * ⚠️ Segmented on `PulseScan.platform`, NOT on the AI's `projectClassification`.
 * That free-text label is generated per scan, so "SaaS platform" and "B2B SaaS"
 * never matched each other and peers were lost silently — and it required AI to
 * have run at all, so a checks-only scan (the fast path since §18) could never be
 * benchmarked. The platform is a user-selected enum, stable across scans.
 */
export async function getIndustryBenchmarks(workspaceId: string, scanId: string): Promise<IndustryBenchmark | null> {
  const workspace = { id: workspaceId };
  const scan = await prisma.pulseScan.findFirst({
    where: { id: scanId, workspaceId: workspace.id },
    select: { id: true, status: true, healthScore: true, platform: true },
  });
  if (!scan || scan.status !== "COMPLETED" || scan.healthScore === null) return null;
  if ((await scoreFacts([scanId])).get(scanId)?.unread) return null;

  const since = new Date(Date.now() - BENCHMARK_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  // Selects only the score — the previous implementation pulled `llmAnalysis` for
  // every scan in the workspace to read one nested string out of it, which is a
  // large JSON blob per row for a number we already have in a column.
  const loadPeers = (platform: string | null) =>
    prisma.pulseScan.findMany({
      where: {
        workspaceId: workspace.id,
        status: "COMPLETED",
        healthScore: { not: null },
        createdAt: { gte: since },
        id: { not: scanId },
        ...(platform ? { platform } : {}),
      },
      select: { id: true, healthScore: true },
      orderBy: { createdAt: "desc" },
      take: 5000,
    }).then(async (peers) => {
      // Sites Pulse could not open, and scores from other rules, are not peers.
      const facts = await scoreFacts([scanId, ...peers.map((p) => p.id)]);
      return peers.filter((p) => !facts.get(p.id)?.unread && !scoringChanged(facts.get(p.id)?.scoreVersion, facts.get(scanId)?.scoreVersion));
    });

  let widened = false;
  let segment = scan.platform ?? "all";
  let rows = scan.platform ? await loadPeers(scan.platform) : [];

  if (rows.length < BENCHMARK_MIN_PEERS) {
    // Rule 2: widen rather than report nothing, and record that we widened.
    rows = await loadPeers(null);
    widened = Boolean(scan.platform);
    segment = "all";
  }

  const peerScores = rows
    .map((r) => r.healthScore)
    .filter((s): s is number => typeof s === "number" && Number.isFinite(s));

  if (peerScores.length < BENCHMARK_MIN_PEERS) return null;

  peerScores.sort((a, b) => a - b);
  const your = scan.healthScore;
  const atOrAbove = peerScores.filter((s) => your >= s).length;

  return {
    projectType: segment,
    peerCount: peerScores.length,
    yourScore: your,
    percentile: Math.round((atOrAbove / peerScores.length) * 100),
    median: peerScores[Math.floor(peerScores.length / 2)],
    best: peerScores[peerScores.length - 1],
    widened,
    caveat: benchmarkCaveat(peerScores.length, segment, widened),
  };
}

/** Said once for every caller: what is stored and what is scanned are the same address, without tracking tags. */
const cleanAddress = <T extends { inputUrl?: string }>(input: T): T => (input.inputUrl ? { ...input, inputUrl: withoutTracking(input.inputUrl) } : input);

export async function createPulseScanRecord(input: {
  projectName: string;
  inputType: "URL" | "GITHUB_REPO" | "FREE_TEXT";
  inputUrl?: string;
  inputGithubRepo?: string;
  inputDescription?: string;
  platform?: string;
  clientId?: string;
  aiProvider?: "ANTHROPIC" | "OPENAI" | "GEMINI" | "LOCAL";
  competitorUrls?: string[];
  /** Jurisdiction codes the product serves (e.g. "EU", "US-CA"). Drives the
   *  per-jurisdiction compliance scorecard + which compliance checks apply. */
  targetMarkets?: string[];
  /** User who initiated this scan — null for monitor/webhook triggers. Used by
   *  push to route the completion notification to a single user vs. the whole
   *  workspace. */
  triggeredByUserId?: string | null;
  /** The workspace the scan belongs to, and whose AI settings it runs on. */
  workspaceId: string;
  /** Who asked, when they may not see every client: the score before must be one they may see. */
  viewer?: ProjectViewer;
}): Promise<{ scan: PulseScanRecord; aiConfig: { provider: "ANTHROPIC" | "OPENAI" | "GEMINI" | "LOCAL"; apiKey: string | null; model: string; baseUrl: string | null } }> {
  input = cleanAddress(input);
  const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: input.workspaceId } });
  // Use only what the workspace has explicitly configured — no silent fallbacks.
  const p = (input.aiProvider ?? workspace.aiProvider ?? "ANTHROPIC") as "ANTHROPIC" | "OPENAI" | "GEMINI" | "LOCAL";
  const aiConfig = {
    provider: p,
    apiKey: (() => {
      if (p === "OPENAI") return aiKeyFor("OPENAI", workspace, "env");
      if (p === "GEMINI") return aiKeyFor("GEMINI", workspace, "env");
      if (p === "LOCAL") return readSecret(workspace.openaiApiKey) ?? "local";
      return aiKeyFor("ANTHROPIC", workspace, "env");
    })(),
    model: p === "OPENAI" ? modelFor("OPENAI", workspace.openaiModel) :
           p === "GEMINI" ? modelFor("GEMINI", workspace.geminiModel) :
           p === "LOCAL" ? modelFor("LOCAL", workspace.localLlmModel) :
           modelFor("ANTHROPIC", workspace.anthropicModel),
    baseUrl: p === "GEMINI" ? "https://generativelanguage.googleapis.com/v1beta/openai/" :
             p === "LOCAL" ? (workspace.localLlmUrl ?? "http://localhost:11434/v1") :
             null,
  };
  await assertSafeAiBaseUrl(aiConfig, workspace.id);

  // A store link decides the platform: an App Store link is an iOS app and a Google
  // Play link an Android app, whatever the picker was left on (it defaults to "Web
  // app"). Stored that way, so the benchmark, the AI write-up and the report all see
  // the app the user linked rather than a website called `apps.apple.com`.
  const platform = input.inputType === "URL" ? resolveScanPlatform(input.inputUrl, input.platform) : input.platform;

  // The newest completed scan of the same target, matched with the shared `targetKey` rule.
  // It matched the raw URL exactly, so `example.com/` had no previous score after a scan of
  // `Example.com`, while the project list and history called them one project.
  const newTargetKey = targetKey({ inputUrl: input.inputUrl ?? null, inputGithubRepo: input.inputGithubRepo ?? null, projectName: input.projectName });
  const earlier = input.inputType !== "FREE_TEXT"
    ? (await prisma.pulseScan.findMany({
        where: {
          workspaceId: workspace.id,
          status: "COMPLETED",
          inputType: input.inputType,
          // Like for like: a scan graded as an iOS app's website is not comparable with a
          // web-app scan of the same URL — different checks, different score.
          ...(platform ? { platform } : {}),
        },
        orderBy: { createdAt: "desc" },
        select: { id: true, healthScore: true, inputUrl: true, inputGithubRepo: true, projectName: true, clientId: true, triggeredByUserId: true },
      })).filter((s) => targetKey(s) === newTargetKey && seesScan(input.viewer ?? null, s))
    : [];
  const facts = await scoreFacts(earlier.map((s) => s.id));
  const previousScan = earlier.find((s) => comparableScans({ ...s, unread: facts.get(s.id)?.unread }, { inputGithubRepo: input.inputGithubRepo ?? null })) ?? null;
  // Scored by older rules: no "down 20 since the last scan", which would be the rules' doing.
  const newRules = previousScan !== null && previousScan.healthScore !== null
    && scoringChanged(facts.get(previousScan.id)?.scoreVersion, computeScoreBreakdown([]).scoreVersion);

  // A name Pulse made up for a store link (the store's host) becomes the readable
  // name from the link now, and the store's own name once the listing is read. A
  // name the user typed is left alone.
  const projectName = input.inputType === "URL" && input.inputUrl && isPlaceholderStoreName(input.projectName, input.inputUrl)
    ? provisionalStoreProjectName(input.inputUrl) ?? input.projectName
    : input.projectName;

  const scan = await prisma.pulseScan.create({
    data: {
      workspaceId: workspace.id,
      clientId: input.clientId ?? null,
      triggeredByUserId: input.triggeredByUserId ?? null,
      projectName,
      inputType: input.inputType,
      inputUrl: input.inputUrl ?? null,
      inputGithubRepo: input.inputGithubRepo ?? null,
      inputDescription: input.inputDescription ?? null,
      platform: platform ?? null,
      status: "RUNNING",
      scanVersion: SCAN_VERSION,
      previousHealthScore: newRules ? null : previousScan?.healthScore ?? null,
      ...(newRules ? { agentData: { scoringChanged: true } } : {}),
      competitorUrls: input.competitorUrls && input.competitorUrls.length > 0
        ? (input.competitorUrls as unknown as Prisma.InputJsonValue)
        : Prisma.JsonNull,
      targetMarkets: input.targetMarkets && input.targetMarkets.length > 0
        ? (input.targetMarkets as unknown as Prisma.InputJsonValue)
        : Prisma.JsonNull,
    },
    include: pulseInclude,
  });

  return { scan: serializePulseScan(scan), aiConfig };
}

export async function cancelPulseScan(scanId: string): Promise<void> {
  // Only while it is still running: one that finished a moment ago keeps its result.
  await prisma.pulseScan.updateMany({
    where: { id: scanId, status: "RUNNING" },
    data: {
      status: "FAILED",
      completedAt: new Date(),
      errorCode: "USER_CANCELLED",
      errorMessage: "Scan was cancelled.",
    },
  });
}

export async function retryPulseScan(scanId: string): Promise<{
  scan: PulseScanRecord;
  aiConfig: { provider: "ANTHROPIC" | "OPENAI" | "GEMINI" | "LOCAL"; apiKey: string | null; model: string; baseUrl: string | null };
}> {
  const existing = await prisma.pulseScan.findUnique({ where: { id: scanId } });
  if (!existing || existing.status !== "FAILED") {
    throw new Error("Only failed scans can be retried.");
  }

  // The scan's own workspace and its own AI settings.
  const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: existing.workspaceId } });
  const p = (workspace.aiProvider ?? "ANTHROPIC") as "ANTHROPIC" | "OPENAI" | "GEMINI" | "LOCAL";
  const aiConfig = {
    provider: p,
    apiKey: (() => {
      if (p === "OPENAI") return aiKeyFor("OPENAI", workspace, "env");
      if (p === "GEMINI") return aiKeyFor("GEMINI", workspace, "env");
      if (p === "LOCAL") return readSecret(workspace.openaiApiKey) ?? "local";
      return aiKeyFor("ANTHROPIC", workspace, "env");
    })(),
    model: p === "OPENAI" ? modelFor("OPENAI", workspace.openaiModel) :
           p === "GEMINI" ? modelFor("GEMINI", workspace.geminiModel) :
           p === "LOCAL" ? modelFor("LOCAL", workspace.localLlmModel) :
           modelFor("ANTHROPIC", workspace.anthropicModel),
    baseUrl: p === "GEMINI" ? "https://generativelanguage.googleapis.com/v1beta/openai/" :
             p === "LOCAL" ? (workspace.localLlmUrl ?? "http://localhost:11434/v1") :
             null,
  };
  await assertSafeAiBaseUrl(aiConfig, workspace.id);

  // Delete old checks so they get recreated cleanly
  await prisma.pulseScanCheck.deleteMany({ where: { scanId } });

  const scan = await prisma.pulseScan.update({
    where: { id: scanId },
    data: {
      status: "RUNNING",
      startedAt: new Date(),
      completedAt: null,
      checksCompletedAt: null,
      healthScore: null,
      techStack: Prisma.JsonNull,
      llmAnalysis: Prisma.JsonNull,
      detectedMarkets: Prisma.JsonNull,
      complianceScorecard: Prisma.JsonNull,
      scoreBreakdown: Prisma.JsonNull,
      pricingBands: Prisma.JsonNull,
      errorCode: null,
      errorMessage: null,
    },
    include: pulseInclude,
  });

  return { scan: serializePulseScan(scan), aiConfig };
}

/**
 * Re-run just the AI analysis phase for a completed scan without re-running
 * the checks. Used by the "Regenerate AI Analysis" button in the UI.
 * Accepts an optional additionalContext string the user can provide to help
 * the AI produce better results (e.g. "This is a B2B SaaS for dental practices").
 */
export async function reanalysePulseScan(
  scanId: string,
  workspaceId: string,
  additionalContext?: string,
): Promise<PulseScanRecord> {
  const existing = await prisma.pulseScan.findFirst({
    where: { id: scanId, workspaceId },
    include: pulseInclude,
  });
  if (!existing) throw new NotFoundError("Scan not found.");
  if (existing.status !== "COMPLETED") throw new Error("Only completed scans can be re-analysed.");
  if (unreadFromChecks(existing.checks)) {
    throw Object.assign(new Error("Pulse couldn't open this, so there is nothing to write about. Run the scan again first."), { status: 409 });
  }

  // The scan's own workspace and AI keys, never Gitwork's whoever owns the scan.
  const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: existing.workspaceId } });
  const p = (workspace.aiProvider ?? "ANTHROPIC") as "ANTHROPIC" | "OPENAI" | "GEMINI" | "LOCAL";
  const aiConfig = {
    provider: p,
    apiKey: (() => {
      if (p === "OPENAI") return aiKeyFor("OPENAI", workspace, "env");
      if (p === "GEMINI") return aiKeyFor("GEMINI", workspace, "env");
      if (p === "LOCAL") return readSecret(workspace.openaiApiKey) ?? "local";
      return aiKeyFor("ANTHROPIC", workspace, "env");
    })(),
    model: p === "OPENAI" ? modelFor("OPENAI", workspace.openaiModel)
         : p === "GEMINI" ? modelFor("GEMINI", workspace.geminiModel)
         : p === "LOCAL"  ? modelFor("LOCAL", workspace.localLlmModel)
         : modelFor("ANTHROPIC", workspace.anthropicModel),
    baseUrl: p === "GEMINI" ? "https://generativelanguage.googleapis.com/v1beta/openai/"
           : p === "LOCAL"  ? (workspace.localLlmUrl ?? "http://localhost:11434/v1")
           : null,
  };
  await assertSafeAiBaseUrl(aiConfig, workspace.id);

  const healthScore = existing.healthScore ?? 0;
  const techStack = asJson<string[]>(existing.techStack, []);
  const checks: PulseScanCheckInput[] = existing.checks.map((c) => ({
    // Persisted rows carry historical category strings — cast to the current union.
    category: c.category as CheckCategory,
    checkKey: c.checkKey,
    label: c.label,
    status: c.status as PulseScanCheckInput["status"],
    detail: c.detail ?? undefined,
    evidence: c.evidence ?? undefined,
  }));

  // Inject additional context (if provided) by appending to inputDescription
  const inputDescription = [
    existing.inputDescription,
    additionalContext ? `\n\nAdditional context provided by user: ${additionalContext}` : null,
  ].filter(Boolean).join("") || null;

  let llmAnalysis: PulseAnalysisOutput | null = null;
  let aiError: string | null = null;

  try {
    llmAnalysis = await withTimeout(
      analyseWithClaude(
        {
          projectName: existing.projectName,
          inputType: existing.inputType as "URL" | "GITHUB_REPO" | "FREE_TEXT",
          inputUrl: existing.inputUrl,
          inputGithubRepo: existing.inputGithubRepo,
          inputDescription,
          // Resolved, not read raw: a store scan stored before the link decided the
          // platform carries WEB_APP, and re-analysing it as a website repeats the bug.
          platform: (existing.inputType === "URL" ? resolveScanPlatform(existing.inputUrl, existing.platform) : existing.platform) ?? null,
          healthScore,
          techStack,
          checks,
        },
        aiConfig,
        existing.workspaceId,
      ),
      200_000,
      "AI re-analysis",
    );
  } catch (err) {
    const httpStatus = (err as { status?: number })?.status;
    const code = (err as { code?: string })?.code;
    const message = err instanceof Error ? err.message : "";
    if (message.includes("timed out")) {
      aiError = "AI analysis timed out — try again or switch to a faster model in Settings → Integrations.";
    } else if (code === "NO_API_KEY") {
      aiError = err instanceof Error ? err.message : "No API key configured.";
    } else if (httpStatus === 401 || httpStatus === 403) {
      aiError = "AI authentication failed — check your API key in Settings → Integrations.";
    } else {
      aiError = err instanceof Error ? err.message : "AI re-analysis failed.";
    }
  }

  // Regenerate discovery kit if analysis succeeded and this isn't a FREE_TEXT scan
  let discoveryKit: DiscoveryKit | null = null;
  if (llmAnalysis && existing.inputType !== "FREE_TEXT") {
    try {
      discoveryKit = await withTimeout(
        generateDiscoveryKit(
          {
            projectName: existing.projectName,
            projectType: llmAnalysis.projectClassification.type,
            healthScore,
            proposalHook: llmAnalysis.proposalHook,
            executiveSummary: llmAnalysis.executiveSummary,
            criticalGaps: llmAnalysis.criticalGaps,
            buildOpportunities: llmAnalysis.buildOpportunities,
            checks,
          },
          aiConfig,
          existing.workspaceId,
        ),
        80_000,
        "discovery kit",
      );
    } catch {
      // Discovery kit failure is non-fatal — AI analysis still shows
    }
  }

  // Read again: this took minutes, and an AI code review may have written its own part since.
  const fresh = await prisma.pulseScan.findUnique({ where: { id: scanId }, select: { agentData: true } });
  const updated = await prisma.pulseScan.update({
    where: { id: scanId },
    data: {
      // Only what was written this time. A failed try used to blank the write-up it was replacing.
      ...(llmAnalysis ? { llmAnalysis: llmAnalysis as unknown as Prisma.InputJsonValue } : {}),
      ...(discoveryKit ? { discoveryData: discoveryKit as unknown as Prisma.InputJsonValue } : {}),
      agentData: {
        ...(((fresh ?? existing).agentData as object) ?? {}),
        aiError: aiError ?? undefined,
      } as unknown as Prisma.InputJsonValue,
    },
    include: pulseInclude,
  });

  return serializePulseScan(updated);
}

/** Race a promise against a hard timeout. Rejects with a clear error message if the timeout fires first. */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms),
    ),
  ]);
}

/**
 * Run a scan's analysis reading GitHub as the scan's own workspace (§353): Gitwork's server token
 * for Gitwork, the business's connected token (or none) for anyone else.
 */
export async function runAnalysis(...[id, input, ...rest]: Parameters<typeof runAnalysisAsWorkspace>) {
  const owner = await prisma.pulseScan.findUnique({ where: { id }, select: { workspaceId: true } });
  const { withWorkspaceGithub } = await import("@/server/github-scope");
  return withWorkspaceGithub(owner?.workspaceId, () => runAnalysisAsWorkspace(id, cleanAddress(input), ...rest));
}

async function runAnalysisAsWorkspace(
  scanId: string,
  input: {
    inputType: "URL" | "GITHUB_REPO" | "FREE_TEXT";
    inputUrl?: string;
    inputGithubRepo?: string;
    inputDescription?: string;
    projectName: string;
    platform?: string;
    clientId?: string;
    competitorUrls?: string[];
    testEmail?: string;
    testPassword?: string;
  },
  aiConfig: { provider: "ANTHROPIC" | "OPENAI" | "GEMINI" | "LOCAL"; apiKey: string | null; model: string; baseUrl: string | null },
) {
  // This run's identity: the scan's `startedAt` when it began. Retry stamps a new
  // `startedAt` on the same row, so a run that was cancelled and then retried can tell
  // it has been superseded. Without this, Cancel → Retry let the OLD run (still working
  // in the background) write its checks into the retried scan and mark it COMPLETED.
  // Every write below is conditional on the scan still being RUNNING for THIS run.
  // (Exact Date equality is safe: `startedAt` is a Prisma DateTime, stored as timestamp(3).)
  let runStartedAt: Date | undefined;
  const thisRun = (): Prisma.PulseScanWhereInput => ({ id: scanId, status: "RUNNING", ...(runStartedAt ? { startedAt: runStartedAt } : {}) });
  const isCurrentRun = async () => (await prisma.pulseScan.count({ where: thisRun() })) > 0;
  try {
    // Guard: if a previous runAnalysis for this scan is somehow still running,
    // bail out early rather than corrupting results with double-writes.
    const staleScan = await prisma.pulseScan.findUnique({
      where: { id: scanId },
      select: { status: true, startedAt: true, targetMarkets: true, workspaceId: true, projectName: true, agentData: true },
    });
    // Set when the scan was made (createPulseScanRecord), and agentData is written whole below.
    const carried = (staleScan?.agentData as { scoringChanged?: boolean } | null)?.scoringChanged ? { scoringChanged: true } : {};
    if (staleScan && staleScan.status !== "RUNNING") return;
    runStartedAt = staleScan?.startedAt;
    const workspaceId = staleScan?.workspaceId;
    // The platform the scan RUNS and is REPORTED as. See createPulseScanRecord.
    const platform = input.inputType === "URL" ? resolveScanPlatform(input.inputUrl, input.platform) : input.platform;
    let projectName = staleScan?.projectName ?? input.projectName;
    // User-declared markets the product serves (drives compliance filtering + scorecard).
    const declaredMarkets = (Array.isArray(staleScan?.targetMarkets) ? staleScan!.targetMarkets : [])
      .filter((m): m is string => typeof m === "string")
      .filter(isJurisdictionCode) as JurisdictionCode[];
    // If it's been RUNNING for more than 4 minutes before we even start the
    // heavy work, something went very wrong — mark it failed immediately.
    // (maxDuration = 300s, so at 4 min we've used 80% of the budget already.)
    const staleLimitMs = 4 * 60 * 1000;
    if (staleScan && Date.now() - staleScan.startedAt.getTime() > staleLimitMs) {
      await prisma.pulseScan.updateMany({
        where: thisRun(),
        data: {
          status: "FAILED",
          completedAt: new Date(),
          errorCode: "TIMEOUT",
          errorMessage: "Scan exceeded the 5-minute time limit and was automatically cancelled.",
        },
      });
      return;
    }

    // ─── CHECKS phase ─────────────────────────────────────────────────────────
    // Run the AI-FREE deterministic core, persisting each wave of checks as it
    // lands so SSE clients fill in live. AI is fully decoupled and runs AFTER.
    const persistChecks = async (batch: PulseScanCheckInput[]) => {
      // A cancelled (or cancelled-then-retried) scan is no longer this run's to write to.
      if (!(await isCurrentRun())) return;
      await prisma.pulseScanCheck.createMany({
        data: batch.map((check) => ({
          scanId,
          category: check.category,
          checkKey: check.checkKey,
          label: check.label,
          status: check.status,
          detail: check.detail ?? null,
          evidence: check.evidence ?? null,
          sortOrder: check.sortOrder ?? 0,
          confidence: check.confidence ?? null,
          confidenceReason: check.confidenceReason ?? null,
          trustBucket: check.trustBucket ?? null,
          severity: check.severity ?? null,
          evidenceStrength: check.evidenceStrength ?? null,
          scoreEligible: check.scoreEligible ?? true,
          // Was dropped here, so completeness recomputed from stored rows
          // disagreed with the value this very scan recorded.
          completenessEligible: check.completenessEligible ?? false,
          controlId: check.controlId ?? null,
          detectorStatus: check.detectorStatus ?? null,
          detectorDetail: check.detectorDetail ?? null,
        })),
      });
    };

    let allChecks: PulseScanCheckInput[];
    let techStack: string[] = [];
    let detectedMarkets: JurisdictionCode[] = [];
    let codeInsights: CodeAgentInsights | null = null;
    let codeHealth: CodeHealthReport | null = null;
    let deployInsights: DeployAgentInsights | null = null;
    let browserInsights: BrowserAgentInsights | null = null;
    let speedLab: SpeedLab | null = null;
    let cookies: CookieInventory | null = null;
    let fixFacts: FixFacts | null = null;
    let productMap: ProductMap | null = null;
    let evidence: ScanEvidence | null = null;
    let pages: ScanPages | null = null;
    let images: CapturedImage[] = [];
    let visualInsights: VisualAgentInsights | null = null;
    let collectorExecutions: CollectorExecution[] = [];
    let relevance: ScoreBreakdown["relevance"] | undefined;
    // The platform the scan RAN as — detection's answer for a repo or store link.
    let executedPlatform: string | undefined;
    // A description has no artefact behind it: no checks, so no score and no verdict.
    // It used to be stored as 0/100 and "INCONCLUSIVE · coverage 0%", which reads as a
    // failed product rather than as "nothing was measured".
    const isDescription = input.inputType === "FREE_TEXT";

    const checkPolicy = workspaceId ? await loadCheckPolicy(workspaceId) : undefined;

    if (input.inputType === "FREE_TEXT") {
      // There is no executable artefact behind a description. Keep this path to
      // AI synthesis only; URL, repository and custom evidence checks would all
      // claim verification that cannot have occurred.
      allChecks = [];
    } else {
      const lite = await runScan({
        inputType: input.inputType,
        url: input.inputUrl,
        githubRepo: input.inputGithubRepo,
        platform,
        includePageSpeed: true,
        checkPolicy,
        // §430: Gitwork's VERCEL_TOKEN reads deployments only for Gitwork's own scans.
        useEnvVercelToken: await isGitworkWorkspace(workspaceId),
        targetMarkets: declaredMarkets.length > 0 ? declaredMarkets : undefined,
        onChecks: persistChecks,
      });
      allChecks = lite.checks;
      // A repository Pulse could not open has nothing to score. It used to finish as a completed
      // scan of 0/100, which read as a terrible product and dragged the project's trend down.
      const unread = input.inputType === "GITHUB_REPO" ? unreadableRepo(allChecks) : undefined;
      if (unread) throw Object.assign(new Error(unreadableRepoMessage(input.inputGithubRepo ?? "the repository", unread.detail)), { code: "REPO_UNREADABLE" });
      // A scan of the site and its code together can better an answer it has already stored
      // (the site could not say, the code could). Swap those rows for the final answer.
      if (lite.replaced.length > 0 && (await isCurrentRun())) {
        await prisma.pulseScanCheck.deleteMany({ where: { scanId, checkKey: { in: lite.replaced.map((c) => c.checkKey) } } });
        await persistChecks(lite.replaced);
      }
      techStack = lite.techStack;
      codeInsights = lite.codeInsights;
      codeHealth = lite.codeHealth;
      if (codeHealth && staleScan?.workspaceId && input.inputGithubRepo) {
        codeHealth = await enrichCodeHealth(codeHealth, { scanId, workspaceId: staleScan.workspaceId, repo: input.inputGithubRepo });
      }
      deployInsights = lite.deployInsights;
      browserInsights = lite.browserInsights;
      speedLab = lite.speedLab;
      cookies = lite.cookies;
      fixFacts = lite.fixFacts;
      productMap = lite.productMap;
      ({ evidence, pages, images } = lite);
      detectedMarkets = lite.detectedMarkets;
      collectorExecutions = lite.collectorExecutions;
      relevance = lite.relevance;
      executedPlatform = lite.executionPlatform;
      // Store what the scan actually assessed. An iOS repo picked as "Web app" ran as iOS;
      // filing it as WEB_APP made the report, the AI write-up and the benchmark describe a
      // website. The selection is still visible in the coverage note.
      if (executedPlatform && executedPlatform !== platform) {
        await prisma.pulseScan.updateMany({ where: thisRun(), data: { platform: executedPlatform } });
      }
      // A store link: file the scan under the app's own name once the listing says it.
      if (lite.appName && input.inputUrl && isPlaceholderStoreName(projectName, input.inputUrl)) {
        projectName = lite.appName;
        await prisma.pulseScan.updateMany({ where: thisRun(), data: { projectName } });
      }
    }

    const healthScore = calculateHealthScore(allChecks);
    // Nothing was read, so there is no score, and nothing for an AI to write about.
    const unread = unreadFromChecks(allChecks);
    // Jurisdiction compliance: effective markets = declared (authoritative) else
    // auto-detected. Scorecard + score breakdown are deterministic (no AI).
    const effectiveMarkets = resolveTargetMarkets(declaredMarkets, detectedMarkets).effective;
    const complianceScorecard = computeComplianceScorecard(allChecks, effectiveMarkets);
    // Coverage explains completeness, so it travels with it rather than dying
    // inside the collector-completeness check's evidence JSON.
    const scoreBreakdown = {
      ...computeScoreBreakdown(allChecks),
      ...(collectorExecutions.length > 0 ? { collectors: collectorCoverage(collectorExecutions) } : {}),
      ...(relevance ? { relevance } : {}),
    };
    // The release decision. Deterministic and computed from the checks and the
    // coverage above — no model output reaches it. Stored WITH its policy version,
    // so a scan read months later says which rules produced its answer rather than
    // being silently re-judged by whatever the policy has since become.
    // Judged as what was scanned: a store link as the app it lists (release-decision.ts).
    if (!isDescription) {
      scoreBreakdown.gate = evaluateReleaseGate(allChecks, scoreBreakdown, resolveGatePolicy({
        targetUrl: input.inputUrl,
        inputType: input.inputType,
        platform: executedPlatform ?? platform,
        apiTarget: relevance?.target === "api",
        withSource: input.inputType === "URL" && Boolean(input.inputGithubRepo),
      }));
    }

    // Compute AI Maturity Score (0–4) from AI Readiness check pass rate.
    // Only set when AI Readiness checks actually ran (not all SKIPPED).
    const aiReadinessChecks = allChecks.filter(
      (c) => c.category === "AI Readiness" && c.status !== "SKIPPED",
    );
    const aiMaturityScore: number | null =
      aiReadinessChecks.length > 0
        ? (() => {
            const passes = aiReadinessChecks.filter((c) => c.status === "PASS").length;
            if (passes <= 2) return 0;
            if (passes <= 4) return 1;
            if (passes <= 6) return 2;
            if (passes <= 8) return 3;
            return 4;
          })()
        : null;

    // The pictures first, so they are there when the findings that point at them appear. A scan
    // that cannot store them is still a whole scan.
    if (input.inputType === "URL" && workspaceId && (await isCurrentRun())) {
      await saveScanImages(scanId, workspaceId, images).catch((e) => console.error("[pulse] the scan's pictures were not saved", e instanceof Error ? e.message : e));
    }

    // Mark the deterministic phase done. status stays RUNNING — the UI now shows
    // the full checks view + a "checks complete, AI analysis running" state,
    // instead of waiting for the LLM. Browser/PSI checks are already persisted.
    const checksDone = await prisma.pulseScan.updateMany({
      where: thisRun(),
      data: {
        healthScore: isDescription || unread ? null : healthScore,
        checksCompletedAt: new Date(),
        techStack: techStack as unknown as Prisma.InputJsonValue,
        agentData: { ...carried, codeInsights, codeHealth, deployInsights, browserInsights, speedLab, cookies, evidence, pages, productMap, ...fixFactsForAgentData(fixFacts) } as unknown as Prisma.InputJsonValue,
        detectedMarkets: detectedMarkets.length > 0 ? (detectedMarkets as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        complianceScorecard: complianceScorecard.length > 0 ? (complianceScorecard as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        scoreBreakdown: isDescription ? Prisma.JsonNull : (scoreBreakdown as unknown as Prisma.InputJsonValue),
      },
    });
    if (checksDone.count === 0) return; // cancelled, or superseded by a retry

    // Wave D1 — Visual Quality scan (best-effort). Kick off now so its screenshot +
    // vision call run concurrently with the AI synthesis below; awaited before the
    // final persist. URL scans only; gated to the Anthropic provider inside the agent.
    // A web PAGE only: a screenshot critique of Apple's listing page or of a JSON response
    // says nothing about the product.
    const visualPromise: Promise<VisualAgentInsights | null> =
      input.inputType === "URL" && input.inputUrl && !unread && !detectStoreTarget(input.inputUrl) && relevance?.target !== "api"
        ? runVisualAgent(input.inputUrl, aiConfig, workspaceId).catch(() => null)
        : Promise.resolve(null);

    // ─── ANALYSING phase ──────────────────────────────────────────────────────
    // Competitor scans (deterministic) run in parallel with AI synthesis below.
    const competitorScanPromise: Promise<CompetitorScanSummary[]> =
      input.competitorUrls && input.competitorUrls.length > 0
        ? Promise.all(
            input.competitorUrls.map(async (url) => {
              try {
                const resolvedUrl = (await assertScannableUrl(url)).url;
                const result = await withTimeout(runUrlChecks(resolvedUrl), 90_000, `competitor scan for ${resolvedUrl}`);
                const score = unreadFromChecks(result.checks) ? null : calculateHealthScore(result.checks);
                const pass = result.checks.filter((c) => c.status === "PASS").length;
                const warn = result.checks.filter((c) => c.status === "WARN").length;
                const fail = result.checks.filter((c) => c.status === "FAIL").length;
                return { url: resolvedUrl, healthScore: score, checksPass: pass, checksWarn: warn, checksFail: fail, techStack: result.techStack };
              } catch {
                return { url, healthScore: null, checksPass: 0, checksWarn: 0, checksFail: 0, techStack: [] };
              }
            }),
          )
        : Promise.resolve([]);

    // Auth scan — if test credentials provided, log in and capture authenticated content.
    // This runs in parallel with competitor work via Promise.all below.
    // Credentials are NEVER stored — only the extracted page content is passed to the AI.
    let authContent: AuthPageContent | null = null;
    if (!unread && input.testEmail && input.testPassword && input.inputType === "URL" && input.inputUrl) {
      try {
        const authResult = await withTimeout(
          runAuthAgent(input.inputUrl, input.testEmail, input.testPassword),
          28_000,
          "Auth scan",
        );
        if (authResult) {
          authContent = authResult;
        }
      } catch {
        // Auth scan is best-effort — never let it block the main scan
      }
    }

    // Wrap the LLM call so a bad key / wrong model / no key / timeout never
    // wipes out the Phase 1 checks. On failure analysis is null (no mock shown).
    // Hard limit: 200s — covers Opus on a slow API day (typically 90-160s for full response).
    async function safeAnalyse(): Promise<{ analysis: PulseAnalysisOutput | null; aiError: string | null }> {
      if (unread) return { analysis: null, aiError: null };
      try {
        const analysis = await withTimeout(
          analyseWithClaude(
            {
              projectName,
              inputType: input.inputType,
              inputUrl: input.inputUrl ?? null,
              inputGithubRepo: input.inputGithubRepo ?? null,
              inputDescription: input.inputDescription ?? null,
              platform: executedPlatform ?? platform ?? null,
              healthScore,
              techStack,
              checks: allChecks,
              authContent,
            },
            aiConfig,
            workspaceId,
          ),
          200_000,
          "AI analysis",
        );
        return { analysis, aiError: null };
      } catch (err) {
        const httpStatus = (err as { status?: number })?.status;
        const code = (err as { code?: string })?.code;
        const message = err instanceof Error ? err.message : "";
        let aiError: string;
        if (message.includes("timed out")) {
          aiError = "AI analysis timed out — the API took too long to respond. Technical checks and scores are accurate. Try re-running or switching to a faster model (claude-sonnet) in Settings → Integrations.";
        } else if (code === "NO_API_KEY") {
          aiError = err instanceof Error ? err.message : "No API key configured.";
        } else if (httpStatus === 401 || httpStatus === 403) {
          aiError = "AI authentication failed — check your API key in Settings → Integrations.";
        } else if (httpStatus === 404) {
          aiError = `AI model not found — '${aiConfig.model}' is not a valid model ID for ${aiConfig.provider}. Update the model name in Settings → Integrations.`;
        } else if (httpStatus === 429) {
          aiError = "AI rate limit hit — quota exhausted. Wait a minute or switch to a different provider in Settings.";
        } else {
          aiError = err instanceof Error ? err.message : "AI analysis unavailable.";
        }
        return { analysis: null, aiError };
      }
    }

    const [{ analysis: llmAnalysis, aiError }, competitorScans] = await Promise.all([
      safeAnalyse(),
      withTimeout(competitorScanPromise, 120_000, "competitor scans").catch(() => [] as CompetitorScanSummary[]),
    ]);

    // Discovery kit and competitor comparison require a successful LLM analysis.
    const runDiscovery = input.inputType !== "FREE_TEXT" && llmAnalysis !== null;

    const [discoveryKit, competitorComparison] = await Promise.all([
      runDiscovery
        ? withTimeout(
            generateDiscoveryKit(
              {
                projectName,
                projectType: llmAnalysis!.projectClassification.type,
                healthScore,
                proposalHook: llmAnalysis!.proposalHook,
                executiveSummary: llmAnalysis!.executiveSummary,
                criticalGaps: llmAnalysis!.criticalGaps,
                buildOpportunities: llmAnalysis!.buildOpportunities,
                checks: allChecks,
              },
              aiConfig,
              workspaceId,
            ),
            80_000,
            "discovery kit",
          ).catch(() => null)
        : Promise.resolve(null),
      competitorScans.length > 0 && llmAnalysis !== null
        ? withTimeout(
            generateCompetitorComparison(
              { projectName, mainScore: healthScore, mainTechStack: techStack, competitors: competitorScans },
              aiConfig,
              workspaceId,
            ),
            65_000,
            "competitor comparison",
          ).catch(() => null)
        : Promise.resolve(null),
    ]);

    const competitorData: CompetitorData | null =
      competitorScans.length > 0
        ? { scans: competitorScans, comparison: competitorComparison }
        : null;

    // Visual scan resolves alongside the AI synthesis — collect it (best-effort).
    visualInsights = await visualPromise;

    // Phase 2: persist AI analysis and mark COMPLETED. Deterministic checks +
    // browser/PSI checks were already persisted incrementally in the CHECKS phase.
    const current = await prisma.pulseScan.findFirst({
      where: thisRun(),
      select: { status: true, workspaceId: true, workspace: { select: { pulsePricingConfig: true } } },
    });
    if (!current) return;

    // Deterministic dev-tier pricing bands from the AI effort estimate (GBP, rate-card-grounded).
    let pricingBands: PricingBand[] = [];
    if (llmAnalysis?.engagementEstimate && current.workspaceId) {
      pricingBands = await computePricingBandsForWorkspace(
        current.workspaceId,
        current.workspace?.pulsePricingConfig ?? null,
        llmAnalysis.engagementEstimate,
      ).catch(() => []);
    }

    const completed = await prisma.pulseScan.updateMany({
      where: thisRun(),
      data: {
        status: "COMPLETED",
        completedAt: new Date(),
        llmAnalysis: llmAnalysis
          ? ({ ...llmAnalysis, ...(aiMaturityScore !== null ? { aiMaturityScore } : {}) } as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        discoveryData: discoveryKit ? (discoveryKit as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        competitorData: competitorData ? (competitorData as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        pricingBands: pricingBands.length > 0 ? (pricingBands as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        // Authenticated page signals are intentionally ephemeral. They are
        // locally redacted, used for this synthesis call, and never persisted.
        agentData: { ...carried, codeInsights, codeHealth, deployInsights, browserInsights, speedLab, cookies, evidence, pages, productMap, ...fixFactsForAgentData(fixFacts), visualInsights, aiError: aiError ?? undefined } as unknown as Prisma.InputJsonValue,
      },
    });
    if (completed.count === 0) return; // cancelled or retried while the AI was running

    // Closed-loop proof: if the previous scan of this same target had a Starter linked, record
    // the before→after score delta. Best-effort — recordStarterOutcomeIfApplicable never throws.
    await recordStarterOutcomeIfApplicable(scanId);

    // Scan → Action reconciliation: if this scan is linked to a client, any
    // open task created from a check that now PASSes is auto-closed. Best-effort
    // — never let it fail the scan write. Matched by metadata.pulseCheckKey.
    if (input.clientId) {
      try {
        const scanMeta = await prisma.pulseScan.findUnique({
          where: { id: scanId },
          select: { workspaceId: true },
        });
        if (scanMeta) {
          const passingKeys = allChecks.filter((c) => c.status === "PASS").map((c) => c.checkKey);
          await reconcilePulseTasksAfterScan(scanMeta.workspaceId, input.clientId, passingKeys);
        }
      } catch {
        // best-effort
      }
    }

    // Push notification — best-effort, must not throw or the scan write looks
    // failed to the caller. Audience is the triggering user (manual scan) or
    // the whole workspace (monitor/webhook scan).
    try {
      const finalScan = await prisma.pulseScan.findUnique({
        where: { id: scanId },
        select: {
          id: true,
          workspaceId: true,
          triggeredByUserId: true,
          projectName: true,
          healthScore: true,
          previousHealthScore: true,
          checks: { where: { status: "FAIL" }, select: { id: true } },
        },
      });
      // A monitor's run that couldn't open the site is its own alert's to tell, once (monitor.ts).
      if (finalScan && !(unread && !finalScan.triggeredByUserId)) {
        await sendPulseScanCompletedPush({
          scanId: finalScan.id,
          workspaceId: finalScan.workspaceId,
          triggeredByUserId: finalScan.triggeredByUserId,
          projectName: finalScan.projectName,
          healthScore: finalScan.healthScore,
          unread: Boolean(unread),
          previousHealthScore: finalScan.previousHealthScore,
          failedCheckCount: finalScan.checks.length,
        });
      }
    } catch (pushError) {
      console.warn("[pulse] scan-completed push failed", pushError);
    }
  } catch (error) {
    if (!(await isCurrentRun())) return;

    const httpStatus = (error as { status?: number })?.status;
    let errorCode = "ANALYSIS_FAILED";
    let message: string;

    if (httpStatus === 429) {
      errorCode = "RATE_LIMITED";
      message = "AI rate limit hit — your API quota is exhausted. Wait a minute and try again, or switch to a different AI provider in Settings.";
    } else if (httpStatus === 401 || httpStatus === 403) {
      errorCode = "AUTH_FAILED";
      message = "AI authentication failed — check your API key in Settings → Integrations.";
    } else {
      if ((error as { code?: string })?.code === "REPO_UNREADABLE") errorCode = "REPO_UNREADABLE";
      message = error instanceof Error ? error.message : "Unknown error";
    }

    const failed = await prisma.pulseScan.updateMany({
      where: thisRun(),
      data: {
        status: "FAILED",
        completedAt: new Date(),
        errorCode,
        errorMessage: message,
      },
    });
    if (failed.count === 0) return;

    // Push notification for scan failure — best-effort, same audience logic.
    try {
      const failedScan = await prisma.pulseScan.findUnique({
        where: { id: scanId },
        select: {
          id: true,
          workspaceId: true,
          triggeredByUserId: true,
          projectName: true,
          errorMessage: true,
        },
      });
      // As above: a repository a monitor can't read is said once, by the monitor.
      if (failedScan && !(errorCode === "REPO_UNREADABLE" && !failedScan.triggeredByUserId)) {
        await sendPulseScanFailedPush({
          scanId: failedScan.id,
          workspaceId: failedScan.workspaceId,
          triggeredByUserId: failedScan.triggeredByUserId,
          projectName: failedScan.projectName,
          errorMessage: failedScan.errorMessage,
        });
        dispatchNotification({
          event: "pulse.scan_failed",
          workspaceId: failedScan.workspaceId,
          target: failedScan.triggeredByUserId
            ? { kind: "users", userIds: [failedScan.triggeredByUserId] }
            : { kind: "permission", permission: "pulse.manage" },
          title: `${failedScan.projectName} — scan failed`,
          body: failedScan.errorMessage?.slice(0, 140) ?? null,
          actionUrl: `/app/pulse/${failedScan.id}/report`,
          groupKey: `pulse.scan_failed:${failedScan.id}`,
        });
      }
    } catch (pushError) {
      console.warn("[pulse] scan-failed push failed", pushError);
    }
  }
}


/**
 * Turn a completed scan into a draft proposal. `actor` is the operator who clicked
 * "Generate proposal" — it sets the document's owner + "Prepared by". Optional so the
 * unattended/API-key path still works; then it falls back to the workspace owner.
 */
export async function generateProposalFromScan(
  scanId: string,
  actor?: DocumentOwnerIdentity & { id?: string },
): Promise<string> {
  const scan = await prisma.pulseScan.findUnique({
    where: { id: scanId },
    include: { client: { select: { name: true } } },
  });

  if (!scan || scan.status !== "COMPLETED") {
    throw new Error("Scan not found or not yet completed.");
  }

  if (scan.generatedProposalId) {
    return scan.generatedProposalId;
  }

  // The proposal lands in the scan's own workspace. The bootstrap owner and default template
  // are only fallbacks: the owner when there's no actor (API key), the template as the base.
  const workspace = { id: scan.workspaceId };
  const { user, template: gitworkTemplate } = await ensureBaseRecords();
  // Gitwork's stock proposal template for Gitwork; another business its own, or none (§270).
  const template = await starterTemplateFor(workspace.id, "PROPOSAL", async () => gitworkTemplate);

  const llm = asJson<PulseAnalysisOutput | null>(scan.llmAnalysis, null);

  const pricingBands = asJson<PricingBand[] | null>(scan.pricingBands, null);
  const sectionPayload = buildSectionPayload(scan, llm);
  const costPayload = buildCostPayload(llm, pricingBands);
  const timelinePayload = buildTimelinePayload(llm);

  const document = await prisma.document.create({
    data: {
      workspaceId: workspace.id,
      ownerId: actor?.id ?? user.id,
      templateId: template?.id ?? null,
      documentType: "PROPOSAL",
      status: "DRAFT",
      title: `${scan.projectName} — Pulse Proposal`,
      productName: scan.projectName,
      clientName: scan.client?.name ?? null,
      summary: llm?.executiveSummary ?? "",
      version: "v1.0",
      metadata: {
        client: scan.client?.name ?? "",
        // "Prepared by" = whoever generated it; the workspace owner only when there's no
        // per-user identity (unattended API-key call). Editable afterwards.
        owner: resolveDocumentOwnerName(actor, user.name),
        version: "v1.0",
        notes: "",
        internalComments: `Auto-generated from Pulse scan ${scanId}`,
        productSignOff: false,
        techSignOff: false,
        approvalChecked: false,
      } as unknown as Prisma.InputJsonValue,
      sections: { create: sectionPayload },
      costLineItems: costPayload.length > 0 ? { create: costPayload } : { create: getDefaultCostsPayload() },
      timelinePhases: timelinePayload.length > 0 ? { create: timelinePayload } : { create: getDefaultTimelinePayload() },
      links: { create: getDefaultLinkPayload() },
      ctas: { create: getDefaultCtaPayload() },
      assets: { create: getDefaultAssetPayload() },
    },
  });

  await prisma.pulseScan.update({
    where: { id: scanId },
    data: { generatedProposalId: document.id },
  });

  return document.id;
}

function buildSectionPayload(
  scan: { projectName: string; inputUrl: string | null; inputGithubRepo: string | null; healthScore: number | null; techStack: Prisma.JsonValue },
  llm: PulseAnalysisOutput | null,
): Prisma.DocumentSectionCreateWithoutDocumentInput[] {
  const techStack = asJson<string[]>(scan.techStack, []);

  const defaultSections = getDefaultSectionPayload();

  const overrides: Record<string, Record<string, unknown>> = {
    cover: {
      proposalTitle: `${scan.projectName} — Development Proposal`,
      productName: scan.projectName,
      subtitle: "Prepared by Gitwork",
    },
    introduction: {
      statement: llm?.proposalHook ?? `We've completed a technical audit of ${scan.projectName} and identified clear opportunities to strengthen and scale the product.`,
      summary: llm?.executiveSummary ?? "",
    },
    product_overview: {
      platformDescription: llm?.healthNarrative ?? `${scan.projectName} is a product that has been audited using Gitwork Pulse.`,
      audience: "",
      valueProposition: llm?.buildOpportunities?.[0]?.description ?? "",
    },
  };

  const sections: Prisma.DocumentSectionCreateWithoutDocumentInput[] = defaultSections.map((s) => {
    const data = overrides[s.key] ? { ...(s.data as Record<string, unknown>), ...overrides[s.key] } : s.data;
    return { ...s, data: data as unknown as Prisma.InputJsonValue };
  });

  // Add a Pulse Audit Results section after product_overview
  const insertAfter = sections.findIndex((s) => (s.data as Record<string, unknown>)?.platformDescription !== undefined);
  const auditSection: Prisma.DocumentSectionCreateWithoutDocumentInput = {
    key: "audit_results" as string,
    title: "Audit Results",
    description: "Health check findings from Gitwork Pulse.",
    sortOrder: insertAfter >= 0 ? insertAfter + 1 : 3,
    isVisible: true,
    data: {
      healthScore: scan.healthScore ?? 0,
      techStack,
      projectUrl: scan.inputUrl ?? scan.inputGithubRepo ?? "",
      criticalGaps: llm?.criticalGaps?.slice(0, 6) ?? [],
      strengths: llm?.strengths?.slice(0, 4) ?? [],
      techDebt: llm?.techDebt?.slice(0, 4) ?? [],
    } as unknown as Prisma.InputJsonValue,
  };

  // Re-sort
  sections.splice(insertAfter >= 0 ? insertAfter + 1 : 3, 0, auditSection);
  return sections.map((s, i) => ({ ...s, sortOrder: i }));
}

function buildCostPayload(
  llm: PulseAnalysisOutput | null,
  pricingBands?: PricingBand[] | null,
): Prisma.CostLineItemCreateWithoutDocumentInput[] {
  const items: Prisma.CostLineItemCreateWithoutDocumentInput[] = [];

  // Seed a real engagement line from the deterministic pricing band (default 2 devs)
  // — days @ blended day rate — so the proposal opens with a defensible number
  // instead of £0. The opportunity lines below become £0 scope/inclusions.
  const band = pricingBands?.find((b) => b.devs === 2) ?? pricingBands?.[0];
  if (band && band.blendedDayRateGbp > 0) {
    const midPrice = Math.round((band.priceLowGbp + band.priceHighGbp) / 2);
    const days = Math.max(1, Math.round(midPrice / band.blendedDayRateGbp));
    items.push({
      category: "Engagement",
      itemName: `Pulse engagement — ${band.devs} dev${band.devs > 1 ? "s" : ""} · ~${band.weeksLow}–${band.weeksHigh} wks`,
      description: `Indicative from the Pulse scan: ${band.devs}-developer team to take this product to production. ${days} dev-days @ £${band.blendedDayRateGbp}/day (blended). Refine scope before sending.`,
      quantity: new Prisma.Decimal(days),
      unitCost: new Prisma.Decimal(band.blendedDayRateGbp),
      subtotal: new Prisma.Decimal(days * band.blendedDayRateGbp),
      costKind: "ONE_OFF" as const,
      sortOrder: 0,
    });
  }

  if (llm?.buildOpportunities?.length) {
    const sorted = [...llm.buildOpportunities].sort((a, b) => {
      const bv = { HIGH: 3, MEDIUM: 2, LOW: 1 };
      return (bv[b.businessValue] ?? 0) - (bv[a.businessValue] ?? 0);
    });
    sorted.slice(0, 8).forEach((opp, i) => {
      items.push({
        category: opp.category,
        itemName: opp.title,
        description: opp.description,
        quantity: new Prisma.Decimal(1),
        unitCost: new Prisma.Decimal(0),
        subtotal: new Prisma.Decimal(0),
        costKind: "ONE_OFF" as const,
        sortOrder: items.length + i,
      });
    });
  }

  return items;
}

function buildTimelinePayload(llm: PulseAnalysisOutput | null): Prisma.TimelinePhaseCreateWithoutDocumentInput[] {
  if (!llm?.scalingRoadmap?.length) return [];

  return llm.scalingRoadmap.map((phase, i) => ({
    name: phase.title,
    duration: phase.duration,
    summary: `Phase ${phase.phase}: ${phase.title}`,
    deliverables: phase.goals as unknown as Prisma.InputJsonValue,
    sortOrder: i,
    viewMode: "LIST" as const,
  }));
}
