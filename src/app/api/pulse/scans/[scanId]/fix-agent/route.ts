import { prisma } from "@/lib/prisma";
import { githubAccessFor } from "@/server/github-connection";
import { withWorkspaceGithub } from "@/server/github-scope";
import { NextRequest } from "next/server";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { getPulseScan, requireScanAccess } from "@/server/pulse";
import { workspaceIdForRequest } from "@/server/workspaces/scope";
import { runFixAgent } from "@/server/pulse-agents/fix-agent";
import { assertCan, canRunFixAgent, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { DEFAULT_MODELS } from "@/server/ai-provider";
import { aiKeyFor } from "@/server/ai-keys";
import { readSecret } from "@/server/stored-secret";
import { assertSafeAiBaseUrl } from "@/server/outbound-url";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ scanId: string }> },
) {
  try {
    // High-risk: opens GitHub PRs. Gate on `pulse.fixAgent` (Admin-only by default).
    assertCan(await getEffectiveUserOrNull(request), canRunFixAgent, "run the fix-agent");
    const { scanId } = await params;
    await requireScanAccess(request, scanId);
    const scan = await getPulseScan(scanId, await workspaceIdForRequest(request));
    if (!scan) return apiError("Scan not found.", 404);
    if (scan.status !== "COMPLETED") return apiError("Only completed scans can be fixed.", 400);
    if (scan.inputType !== "GITHUB_REPO") return apiError("Fix agent only works with GitHub repo scans.", 400);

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
      model: p === "OPENAI" ? (workspace.openaiModel ?? DEFAULT_MODELS.OPENAI)
           : p === "GEMINI" ? (workspace.geminiModel ?? DEFAULT_MODELS.GEMINI)
           : p === "LOCAL"  ? (workspace.localLlmModel ?? DEFAULT_MODELS.LOCAL)
           : (workspace.anthropicModel ?? DEFAULT_MODELS.ANTHROPIC),
      baseUrl: p === "GEMINI" ? "https://generativelanguage.googleapis.com/v1beta/openai/"
             : p === "LOCAL"  ? (workspace.localLlmUrl ?? "http://localhost:11434/v1")
             : null,
    };
    await assertSafeAiBaseUrl(aiConfig, workspace.id);
    if (!aiConfig.apiKey) return apiError("No AI API key configured — add one in Settings → Integrations.", 400);
    // §353: the fix agent opens a pull request as whoever owns the token, so it only ever runs
    // with this workspace's own GitHub access: Gitwork's server token for Gitwork, the business's
    // connected token otherwise.
    const access = await githubAccessFor(scan.workspaceId);
    if (!access || (access.source === "server" && !process.env.GITHUB_TOKEN?.trim())) {
      return apiError("Connect GitHub in Settings → Integrations to let the fix agent open pull requests.", 400);
    }

    const result = await withWorkspaceGithub(scan.workspaceId, () => runFixAgent(scanId, aiConfig));
    return apiOk(result);
  } catch (error) {
    return fromError(error);
  }
}
