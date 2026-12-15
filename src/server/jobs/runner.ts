/**
 * Job queue — drain side.
 *
 * `drainJobs` claims due jobs one at a time (atomically, so concurrent drains never double-run a
 * job), dispatches each to its handler, and records the outcome:
 *   - success  → SUCCEEDED, `result` stored, `finishedAt` stamped
 *   - failure  → back to PENDING with backoff (runAt pushed out) until `maxAttempts`, then FAILED
 * A job whose type has no registered handler is dead-lettered immediately (FAILED) so it can't spin.
 *
 * Called by `GET /api/cron/jobs` (host cron on the VPS). Bounded by `limit` per run.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getJobHandler } from "@/server/jobs/handlers";
import { backoffFor } from "@/server/jobs/types";
import { ACTIVE_WORKSPACE } from "@/server/workspaces/gate";

export interface DrainResult {
  claimed: number;
  succeeded: number;
  failed: number;
  rescheduled: number;
}

/**
 * Atomically claim a single PENDING job that's due. Uses a status-guarded `updateMany` so that if
 * another drain grabbed it first, our update matches 0 rows and we move on. Returns the claimed
 * job row, or null when nothing is claimable.
 */
async function claimNext(now: Date) {
  // Look at a small window of due jobs (oldest first) and try to claim one.
  const candidates = await prisma.backgroundJob.findMany({
    // §368: a suspended business's jobs wait, PENDING, until the suspension is lifted.
    where: { status: "PENDING", runAt: { lte: now }, OR: [{ workspaceId: null }, { workspace: ACTIVE_WORKSPACE }] },
    orderBy: { runAt: "asc" },
    take: 10,
    select: { id: true },
  });

  for (const { id } of candidates) {
    const claimed = await prisma.backgroundJob.updateMany({
      where: { id, status: "PENDING" },
      data: { status: "RUNNING", startedAt: now, attempts: { increment: 1 } },
    });
    if (claimed.count === 1) {
      return prisma.backgroundJob.findUnique({ where: { id } });
    }
  }
  return null;
}

/**
 * How long a job may stay RUNNING before it is taken to have died with its process (§353). Each
 * route that drains caps itself at 300s, so half an hour is well past any real run.
 */
export const STALE_RUNNING_MS = 30 * 60_000;

/**
 * Put back jobs left RUNNING by a process that died mid-run: a deploy restarts the container many
 * times a day. Until Dec 2026 nothing did, and `enqueueJob` skips any key with a RUNNING row, so
 * one restart during Foreman or the Curator stopped that agent for good, with every cron still
 * answering 200. A job with attempts left goes back to PENDING; one without is FAILED, saying why.
 */
export async function recoverStaleJobs(now: Date = new Date()): Promise<{ requeued: number; failed: number }> {
  const cutoff = new Date(now.getTime() - STALE_RUNNING_MS);
  const stale = await prisma.backgroundJob.findMany({
    where: { status: "RUNNING", OR: [{ startedAt: { lt: cutoff } }, { startedAt: null }] },
    select: { id: true, attempts: true, maxAttempts: true },
    take: 50,
  });
  let requeued = 0;
  let failed = 0;
  for (const job of stale) {
    const exhausted = job.attempts >= job.maxAttempts;
    // Status-guarded, so a job that finished meanwhile is left alone.
    const res = await prisma.backgroundJob.updateMany({
      where: { id: job.id, status: "RUNNING" },
      data: exhausted
        ? { status: "FAILED", finishedAt: now, lastError: "Stopped mid-run (the server restarted) and has no attempts left." }
        : { status: "PENDING", runAt: now, lastError: "Stopped mid-run (the server restarted); queued again." },
    });
    if (res.count === 1) {
      if (exhausted) failed += 1;
      else requeued += 1;
    }
  }
  return { requeued, failed };
}

export async function drainJobs(opts?: { limit?: number }): Promise<DrainResult> {
  const limit = opts?.limit ?? 10;
  const out: DrainResult = { claimed: 0, succeeded: 0, failed: 0, rescheduled: 0 };
  await recoverStaleJobs();

  for (let i = 0; i < limit; i += 1) {
    const now = new Date();
    const job = await claimNext(now);
    if (!job) break;
    out.claimed += 1;

    const handler = getJobHandler(job.type);
    if (!handler) {
      await prisma.backgroundJob.update({
        where: { id: job.id },
        data: { status: "FAILED", finishedAt: new Date(), lastError: `No handler for type "${job.type}"` },
      });
      out.failed += 1;
      continue;
    }

    try {
      const result = await handler(job.payload as never, job);
      await prisma.backgroundJob.update({
        where: { id: job.id },
        data: {
          status: "SUCCEEDED",
          finishedAt: new Date(),
          lastError: null,
          result: (result ?? undefined) as Prisma.InputJsonValue | undefined,
        },
      });
      out.succeeded += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const exhausted = job.attempts >= job.maxAttempts;
      if (exhausted) {
        await prisma.backgroundJob.update({
          where: { id: job.id },
          data: { status: "FAILED", finishedAt: new Date(), lastError: message.slice(0, 2000) },
        });
        out.failed += 1;
      } else {
        await prisma.backgroundJob.update({
          where: { id: job.id },
          data: {
            status: "PENDING",
            runAt: new Date(Date.now() + backoffFor(job.attempts)),
            lastError: message.slice(0, 2000),
          },
        });
        out.rescheduled += 1;
      }
    }
  }

  return out;
}
