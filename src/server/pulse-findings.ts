import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { targetKey } from "@/lib/pulse-projects";
import type { ReportDecisions } from "@/lib/pulse-report-issues";
import { buildFindings, findingFingerprint, type FindingDecision, type FindingState, type FindingTask } from "@/lib/pulse-findings";
import { buildIssues, issueTask, openIssueCounts, type CountableCheck, type PulseIssue } from "@/lib/pulse-issues";
import { ecosystemOf, type Ecosystem } from "@/server/pulse-checks/ecosystem";
import { withGuidance } from "@/server/pulse-checks/guidance";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { decisionKeys, projectViewer, viewerOfScan, type ProjectViewer } from "@/server/pulse-project-access";
import { createTask } from "@/server/tasks";

/**
 * Storage for Pulse findings: the team's decision about each finding, and the board task
 * it was sent to, per project (see src/lib/pulse-findings.ts for the rules). Every function
 * takes a scan id the caller has already been allowed to see (`requireScanAccess`), and works
 * on that scan's PROJECT, so a decision made on one scan carries to the next. Seeing the scan is
 * not enough to share the project's decisions: `viewer` settles that (pulse-project-access.ts).
 */

class FindingError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

const SCAN_SELECT = {
  id: true, workspaceId: true, clientId: true, triggeredByUserId: true, createdAt: true, inputUrl: true, inputGithubRepo: true, projectName: true, techStack: true, platform: true,
  checks: { select: { checkKey: true, label: true, category: true, status: true, detail: true, evidence: true, confidence: true, trustBucket: true } },
} as const satisfies Prisma.PulseScanSelect;

async function loadScan(scanId: string) {
  const scan = await prisma.pulseScan.findUnique({ where: { id: scanId }, select: SCAN_SELECT });
  if (!scan) throw new FindingError("Scan not found.", 404);
  return { scan, key: targetKey(scan) };
}

export interface FindingsResponse {
  targetKey: string;
  clientId: string | null;
  states: FindingState[];
  tasks: FindingTask[];
}

/** One project to read findings for: its key, and the client whose board its tasks are on. */
export interface FindingTarget {
  targetKey: string;
  clientId: string | null;
  /** When the scan being read was made: passes after this do not count (an older scan reads as it was). */
  asOf: Date;
}

/**
 * The decisions and board tasks for many projects at once, in a fixed number of queries
 * however many projects there are (the Projects list reads every project's). One scan's
 * read goes through here too, so the list and the scan page cannot disagree.
 */
