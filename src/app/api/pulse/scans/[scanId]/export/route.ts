import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, fromError } from "@/lib/api-response";
import { parseGithubRepo } from "@/lib/github";
import { prisma } from "@/lib/prisma";
import { issuesCsv, issuesSarif } from "@/lib/pulse-export";
import { originFrom } from "@/lib/request-origin";
import { assertCan, canManagePulse, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { CloneError } from "@/server/code-health/clone";
import { createSbom } from "@/server/code-health/sbom";
import { withWorkspaceGithub } from "@/server/github-scope";
import { requireScanAccess } from "@/server/pulse";
import { ecosystemOf } from "@/server/pulse-checks/ecosystem";
import { withGuidance } from "@/server/pulse-checks/guidance";
import { getFindingStates } from "@/server/pulse-findings";
import { projectViewer } from "@/server/pulse-project-access";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const querySchema = z.object({ format: z.enum(["csv", "sarif", "sbom"]) });

/** A scan as a file: findings as CSV or SARIF, or the repository's bill of materials (§476). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ scanId: string }> }) {
  try {
    const { scanId } = await params;
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canManagePulse, "export Pulse findings");
    await requireScanAccess(request, scanId);
    const { format } = querySchema.parse({ format: request.nextUrl.searchParams.get("format") });
    const workspaceId = await workspaceIdForRequest(request);
    const scan = await prisma.pulseScan.findFirst({
      where: { id: scanId, workspaceId },
      select: {
        projectName: true, status: true, inputGithubRepo: true, agentData: true, techStack: true, platform: true,
        checks: { select: { checkKey: true, label: true, category: true, status: true, detail: true, evidence: true, confidence: true, trustBucket: true } },
      },
    });
    if (!scan) return apiError("Scan not found.", 404);
    if (scan.status !== "COMPLETED") return apiError("The scan must finish first.", 400);
    const parsed = scan.inputGithubRepo ? parseGithubRepo(scan.inputGithubRepo) : null;
    const repo = parsed ? `${parsed.owner}/${parsed.repo}` : null;
    const file = (body: string, type: string, ending: string) => new Response(body, {
      headers: {
        "Content-Type": `${type}; charset=utf-8`,
        "Content-Disposition": `attachment; filename="${scan.projectName.replace(/[^\w.-]+/g, "-").slice(0, 80) || "pulse"}-${ending}"`,
        "Cache-Control": "no-store",
      },
    });

    if (format === "sbom") {
      if (!repo) return apiError("A bill of materials needs the code. This scan read the site only.", 400);
      try {
        const { sbom } = await withWorkspaceGithub(workspaceId, () => createSbom(repo));
        return file(JSON.stringify(sbom, null, 2), "application/vnd.cyclonedx+json", "sbom.cdx.json");
      } catch (e) {
        if (e instanceof CloneError) return apiError(e.code === "too_large" ? e.message : "Pulse could not download the repository. Check that Foundry still has access to it.", 502);
        throw e;
      }
    }

    const { states } = await getFindingStates(scanId, await projectViewer(user));
    const checks = withGuidance(scan.checks, ecosystemOf(scan));
    if (format === "csv") return file(issuesCsv(checks, states), "text/csv", "findings.csv");
    const commit = (scan.agentData as { codeHealth?: { commit?: string | null } } | null)?.codeHealth?.commit ?? null;
    const sarif = issuesSarif(checks, states, { url: `${originFrom(request)}/app/pulse/${scanId}`, commit, repo });
    if (!sarif) return apiError("None of this scan's findings point at a file, so there is nothing for code scanning to show.", 422);
    return file(JSON.stringify(sarif, null, 2), "application/sarif+json", "findings.sarif");
  } catch (error) {
    return fromError(error);
  }
}
