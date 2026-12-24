import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { assertCan, canEraseCandidateData, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { eraseForRequest } from "@/server/devsignal/erasure";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

/** Delete what we hold on someone who asked for that on their private link. Can't be undone. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canEraseCandidateData, "delete a candidate's data");
    const workspaceId = await workspaceIdForRequest(request);
    const { id } = await params;
    const erased = await eraseForRequest(workspaceId, id, user?.id ?? null);
    if (!erased) return apiError("Data request not found.", 404);
    return apiOk({ erased });
  } catch (error) {
    return fromError(error);
  }
}
