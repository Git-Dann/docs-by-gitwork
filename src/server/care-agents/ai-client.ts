import { resolveAiConfig, completeText } from "@/server/ai-provider";
import type { WorkspaceAiFields } from "@/server/ai-provider";
import type { AiUsageContext } from "@/server/ai-usage";

/** Minimal workspace AI config the agents need — a structural subset of both
 *  the sync `SyncContext` and the old `AgentContext`, so either can be passed. With its `id`
 *  the call is logged and checked against the business's AI budget (§376). */
export type AiWorkspaceConfig = WorkspaceAiFields & { id?: string };

export interface AiContext {
  workspace: AiWorkspaceConfig;
}

export async function callAI(
  ctx: AiContext,
  systemPrompt: string,
  userPrompt: string,
  maxTokens = 2048,
  tier: "light" | "standard" = "standard",
  usageContext?: AiUsageContext,
): Promise<string> {
  const config = resolveAiConfig(ctx.workspace);
  // §376: completeText checks the AI budget for the workspace it is told about, so tell it.
  const context = usageContext ?? (ctx.workspace.id ? { module: "CARE" as const, workspaceId: ctx.workspace.id, operation: "care-agent" } : undefined);
  return completeText({ config, system: systemPrompt, user: userPrompt, maxTokens, tier, usageContext: context });
}

export function extractJson<T>(text: string, fallback: T): T {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fence ? fence[1] : text;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end === -1) return fallback;
  try {
    return JSON.parse(raw.slice(start, end + 1)) as T;
  } catch {
    return fallback;
  }
}

