import { after, NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { assertCan, canManagePulse, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { requireScanAccess } from "@/server/pulse";
import { claimRecheck, readRecheck, runRecheck } from "@/server/pulse-recheck";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const bodySchema = z.object({ checkKeys: z.array(z.string().trim().min(1).max(120)).min(1).max(60) });

/** What "Check again" has found so far. Polled while one is running. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ scanId: string }> }) {
  try {
    const { scanId } = await params;
    await requireScanAccess(request, scanId);
    return apiOk({ recheck: await readRecheck(scanId, await workspaceIdForRequest(request)) });
  } catch (error) {
    return fromError(error);
  }
}

/** Look at the live product again and say whether these problems have gone. Runs in the background. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ scanId: string }> }) {
  try {
    const { scanId } = await params;
    assertCan(await getEffectiveUserOrNull(request), canManagePulse, "check a finding again");
    await requireScanAccess(request, scanId);
    const { checkKeys } = bodySchema.parse(await request.json());
    const scan = await prisma.pulseScan.findFirst({
      where: { id: scanId, workspaceId: await workspaceIdForRequest(request) },
      select: {
        id: true, workspaceId: true, status: true, inputType: true, inputUrl: true, inputGithubRepo: true, platform: true, targetMarkets: true,
        checks: { select: { checkKey: true, status: true } },
      },
    });
    if (!scan || !scan.workspaceId) return apiError("Scan not found.", 404);
    if (scan.status !== "COMPLETED") return apiError("The scan must finish first.", 400);
    if (!scan.inputUrl && !scan.inputGithubRepo) return apiError("This scan read a description, so there is nothing live to check again.", 400);
    const known = new Set(scan.checks.map((c) => c.checkKey));
    const keys = checkKeys.filter((k) => known.has(k));
    if (keys.length === 0) return apiError("This scan has no such finding.", 400);

    const subject = { ...scan, workspaceId: scan.workspaceId, targetMarkets: Array.isArray(scan.targetMarkets) ? scan.targetMarkets.filter((m): m is string => typeof m === "string") : [] };
    const claim = await claimRecheck(subject, keys);
    if (!claim) return apiError("Pulse is already checking this scan again. Give it a minute.", 409);
    after(() => runRecheck(subject, claim, keys));
    return apiOk({ recheck: claim }, { status: 202 });
  } catch (error) {
    return fromError(error);
  }
}
