import { after } from "next/server";
import { NextRequest } from "next/server";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { getPulseScan, retryPulseScan, runAnalysis, requireScanAccess } from "@/server/pulse";
import { assertCan, canGenerateAi, canManagePulse, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ scanId: string }> },
) {
  try {
    // A retry is a whole scan, AI included: the same two permissions as starting one (§468).
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canManagePulse, "retry Pulse scans");
    assertCan(user, canGenerateAi, "run AI-powered Pulse scans");
    const { scanId } = await params;
    await requireScanAccess(request, scanId);
    const existing = await getPulseScan(scanId, await workspaceIdForRequest(request));
    if (!existing) return apiError("Scan not found.", 404);
    if (existing.status !== "FAILED") return apiError("Only failed scans can be retried.", 400);

    const { scan, aiConfig } = await retryPulseScan(scanId);

    after(() =>
      runAnalysis(scan.id, {
        inputType: existing.inputType,
        inputUrl: existing.inputUrl ?? undefined,
        inputGithubRepo: existing.inputGithubRepo ?? undefined,
        inputDescription: existing.inputDescription ?? undefined,
        projectName: existing.projectName,
        // Re-run as what it was scanned as — without this a retry ran as "Other".
        platform: existing.platform ?? undefined,
        clientId: existing.clientId ?? undefined,
        competitorUrls: existing.competitorUrls ?? undefined,
      }, aiConfig)
    );

    return apiOk({ scan });
  } catch (error) {
    return fromError(error);
  }
}
