import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCron } from "@/server/auth/cron";
import { postCareDigest } from "@/server/support-notify";
import { forEachWorkspace } from "@/server/workspaces/for-each";
import { CARE_PAUSED_REASON, CARE_UI_VISIBLE } from "@/lib/care-links";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// One digest per workspace that has Care clients, each to that workspace's own Slack route.
export async function GET(request: NextRequest) {
  try {
    assertCron(request);
    // Paused while Care's screens are hidden (§356): nobody reads what this produces. The
    // crontab line stays, so it resumes by itself when CARE_UI_VISIBLE goes back to true.
    if (!CARE_UI_VISIBLE) return apiOk({ posted: false, skipped: CARE_PAUSED_REASON });

    const runs = await forEachWorkspace(
      { where: { supportClients: { some: {} } }, select: { id: true } },
      (ws) => postCareDigest(ws.id),
    );
    return apiOk({ posted: true, workspaces: runs.length });
  } catch (error) {
    return fromError(error);
  }
}
