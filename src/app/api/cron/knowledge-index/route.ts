import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCron } from "@/server/auth/cron";
import { aiKeyFor } from "@/server/ai-keys";
import { forEachWorkspace } from "@/server/workspaces/for-each";
import { indexWorkspace } from "@/server/knowledge/index";
import { budgetStopReason } from "@/server/dispatch/assistant/budget";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * The knowledge layer's indexer (§364), every ten minutes: each workspace's changed meetings,
 * wiki pages, Pages, tasks and documents are split into passages and indexed, and embedded with
 * that workspace's OWN OpenAI key (never another business's). Embedding is Dispatch spend, so it
 * pauses while the workspace's Dispatch budget hard stop (§357) is in force; words still index.
 */
export async function GET(request: NextRequest) {
  try {
    assertCron(request);
    const runs = await forEachWorkspace(
      { select: { openaiApiKey: true, platformAiKeysAllowed: true } },
      async (ws) => {
        const stopped = await budgetStopReason(ws.id);
        const key = stopped ? null : aiKeyFor("OPENAI", ws, "workspace");
        const report = await indexWorkspace(ws.id, key);
        return stopped ? { ...report, embedSkipped: "The Dispatch budget is used up and its hard stop is on." } : report;
      },
    );
    const totals = { read: 0, indexed: 0, removed: 0, embedded: 0, swept: 0 };
    const errors: string[] = [];
    for (const run of runs) {
      if (!run.ok) {
        errors.push(`[${run.workspaceId}] ${run.error}`);
        continue;
      }
      for (const k of Object.keys(totals) as Array<keyof typeof totals>) totals[k] += run.result[k];
    }
    return apiOk({ workspaces: runs.length, ...totals, errors });
  } catch (error) {
    return fromError(error);
  }
}
