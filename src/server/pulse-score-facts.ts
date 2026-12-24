import { prisma } from "@/lib/prisma";
import { unreadFromStored, type Unread } from "@/lib/pulse-unread";

export interface ScoreFacts {
  /** Set when Pulse could not open what it was pointed at, so the stored score means nothing. */
  unread: Unread | null;
  /** The rules the score was worked out by. Null on the oldest scans. */
  scoreVersion: string | null;
}

/**
 * Two small facts out of each scan's stored score breakdown. Read in SQL because the lists cover
 * every scan a business has, and the whole breakdown is a few kilobytes of JSON a row.
 */
export async function scoreFacts(scanIds: string[]): Promise<Map<string, ScoreFacts>> {
  if (scanIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<{ id: string; healthScore: number | null; inputType: string; scoreVersion: string | null; capsApplied: unknown }[]>`
    SELECT "id", "healthScore", "inputType"::text AS "inputType",
           "scoreBreakdown"->>'scoreVersion' AS "scoreVersion", "scoreBreakdown"->'capsApplied' AS "capsApplied"
    FROM "PulseScan" WHERE "id" = ANY(${scanIds})`;
  return new Map(rows.map((r) => [r.id, { unread: unreadFromStored(r), scoreVersion: r.scoreVersion }]));
}

/** The stored score, or null when nothing was read to score. */
export function realScore(healthScore: number | null, facts: ScoreFacts | undefined): number | null {
  return facts?.unread ? null : healthScore;
}
