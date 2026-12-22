import { NextRequest } from "next/server";
import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { setupSteps, showSetupChecklist } from "@/lib/getting-started";
import { assertAtLeastAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { dismissSetupChecklist, loadSetupFacts, welcomeSummary } from "@/server/welcome";

/**
 * GET /api/workspace/getting-started — HQ's checklist for the caller's business. Admins.
 *
 * `welcome` is set only for the owner of a business that is being shown round (§274) and hasn't
 * finished: HQ then offers "Finish setting up (n of 6)" instead. Otherwise `show` and `steps` are
 * the "Getting set up" checklist (§424): invite the team, connect Slack and Google, a first client
 * and document, branding, until done or dismissed. Gitwork's `show` is always false.
 *
 * POST { action: "dismiss" } hides the checklist for the whole business. Admins; 404 for Gitwork.
 */
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuthedUser(request);
    assertAtLeastAdmin(user);
    const [facts, welcome] = await Promise.all([loadSetupFacts(user.workspaceId, user.id), welcomeSummary(user)]);
    const show = !welcome && showSetupChecklist(facts);
    return apiOk({ show, steps: setupSteps(facts), welcome });
  } catch (error) {
    return fromError(error);
  }
}

const postSchema = z.object({ action: z.literal("dismiss") }).strict();

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuthedUser(request);
    assertAtLeastAdmin(user);
    postSchema.parse(await request.json());
    await dismissSetupChecklist(user);
    return apiOk({ ok: true });
  } catch (error) {
    return fromError(error);
  }
}
