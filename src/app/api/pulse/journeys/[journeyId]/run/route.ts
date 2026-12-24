import { after, NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCan, canManagePulse, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { beginRun, executeRun, journeyScope } from "@/server/pulse-journeys/store";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** POST: walk it now, in the background. Poll the run for each step as it happens. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ journeyId: string }> }) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canManagePulse, "run Pulse journeys");
    const { runId, started } = await beginRun(await journeyScope(user), (await params).journeyId);
    if (started) after(() => executeRun(runId));
    return apiOk({ runId }, { status: 202 });
  } catch (error) {
    return fromError(error);
  }
}
