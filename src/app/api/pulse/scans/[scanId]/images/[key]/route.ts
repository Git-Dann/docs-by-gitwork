import { NextRequest } from "next/server";
import { apiError, fromError } from "@/lib/api-response";
import { requireScanAccess } from "@/server/pulse";
import { scanImageResponse } from "@/server/pulse-evidence/store";

export const dynamic = "force-dynamic";

/** A picture a scan took of a page (`<page>-<width>`), for whoever may open the scan. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ scanId: string; key: string }> }) {
  try {
    const { scanId, key } = await params;
    await requireScanAccess(request, scanId);
    return (await scanImageResponse(scanId, key)) ?? apiError("Picture not found.", 404);
  } catch (error) {
    return fromError(error);
  }
}
