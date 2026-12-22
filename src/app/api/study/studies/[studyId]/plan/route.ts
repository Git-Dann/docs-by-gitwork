import { after } from "next/server";
import { NextRequest } from "next/server";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { claimPlanGeneration, triggerPlanGeneration, savePlan, getStudy } from "@/server/study";
import { workspaceIdForRequest } from "@/server/workspaces/scope";
import { assertAiBudget } from "@/server/ai-budget-gate";
import { assertCan, canManageStudy, getEffectiveUserOrNull } from "@/server/auth/effective-user";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

// Study is an admin-only tool (gated by the `study` feature perm) — view == manage.
export async function GET(request: NextRequest, { params }: { params: Promise<{ studyId: string }> }) {
  try {
    assertCan(await getEffectiveUserOrNull(request), canManageStudy, "view studies");
    const { studyId } = await params;
    const study = await getStudy(studyId, await workspaceIdForRequest(request));
    return apiOk({ plan: study?.plan ?? null });
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ studyId: string }> }) {
  try {
    assertCan(await getEffectiveUserOrNull(request), canManageStudy, "manage study plans");
    const { studyId } = await params;
    // Another business's study reads as not found before anything is generated or saved.
    if (!(await getStudy(studyId, await workspaceIdForRequest(request)))) {
      return apiError("Study not found", 404);
    }
    const body = await request.json();

    if (body.generate === true) {
      await assertAiBudget(await workspaceIdForRequest(request)); // §376: refuse now, not in the background
      // §430: one generation at a time, and never while the study runs: a second POST gets 409.
      if (!(await claimPlanGeneration(studyId, await workspaceIdForRequest(request)))) {
        return apiError("This study is already running or generating its plan.", 409);
      }
      // Fire off async plan generation
      after(() => triggerPlanGeneration(studyId).catch(console.error));
      return apiOk({ generating: true });
    }

    // Save plan
    await savePlan(
      studyId,
      body.questions ?? [],
      body.notes ?? null,
      body.status === "LOCKED" ? "LOCKED" : "DRAFT",
    );
    return apiOk({ ok: true });
  } catch (error) {
    return fromError(error);
  }
}
