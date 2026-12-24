import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { assertCan, canManageDevSignal, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { recordIdentity } from "@/server/devsignal/assessment";
import { devSignalIdentitySchema } from "@/server/validators";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ assessmentId: string }> },
) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canManageDevSignal, "confirm a DevSignal identity");
    const workspace = { id: await workspaceIdForRequest(request) };
    const { assessmentId } = await params;
    const body = devSignalIdentitySchema.parse(await request.json());
    const assessment = await recordIdentity(workspace.id, assessmentId, {
      confirmed: body.confirmed,
      how: body.how,
      actorId: user?.id ?? null,
    });
    if (!assessment) return apiError("Assessment not found", 404);
    return apiOk({ assessment });
  } catch (error) {
    return fromError(error);
  }
}
