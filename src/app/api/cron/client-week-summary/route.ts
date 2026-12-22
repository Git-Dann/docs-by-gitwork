import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCron } from "@/server/auth/cron";
import { WEEK_SUMMARY_AI_SELECT, runWorkspaceWeekSummary } from "@/server/client-week-summary";
import { forEachWorkspace } from "@/server/workspaces/for-each";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Dispatch's Friday summary for each client (§395). The crontab calls this at :00 and :30 past 15 and
 * 16 UTC on Fridays; only runs in the 4pm hour in the UK write anything (summer or winter), the
 * second retrying any failed client. Each active
 * client gets one light-tier summary of the top-level tasks finished since Monday, shown on the
 * summary board only. A suspended business is skipped by forEachWorkspace (§368); a workspace
 * without an AI key or under the AI budget's hard stop (§376) gets no AI calls.
 */
export async function GET(request: NextRequest) {
  try {
    assertCron(request);
    const runs = await forEachWorkspace({ select: WEEK_SUMMARY_AI_SELECT }, (ws) => runWorkspaceWeekSummary(ws));
    const totals = { clients: 0, written: 0, nothingFinished: 0, alreadyDone: 0, failed: 0 };
    const notes: string[] = [];
    for (const run of runs) {
      if (!run.ok) {
        notes.push(`[${run.workspaceId}] ${run.error}`);
        continue;
      }
      for (const k of Object.keys(totals) as Array<keyof typeof totals>) totals[k] += run.result[k];
      if (run.result.skipped) notes.push(`[${run.workspaceId}] ${run.result.skipped}`);
    }
    return apiOk({ workspaces: runs.length, ...totals, notes });
  } catch (error) {
    return fromError(error);
  }
}
