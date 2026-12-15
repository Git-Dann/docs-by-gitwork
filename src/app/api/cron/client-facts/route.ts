import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCron } from "@/server/auth/cron";
import { FACTS_AI_SELECT, runWorkspaceFacts } from "@/server/client-facts/extract";
import { forEachWorkspace } from "@/server/workspaces/for-each";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * The client fact sheet's extractor (§374), every half hour: each workspace's changed meetings
 * and request threads are read by a light-tier model, once per version, and turned into dated,
 * sourced facts and decisions. A workspace with no AI key, or whose Dispatch budget hard stop is
 * on (§357), is skipped (only the daily sweep of deleted sources runs). A suspended business is
 * skipped by forEachWorkspace (§368).
 */
export async function GET(request: NextRequest) {
  try {
    assertCron(request);
    const runs = await forEachWorkspace({ select: FACTS_AI_SELECT }, (ws) => runWorkspaceFacts(ws));
    const totals = { read: 0, extracted: 0, facts: 0, removed: 0, swept: 0 };
    const notes: string[] = [];
    for (const run of runs) {
      if (!run.ok) {
        notes.push(`[${run.workspaceId}] ${run.error}`);
        continue;
      }
      for (const k of Object.keys(totals) as Array<keyof typeof totals>) totals[k] += run.result[k];
      if (run.result.error) notes.push(`[${run.workspaceId}] stopped early: ${run.result.error}`);
    }
    return apiOk({ workspaces: runs.length, ...totals, errors: notes });
  } catch (error) {
    return fromError(error);
  }
}
