import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { gettingStartedSteps, showGettingStarted } from "@/lib/getting-started";
import { assertAtLeastAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { loadGettingStartedFacts, loadOnboardingWorkspace, welcomeSummary } from "@/server/welcome";
import { onboardingEligible } from "@/lib/welcome";

/**
 * GET /api/workspace/getting-started — the new-business checklist for the caller's workspace. Admins.
 *
 * `welcome` is set only for the owner of a business that is being shown round (§274) and hasn't
 * finished: HQ then offers "Finish setting up (n of 6)" instead of the checklist. It is null for
 * Gitwork and every workspace that existed before onboarding, whose card is unchanged. A business
 * being shown round never gets the old checklist: the welcome page replaces it.
 */
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuthedUser(request);
    assertAtLeastAdmin(user);
    const [facts, welcome, ws] = await Promise.all([
      loadGettingStartedFacts(user.workspaceId, user.id),
      welcomeSummary(user),
      loadOnboardingWorkspace(user.workspaceId),
    ]);
    const show = showGettingStarted(facts) && !onboardingEligible(ws);
    return apiOk({ show, steps: gettingStartedSteps(facts), welcome });
  } catch (error) {
    return fromError(error);
  }
}
