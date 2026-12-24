import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { requireScanAccess } from "@/server/pulse";
import { commitsSinceScan, scanProductMap } from "@/server/pulse-map/read";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

/** What the product is made of, for its handover. Signed-in people who can open the scan only. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ scanId: string }> }) {
  try {
    const { scanId } = await params;
    const user = await getEffectiveUserOrNull(request);
    if (!user) return apiError("Sign in to see the handover.", 401);
    await requireScanAccess(request, scanId);
    const workspaceId = await workspaceIdForRequest(request);
    const map = await scanProductMap(scanId, workspaceId, user.role);
    return apiOk({ map, commitsSince: map ? await commitsSinceScan(scanId, workspaceId) : null });
  } catch (error) {
    return fromError(error);
  }
}
