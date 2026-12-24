import type { RunStatus } from "@/lib/pulse-journeys/steps";

/** What a run says when no browser came free for it: Pulse's own queue, nothing to do with the site. */
export const NO_TURN = "Pulse's browser was busy with other work, so this one didn't get a turn.";

const MIN = 60_000;
/** A little under the hour and the day, so a ten-minute tick never makes one skip a turn. */
export const EVERY_MS: Record<string, number | null> = { HOURLY: 55 * MIN, DAILY: 23.5 * 60 * MIN, OFF: null };

export function isDue(j: { frequency: string; claimedAt: Date | null }, now: number): boolean {
  const every = EVERY_MS[j.frequency] ?? null;
  return every !== null && (!j.claimedAt || now - j.claimedAt.getTime() >= every);
}

/** Should this failure be tried again and, if it fails again, said out loud? Only for one that has worked and hasn't been reported. */
export function worthRetrying(journey: { lastPassedAt: Date | null; alertedAt: Date | null }, status: RunStatus): boolean {
  return status === "FAILED" && journey.lastPassedAt !== null && journey.alertedAt === null;
}
