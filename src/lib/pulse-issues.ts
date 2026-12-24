/**
 * Issues: what the scan page, the report, the API and the MCP show instead of raw checks.
 *
 * One issue is one problem with one fix. It gathers the failing checks that see the same
 * thing (`pulse-issue-groups.ts`), names the PROBLEM rather than the control, and carries why
 * it matters and how to fix it (hand-written guidance, attached by the server). Nothing here
 * changes a check, the score or the release gate: it is a reading of them.
 *
 * Pure, and free of the guidance tables themselves (they are large and server-only), so the
 * browser, the server and the demo build the same list.
 */

import { computePriority, type PriorityTier } from "@/server/pulse-checks/priority";
import { DERIVED_STANDARDS, isDerivedRestatement } from "@/server/pulse-checks/standards-derived";
import { ownerFor } from "./pulse-owner";
import { issueIdOf, rankInGroup } from "./pulse-issue-groups";
import {
  FINDING_VIEWS,
  buildFindings,
  type Finding,
  type FindingCheck,
  type FindingState,
  type FindingTask,
  type FindingView,
} from "./pulse-findings";

export interface IssueGuidance {
  problem: string;
  why: string;
  fix: string;
  effort: "S" | "M" | "L";
}

export interface IssueCheck extends FindingCheck {
  confidence?: string | null;
  trustBucket?: string | null;
  guidance?: IssueGuidance | null;
}

export type IssueTier = Exclude<PriorityTier, null>;

export interface PulseIssue<C extends IssueCheck = IssueCheck> {
  /** The group, or the check key when the check stands alone. Stable between scans. */
  id: string;
  view: FindingView;
  /** The problem, as a headline. */
  title: string;
  why: string | null;
  fix: string | null;
  effort: IssueGuidance["effort"] | null;
  owner: string;
  category: string;
  tier: IssueTier;
  score: number;
  /** FAIL when any of its checks fails. */
  status: string;
  /** The finding that names it. */
  lead: Finding<C>;
  /** Every finding in it, the lead first. */
  findings: Finding<C>[];
  checkKeys: string[];
  /** Formal standards controls (WCAG, OWASP...) the same evidence also fails. */
  standards: number;
}

/** The three groups a list of issues is read in, in plain words. */
export const TIER_WORDS: Record<IssueTier, { title: string; hint: string }> = {
  P1: { title: "Fix first", hint: "Serious and confirmed. Sort these before anything else." },
  P2: { title: "Fix next", hint: "Real problems that will cost you users, trust or time." },
  P3: { title: "Nice to have", hint: "Improvements and polish. Safe to leave until the rest is done." },
};
export const TIERS: IssueTier[] = ["P1", "P2", "P3"];

export const EFFORT_WORDS: Record<IssueGuidance["effort"], string> = { S: "Minutes", M: "Hours", L: "Days" };

/** Control ids by the live check that refutes them, to count what an issue also fails. */
const CONTROLS_BY_CHECK = new Map<string, string[]>();
for (const d of DERIVED_STANDARDS) {
  for (const key of d.refutedBy) CONTROLS_BY_CHECK.set(key, [...(CONTROLS_BY_CHECK.get(key) ?? []), d.controlId]);
}

const TIER_ORDER: Record<IssueTier, number> = { P1: 0, P2: 1, P3: 2 };

function priorityOf(check: IssueCheck): { score: number; tier: IssueTier } {
  const p = computePriority(check as unknown as Parameters<typeof computePriority>[0]);
  return { score: p.score, tier: p.tier ?? "P3" };
}

function viewOf(f: Finding): FindingView {
  return FINDING_VIEWS.find((v) => v.stages.includes(f.stage))!.id;
}

/**
 * A label states the good state, so it cannot head a list of problems on its own. Used only
 * for a check with no guidance (an old recorded scan, or one that passes now).
 */
function fallbackTitle(f: Finding<IssueCheck>): string {
  return f.check.label;
}

/** Failing checks with a date on them: the site and its email stop that day, so they lead their tier. */
const DEADLINE_KEYS = new Set(["domain_registration_expiry", "ssl_valid"]);
const hasDeadline = (i: PulseIssue<IssueCheck>) => i.findings.some((f) => f.check.status === "FAIL" && DEADLINE_KEYS.has(f.check.checkKey));

