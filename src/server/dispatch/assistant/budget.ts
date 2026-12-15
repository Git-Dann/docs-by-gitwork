/**
 * The AI budget: how much of it is spent, and telling Super Admins as it fills (§156, §159).
 *
 * Spend is ANTHROPIC'S OWN billed figure when an Anthropic Admin key is connected (Settings →
 * Dispatch): organisation-wide, because one prepaid credit pays for every key. Anthropic's
 * report stops at the last UTC midnight, so today is added from Foundry's own log (AiUsageLog,
 * estimated from list prices). With no Admin key it is Foundry's estimate alone, and says so.
 *
 * Every other provider (OpenAI, Gemini, Groq: a business may choose any of them) is added from
 * Foundry's own estimate for the whole period (§376). Before that only Anthropic was counted, so
 * a business on OpenAI never reached its budget and the hard stop never fired. A LOCAL model is
 * self-hosted and costs nothing, so it is left out (its model names would otherwise be priced at
 * the Sonnet fallback in ai-pricing.ts).
 *
 * There is no API for the credit balance or a spend limit on a Console organisation, so the
 * budget figure itself is the one set in Dispatch → Settings.
 *
 * Checked hourly from the `jobs` worker (the disk check's pattern, CLAUDE.md §144): each level is
 * sent once per period, latched with a system marker.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { budgetAlert, budgetAlertCopy, budgetPeriod, BUDGET_LEVELS, type BudgetPeriod } from "@/lib/dispatch/budget";
import { resolveDispatchConfig } from "@/server/dispatch/config";
import { markSystem, readSystemMarkers } from "@/server/system-markers";
import { anthropicAdminKey, anthropicBilledSince } from "@/server/ai-cost";

const CHECKED = "ai-budget-checked";
const EVERY_MS = 60 * 60_000;
/** Anthropic's figures change once a day; read them at most hourly. */
const BILLED_TTL_MS = 60 * 60_000;

export interface BudgetStatus {
  budgetUsd: number;
  spentUsd: number;
  /** Of which Dispatch (Foundry's own estimate: Anthropic doesn't split by feature). */
  dispatchUsd: number;
  /** Of which providers other than Anthropic, from Foundry's own estimate (§376). */
  otherProvidersUsd: number;
  /** "anthropic": Anthropic's billed spend (+ today's estimate). "estimate": Foundry's alone. */
  source: "anthropic" | "estimate";
  /** With Anthropic's figures: billed up to here (the last UTC midnight); estimated after it. */
  billedThrough: string | null;
  /** An Admin key is set but Anthropic didn't answer: shown so it isn't mistaken for "not set". */
  anthropicError: boolean;
  period: { key: string; label: string; start: string };
}

/** Rows that cost money: every provider but a self-hosted LOCAL model (§376). */
const PAID: Prisma.AiUsageLogWhereInput = { NOT: { provider: { equals: "LOCAL", mode: "insensitive" } } };
const ANTHROPIC: Prisma.AiUsageLogWhereInput = { provider: { equals: "anthropic", mode: "insensitive" } };
const NOT_ANTHROPIC: Prisma.AiUsageLogWhereInput = { NOT: ANTHROPIC };

async function estimateSince(workspaceId: string, since: Date, which: Prisma.AiUsageLogWhereInput): Promise<number> {
  const agg = await prisma.aiUsageLog.aggregate({
    where: { workspaceId, createdAt: { gte: since }, AND: [PAID, which] },
    _sum: { costUsd: true },
  });
  return agg._sum.costUsd ?? 0;
}

/**
 * PURE: the period's spend. Anthropic's billed figure (null without an Admin key) plus Foundry's
 * estimate of the Anthropic calls it hasn't billed yet, plus every other provider's estimate.
 */
export function spendTotal(billedUsd: number | null, anthropicEstUsd: number, otherProvidersUsd: number): number {
  return round2((billedUsd ?? 0) + anthropicEstUsd + otherProvidersUsd);
}

/** Anthropic's billed figure for the period, cached an hour in AiResponseCache. */
async function billedCached(
  workspaceId: string,
  key: string,
  period: BudgetPeriod,
  now: Date,
): Promise<{ usd: number; through: Date } | null> {
  const cacheKey = `ai-billed:${period.key}`;
  const row = await prisma.aiResponseCache.findUnique({ where: { workspaceId_cacheKey: { workspaceId, cacheKey } } });
  const hit = row?.response as { usd?: number; through?: string; fetchedAt?: string } | undefined;
  const through = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (
    hit?.fetchedAt &&
    typeof hit.usd === "number" &&
    hit.through === through.toISOString() &&
    now.getTime() - Date.parse(hit.fetchedAt) < BILLED_TTL_MS
  ) {
    return { usd: hit.usd, through };
  }
  const fresh = await anthropicBilledSince(key, period.start, now);
  if (!fresh) return null;
  const response = { usd: fresh.usd, through: fresh.through.toISOString(), fetchedAt: now.toISOString() } as Prisma.InputJsonValue;
  await prisma.aiResponseCache
    .upsert({
      where: { workspaceId_cacheKey: { workspaceId, cacheKey } },
      update: { response, inputsHash: now.toISOString() },
      create: { workspaceId, cacheKey, inputsHash: now.toISOString(), response },
    })
    .catch(() => undefined);
  return fresh;
}

