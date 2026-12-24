/**
 * What to work on across every project: each project's serious open issues in one list, in the
 * order to do them. The same issues, order and wording as the Findings tab, so the list and a
 * scan can never disagree. Pure, no AI.
 */
import type { FindingTask } from "@/lib/pulse-findings";
import type { IssueTier, PulseIssue } from "@/lib/pulse-issues";
import type { PulseProject } from "@/lib/pulse-projects";

export interface WorkItem {
  scanId: string;
  checkKey: string;
  project: string;
  projectSlug: string;
  clientId: string | null;
  clientName: string | null;
  title: string;
  tier: Exclude<IssueTier, "P3">;
  effort: PulseIssue["effort"];
  owner: string;
  task: FindingTask | null;
  /** The signed-in person has the task. */
  mine: boolean;
}

const ORDER = { P1: 0, P2: 1 } as const;
const QUICK: Record<NonNullable<PulseIssue["effort"]>, number> = { S: 0, M: 1, L: 2 };

/** One project's part of the list. Nice-to-haves stay on the scan: a list of everything is a list of nothing. */
export function projectWork(project: PulseProject, issues: PulseIssue[], mine: ReadonlySet<string> = new Set()): WorkItem[] {
  if (!project.latestCompletedScanId) return [];
  const out: WorkItem[] = [];
  for (const i of issues) {
    if ((i.view !== "open" && i.view !== "in_progress") || i.tier === "P3") continue;
    const task = i.findings.find((f) => f.task)?.task ?? null;
    out.push({
      scanId: project.latestCompletedScanId, checkKey: i.lead.check.checkKey, project: project.name, projectSlug: project.slug,
      clientId: project.clientId, clientName: project.clientName, title: i.title, tier: i.tier, effort: i.effort, owner: i.owner,
      task, mine: Boolean(task && mine.has(task.id)),
    });
  }
  return out;
}

/** Serious first, and among equals the quick wins first. */
export function sortWork(items: WorkItem[]): WorkItem[] {
  return [...items].sort((a, b) =>
    ORDER[a.tier] - ORDER[b.tier]
    || (a.effort ? QUICK[a.effort] : 1) - (b.effort ? QUICK[b.effort] : 1)
    || a.project.localeCompare(b.project) || a.title.localeCompare(b.title));
}

export type WorkWho = "all" | "mine" | "nobody";
export interface WorkFilters { who: WorkWho; project: string; query: string }

export function filterWork(items: WorkItem[], f: WorkFilters): WorkItem[] {
  const q = f.query.trim().toLowerCase();
  return items.filter((i) =>
    (f.who === "all" || (f.who === "mine" ? i.mine : !i.task?.assigneeName))
    && (f.project === "all" || i.projectSlug === f.project)
    && (!q || `${i.title} ${i.project} ${i.clientName ?? ""} ${i.owner}`.toLowerCase().includes(q)));
}