/** Group findings into issues, worst first. A derived standards row never makes one. */
export function groupIssues<C extends IssueCheck>(findings: Finding<C>[]): PulseIssue<C>[] {
  const buckets = new Map<string, Finding<C>[]>();
  for (const f of findings) {
    if (isDerivedRestatement(f.check.checkKey)) continue;
    const key = `${viewOf(f)}:${issueIdOf(f.check.checkKey)}`;
    buckets.set(key, [...(buckets.get(key) ?? []), f]);
  }
  const issues: PulseIssue<C>[] = [];
  for (const [key, members] of buckets) {
    const view = key.slice(0, key.indexOf(":")) as FindingView;
    // Named by the group's own order, but a failure outranks a warning: the title must be
    // true of the worst thing in the group.
    const sorted = [...members].sort((a, b) =>
      Number(b.check.status === "FAIL") - Number(a.check.status === "FAIL")
      || rankInGroup(a.check.checkKey) - rankInGroup(b.check.checkKey));
    const lead = sorted[0]!;
    const priorities = sorted.map((f) => priorityOf(f.check));
    const tier = priorities.reduce<IssueTier>((best, p) => (TIER_ORDER[p.tier] < TIER_ORDER[best] ? p.tier : best), "P3");
    const g = lead.check.guidance ?? null;
    issues.push({
      id: key.slice(key.indexOf(":") + 1),
      view,
      title: g?.problem ?? fallbackTitle(lead),
      why: g?.why ?? null,
      fix: g?.fix ?? null,
      effort: g?.effort ?? null,
      owner: ownerFor(lead.check.category),
      category: lead.check.category,
      tier,
      score: Math.max(...priorities.map((p) => p.score)),
      status: sorted.some((f) => f.check.status === "FAIL") ? "FAIL" : lead.check.status,
      lead,
      findings: sorted,
      checkKeys: sorted.map((f) => f.check.checkKey),
      standards: new Set(sorted.flatMap((f) => CONTROLS_BY_CHECK.get(f.check.checkKey) ?? [])).size,
    });
  }
  return issues.sort((a, b) =>
    TIER_ORDER[a.tier] - TIER_ORDER[b.tier]
    || Number(hasDeadline(b)) - Number(hasDeadline(a))
    || b.score - a.score
    || Number(b.status === "FAIL") - Number(a.status === "FAIL")
    || a.title.localeCompare(b.title));
}

/** Every issue of a scan, from its checks and what the team decided. */
export function buildIssues<C extends IssueCheck>(
  checks: C[],
  states: FindingState[] = [],
  tasks: FindingTask[] = [],
  previouslyAdverse: ReadonlySet<string> = new Set(),
): PulseIssue<C>[] {
  return groupIssues(buildFindings(checks, states, tasks, previouslyAdverse));
}

export function openIssues<C extends IssueCheck>(issues: PulseIssue<C>[]): PulseIssue<C>[] {
  return issues.filter((i) => i.view === "open");
}

export function countIssuesByView(issues: PulseIssue[]): Record<FindingView, number> {
  const counts = { open: 0, in_progress: 0, fixed: 0, dismissed: 0, unchecked: 0 } as Record<FindingView, number>;
  for (const i of issues) counts[i.view] += 1;
  return counts;
}

export function countIssuesByTier(issues: PulseIssue[]): Record<IssueTier, number> {
  const counts: Record<IssueTier, number> = { P1: 0, P2: 0, P3: 0 };
  for (const i of issues) counts[i.tier] += 1;
  return counts;
}

/** A check as far as the open/urgent counts need it. Priority reads category and certainty. */
export interface CountableCheck {
  checkKey: string;
  status: string;
  category?: string | null;
  confidence?: string | null;
  trustBucket?: string | null;
  detail?: string | null;
  evidence?: string | null;
}

/**
 * How many issues a scan has open, and how many of those come first (P1), by the same rules
 * the Findings tab groups and ranks with. Used where only the numbers are wanted (the
 * Projects list), so a project can never read "on track" beside urgent findings the scan
 * page lists first.
 */
export function openIssueCounts(checks: CountableCheck[], states: FindingState[], tasks: FindingTask[]): { open: number; urgent: number } {
  const full = checks.map((c) => ({
    checkKey: c.checkKey, status: c.status, label: c.checkKey, category: c.category ?? "",
    detail: c.detail ?? null, evidence: c.evidence ?? null, confidence: c.confidence ?? null, trustBucket: c.trustBucket ?? null,
  }));
  const open = openIssues(buildIssues(full, states, tasks));
  return { open: open.length, urgent: open.filter((i) => i.tier === "P1").length };
}

/** The task an issue becomes when it is sent to the client's board. */
export function issueTask(issue: PulseIssue, scanId: string): { title: string; description: string; priority: "HIGH" | "MEDIUM"; metadata: Record<string, unknown> } {
  const found = [...new Set(issue.findings.map((f) => [f.check.detail, f.check.evidence].filter(Boolean).join("\n")).filter(Boolean))];
  return {
    title: `[Pulse] ${issue.title}`,
    description: [
      issue.why,
      issue.fix && `How to fix: ${issue.fix}`,
      found.length > 0 && `What Pulse saw:\n${found.join("\n\n")}`,
    ].filter(Boolean).join("\n\n"),
    priority: issue.tier === "P1" || issue.status === "FAIL" ? "HIGH" : "MEDIUM",
    metadata: { source: "pulse_scan", pulseScanId: scanId, pulseCheckKey: issue.lead.check.checkKey, pulseCheckKeys: issue.checkKeys, pulseCategory: issue.category },
  };
}
