/**
 * One round of an assistant's tool loop, whatever answers it (§397). Messages and replies are in
 * Anthropic's block shape: that is how every chat is stored, and the other providers translate.
 */

import type Anthropic from "@anthropic-ai/sdk";
import type { TokenUsage } from "@/server/ai-pricing";

export interface ModelTool {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  /** Anthropic's cache point; the other providers cache on their own and drop it. */
  cache_control?: { type: "ephemeral" };
}

export interface StepArgs {
  model: string;
  /** Text blocks; Anthropic keeps their cache points, the others join them into one message. */
  system: Anthropic.Beta.BetaTextBlockParam[];
  tools: ModelTool[];
  messages: Anthropic.Beta.BetaMessageParam[];
  maxTokens: number;
  /** Answer now, with no lookups (the last round, small talk). */
  toolChoiceNone?: boolean;
  /** Think before answering (the deeper model, the phone). Off for the everyday model. */
  thinking: boolean;
  effort: "low" | "medium";
  /** How long one try may take, for work nobody is watching stream in. The SDK's own limit otherwise. */
  timeoutMs?: number;
  /** Anthropic only: a cache point on the growing conversation too. */
  cacheConversation?: boolean;
  /** Streams the answer as it's written. Without it the call waits for the whole reply. */
  onText?: (delta: string) => void;
}

export interface StepResult {
  /** The reply, to store and to send back next round exactly as it is. */
  content: Anthropic.Beta.BetaContentBlockParam[];
  stop: "tool_use" | "end" | "refusal" | "max_tokens";
  usage: TokenUsage;
  model: string;
  /** For AI usage (Analytics → AI usage, the budget). */
  provider: "anthropic" | "openai" | "gemini";
}
