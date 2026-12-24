/**
 * "What if this company's script were gone?" for one scan: who may be tried, one run at a time,
 * and where the answer is kept. The scan's checks and score are never touched.
 */
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { runSpeedWithout } from "@/server/pulse-agents/speed-without-agent";
import { companiesToTry, settleWithout, WITHOUT_STALE_MS } from "@/server/pulse-speed/without";
import type { SpeedLab, SpeedThirdParty } from "@/types/pulse-speed";
import type { SpeedWithout } from "@/types/pulse-speed-without";

export interface WithoutScan { id: string; workspaceId: string; url: string; companies: SpeedThirdParty[] }

/** The address the speed lab measured and the companies it saw there. Null when there is nothing to try. */
export function subjectOf(scan: { id: string; workspaceId: string; agentData: unknown }): WithoutScan | null {
  const lab = (scan.agentData as { speedLab?: SpeedLab | null } | null)?.speedLab;
  if (!lab) return null;
  const companies = companiesToTry(lab.thirdParties);
  return companies.length > 0 ? { id: scan.id, workspaceId: scan.workspaceId, url: lab.url, companies } : null;
}

export async function readSpeedWithout(scanId: string, workspaceId: string): Promise<SpeedWithout | null> {
  const row = await prisma.pulseScan.findFirst({ where: { id: scanId, workspaceId }, select: { agentData: true } });
  return settleWithout((row?.agentData as { speedWithout?: unknown } | null)?.speedWithout);
}

/** Start one, unless one is already going. Null when it lost. */
export async function claimSpeedWithout(scan: WithoutScan): Promise<SpeedWithout | null> {
  const before = await readSpeedWithout(scan.id, scan.workspaceId);
  const next: SpeedWithout = {
    status: "RUNNING", runId: randomUUID(), startedAt: new Date().toISOString(), error: null,
    measuredAt: before?.measuredAt ?? null, loads: before?.loads ?? 0, results: before?.results ?? [],
  };
  const alive = new Date(Date.now() - WITHOUT_STALE_MS).toISOString();
  // One statement that touches only its own key: other writers hold their own copy of agentData.
  const n = await prisma.$executeRaw`
    UPDATE "PulseScan"
    SET "agentData" = jsonb_set("agentData", '{speedWithout}', ${JSON.stringify(next)}::jsonb)
    WHERE "id" = ${scan.id} AND "workspaceId" = ${scan.workspaceId} AND jsonb_typeof("agentData") = 'object'
      AND NOT (COALESCE("agentData"->'speedWithout'->>'status', '') = 'RUNNING' AND COALESCE("agentData"->'speedWithout'->>'startedAt', '') > ${alive})`;
  return n === 1 ? next : null;
}

async function save(scanId: string, value: SpeedWithout): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "PulseScan"
    SET "agentData" = jsonb_set("agentData", '{speedWithout}', ${JSON.stringify(value)}::jsonb)
    WHERE "id" = ${scanId} AND jsonb_typeof("agentData") = 'object' AND "agentData"->'speedWithout'->>'runId' = ${value.runId}`;
}

/** Run it. Never throws: what went wrong is saved where the page will read it. */
export async function runClaimedWithout(scan: WithoutScan, claim: SpeedWithout): Promise<void> {
  try {
    const { loads, results } = await runSpeedWithout(scan.url, scan.companies);
    await save(scan.id, { ...claim, status: "IDLE", measuredAt: new Date().toISOString(), loads, results });
  } catch (error) {
    const why = error instanceof Error && error.message ? error.message.slice(0, 200) : "Pulse could not open the page.";
    await save(scan.id, { ...claim, status: "FAILED", error: why }).catch(() => undefined);
  }
}
