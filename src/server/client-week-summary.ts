/**
 * Dispatch's Friday summary for each client (§395). Rules and prompt: src/lib/client-week-summary.ts.
 *
 * Run by the client-week-summary cron on Fridays; writes only between 4pm and 5pm UK. For each
 * active client in a workspace:
 *   - already written this week → nothing;
 *   - no top-level task finished since Monday → "nothing finished", stored without an AI call;
 *   - otherwise ONE light-tier call with the finished titles, stored on the client.
 *
 * A workspace with no AI key, or whose AI budget hard stop is on (§376), gets no AI calls; its
 * "nothing finished" weeks are still recorded. Suspended businesses are skipped by
 * forEachWorkspace (§368). Nothing is sent anywhere: the summary board reads the columns.
 */
import { prisma } from "@/lib/prisma";
import { completeText, resolveAiConfig, type WorkspaceAiFields } from "@/server/ai-provider";
import { skipForAiBudget } from "@/server/ai-budget-gate";
import {
  WEEK_SUMMARY_SYSTEM,
  cleanWeekSummary,
  isSummaryTime,
  ukWeek,
  weekSummaryPrompt,
} from "@/lib/client-week-summary";

export const WEEK_SUMMARY_AI_SELECT = {
  aiProvider: true,
  anthropicApiKey: true,
  anthropicModel: true,
  openaiApiKey: true,
  openaiModel: true,
  geminiApiKey: true,
  geminiModel: true,
  localLlmUrl: true,
  localLlmModel: true,
  platformAiKeysAllowed: true,
} as const;

export interface WeekSummaryReport {
  clients: number;
  written: number;
  nothingFinished: number;
  alreadyDone: number;
  failed: number;
  skipped: string | null;
}

/** Writes one summary: the model's text, or null text for a week with nothing finished. */
type Summarise = (clientName: string, titles: string[]) => Promise<string | null>;

/** Top-level tasks finished since `since`, titles only, per client, in one query. */
async function finishedTitles(workspaceId: string, clientIds: string[], since: Date, now: Date) {
  const rows = await prisma.task.findMany({
    // ⚠️ archivedAt is NOT filtered: the nightly auto-archive can tidy a done card away on
    // Wednesday, and it was still finished this week.
    where: {
      workspaceId,
      clientId: { in: clientIds },
      parentId: null,
      status: "DONE",
      completedAt: { gte: since, lte: now },
    },
    select: { clientId: true, title: true },
    orderBy: { completedAt: "asc" },
  });
  const out = new Map<string, string[]>();
  for (const r of rows) {
    const list = out.get(r.clientId) ?? [];
    list.push(r.title);
    out.set(r.clientId, list);
  }
  return out;
}

/** One workspace's Friday. `summarise` null: no AI, so only empty weeks are recorded. */
export async function summariseWorkspaceWeek(
  workspaceId: string,
  summarise: Summarise | null,
  now: Date = new Date(),
): Promise<Omit<WeekSummaryReport, "skipped">> {
  const report = { clients: 0, written: 0, nothingFinished: 0, alreadyDone: 0, failed: 0 };
  const week = ukWeek(now);
  const clients = await prisma.workspaceClient.findMany({
    where: { workspaceId, status: "ACTIVE" },
    select: { id: true, name: true, weekSummaryWeek: true },
    orderBy: { name: "asc" },
  });
  report.clients = clients.length;
  const due = clients.filter((c) => c.weekSummaryWeek !== week.key);
  report.alreadyDone = clients.length - due.length;
  if (!due.length) return report;

  const titles = await finishedTitles(workspaceId, due.map((c) => c.id), week.start, now);
  for (const c of due) {
    const done = titles.get(c.id) ?? [];
    if (!done.length) {
      await prisma.workspaceClient.updateMany({
        where: { id: c.id, workspaceId },
        data: { weekSummary: null, weekSummaryAt: now, weekSummaryWeek: week.key, weekSummaryTasks: 0 },
      });
      report.nothingFinished += 1;
      continue;
    }
    if (!summarise) continue;
    try {
      const text = await summarise(c.name, done);
      if (!text) {
        report.failed += 1;
        continue;
      }
      await prisma.workspaceClient.updateMany({
        where: { id: c.id, workspaceId },
        data: { weekSummary: text, weekSummaryAt: now, weekSummaryWeek: week.key, weekSummaryTasks: done.length },
      });
      report.written += 1;
    } catch (err) {
      // One client's failed call never stops the rest; the :30 run tries it again.
      console.error("[client-week-summary] summary failed", { workspaceId, clientId: c.id, err });
      report.failed += 1;
    }
  }
  return report;
}

/** The cron's entry for one workspace: outside 4pm UK on a Friday it does nothing. */
export async function runWorkspaceWeekSummary(
  ws: WorkspaceAiFields & { id: string },
  now: Date = new Date(),
): Promise<WeekSummaryReport> {
  if (!isSummaryTime(now)) {
    return { clients: 0, written: 0, nothingFinished: 0, alreadyDone: 0, failed: 0, skipped: "Not 4pm on a Friday in the UK." };
  }
  const config = resolveAiConfig(ws);
  const stopped = await skipForAiBudget(ws.id, "client-week-summary", now);
  const skipped = stopped
    ? "The AI budget is used up and its hard stop is on."
    : !config.apiKey
      ? "No AI key, so only weeks with nothing finished are recorded."
      : null;
  const summarise: Summarise | null = skipped
    ? null
    : async (clientName, titles) =>
        cleanWeekSummary(
          await completeText({
            config,
            system: WEEK_SUMMARY_SYSTEM,
            user: weekSummaryPrompt(clientName, titles),
            maxTokens: 200,
            tier: "light",
            usageContext: { module: "DISPATCH", workspaceId: ws.id, operation: "client-week-summary" },
          }),
        );
  const report = await summariseWorkspaceWeek(ws.id, summarise, now);
  return { ...report, skipped };
}
