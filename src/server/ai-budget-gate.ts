/**
 * The AI budget gate (CLAUDE.md §376): one answer to "may this business spend on AI right now?",
 * asked before every AI call Foundry makes for a business.
 *
 * The budget is the one set in Dispatch → Settings (§156), and the spend it is measured against is
 * the whole business's AI spend, every provider (src/server/dispatch/assistant/budget.ts). With
 * the hard stop on (`budgetHardStop`, off by default) and spend at or over the budget, every AI
 * call is refused until the budget is raised or the next period starts. §357 stopped Dispatch
 * alone, which left Pulse, Study, Scribe, the Docs AI and the rest spending past the figure.
 *
 * How callers use it:
 *   - User-facing routes: `assertAiBudget(workspaceId)`. It throws `AiBudgetStoppedError` (402,
 *     like the read-only refusal in §368), which `fromError` turns into the plain message.
 *   - `completeText` (src/server/ai-provider.ts) asserts it whenever it knows the workspace
 *     (its `usageContext`), so its callers are covered by passing one.
 *   - Background jobs: `skipForAiBudget(workspaceId, job)`. True means skip; it logs once per job,
 *     business and period, not once a run.
 *   - Pulse: the scan's AI write-up throws, and the scan completes without it (§116's path).
 *
 * Rules:
 *   - It FAILS OPEN. If the setting or the spend can't be read, AI runs (the §357 rule): a billing
 *     outage must not switch Foundry's AI off. The hourly alerts still run.
 *   - The answer is cached a minute per business in memory, so a burst of calls (a Pulse scan
 *     makes several) reads billing once. `budgetStatus` caches Anthropic's figure an hour on top.
 *     Saving the Dispatch settings clears it, so switching the stop off takes effect at once.
 *
 * The guard test (`ai-budget-gate-coverage.test.ts`) fails if a file that makes an AI call
 * doesn't reference this gate.
 */

import { prisma } from "@/lib/prisma";
import { resolveDispatchConfig } from "@/server/dispatch/config";

/** What the gate found when the stop is in force. */
export interface AiBudgetStop {
  spentUsd: number;
  budgetUsd: number;
  period: { key: string; label: string };
}

/** 402: the business's AI budget is used up and its hard stop is on. `fromError` maps the status. */
export class AiBudgetStoppedError extends Error {
  status = 402;
  code = "AI_BUDGET_STOPPED";
  constructor(message: string) {
    super(message);
    this.name = "AiBudgetStoppedError";
  }
}

export function isAiBudgetStopped(err: unknown): err is AiBudgetStoppedError {
  return err instanceof AiBudgetStoppedError || (err as { code?: unknown } | null)?.code === "AI_BUDGET_STOPPED";
}

/** PURE: the refusal, in Foundry's voice (Dispatch keeps its own first-person line, hardStopMessage). */
export function aiBudgetStopMessage(stop: Pick<AiBudgetStop, "spentUsd" | "budgetUsd"> & { period: { label: string } }): string {
  const usd = (n: number) => `$${n.toFixed(2)}`;
  return (
    `Foundry's AI is paused for this business: the AI budget for ${stop.period.label} is used up ` +
    `(${usd(stop.spentUsd)} of ${usd(stop.budgetUsd)}). A Super Admin can raise it in Dispatch → Settings, ` +
    "or it starts again when the next period begins."
  );
}

/** PURE: is the stop in force, given the setting and the spend? */
export function stopApplies(hardStop: boolean, spentUsd: number, budgetUsd: number): boolean {
  return hardStop && budgetUsd > 0 && spentUsd >= budgetUsd;
}

export const AI_BUDGET_CACHE_MS = 60_000;
const cache = new Map<string, { stop: AiBudgetStop | null; at: number }>();

async function readStop(workspaceId: string, now: Date): Promise<AiBudgetStop | null> {
  try {
    const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { dispatchConfig: true } });
    const config = resolveDispatchConfig(ws?.dispatchConfig);
    // The stop is off (the default): no need to read spend at all.
    if (!config.budgetHardStop || !(config.budgetUsd > 0)) return null;
    const { budgetStatus } = await import("@/server/dispatch/assistant/budget");
    const status = await budgetStatus(workspaceId, now);
    if (!stopApplies(true, status.spentUsd, status.budgetUsd)) return null;
    return {
      spentUsd: status.spentUsd,
      budgetUsd: status.budgetUsd,
      period: { key: status.period.key, label: status.period.label },
    };
  } catch (err) {
    // Fail open: a billing or database hiccup never stops AI.
    console.warn("[ai-budget] couldn't read the budget, letting AI run", { workspaceId, error: (err as Error)?.message });
    return null;
  }
}

/** The stop in force for this business, or null. Cached a minute; fails open. */
export async function aiBudgetStopState(workspaceId: string, now: Date = new Date()): Promise<AiBudgetStop | null> {
  const hit = cache.get(workspaceId);
  if (hit && now.getTime() - hit.at >= 0 && now.getTime() - hit.at < AI_BUDGET_CACHE_MS) return hit.stop;
  const stop = await readStop(workspaceId, now);
  cache.set(workspaceId, { stop, at: now.getTime() });
  return stop;
}

/** Why this business may not spend on AI now, or null to go ahead. */
export async function aiBudgetStop(workspaceId: string, now: Date = new Date()): Promise<string | null> {
  const stop = await aiBudgetStopState(workspaceId, now);
  return stop ? aiBudgetStopMessage(stop) : null;
}

/** Throws AiBudgetStoppedError (402) when the stop is in force. For anything a person asked for. */
export async function assertAiBudget(workspaceId: string, now: Date = new Date()): Promise<void> {
  const message = await aiBudgetStop(workspaceId, now);
  if (message) throw new AiBudgetStoppedError(message);
}

const logged = new Set<string>();

/**
 * For scheduled work: true means skip this business's AI step. Logs once per job, business and
 * period, so a cron that runs every few minutes doesn't fill the log.
 */
export async function skipForAiBudget(workspaceId: string, job: string, now: Date = new Date()): Promise<boolean> {
  const stop = await aiBudgetStopState(workspaceId, now);
  if (!stop) return false;
  const key = `${job}:${workspaceId}:${stop.period.key}`;
  if (!logged.has(key)) {
    logged.add(key);
    console.info(`[ai-budget] ${job}: skipping AI for workspace ${workspaceId}, the budget for ${stop.period.label} is used up and the hard stop is on.`);
  }
  return true;
}

/** Forget the cached answer (one business, or all): the Dispatch settings route calls it on save. */
export function clearAiBudgetCache(workspaceId?: string): void {
  if (workspaceId) cache.delete(workspaceId);
  else cache.clear();
}
