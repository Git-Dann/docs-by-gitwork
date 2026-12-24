/**
 * Where a review lives: `agentData.review` on its scan. No schema change.
 *
 * Several things write `agentData` (browser analysis, discovery, re-analysis), each holding its own
 * copy, so a review must change only its own key. That is one `jsonb_set` statement, taken under
 * the same per-scan lock `run-browser` holds between its read and its write.
 */

import { prisma } from "@/lib/prisma";
import type { PulseReview } from "@/types/pulse";

/** A run that has not touched its record for this long has died with its server. */
export const STALE_AFTER_MS = 5 * 60_000;

const DIED = "The review stopped part-way, most likely because Foundry restarted. Run it again.";

/** A run that failed. An earlier finished review comes back rather than being lost with it. */
export function failed(review: PulseReview, why: string, now = new Date()): PulseReview {
  if (review.previous) return { ...review.previous, error: `The latest run did not finish, so this is the one before it. ${why}` };
  return { ...review, status: "FAILED", completedAt: now.toISOString(), progress: null, error: why };
}

/** A run nobody is running any more reads as failed. */
export function settle(review: PulseReview | null, now = Date.now()): PulseReview | null {
  if (!review || review.status !== "RUNNING") return review;
  const touched = Date.parse(review.updatedAt);
  if (Number.isFinite(touched) && now - touched < STALE_AFTER_MS) return review;
  return { ...failed(review, DIED), ...(review.previous ? {} : { completedAt: review.completedAt }) };
}

export function reviewFrom(agentData: unknown): PulseReview | null {
  const r = (agentData as { review?: unknown } | null)?.review as PulseReview | undefined;
  return r && typeof r === "object" && typeof r.status === "string" && Array.isArray(r.findings) ? r : null;
}

export async function readReview(scanId: string, workspaceId: string): Promise<PulseReview | null> {
  const row = await prisma.pulseScan.findFirst({ where: { id: scanId, workspaceId }, select: { agentData: true } });
  return settle(reviewFrom(row?.agentData));
}

/** Start a run, unless one is already going. False when it lost. */
export async function claimReview(scanId: string, review: PulseReview): Promise<boolean> {
  const alive = new Date(Date.now() - STALE_AFTER_MS).toISOString();
  const json = JSON.stringify(review);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pulse-run-browser:${scanId}`}))`;
    const n = await tx.$executeRaw`
      UPDATE "PulseScan"
      SET "agentData" = jsonb_set(CASE WHEN jsonb_typeof("agentData") = 'object' THEN "agentData" ELSE '{}'::jsonb END, '{review}', ${json}::jsonb)
      WHERE "id" = ${scanId}
        AND NOT (COALESCE("agentData"->'review'->>'status', '') = 'RUNNING' AND COALESCE("agentData"->'review'->>'updatedAt', '') > ${alive})`;
    return n === 1;
  });
}

/**
 * Save a run's record. Only while it is still this run's: a newer run, once started, owns it. A
 * record that has vanished (another writer put back an older copy of `agentData`) is written again.
 * `runId` is the run doing the saving, which is not the review's own when an earlier one is put back.
 */
export async function saveReview(scanId: string, review: PulseReview, runId = review.runId): Promise<boolean> {
  const json = JSON.stringify(review);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pulse-run-browser:${scanId}`}))`;
    const n = await tx.$executeRaw`
      UPDATE "PulseScan"
      SET "agentData" = jsonb_set(CASE WHEN jsonb_typeof("agentData") = 'object' THEN "agentData" ELSE '{}'::jsonb END, '{review}', ${json}::jsonb)
      WHERE "id" = ${scanId}
        AND COALESCE("agentData"->'review'->>'runId', ${runId}) = ${runId}`;
    return n === 1;
  });
}