export async function budgetStatus(workspaceId: string, now: Date = new Date()): Promise<BudgetStatus> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { dispatchConfig: true, anthropicAdminApiKey: true },
  });
  const config = resolveDispatchConfig(ws?.dispatchConfig);
  const period = budgetPeriod(config.budgetSince, now);
  const key = ws ? await anthropicAdminKey({ id: workspaceId, anthropicAdminApiKey: ws.anthropicAdminApiKey }) : null;
  const billed = key ? await billedCached(workspaceId, key, period, now) : null;

  const [dispatchEst, anthropicEst, otherEst] = await Promise.all([
    estimateSince(workspaceId, period.start, { module: "DISPATCH" }),
    // With Anthropic's figure, only what it hasn't reported yet (since its last midnight).
    estimateSince(workspaceId, billed ? billed.through : period.start, ANTHROPIC),
    // Nobody bills the other providers back to Foundry: the estimate is all there is (§376).
    estimateSince(workspaceId, period.start, NOT_ANTHROPIC),
  ]);
  return {
    budgetUsd: config.budgetUsd,
    spentUsd: spendTotal(billed?.usd ?? null, anthropicEst, otherEst),
    dispatchUsd: round2(dispatchEst),
    otherProvidersUsd: round2(otherEst),
    source: billed ? "anthropic" : "estimate",
    billedThrough: billed ? billed.through.toISOString() : null,
    anthropicError: Boolean(key) && !billed,
    period: { key: period.key, label: period.label, start: period.start.toISOString() },
  };
}

/**
 * With the hard stop on (§357): why Dispatch won't answer, once spend has reached the budget.
 * Null when it may answer: the stop is off, spend is under the budget, or the spend couldn't be
 * read (a billing hiccup must not switch Dispatch off; the hourly alerts still run).
 *
 * The decision is the shared AI budget gate's (§376, src/server/ai-budget-gate.ts), cached a
 * minute; only the wording is Dispatch's own, in the first person.
 */
export async function budgetStopReason(workspaceId: string, now: Date = new Date()): Promise<string | null> {
  const { aiBudgetStopState } = await import("@/server/ai-budget-gate");
  const stop = await aiBudgetStopState(workspaceId, now);
  return stop ? hardStopMessage(stop) : null;
}

/** PURE: the stop message once spend has reached the budget, else null. */
export function hardStopMessage(status: Pick<BudgetStatus, "spentUsd" | "budgetUsd"> & { period: { label: string } }): string | null {
  if (!(status.budgetUsd > 0) || status.spentUsd < status.budgetUsd) return null;
  const usd = (n: number) => `$${n.toFixed(2)}`;
  return (
    `The AI budget for ${status.period.label} is used up (${usd(status.spentUsd)} of ${usd(status.budgetUsd)}), ` +
    "so I've stopped answering until it's raised or the next period starts. A Super Admin can change it in Dispatch → Settings."
  );
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const markerName = (workspaceId: string, period: Pick<BudgetPeriod, "key">, level: number) =>
  `ai-budget:${workspaceId}:${period.key}:${level}`;

/** Hourly: for each workspace, send the highest newly crossed level to its Super Admins. */
export async function checkAiBudgets(now: Date = new Date()): Promise<{ checked: number; sent: string[] } | null> {
  const last = (await readSystemMarkers([CHECKED]))[CHECKED];
  if (last && now.getTime() - last.getTime() < EVERY_MS) return null;
  await markSystem(CHECKED, now);

  // Only workspaces that spend on AI at all: the ones with paid usage this month, from any
  // provider (§376: it was Anthropic's alone, so a business on OpenAI was never told).
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const active = await prisma.aiUsageLog.findMany({
    where: { createdAt: { gte: since }, ...PAID },
    distinct: ["workspaceId"],
    select: { workspaceId: true },
  });

  const sent: string[] = [];
  for (const { workspaceId } of active) {
    const status = await budgetStatus(workspaceId, now);
    const period = { key: status.period.key, label: status.period.label, start: new Date(status.period.start) };
    const names = BUDGET_LEVELS.map((l) => markerName(workspaceId, period, l));
    const markers = await readSystemMarkers(names);
    const alreadySent = BUDGET_LEVELS.filter((l) => markers[markerName(workspaceId, period, l)]);
    const { send, mark } = budgetAlert(status.spentUsd, status.budgetUsd, alreadySent);
    for (const l of mark) await markSystem(markerName(workspaceId, period, l), now);
    if (!send) continue;

    const copy = budgetAlertCopy(send, status.spentUsd, status.budgetUsd, period);
    const superAdmins = await prisma.workspaceMember.findMany({
      where: { workspaceId, role: "SUPER_ADMIN", ...ACTIVE_MEMBER },
      select: { userId: true },
    });
    const { dispatchNotification } = await import("@/server/notifications");
    dispatchNotification({
      event: "ai.budget_alert",
      workspaceId,
      title: copy.title,
      body: copy.body,
      actionUrl: "/app/analytics",
      target: { kind: "users", userIds: superAdmins.map((m) => m.userId) },
      groupKey: `ai.budget_alert:${period.key}:${send}`,
      count: 1,
    });
    // The ops channel too, so it is seen even with Foundry closed. Gitwork's own spend only
    // (§353): that channel is Gitwork's, and another business's figures are its own business.
    const { isGitworkWorkspace } = await import("@/server/workspaces/home");
    if (await isGitworkWorkspace(workspaceId)) {
      const { postOpsWebhook } = await import("@/server/ops-alert");
      await postOpsWebhook(`⚠️ *${copy.title}*\n${copy.body}`);
    }
    sent.push(`${workspaceId}:${send}`);
  }
  return { checked: active.length, sent };
}
