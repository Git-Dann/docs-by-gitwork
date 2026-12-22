/**
 * Which archived or hidden clients the job worker's reconcile should queue a Drive archive for.
 *
 * §430: it used to queue every such client with no `archivedToDriveAt`, every minute. A run that
 * ends "skipped" (no backup account connected) never stamps that date, and a FAILED job left the
 * client unstamped too, so the same clients were queued again at once, forever, and `maxAttempts`
 * meant nothing. With `take` and no order, the same first 25 were picked every time and any later
 * client was never reached.
 *
 * Now a client whose archive job finished in the last day, whatever the outcome (succeeded,
 * skipped or failed), waits until the day is up, and the rest are taken oldest first.
 */

import { prisma } from "@/lib/prisma";

export const ARCHIVE_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;

export const archiveDedupeKey = (clientId: string) => `client-archive:${clientId}`;

export async function clientsDueForArchive(workspaceId: string, limit: number, now: Date = new Date()): Promise<Array<{ id: string }>> {
  const recent = await prisma.backgroundJob.findMany({
    where: {
      workspaceId,
      type: "CLIENT_ARCHIVE",
      finishedAt: { gte: new Date(now.getTime() - ARCHIVE_RETRY_AFTER_MS) },
    },
    select: { dedupeKey: true },
  });
  const waiting = [
    ...new Set(
      recent
        .map((j) => j.dedupeKey)
        .filter((k): k is string => Boolean(k?.startsWith("client-archive:")))
        .map((k) => k.slice("client-archive:".length)),
    ),
  ];
  return prisma.workspaceClient.findMany({
    where: {
      workspaceId,
      archivedToDriveAt: null,
      OR: [{ status: "ARCHIVED" }, { hidden: true }],
      ...(waiting.length ? { id: { notIn: waiting } } : {}),
    },
    select: { id: true },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: limit,
  });
}