export async function loadFindingStates(
  workspaceId: string,
  targets: FindingTarget[],
  viewer: ProjectViewer,
): Promise<Map<string, { states: FindingState[]; tasks: FindingTask[] }>> {
  const out = new Map<string, { states: FindingState[]; tasks: FindingTask[] }>();
  if (targets.length === 0) return out;
  const keys = [...new Set(targets.map((t) => t.targetKey))];
  const setKey = await decisionKeys(workspaceId, viewer, keys);
  const clientIds = [...new Set(targets.map((t) => t.clientId).filter((x): x is string => Boolean(x) && (!viewer || viewer.clientIds.includes(x as string))))];

  const [rows, legacy] = await Promise.all([
    prisma.pulseFindingState.findMany({ where: { workspaceId, targetKey: { in: keys.map(setKey) } } }),
    // Tasks made with the older per-check "+ Task" button carry the check key in their
    // metadata but have no state row; they count as sent to the board.
    clientIds.length
      ? prisma.task.findMany({
        where: { clientId: { in: clientIds }, archivedAt: null, metadata: { path: ["source"], equals: "pulse_scan" } },
        select: { id: true, clientId: true, metadata: true },
      })
      : Promise.resolve([]),
  ]);

  const legacyByClient = new Map<string, Map<string, string>>();
  for (const t of legacy) {
    const ck = (t.metadata as Record<string, unknown> | null)?.["pulseCheckKey"];
    if (typeof ck !== "string" || !t.clientId) continue;
    const m = legacyByClient.get(t.clientId) ?? new Map<string, string>();
    if (!m.has(ck)) m.set(ck, t.id);
    legacyByClient.set(t.clientId, m);
  }

  const deciderIds = [...new Set(rows.map((r) => r.decidedById).filter((x): x is string => Boolean(x)))];
  const deciders = deciderIds.length
    ? await prisma.user.findMany({ where: { id: { in: deciderIds } }, select: { id: true, name: true, email: true } })
    : [];
  const nameOf = new Map(deciders.map((u) => [u.id, u.name ?? u.email ?? null]));

  // Did a scan of the same project pass the check after the decision? Then a failure now
  // is a new instance, and the decision reopens (src/lib/pulse-findings.ts staleDecision).
  // One read for every decision on every project being loaded.
  const decided = rows.filter((r) => r.decision && r.decidedAt);
  const passes = decided.length
    ? await prisma.pulseScanCheck.findMany({
      where: {
        checkKey: { in: [...new Set(decided.map((r) => r.checkKey))] },
        status: "PASS",
        scan: {
          workspaceId,
          status: "COMPLETED",
          createdAt: { gt: new Date(Math.min(...decided.map((r) => r.decidedAt!.getTime()))) },
        },
      },
      select: { checkKey: true, scan: { select: { createdAt: true, inputUrl: true, inputGithubRepo: true, projectName: true } } },
    })
    : [];
  const passedSince = (t: FindingTarget, r: { checkKey: string; decision: unknown; decidedAt: Date | null }): boolean => {
    if (!r.decision || !r.decidedAt) return false;
    const after = r.decidedAt.getTime();
    return passes.some((p) => p.checkKey === r.checkKey
      && p.scan.createdAt.getTime() > after
      && p.scan.createdAt.getTime() <= t.asOf.getTime()
      && targetKey(p.scan) === t.targetKey);
  };

  const statesOf = new Map<string, FindingState[]>();
  for (const t of targets) {
    if (statesOf.has(t.targetKey)) continue;
    const legacyByCheck = (t.clientId && legacyByClient.get(t.clientId)) || new Map<string, string>();
    const states: FindingState[] = rows.filter((r) => r.targetKey === setKey(t.targetKey)).map((r) => ({
      checkKey: r.checkKey,
      decision: r.decision,
      note: r.note,
      taskId: r.taskId ?? legacyByCheck.get(r.checkKey) ?? null,
      decidedByName: r.decidedById ? nameOf.get(r.decidedById) ?? null : null,
      decidedAt: r.decidedAt?.toISOString() ?? null,
      reviewAt: r.reviewAt?.toISOString() ?? null,
      fingerprint: r.decisionFingerprint ?? null,
      decisionStatus: r.decisionStatus ?? null,
      passedSinceDecision: passedSince(t, r),
    }));
    const seen = new Set(states.map((s) => s.checkKey));
    for (const [checkKey, taskId] of legacyByCheck) {
      if (!seen.has(checkKey)) states.push({ checkKey, decision: null, note: null, taskId, decidedByName: null, decidedAt: null });
    }
    statesOf.set(t.targetKey, states);
  }

  const taskIds = [...new Set([...statesOf.values()].flat().map((s) => s.taskId).filter((x): x is string => Boolean(x)))];
  const taskRows = taskIds.length
    ? await prisma.task.findMany({
      where: { id: { in: taskIds } },
      select: { id: true, status: true, title: true, client: { select: { slug: true } }, assignees: { select: { name: true, email: true }, take: 1 } },
    })
    : [];
  const taskById = new Map<string, FindingTask>(taskRows.map((t) => [t.id, {
    id: t.id, status: t.status, title: t.title, assigneeName: t.assignees[0]?.name ?? t.assignees[0]?.email ?? null,
    clientSlug: t.client?.slug ?? null,
  }]));

  for (const [key, states] of statesOf) {
    // A task deleted from the board is not "on the board".
    for (const s of states) if (s.taskId && !taskById.has(s.taskId)) s.taskId = null;
    const ids = new Set(states.map((s) => s.taskId).filter(Boolean));
    out.set(key, { states, tasks: [...ids].map((id) => taskById.get(id as string)!) });
  }
  return out;
}

