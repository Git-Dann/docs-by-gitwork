import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCron } from "@/server/auth/cron";
import { prisma } from "@/lib/prisma";
import { forEachWorkspace } from "@/server/workspaces/for-each";
import { runNightlyTests } from "@/server/dispatch/tuning-config";

export const dynamic = "force-dynamic";
export const maxDuration = 900;

/**
 * Nightly (§364): each workspace's Tune Dispatch test questions, run on what's live. A failure
 * shows in its Super Admins' Needs you. Only workspaces that have written a test are touched.
 */
export async function GET(request: NextRequest) {
  try {
    assertCron(request);
    const withTests = await prisma.dispatchTestQuestion.findMany({ distinct: ["workspaceId"], select: { workspaceId: true } });
    const runs = await forEachWorkspace(
      { where: { id: { in: withTests.map((t) => t.workspaceId) } }, select: { id: true } },
      (ws) => runNightlyTests(ws.id),
    );
    const errors: string[] = [];
    const done: Array<{ workspaceId: string; ran: number; passed: number; failed: number; skipped: string | null }> = [];
    for (const r of runs) {
      if (r.ok) done.push({ workspaceId: r.workspaceId, ...r.result });
      else errors.push(`[${r.workspaceId}] ${r.error}`);
    }
    return apiOk({ workspaces: runs.length, runs: done, errors });
  } catch (error) {
    return fromError(error);
  }
}
