import { after, NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { assertCan, canManagePulse, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { requireScanAccess } from "@/server/pulse";
import { claimSpeedWithout, readSpeedWithout, runClaimedWithout, subjectOf } from "@/server/pulse-speed-without";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** What the page was like without each company's files. Polled while a test is running. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ scanId: string }> }) {
  try {
    const { scanId } = await params;
    await requireScanAccess(request, scanId);
    return apiOk({ without: await readSpeedWithout(scanId, await workspaceIdForRequest(request)) });
  } catch (error) {
    return fromError(error);
  }
}

/** Load the page again without each of its biggest third parties. Takes no input; runs in the background. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ scanId: string }> }) {
  try {
    const { scanId } = await params;
    assertCan(await getEffectiveUserOrNull(request), canManagePulse, "test a page's speed");
    await requireScanAccess(request, scanId);
    const scan = await prisma.pulseScan.findFirst({
      where: { id: scanId, workspaceId: await workspaceIdForRequest(request) },
      select: { id: true, workspaceId: true, status: true, agentData: true },
    });
    if (!scan || !scan.workspaceId) return apiError("Scan not found.", 404);
    if (scan.status !== "COMPLETED") return apiError("The scan must finish first.", 400);
    const subject = subjectOf({ ...scan, workspaceId: scan.workspaceId });
    if (!subject) return apiError("This scan found no other company's files to leave out.", 400);
    const claim = await claimSpeedWithout(subject);
    if (!claim) return apiError("Pulse is already testing this page. Give it a few minutes.", 409);
    after(() => runClaimedWithout(subject, claim));
    return apiOk({ without: claim }, { status: 202 });
  } catch (error) {
    return fromError(error);
  }
}