/** The decisions and tasks for the scan's project, as this person may see them. */
export async function getFindingStates(scanId: string, viewer: ProjectViewer): Promise<FindingsResponse> {
  const { scan, key } = await loadScan(scanId);
  const found = (await loadFindingStates(scan.workspaceId, [{ targetKey: key, clientId: scan.clientId, asOf: scan.createdAt }], viewer)).get(key)!;
  return { targetKey: key, clientId: scan.clientId, states: found.states, tasks: found.tasks };
}

type AdverseCheck = CountableCheck & { label: string; category: string; detail: string | null; evidence: string | null };
type AdverseFindings = { checks: AdverseCheck[]; states: FindingState[]; tasks: FindingTask[]; ecosystem: Ecosystem | null };

/**
 * What each project's newest completed scan found and what the team did about it, keyed by
 * scan id. A fixed number of queries for the whole list: the checks of every scan in one read,
 * and the decisions and tasks of every project in `loadFindingStates`.
 */
async function loadAdverseForScans(scanIds: string[], viewer: ProjectViewer): Promise<Map<string, AdverseFindings>> {
  const out = new Map<string, AdverseFindings>();
  if (scanIds.length === 0) return out;
  const scans = await prisma.pulseScan.findMany({
    where: { id: { in: scanIds } },
    select: { id: true, workspaceId: true, clientId: true, createdAt: true, inputUrl: true, inputGithubRepo: true, projectName: true, techStack: true, platform: true },
  });
  if (scans.length === 0) return out;
  // Only failing and warning checks can be open, so only those are read.
  const checks = await prisma.pulseScanCheck.findMany({
    where: { scanId: { in: scans.map((s) => s.id) }, status: { in: ["FAIL", "WARN"] } },
    select: { scanId: true, checkKey: true, label: true, status: true, category: true, confidence: true, trustBucket: true, detail: true, evidence: true },
  });
  const checksOf = new Map<string, AdverseCheck[]>();
  for (const c of checks) checksOf.set(c.scanId, [...(checksOf.get(c.scanId) ?? []), c]);

  const byWorkspace = new Map<string, typeof scans>();
  for (const s of scans) byWorkspace.set(s.workspaceId, [...(byWorkspace.get(s.workspaceId) ?? []), s]);
  for (const [workspaceId, list] of byWorkspace) {
    const found = await loadFindingStates(workspaceId, list.map((s) => ({ targetKey: targetKey(s), clientId: s.clientId, asOf: s.createdAt })), viewer);
    for (const s of list) {
      const f = found.get(targetKey(s));
      out.set(s.id, { checks: checksOf.get(s.id) ?? [], states: f?.states ?? [], tasks: f?.tasks ?? [], ecosystem: ecosystemOf(s) });
    }
  }
  return out;
}

/** Open issues for each project's newest completed scan, keyed by scan id. */
export async function countOpenFindingsForScans(scanIds: string[], viewer: ProjectViewer): Promise<Map<string, { open: number; urgent: number }>> {
  return new Map([...await loadAdverseForScans(scanIds, viewer)].map(([id, f]) => [id, openIssueCounts(f.checks, f.states, f.tasks)]));
}

/** The issues themselves, worded and ranked as the Findings tab has them. */
export async function issuesForScans(scanIds: string[], viewer: ProjectViewer): Promise<Map<string, PulseIssue[]>> {
  return new Map([...await loadAdverseForScans(scanIds, viewer)].map(([id, f]) => [id, buildIssues(withGuidance(f.checks, f.ecosystem), f.states, f.tasks)]));
}

/**
 * Record (or clear, with `null`) a decision about a finding. `alsoKeys` are the other checks
 * of the same issue (src/lib/pulse-issue-groups.ts): one decision covers one problem, however
 * many checks saw it. Keys that are not part of the scan are ignored.
 */
