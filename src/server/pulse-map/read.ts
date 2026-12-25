import { prisma } from "@/lib/prisma";
import { fixFactsFrom } from "@/lib/pulse-fix-kit/facts";
import { buildIssues } from "@/lib/pulse-issues";
import { parseGithubRepo, safeGithubRequest } from "@/lib/github";
import { withWorkspaceGithub } from "@/server/github-scope";
import { getSignOffs } from "@/server/pulse-signoff";
import { projectViewer } from "@/server/pulse-project-access";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { handoverMarkdown } from "@/lib/pulse-map/handover";
import { isExternalRole } from "@/types/auth";
import type { PulseScanRecord } from "@/types/pulse";
import type { FindingState, FindingTask } from "@/lib/pulse-findings";
import type { ProductMap } from "@/types/pulse-map";

/**
 * A scan's product map. Kept off the scan record, which the public report is also made of: this
 * lists the product's files and settings. A guest gets it only when the repository is public.
 * The caller has already checked that this person may open the scan.
 */
export async function scanProductMap(scanId: string, workspaceId: string, role: string): Promise<ProductMap | null> {
  const scan = await prisma.pulseScan.findFirst({ where: { id: scanId, workspaceId }, select: { agentData: true } });
  const map = (scan?.agentData as { productMap?: ProductMap | null } | null)?.productMap ?? null;
  if (map && isExternalRole(role) && fixFactsFrom(scan?.agentData)?.repo?.private !== false) return null;
  return map;
}

/** How many commits the code has moved on since it was read. Null when that can't be told. */
export async function commitsSinceScan(scanId: string, workspaceId: string): Promise<number | null> {
  const scan = await prisma.pulseScan.findFirst({ where: { id: scanId, workspaceId }, select: { inputGithubRepo: true, agentData: true } });
  const commit = (scan?.agentData as { codeHealth?: { commit?: string | null } | null } | null)?.codeHealth?.commit;
  const repo = scan?.inputGithubRepo ? parseGithubRepo(scan.inputGithubRepo) : null;
  if (!repo || !commit || !/^[0-9a-f]{7,40}$/i.test(commit)) return null;
  // The map does not wait on GitHub: a slow answer is no answer.
  const asked = withWorkspaceGithub(workspaceId, () =>
    safeGithubRequest<{ status?: string; ahead_by?: number } | null>(`/repos/${repo.owner}/${repo.repo}/compare/${commit}...HEAD?per_page=1`, null));
  const answer = await Promise.race([asked, new Promise<null>((done) => setTimeout(() => done(null), 2500))]);
  // Diverged means the history was rewritten: a number would be of something else.
  return answer?.status === "ahead" || answer?.status === "identical" ? answer.ahead_by ?? null : null;
}

/** The document the Handover tab downloads, for a tool that reads it instead (the MCP). */
export async function scanHandover(scan: PulseScanRecord, found: { states: FindingState[]; tasks: FindingTask[] }, user: EffectiveUser): Promise<string> {
  return handoverMarkdown({
    projectName: scan.projectName, url: scan.inputUrl, repo: scan.inputGithubRepo, score: scan.healthScore, scannedAt: scan.completedAt,
    issues: buildIssues(scan.checks, found.states, found.tasks), map: await scanProductMap(scan.id, user.workspaceId, user.role),
    health: scan.codeHealth ?? null, origin: (process.env.NEXTAUTH_URL ?? "https://foundry.gitwork.co.uk").replace(/\/$/, ""), scanId: scan.id, signOffs: await getSignOffs(scan.id, await projectViewer(user)),
  });
}
