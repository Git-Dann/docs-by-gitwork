/**
 * The assistants on Anthropic (§397). Haiku answers without thinking; a thinking model thinks
 * adaptively and a declined request is retried on Anthropic's fallback model in the same call.
 *
 * ⚠️ The newest models tie their thinking to everything sent before it, and refuse the whole
 * request (a 400, on every account) if any of that has changed since. The phone's instructions
 * carry the time of day, so approving an action a minute later is such a change (§494).
 * `drop_block` has the API leave the outdated thinking out and answer, instead of refusing.
 *
 * The phone answers on whatever model the business chose, so an older one gets the plain request:
 * Haiku 4.5 refuses adaptive thinking and an effort level (§497).
 */

import Anthropic from "@anthropic-ai/sdk";
import { claudeTraits } from "@/server/ai-call";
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
  const { takesEffort, alwaysThinks, bindsThinking, hasFallback } = claudeTraits(args.model);
  const betas = [...(hasFallback ? ["server-side-fallback-2026-07-01"] : []), ...(bindsThinking ? ["thinking-binding-controls-2026-08-01"] : [])];
  const modelParams = !takesEffort
    ? {}
    : args.thinking
    ? {
        thinking: { type: "adaptive" as const, ...(bindsThinking ? { block_binding: { prefix_mismatch_behavior: "drop_block" as const } } : {}) },
        output_config: { effort: args.effort },
        ...(betas.length ? { betas } : {}),
        ...(hasFallback ? { fallbacks: "default" as const } : {}),
      }
    : { ...(alwaysThinks ? {} : { thinking: { type: "disabled" as const } }), output_config: { effort: args.effort } };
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
