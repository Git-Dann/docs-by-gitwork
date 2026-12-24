/**
 * "Check again": look at the live product once more and say whether a problem has gone, without
 * a full scan, a new report or any AI (§476).
 *
 * The scan itself stays as it was. Its checks and score are the record of what was found that
 * day (a Countermark can be struck from them), so the new answers live beside it on
 * `agentData.recheck`. A new scan is what moves the score.
 */
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { recheckResults, settleRecheck, RECHECK_STALE_MS } from "@/lib/pulse-recheck";
import { loadCheckPolicy } from "@/server/check-config";
import { withWorkspaceGithub } from "@/server/github-scope";
import { relevanceRuleFor } from "@/server/pulse-checks/check-relevance";
import { isJurisdictionCode } from "@/server/pulse-checks/jurisdictions";
import { SPEED_LAB_KEYS } from "@/server/pulse-speed/checks";
import { runScan } from "@/server/pulse-lite/combined-scan";
import type { PulseRecheck } from "@/types/pulse-recheck";

export interface RecheckScan {
  id: string;
  workspaceId: string;
  inputType: string;
  inputUrl: string | null;
  inputGithubRepo: string | null;
  platform: string | null;
  targetMarkets: string[];
  checks: { checkKey: string; status: string }[];
}

/** Does this check read the code or the live site? Null: it may be either. */
function readsCode(checkKey: string): boolean | null {
  const surface = relevanceRuleFor(checkKey)?.surface;
  if (!surface || surface === "META" || surface === "STANDARDS_CATALOG") return null;
  return surface.startsWith("REPO_");
}

/** The smallest look that answers for these checks. */
export function partFor(keys: readonly string[], scan: Pick<RecheckScan, "inputUrl" | "inputGithubRepo">): PulseRecheck["part"] {
  if (!scan.inputGithubRepo) return "site";
  if (!scan.inputUrl) return "code";
  const kinds = new Set(keys.map(readsCode));
  if (kinds.size === 1 && kinds.has(true)) return "code";
  if (kinds.size === 1 && kinds.has(false)) return "site";
  return "both";
}

/** Every open problem the chosen look can answer, so one run settles more than one row. */
export function keysToSettle(keys: readonly string[], part: PulseRecheck["part"], checks: RecheckScan["checks"]): string[] {
  const alsoAnswered = checks
    .filter((c) => c.status === "FAIL" || c.status === "WARN")
    .map((c) => c.checkKey)
    .filter((k) => part === "both" || readsCode(k) === (part === "code"));
  return [...new Set([...keys, ...alsoAnswered])];
}

export async function readRecheck(scanId: string, workspaceId: string): Promise<PulseRecheck | null> {
  const row = await prisma.pulseScan.findFirst({ where: { id: scanId, workspaceId }, select: { agentData: true } });
  return settleRecheck((row?.agentData as { recheck?: unknown } | null)?.recheck);
}

/** Start one, unless one is already going. Null when it lost. */
export async function claimRecheck(scan: RecheckScan, keys: readonly string[]): Promise<PulseRecheck | null> {
  const before = await readRecheck(scan.id, scan.workspaceId);
  const next: PulseRecheck = {
    status: "RUNNING", runId: randomUUID(), startedAt: new Date().toISOString(), part: partFor(keys, scan), error: null, results: before?.results ?? {},
  };
  const alive = new Date(Date.now() - RECHECK_STALE_MS).toISOString();
  // One statement that touches only its own key: other writers hold their own copy of agentData.
  const n = await prisma.$executeRaw`
    UPDATE "PulseScan"
    SET "agentData" = jsonb_set(CASE WHEN jsonb_typeof("agentData") = 'object' THEN "agentData" ELSE '{}'::jsonb END, '{recheck}', ${JSON.stringify(next)}::jsonb)
    WHERE "id" = ${scan.id} AND "workspaceId" = ${scan.workspaceId}
      AND NOT (COALESCE("agentData"->'recheck'->>'status', '') = 'RUNNING' AND COALESCE("agentData"->'recheck'->>'startedAt', '') > ${alive})`;
  return n === 1 ? next : null;
}

async function save(scanId: string, value: PulseRecheck): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "PulseScan"
    SET "agentData" = jsonb_set(CASE WHEN jsonb_typeof("agentData") = 'object' THEN "agentData" ELSE '{}'::jsonb END, '{recheck}', ${JSON.stringify(value)}::jsonb)
    WHERE "id" = ${scanId} AND COALESCE("agentData"->'recheck'->>'runId', ${value.runId}) = ${value.runId}`;
}

/** Run it. Never throws: what went wrong is saved where the page will read it. */
export async function runRecheck(scan: RecheckScan, claim: PulseRecheck, keys: readonly string[]): Promise<void> {
  try {
    const checkPolicy = await loadCheckPolicy(scan.workspaceId);
    const site = claim.part !== "code" && scan.inputUrl ? scan.inputUrl : undefined;
    const markets = scan.targetMarkets.filter(isJurisdictionCode);
    const speed = keys.some(isSpeedKey);
    const result = await withWorkspaceGithub(scan.workspaceId, () => runScan({
      inputType: site ? "URL" : "GITHUB_REPO",
      url: site,
      githubRepo: claim.part !== "site" ? scan.inputGithubRepo ?? undefined : undefined,
      platform: scan.platform ?? undefined,
      // Read the page the way the scan did, or an app drawn by JavaScript would "fail" again.
      renderJs: true,
      includePageSpeed: speed,
      measureSpeed: speed,
      captureEvidence: false,
      targetMarkets: markets.length > 0 ? markets : undefined,
      checkPolicy,
    }));
    const settled = keysToSettle(keys, claim.part, scan.checks);
    await save(scan.id, { ...claim, status: "IDLE", results: { ...claim.results, ...recheckResults(settled, result.checks) } });
  } catch (error) {
    const why = error instanceof Error && error.message ? error.message.slice(0, 240) : "Pulse could not reach the product.";
    await save(scan.id, { ...claim, status: "FAILED", error: why }).catch(() => {});
  }
}

/** A question only a speed measurement can answer: Google's own readings, or Pulse's speed lab. */
function isSpeedKey(key: string): boolean {
  return /^(?:psi|crux)_/.test(key) || SPEED_LAB_KEYS.has(key);
}
