import { after } from "next/server";
import { NextRequest } from "next/server";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { claimStudyRun, getStudy, runStudy } from "@/server/study";
import { workspaceIdForRequest } from "@/server/workspaces/scope";
import { assertAiBudget } from "@/server/ai-budget-gate";
import { assertCan, canManageStudy, getEffectiveUserOrNull } from "@/server/auth/effective-user";

export const dynamic = "force-dynamic";
export const maxDuration = 10;

export async function POST(req: NextRequest, { params }: { params: Promise<{ studyId: string }> }) {
  try {
    assertCan(await getEffectiveUserOrNull(req), canManageStudy, "run studies");
    const { studyId } = await params;
    const workspaceId = await workspaceIdForRequest(req);
    const study = await getStudy(studyId, workspaceId);
    if (!study) return apiError("Study not found", 404);
    if (!study.plan || study.plan.questions.length === 0) {
      return apiError("Study has no plan questions. Generate and lock a plan first.", 400);
    }
    if (study.selectedPersonaIds.length === 0) {
      return apiError("No personas selected.", 400);
    }
    await assertAiBudget(workspaceId); // §376: refuse now, not in the background
    // §430: only one run (or plan generation) at a time; a double POST gets 409, not a second run.
    if (!(await claimStudyRun(studyId, workspaceId))) {
      return apiError("This study is already running or generating its plan.", 409);
    }
    after(() => runStudy(studyId).catch(console.error));
    return apiOk({ started: true });
  } catch (error) {
    return fromError(error);
  }
}
