import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { requireScanAccess } from "@/server/pulse";
import { scanFixFacts } from "@/server/pulse-fix-facts";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

/** What the ready-made fixes for this scan are written from. Signed-in people who can open it only. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ scanId: string }> }) {
  try {
    const { scanId } = await params;
    const user = await getEffectiveUserOrNull(request);
    if (!user) return apiError("Sign in to see ready-made fixes.", 401);
    await requireScanAccess(request, scanId);
    return apiOk({ facts: await scanFixFacts(scanId, await workspaceIdForRequest(request), user.role) });
  } catch (error) {
    return fromError(error);
  }
}
