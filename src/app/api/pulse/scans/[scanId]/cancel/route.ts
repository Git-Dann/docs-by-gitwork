import { NextRequest } from "next/server";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { getPulseScan, cancelPulseScan, requireScanAccess } from "@/server/pulse";
import { assertCan, canManagePulse, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ scanId: string }> },
) {
  try {
    assertCan(await getEffectiveUserOrNull(request), canManagePulse, "cancel Pulse scans");
    const { scanId } = await params;
    await requireScanAccess(request, scanId);
    const scan = await getPulseScan(scanId, await workspaceIdForRequest(request));
    if (!scan) return apiError("Scan not found.", 404);
    if (scan.status !== "RUNNING") return apiError("Scan is not running.", 400);
    await cancelPulseScan(scanId);
    return apiOk({ cancelled: true });
  } catch (error) {
    return fromError(error);
  }
}