export async function setFindingDecision(
  user: EffectiveUser | null,
  scanId: string,
  checkKey: string,
  decision: FindingDecision | null,
  note: string | null,
  alsoKeys: string[] = [],
  reviewInMonths: number | null = null,
): Promise<void> {
  const { scan, key } = await loadScan(scanId);
  if (!scan.checks.some((c) => c.checkKey === checkKey)) throw new FindingError("That check is not part of this scan.", 404);
  const ownKey = (await decisionKeys(scan.workspaceId, await projectViewer(user), [key]))(key);
  const wanted = new Set([checkKey, ...alsoKeys]);
  const decidedAt = new Date();
  const reviewAt = decision && reviewInMonths ? new Date(decidedAt) : null;
  reviewAt?.setUTCMonth(reviewAt.getUTCMonth() + reviewInMonths!);
  await prisma.$transaction(scan.checks.filter((c) => wanted.has(c.checkKey)).map((check) => {
    const data = {
      decision,
      note: decision ? note?.trim().slice(0, 1000) || null : null,
      // What the decision was made about, so it can reopen when that changes.
      decisionFingerprint: decision ? findingFingerprint(check) : null,
      decisionStatus: decision ? check.status : null,
      decidedById: user?.id ?? null,
      decidedAt,
      reviewAt,
      scanId,
    };
    return prisma.pulseFindingState.upsert({
      where: { workspaceId_targetKey_checkKey: { workspaceId: scan.workspaceId, targetKey: ownKey, checkKey: check.checkKey } },
      create: { workspaceId: scan.workspaceId, targetKey: ownKey, checkKey: check.checkKey, ...data },
      update: data,
    });
  }));
}

/**
 * Put a finding on the linked client's board, with the rest of its issue: one problem is one
 * task, whichever of its checks was clicked. Idempotent: an issue already on the board returns
 * its task rather than adding a second one, and links any check that joined it since.
 */
export async function sendFindingToBoard(user: EffectiveUser, scanId: string, checkKey: string): Promise<{ taskId: string; created: boolean }> {
  const { scan, key } = await loadScan(scanId);
  if (!scan.clientId) throw new FindingError("Link this scan to a client first, so the task has a board to go on.", 400);
  if (!scan.checks.some((c) => c.checkKey === checkKey)) throw new FindingError("That check is not part of this scan.", 404);

  const viewer = await projectViewer(user);
  const ownKey = (await decisionKeys(scan.workspaceId, viewer, [key]))(key);
  const { states, tasks } = await getFindingStates(scanId, viewer);
  const taskOf = new Map(states.map((s) => [s.checkKey, s.taskId]));
  // Grouped without tasks, so a sibling already on the board is still seen as the same issue.
  const issue = buildIssues(withGuidance(scan.checks, ecosystemOf(scan)), states.map((s) => ({ ...s, taskId: null })), []).find((i) => i.checkKeys.includes(checkKey));
  if (!issue) throw new FindingError("Only a failing or warning check can go on the board.", 400);

  const live = new Set(tasks.map((t) => t.id));
  const existing = [checkKey, ...issue.checkKeys].map((k) => taskOf.get(k)).find((id): id is string => Boolean(id && live.has(id)));
  let taskId = existing;
  if (!taskId) {
    const t = issueTask(issue, scan.id);
    taskId = (await createTask(user, { clientId: scan.clientId, title: t.title, description: t.description || undefined, priority: t.priority, metadata: t.metadata })).id;
  }
  const linkTo = taskId;
  await prisma.$transaction(issue.checkKeys.filter((k) => taskOf.get(k) !== linkTo).map((k) =>
    prisma.pulseFindingState.upsert({
      where: { workspaceId_targetKey_checkKey: { workspaceId: scan.workspaceId, targetKey: ownKey, checkKey: k } },
      create: { workspaceId: scan.workspaceId, targetKey: ownKey, checkKey: k, taskId: linkTo, scanId },
      update: { taskId: linkTo, scanId },
    })));
  return { taskId: linkTo, created: !existing };
}

/** The decisions a report needs, and nothing about who made them or why: it can be shared publicly. */
export async function getReportDecisions(scanId: string): Promise<ReportDecisions> {
  const { scan, key } = await loadScan(scanId);
  const { states } = (await loadFindingStates(scan.workspaceId, [{ targetKey: key, clientId: null, asOf: scan.createdAt }], await viewerOfScan(scan))).get(key)!;
  const found = buildFindings(scan.checks, states, []);
  const keys = (stage: string) => found.filter((f) => f.stage === stage).map((f) => f.check.checkKey);
  return { accepted: keys("accepted"), notReal: keys("false_positive") };
}
