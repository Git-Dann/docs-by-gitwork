import { after, NextRequest } from "next/server";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { assertAiBudget } from "@/server/ai-budget-gate";
import { resolveAiConfig } from "@/server/ai-provider";
import { assertCan, canGenerateAi, canManagePulse, getEffectiveUserOrNull, type EffectiveUser } from "@/server/auth/effective-user";
import { isExternalRole } from "@/server/auth/module-gate";
import { assertSafeAiBaseUrl } from "@/server/outbound-url";
import { getPulseScan, requireScanAccess } from "@/server/pulse";
import { newReview, runPulseReview } from "@/server/pulse-review/run";
import { claimReview, readReview } from "@/server/pulse-review/store";
import { workspaceIdForRequest } from "@/server/workspaces/scope";
import type { PulseReview, PulseReviewResponse } from "@/types/pulse";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const isGuest = (user: EffectiveUser | null) => !!user && isExternalRole(user.role);

/** A review quotes source code, so a guest sees one only when GitHub says the code is public. */
function forCaller(user: EffectiveUser | null, review: PulseReview | null): PulseReviewResponse {
  // Not known until the code is downloaded: say it is running, and quote nothing yet.
  if (review && isGuest(user) && review.status === "RUNNING" && review.privateRepo === null) {
    return { review: { ...review, findings: [], ruledOut: [], previous: null }, note: null };
  }
  if (review && isGuest(user) && review.privateRepo !== false && review.status !== "FAILED") {
    return { review: null, note: "This review quotes code from a private repository, so only the team can see it." };
  }
  return { review, note: null };
}

/** The review on this scan, if one has been run. Polled while it is running. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ scanId: string }> }) {
  try {
    const { scanId } = await params;
    await requireScanAccess(request, scanId);
    const review = await readReview(scanId, await workspaceIdForRequest(request));
    return apiOk(forCaller(await getEffectiveUserOrNull(request), review));
  } catch (error) {
    return fromError(error);
  }
}

/** Start an AI code review of the scan's repository. It runs in the background. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ scanId: string }> }) {
  try {
    const { scanId } = await params;
    const user = await getEffectiveUserOrNull(request);
    // It spends money and writes to the scan: the same two grants as running a scan.
    assertCan(user, canManagePulse, "run an AI code review");
    assertCan(user, canGenerateAi, "run an AI code review");
    await requireScanAccess(request, scanId);
    const scan = await getPulseScan(scanId, await workspaceIdForRequest(request));
    if (!scan) return apiError("Scan not found.", 404);
    if (scan.status !== "COMPLETED") return apiError("The scan must finish first.", 400);
    if (!scan.inputGithubRepo) return apiError("An AI code review needs a repository. Scan the project's GitHub repository to run one.", 400);

    // The scan's own workspace and AI key, never Gitwork's whoever owns the scan.
    const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: scan.workspaceId } });
    const aiConfig = resolveAiConfig(workspace);
    if (!aiConfig.apiKey) return apiError("No AI API key configured. Add one in Settings → Integrations.", 400);
    await assertSafeAiBaseUrl(aiConfig, workspace.id);
    await assertAiBudget(workspace.id);

    const review = newReview(scan.inputGithubRepo, await readReview(scanId, workspace.id));
    if (!(await claimReview(scanId, review))) return apiError("A review of this scan is already running.", 409);
    after(() =>
      runPulseReview({
        scanId,
        workspaceId: workspace.id,
        userId: user?.id ?? null,
        repoInput: scan.inputGithubRepo!,
        aiConfig,
        review,
        publicOnly: isGuest(user),
      }),
    );
    return apiOk({ review, note: null } satisfies PulseReviewResponse, { status: 202 });
  } catch (error) {
    return fromError(error);
  }
}
