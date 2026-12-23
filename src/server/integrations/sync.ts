/**
 * Which connections sync, and when (CLAUDE.md §193, §445). The cron calls `runDueSyncs` every five
 * minutes; "Sync now" and a just-completed connect link call `runConnectionSync` directly.
 */

import { prisma } from "@/lib/prisma";
import { PROVIDERS, providerInfo, runsOnSchedule } from "@/lib/integrations/providers";
import { NUDGE_AFRESH, NUDGE_ALL, runConnectionSync, runWaiting } from "@/server/integrations/engine";
import { askToBeTold, HOOK_PROVIDERS, HOOK_RENEW_DAYS, hooksPossible } from "@/server/integrations/hooks";
import { ACTIVE_WORKSPACE } from "@/server/workspaces/gate";

export { runConnectionSync, type SyncOutcome } from "@/server/integrations/engine";

const SCHEDULED = PROVIDERS.filter((p) => runsOnSchedule(p.id)).map((p) => p.id);

/** Every live connection, one after another (each holds its own claim, so overlaps are skipped). */
export async function runDueSyncs(): Promise<{ connections: number; synced: number; busy: number; failed: number }> {
  const now = Date.now();
  const all = await prisma.integrationConnection.findMany({
    where: { status: "CONNECTED", provider: { in: SCHEDULED }, scopeKey: { not: null }, client: { workspace: ACTIVE_WORKSPACE } }, // §368
    select: { id: true, provider: true, lastSyncedAt: true, lastSyncStats: true, lastSyncError: true, lastPulledAt: true, updatedAt: true },
    orderBy: { lastSyncedAt: { sort: "asc", nulls: "first" } },
  });
  // Some tools count our calls and stop answering (§448), so theirs are spaced out. One that was
  // cut short, or is starting from the beginning, isn't held up.
  const due = all.filter((c) => {
    const every = providerInfo(c.provider).every;
    const cutShort = (c.lastSyncStats as { partial?: unknown } | null)?.partial === true;
    const starting = !c.lastSyncedAt && !c.lastSyncError;
    // Set as a run starts, so a failed one counts too: failing isn't a reason to ask more often.
    return !every || starting || cutShort || now - (c.lastPulledAt ?? c.updatedAt).getTime() >= every * 60_000 - 60_000;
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

/** What's waiting on one connection, or all of it when the tool couldn't say which. */
export async function syncWaiting(connectionId: string): Promise<void> {
  const found = await runWaiting(connectionId);
  if (found.status !== "everything") return;
  const ran = await runConnectionSync(connectionId, { full: found.full });
  // Something else got in first, which may have started before the change: ask again next minute.
  if (ran.status === "busy") await prisma.integrationNudge.create({ data: { connectionId, externalId: found.full ? NUDGE_AFRESH : NUDGE_ALL } });
}

/** A change made here is sent within a minute; one that keeps being turned away waits for the scheduled run. */
const RECENT_MS = 10 * 60_000;
/** Under the minute the next call comes in. */
const NOW_BUDGET_MS = 50_000;
/** Asking tools to tell us is slow, and never urgent. */
const HOOKS_AT_ONCE = 3;

/**
 * Every minute (§467): items a tool has told us about that nobody has looked at yet, and cards
 * changed here in the last few minutes. Nothing waiting costs one query. Then, a few at a time,
 * asks tools to tell us in future.
 */
export async function runWaitingSyncs(): Promise<{ connections: number; failed: number; asked: number }> {
  const started = Date.now();
  const since = new Date(started - RECENT_MS);
  const due = await prisma.$queryRaw<{ id: string }[]>`
    SELECT c."id" FROM "IntegrationConnection" c
    JOIN "Workspace" w ON w."id" = c."workspaceId" AND w."suspendedAt" IS NULL
    WHERE c."status" = 'CONNECTED' AND c."scopeKey" IS NOT NULL AND (c."waitUntil" IS NULL OR c."waitUntil" <= ${new Date(started)}) AND (
      EXISTS (SELECT 1 FROM "IntegrationNudge" n WHERE n."connectionId" = c."id")
      OR (c."sendChanges" AND EXISTS (
        SELECT 1 FROM "IntegrationLink" l JOIN "Task" t ON t."id" = l."localId"
        WHERE l."connectionId" = c."id" AND l."entityType" = 'TASK' AND t."updatedAt" > ${since}
          AND (l."localSeenAt" IS NULL OR t."updatedAt" > l."localSeenAt"))))`;
  const summary = { connections: due.length, failed: 0, asked: 0 };
  for (const { id } of due) {
    if (Date.now() - started > NOW_BUDGET_MS) break;
    try {
      await syncWaiting(id);
    } catch (err) {
      summary.failed++;
      console.error("[integrations] sync of what's waiting failed", { id, error: (err as Error).message });
    }
  }
  if (!hooksPossible()) return summary;
  const ask = await prisma.integrationConnection.findMany({
    where: {
      status: "CONNECTED",
      sendChanges: true,
      provider: { in: HOOK_PROVIDERS },
      scopeKey: { not: null },
      client: { workspace: ACTIVE_WORKSPACE },
      OR: [{ hookAskedAt: null }, { hookAskedAt: { lt: new Date(started - HOOK_RENEW_DAYS * 86_400_000) } }],
    },
    select: { id: true },
    orderBy: { hookAskedAt: { sort: "asc", nulls: "first" } },
    take: HOOKS_AT_ONCE,
  });
  for (const { id } of ask) {
    if (Date.now() - started > NOW_BUDGET_MS) break;
    if (await askToBeTold(id)) summary.asked++;
  }
  return summary;
}
