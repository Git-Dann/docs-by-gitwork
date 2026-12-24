import { NextRequest } from "next/server";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { getPulseScan, requireScanAccess } from "@/server/pulse";
import { workspaceIdForRequest } from "@/server/workspaces/scope";
import { generateDiscoveryKit } from "@/server/pulse-ai";
import { assertCan, canGenerateAi, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { UNREAD_WHY } from "@/lib/pulse-unread";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import type { PulseScanCheckInput } from "@/types/pulse";
import { modelFor } from "@/server/ai-provider";
import { aiKeyFor } from "@/server/ai-keys";
import { readSecret } from "@/server/stored-secret";
import { assertSafeAiBaseUrl } from "@/server/outbound-url";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ scanId: string }> },
) {
  try {
    const { scanId } = await params;
    await requireScanAccess(request, scanId);
    const scan = await getPulseScan(scanId, await workspaceIdForRequest(request));
    if (!scan) return apiError("Scan not found.", 404);
    if (scan.status !== "COMPLETED") return apiError("Scan must be completed first.", 400);
    if (scan.unread) return apiError(`${UNREAD_WHY[scan.unread]} There is nothing to prepare from.`, 409);
    if (!scan.llmAnalysis) return apiError("AI synthesis must complete before generating discovery prep.", 400);
    // An already-generated kit is served to anyone; only AI-generation holders pay to create one.
    if (scan.discoveryKit) return apiOk({ kit: scan.discoveryKit });
    assertCan(await getEffectiveUserOrNull(request), canGenerateAi, "generate a Pulse discovery kit");

    // The scan's own workspace and AI keys, never Gitwork's whoever owns the scan.
    const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: scan.workspaceId } });
    const p = (workspace.aiProvider ?? "ANTHROPIC") as "ANTHROPIC" | "OPENAI" | "GEMINI" | "LOCAL";
    const aiConfig = {
      provider: p,
      apiKey: (() => {
        if (p === "OPENAI") return aiKeyFor("OPENAI", workspace, "env");
        if (p === "GEMINI") return aiKeyFor("GEMINI", workspace, "env");
        if (p === "LOCAL") return readSecret(workspace.openaiApiKey) ?? "local";
        return aiKeyFor("ANTHROPIC", workspace, "env");
      })(),
      model: p === "OPENAI" ? modelFor("OPENAI", workspace.openaiModel)
           : p === "GEMINI" ? modelFor("GEMINI", workspace.geminiModel)
           : p === "LOCAL"  ? modelFor("LOCAL", workspace.localLlmModel)
           : modelFor("ANTHROPIC", workspace.anthropicModel),
      baseUrl: p === "GEMINI" ? "https://generativelanguage.googleapis.com/v1beta/openai/"
             : p === "LOCAL"  ? (workspace.localLlmUrl ?? "http://localhost:11434/v1")
             : null,
    };
    await assertSafeAiBaseUrl(aiConfig, workspace.id);

    if (!aiConfig.apiKey) return apiError("No AI API key configured — add one in Settings → Integrations.", 400);

    const llm = scan.llmAnalysis;
    const kit = await generateDiscoveryKit(
      {
        projectName: scan.projectName,
        projectType: llm.projectClassification.type,
        healthScore: scan.healthScore ?? 0,
        proposalHook: llm.proposalHook,
        executiveSummary: llm.executiveSummary,
        criticalGaps: llm.criticalGaps,
        buildOpportunities: llm.buildOpportunities,
        checks: scan.checks as PulseScanCheckInput[],
      },
      aiConfig,
      workspace.id,
    );

    if (!kit) return apiError("Discovery kit generation failed — check your AI provider settings.", 500);

    await prisma.pulseScan.update({
      where: { id: scanId },
      data: { discoveryData: kit as unknown as Prisma.InputJsonValue },
    });

    return apiOk({ kit });
  } catch (error) {
    return fromError(error);
  }
}
