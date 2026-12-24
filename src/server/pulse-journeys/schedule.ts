/**
 * Scheduled journeys. One at a time, oldest first, each claimed with a conditional write so two
 * scheduler ticks that overlap can't both walk it. A suspended business's are left alone (§368).
 */
import { prisma } from "@/lib/prisma";
import { ACTIVE_WORKSPACE } from "@/server/workspaces/gate";
import type { RunStatus } from "@/lib/pulse-journeys/steps";
import { announceBreak, announceStuck } from "./alerts";
import { EVERY_MS, isDue, worthRetrying } from "./due";
import { closeLostRuns, createRun, executeRun } from "./store";

export async function runScheduledJourney(id: string, claimedAt: Date | null, execute: typeof executeRun = executeRun): Promise<RunStatus | null> {
  const claim = await prisma.pulseJourney.updateMany({ where: { id, claimedAt, isActive: true, frequency: { not: "OFF" }, workspace: ACTIVE_WORKSPACE }, data: { claimedAt: new Date() } });
  if (claim.count !== 1) return null;
  const journey = await prisma.pulseJourney.findUnique({ where: { id } });
  if (!journey) return null;
  const first = await execute(await createRun(journey, "SCHEDULE"));
  if (first === "COULD_NOT_RUN") await announceStuck(id);
  if (!worthRetrying(journey, first)) return first;
  const retryId = await createRun(journey, "RETRY");
  const second = await execute(retryId);
  if (second === "FAILED") await announceBreak(id, retryId);
  return second;
}

/** Everything due, within the scheduler's time. What doesn't fit goes first next time. */
export async function runDueJourneys(options: { now?: number; budgetMs?: number; execute?: typeof executeRun } = {}): Promise<{ due: number; ran: number; passed: number; failed: number; couldNotRun: number; lost: number }> {
  const started = Date.now();
  const now = options.now ?? started;
  const budgetMs = options.budgetMs ?? 150_000;
  const lost = await closeLostRuns(now);
  const rows = await prisma.pulseJourney.findMany({
    where: { isActive: true, frequency: { not: "OFF" }, workspace: ACTIVE_WORKSPACE, OR: [{ claimedAt: null }, { claimedAt: { lte: new Date(now - EVERY_MS.HOURLY!) } }] },
    select: { id: true, frequency: true, claimedAt: true },
    orderBy: { claimedAt: { sort: "asc", nulls: "first" } },
  });
  const due = rows.filter((r) => isDue(r, now));
  const out = { due: due.length, ran: 0, passed: 0, failed: 0, couldNotRun: 0, lost };
  for (const j of due) {
    if (Date.now() - started > budgetMs) break;
    let status: RunStatus | null = null;
    try {
      status = await runScheduledJourney(j.id, j.claimedAt, options.execute);
    } catch (e) {
      console.warn(`[pulse-journeys] scheduled journey ${j.id}: ${(e as Error).name}`);
      status = "COULD_NOT_RUN";
    }
    if (!status) continue;
    out.ran += 1;
    if (status === "PASSED") out.passed += 1;
    else if (status === "FAILED") out.failed += 1;
    else out.couldNotRun += 1;
  }
  return out;
}
