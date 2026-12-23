import { Prisma } from "@prisma/client";
import { withWorkspaceGithub } from "@/server/github-scope";
import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { assertCan, canManageCode, canViewRates, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { prisma } from "@/lib/prisma";
import {
  normalizeGitHubAnalysisRun,
  serializeCandidateDetails,
  codeClearDetailInclude,
} from "@/server/codeclear";
import {
  GitHubAnalysisError,
  analyzeGitHubProfile,
  buildChecksFromAnalysis,
  getGitHubAnalysisVersion,
} from "@/server/codeclear-analysis";
import { requestActor, workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    assertCan(await getEffectiveUserOrNull(_request), canManageCode, "read GitHub analysis runs");
    const workspace = { id: await workspaceIdForRequest(_request) };
    const { id } = await context.params;
    const candidate = await prisma.candidate.findFirst({
      where: {
        id,
        workspaceId: workspace.id,
      },
      select: {
        id: true,
      },
    });

    if (!candidate) {
      return apiError("Candidate not found.", 404);
    }

    const runs = await prisma.gitHubAnalysisRun.findMany({
      where: {
        candidateId: candidate.id,
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return apiOk({
      runs: runs.map((run) => normalizeGitHubAnalysisRun(run)),
    });
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(_request: NextRequest, context: RouteContext) {
  try {
    const { workspace, user } = await requestActor(_request);
    // ⚠️ A run spends the SHARED GitHub token — one 5,000/hr budget for every repo scan in
    // the workspace (§62.7) — so it is a write, not a read, whatever it returns.
    const viewer = await getEffectiveUserOrNull(_request);
    assertCan(viewer, canManageCode, "run a GitHub analysis");
    const { id } = await context.params;
    const candidate = await prisma.candidate.findFirst({
      where: {
        id,
        workspaceId: workspace.id,
      },
      select: {
        id: true,
        githubHandle: true,
      },
    });

    if (!candidate) {
      return apiError("Candidate not found.", 404);
    }
    // Staff records for people who aren't developers have no handle (src/server/staff.ts).
    const githubHandle = candidate.githubHandle;
    if (!githubHandle) return apiError("This person has no GitHub handle. Add one to their profile before running a GitHub analysis.", 400);

    const startedRun = await prisma.gitHubAnalysisRun.create({
      data: {
        candidateId: candidate.id,
        status: "RUNNING",
        triggerSource: "MANUAL",
        analysisVersion: getGitHubAnalysisVersion(),
      },
    });

    await prisma.activityLog.create({
      data: {
        candidateId: candidate.id,
        eventType: "GITHUB_ANALYSIS_STARTED",
        metadata: {
          by: user.name ?? user.email,
          runId: startedRun.id,
          githubHandle: candidate.githubHandle,
        } as Prisma.InputJsonValue,
      },
    });

    try {
      // §353: as this workspace, never with Gitwork's token for another business.
      const analysis = await withWorkspaceGithub(workspace.id, () => analyzeGitHubProfile(githubHandle));

      const completedRun = await prisma.gitHubAnalysisRun.update({
        where: {
          id: startedRun.id,
        },
        data: {
          status: "COMPLETED",
          completedAt: new Date(),
          profileSnapshot: analysis.profileSnapshot as unknown as Prisma.InputJsonValue,
          repoSnapshot: analysis.repoSnapshot as unknown as Prisma.InputJsonValue,
          metrics: analysis.metrics as unknown as Prisma.InputJsonValue,
          redFlags: analysis.redFlags as unknown as Prisma.InputJsonValue,
          recommendedTechnicalDepth: analysis.recommendedTechnicalDepth,
          recommendedCodeQuality: analysis.recommendedCodeQuality,
          recommendedDeliveryReadiness: analysis.recommendedDeliveryReadiness,
          llmSummary: analysis.llmSummary,
        },
      });

      // Translate the analysis findings into CodeClearCheck rows so the drawer
      // can show PASS/WARN/FAIL evidence under "Validation checks". The latest
      // run's rows replace any older rows for this candidate (audit-safe: we
      // only delete rows tied to a non-null runId so manual checks survive).
      const checks = buildChecksFromAnalysis({
        metrics: analysis.metrics,
        redFlags: analysis.redFlags,
        repos: analysis.repoSnapshot,
      });

      await prisma.$transaction([
        prisma.codeClearCheck.deleteMany({
          where: { candidateId: candidate.id, runId: { not: null } },
        }),
        prisma.codeClearCheck.createMany({
          data: checks.map((check) => ({
            candidateId: candidate.id,
            runId: completedRun.id,
            category: check.category,
            checkKey: check.checkKey,
            label: check.label,
            status: check.status,
            detail: check.detail,
            weight: check.weight,
            sortOrder: check.sortOrder,
          })),
        }),
        prisma.candidate.update({
          where: {
            id: candidate.id,
          },
          data: {
            avatarUrl: analysis.profileSnapshot.avatarUrl ?? undefined,
            location: analysis.profileSnapshot.location ?? undefined,
            bio: analysis.profileSnapshot.bio ?? undefined,
          },
        }),
        prisma.activityLog.create({
          data: {
            candidateId: candidate.id,
            eventType: "GITHUB_ANALYSIS_COMPLETED",
            metadata: {
              by: user.name ?? user.email,
              runId: completedRun.id,
              checkCount: checks.length,
            } as Prisma.InputJsonValue,
          },
        }),
      ]);

      const refreshed = await prisma.candidate.findUnique({
        where: {
          id: candidate.id,
        },
        include: codeClearDetailInclude,
      });

      return apiOk(
        {
          run: normalizeGitHubAnalysisRun(completedRun),
          candidate: refreshed ? serializeCandidateDetails(refreshed, { canViewRates: viewer ? canViewRates(viewer) : true }) : null,
        },
        { status: 201 },
      );
    } catch (error) {
      const analysisError = error instanceof GitHubAnalysisError ? error : null;
      const failedRun = await prisma.gitHubAnalysisRun.update({
        where: {
          id: startedRun.id,
        },
        data: {
          status: "FAILED",
          completedAt: new Date(),
          errorCode: analysisError?.code ?? "UNKNOWN_ERROR",
          errorMessage:
            analysisError?.message ??
            (error instanceof Error ? error.message : "Unexpected GitHub analysis failure."),
        },
      });

      await prisma.activityLog.create({
        data: {
          candidateId: candidate.id,
          eventType: "GITHUB_ANALYSIS_FAILED",
          metadata: {
            by: user.name ?? user.email,
            runId: failedRun.id,
            errorCode: failedRun.errorCode,
          } as Prisma.InputJsonValue,
        },
      });

      return apiOk({
        run: normalizeGitHubAnalysisRun(failedRun),
      });
    }
  } catch (error) {
    return fromError(error);
  }
}
