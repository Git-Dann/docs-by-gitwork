/** The stored scan a deploy gate measures a new build against (§476). */
import { prisma } from "@/lib/prisma";
import type { FindingState } from "@/lib/pulse-findings";
import type { IssueCheck } from "@/lib/pulse-issues";
import { targetKey, targetOf } from "@/lib/pulse-projects";
import { relevanceRuleFor } from "@/server/pulse-checks/check-relevance";
import { ecosystemOf } from "@/server/pulse-checks/ecosystem";
import { withGuidance } from "@/server/pulse-checks/guidance";
import { loadFindingStates } from "@/server/pulse-findings";
import type { ProjectViewer } from "@/server/pulse-project-access";
import { scoreFacts } from "@/server/pulse-score-facts";

export interface PulseBaseline {
  scanId: string;
  scannedAt: string;
  healthScore: number | null;
  /** The rules the score was worked out by. */
  scoreVersion: string | null;
  scanVersion: string;
  checks: IssueCheck[];
  states: FindingState[];
}

/**
 * The newest finished scan of `compareTo`, preferring one that looked at the same things (a site,
 * or a site with its code). When only the other kind exists the shared part is still compared, and
 * `note` says what could not be. A reason in words when there is no scan at all.
 */
export async function loadBaseline(
  workspaceId: string,
  compareTo: string,
  withCode: boolean,
  /** For a caller who may not see every client: a scan they can't open is not theirs to compare with. */
  canSee?: (scanId: string) => Promise<boolean>,
  viewer: ProjectViewer = null,
): Promise<{ baseline: PulseBaseline; note: string | null } | { baseline: null; reason: string }> {
  const target = targetOf(compareTo);
  const key = targetKey(target);
  const rows = await prisma.pulseScan.findMany({
    where: { workspaceId, status: "COMPLETED", ...(target.inputUrl ? { inputUrl: { not: null } } : { inputUrl: null, inputGithubRepo: { not: null } }) },
    orderBy: { completedAt: "desc" },
    take: 1_000,
    select: { id: true, clientId: true, inputType: true, inputUrl: true, inputGithubRepo: true, projectName: true },
  });
  let same = rows.filter((r) => targetKey(r) === key);
  if (canSee) {
    const seen = await Promise.all(same.slice(0, 50).map((r) => canSee(r.id)));
    same = same.filter((_, i) => seen[i]);
  }
  // A scan that could not open its subject is nothing to compare with.
  const facts = await scoreFacts(same.map((r) => r.id));
  same = same.filter((r) => !facts.get(r.id)?.unread);
  const alike = same.find((r) => Boolean(r.inputGithubRepo) === (withCode || !target.inputUrl));
  const row = alike ?? same[0];
  if (!row) {
    return { baseline: null, reason: `There is no finished scan of ${compareTo} in Foundry to compare with. Scan it once in Foundry, then this gate can say what a change made worse.` };
  }
  const note = alike ? null
    : withCode ? "The earlier scan read the site without its code, so problems in the code can't be put down to this change."
    : "This run read the site only. The earlier scan also read the code, and that part was left out of the comparison.";
  const scan = await prisma.pulseScan.findUniqueOrThrow({
    where: { id: row.id },
    select: {
      healthScore: true, completedAt: true, createdAt: true, scanVersion: true, techStack: true, platform: true,
      checks: { select: { checkKey: true, label: true, category: true, status: true, detail: true, evidence: true, confidence: true, trustBucket: true } },
    },
  });
  // Decisions as they stand today: a risk accepted this morning is accepted for this build.
  const states = (await loadFindingStates(workspaceId, [{ targetKey: key, clientId: row.clientId, asOf: new Date() }], viewer)).get(key)?.states ?? [];
  // A site-only run says nothing about the code, and a check answered from the code last time is
  // not the same question asked of the page.
  const comparable = !alike && !withCode ? scan.checks.filter((c) => !relevanceRuleFor(c.checkKey)?.surface.startsWith("REPO_")) : scan.checks;
  return {
    note,
    baseline: {
      scanId: row.id, scannedAt: (scan.completedAt ?? scan.createdAt).toISOString(), healthScore: scan.healthScore, scoreVersion: facts.get(row.id)?.scoreVersion ?? null, scanVersion: scan.scanVersion,
      checks: withGuidance(comparable, ecosystemOf(scan)), states,
    },
  };
}
