import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { getScanHistory, requireScanAccess } from "@/server/pulse";
import { projectViewer } from "@/server/pulse-project-access";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ scanId: string }> },
) {
  try {
    const { scanId } = await params;
    await requireScanAccess(request, scanId);
    const history = await getScanHistory(scanId, await projectViewer(await getEffectiveUserOrNull(request)));
    return apiOk({ history });
  } catch (error) {
    return fromError(error);
  }
}
