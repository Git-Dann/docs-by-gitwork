import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCron } from "@/server/auth/cron";
import { prisma } from "@/lib/prisma";
import { forEachWorkspace } from "@/server/workspaces/for-each";
import { indexWorkspace } from "@/server/knowledge/index";
import { EMBEDDER_SELECT, chooseEmbedder } from "@/server/knowledge/embed";
import { budgetStopReason } from "@/server/dispatch/assistant/budget";
import { runOnce } from "@/server/cron-single-run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * The knowledge layer's indexer (§364), every ten minutes: each workspace's changed meetings,
 * wiki pages, Pages, tasks and documents, and (§373) its clients' internal Slack channels and the
 * Drive folders their wikis show, are split into passages and indexed, then embedded with that
 * workspace's OWN key for an embedding provider (OpenAI or Gemini, §373), never another
 * business's. Suspended businesses are skipped (forEachWorkspace, §368). Embedding is AI
 * spend, so it pauses while the workspace's AI budget hard stop (§357, §376) is in force; words
 * still index.
 */
export async function GET(request: NextRequest) {
  try {
    assertCron(request);
    // One run at a time (§430): a run that outlasts the ten-minute schedule would otherwise
    // overlap the next and embed the same passages twice, on the business's own key.
    const result = await runOnce("knowledge-index", () => indexAll(), 600_000);
    return apiOk(result ?? { skipped: "already running" });
  } catch (error) {
    return fromError(error);
  }
}

async function indexAll() {
  // An unavailable pilot table must not block the ordinary knowledge index.
  await prisma.dispatchPilotSlot.deleteMany({ where: { expiresAt: { lte: new Date() } } })
    .catch(() => console.warn("Dispatch pilot cleanup unavailable"));
  const runs = await forEachWorkspace({ select: EMBEDDER_SELECT }, async (ws) => {
    const stopped = await budgetStopReason(ws.id);
    const embedder = stopped ? null : chooseEmbedder(ws);
    const report = await indexWorkspace(ws.id, embedder);
    return stopped ? { ...report, embedSkipped: "The AI budget is used up and its hard stop is on." } : report;
  });
  const totals = { read: 0, indexed: 0, removed: 0, embedded: 0, swept: 0 };
  const errors: string[] = [];
  const sources: string[] = [];
  for (const run of runs) {
    if (!run.ok) {
      errors.push(`[${run.workspaceId}] ${run.error}`);
      continue;
    }
    for (const k of Object.keys(totals) as Array<keyof typeof totals>) totals[k] += run.result[k];
    sources.push(`[${run.workspaceId}] Slack: ${run.result.slack || "-"}; Drive: ${run.result.drive || "-"}`);
  }
  return { workspaces: runs.length, ...totals, sources, errors };
}
