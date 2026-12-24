/**
 * The assistants on Anthropic (§397): the calls Dispatch and the phone made before there was a
 * choice, unchanged. Haiku answers without thinking; a thinking model thinks adaptively and a
 * declined request is retried on Anthropic's fallback model in the same call.
 */

import Anthropic from "@anthropic-ai/sdk";
import { usageFromAnthropic } from "@/server/ai-usage";
import type { StepArgs, StepResult } from "./types";

function stopOf(reason: string | null | undefined): StepResult["stop"] {
  if (reason === "tool_use") return "tool_use";
  if (reason === "refusal") return "refusal";
  if (reason === "max_tokens") return "max_tokens";
  return "end";
}

export async function anthropicStep(apiKey: string, args: StepArgs): Promise<StepResult> {
  const client = new Anthropic({ apiKey, maxRetries: 2, ...(args.timeoutMs ? { timeout: args.timeoutMs } : {}) });
  const modelParams = args.thinking
    ? {
        thinking: { type: "adaptive" as const },
        output_config: { effort: args.effort },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default" as const,
      }
    : { thinking: { type: "disabled" as const }, output_config: { effort: args.effort } };
  const params = {
    model: args.model,
    max_tokens: args.maxTokens,
    system: args.system,
    ...(args.tools.length ? { tools: args.tools as Anthropic.Beta.BetaToolUnion[] } : {}),
    ...(args.toolChoiceNone ? { tool_choice: { type: "none" as const } } : {}),
    messages: args.messages,
    ...modelParams,
    ...(args.cacheConversation ? { cache_control: { type: "ephemeral" as const } } : {}),
  };

  let final: Anthropic.Beta.BetaMessage;
  if (args.onText) {
    const stream = client.beta.messages.stream(params as Parameters<typeof client.beta.messages.stream>[0]);
    const onText = args.onText;
    stream.on("text", (delta) => onText(delta));
    final = await stream.finalMessage();
  } else {
    final = await client.beta.messages.create(params as Anthropic.Beta.MessageCreateParamsNonStreaming);
  }
  return {
    content: final.content as Anthropic.Beta.BetaContentBlockParam[],
    stop: stopOf(final.stop_reason),
    usage: usageFromAnthropic(final.usage),
    model: final.model || args.model,
    provider: "anthropic",
  };
}
