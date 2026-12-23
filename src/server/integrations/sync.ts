/**
 * Which connections sync, and when (CLAUDE.md §193, §445). The cron calls `runDueSyncs` every five
 * minutes; "Sync now" and a just-completed connect link call `runConnectionSync` directly.
 */

import { prisma } from "@/lib/prisma";
import { PROVIDERS, providerInfo, runsOnSchedule } from "@/lib/integrations/providers";
import { runConnectionSync } from "@/server/integrations/engine";
import { ACTIVE_WORKSPACE } from "@/server/workspaces/gate";

export { runConnectionSync, type SyncOutcome } from "@/server/integrations/engine";

const SCHEDULED = PROVIDERS.filter((p) => runsOnSchedule(p.id)).map((p) => p.id);

/** Every live connection, one after another (each holds its own claim, so overlaps are skipped). */
export async function runDueSyncs(): Promise<{ connections: number; synced: number; busy: number; failed: number }> {
  const now = Date.now();
  const all = await prisma.integrationConnection.findMany({
    where: { status: "CONNECTED", provider: { in: SCHEDULED }, scopeKey: { not: null }, client: { workspace: ACTIVE_WORKSPACE } }, // §368
    select: { id: true, provider: true, lastSyncedAt: true, lastSyncStats: true, lastSyncError: true, updatedAt: true },
    orderBy: { lastSyncedAt: { sort: "asc", nulls: "first" } },
  });
  // Some tools count our calls and stop answering (§448), so theirs are spaced out. One that was
  // cut short, or is starting from the beginning, isn't held up.
  const due = all.filter((c) => {
    const every = providerInfo(c.provider).every;
    const cutShort = (c.lastSyncStats as { partial?: unknown } | null)?.partial === true;
    const starting = !c.lastSyncedAt && !c.lastSyncError;
    // `updatedAt` moves on every run, a failed one too: failing isn't a reason to ask more often.
    return !every || starting || cutShort || now - c.updatedAt.getTime() >= every * 60_000 - 60_000;
  });
  const summary = { connections: due.length, synced: 0, busy: 0, failed: 0 };
  for (const { id } of due) {
    try {
      const r = await runConnectionSync(id);
      if (r.status === "synced") summary.synced++;
      else if (r.status === "busy") summary.busy++;
    } catch (err) {
      summary.failed++;
      console.error("[integrations] sync failed", { id, error: (err as Error).message });
    }
  }
  return summary;
}
