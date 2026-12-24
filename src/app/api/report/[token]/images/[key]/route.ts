import { NextRequest } from "next/server";
import { apiError, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { scanImageResponse } from "@/server/pulse-evidence/store";

export const dynamic = "force-dynamic";

/** The same picture for a shared report. The token is the credential, as it is for the report. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ token: string; key: string }> }) {
  try {
    const { token, key } = await params;
    if (!token || token.length < 20) return apiError("Invalid report token.", 400);
    const scan = await prisma.pulseScan.findUnique({ where: { shareToken: token, isShared: true }, select: { id: true } });
    if (!scan) return apiError("Report not found or link has been revoked.", 404);
    return (await scanImageResponse(scan.id, key)) ?? apiError("Picture not found.", 404);
  } catch (error) {
    return fromError(error);
  }
}
