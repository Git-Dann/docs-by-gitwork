/**
 * What each AI model accepts, in one place (§494).
 *
 * A business picks its own model in Settings, and the newer ones refuse requests the older ones
 * took: Claude Sonnet 5.6 always thinks, counts that thinking inside `max_tokens`, won't be made
 * to call a tool, and answers with a `thinking` block first. Gemini's and OpenAI's current models
 * think inside the cap too. So a call says what it wants (this much answer, this tool), and this
 * file turns that into a request the model in question will take.
 *
 * Dispatch and the phone have their own version of this in `assistant-model/`: they stream, keep
 * whole conversations and choose their own models.
 *
 * Every rule here is by model id, because that is all we have. An id we can't read is sent the
 * plain request that has always worked. Reviewed 24 Dec 2026 against Anthropic's migration guides
 * and Google's and OpenAI's model pages.
 */

import type Anthropic from "@anthropic-ai/sdk";
import type { AiProvider } from "@/server/ai-provider";

/** Room for thinking on top of the answer's own cap, at low effort. */
export const THINKING_ROOM = 4_000;
/** The same text is up to about 35% more tokens on Claude's newer tokenizer. */
const NEW_TOKENIZER = 1.35;

export interface ClaudeTraits {
  /** Takes `thinking: adaptive` and an effort level. An older one refuses both. */
  takesEffort: boolean;
  /** Thinks whether we ask or not, and can't be told not to. */
  alwaysThinks: boolean;
  /** Thinks unless told not to, and can be told not to. */
  canStopThinking: boolean;
  /** Refuses `tool_choice` naming a tool. */
  refusesForcedTool: boolean;
  /** Takes `fallbacks: "default"`: a declined request is retried on another model in the same call. */
  hasFallback: boolean;
  /** Ties its thinking to the exact chat before it, and refuses a replay where that has changed. */
  bindsThinking: boolean;
  /** Counts the same text as more tokens than Claude 4.6 and before. */
  newTokenizer: boolean;
}

const PLAIN: ClaudeTraits = { takesEffort: false, alwaysThinks: false, canStopThinking: false, refusesForcedTool: false, hasFallback: false, bindsThinking: false, newTokenizer: false };

/** "claude-sonnet-5-6" → { family: "sonnet", version: 506 }. A dated id reads as its version. */
export function claudeVersion(model: string): { family: string; version: number } | null {
  const m = /claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(model.toLowerCase());
  return m ? { family: m[1], version: Number(m[2]) * 100 + Number(m[3] ?? 0) } : null;
}

export function claudeTraits(model: string): ClaudeTraits {
  const v = claudeVersion(model);
  if (!v) return PLAIN;
  const { family, version } = v;
  if (version < 500) return { ...PLAIN, takesEffort: version >= 406, newTokenizer: family === "opus" && version >= 407 };
  // Exactly these three are known to take `disabled`. A later one is assumed to refuse it, as the
  // newest Opus and Sonnet do: the cost of being wrong is a little thinking, not a failed call.
  const canStopThinking = (family === "haiku" && version === 505) || ((family === "sonnet" || family === "opus") && version === 500);
  return {
    takesEffort: true,
    alwaysThinks: !canStopThinking,
    canStopThinking,
    refusesForcedTool: !canStopThinking && family !== "haiku",
    hasFallback: family !== "haiku" && !(family === "sonnet" && version === 500),
    bindsThinking: version >= (family === "fable" || family === "mythos" ? 501 : 505),
    newTokenizer: true,
  };
}

export interface ClaudeCall {
  model: string;
  /** Tokens for the answer itself. Room for thinking is added here where the model thinks. */
  maxTokens: number;
  system: string | Anthropic.TextBlockParam[];
  messages: Anthropic.MessageParam[];
  tools?: Anthropic.Tool[];
  /** The one tool it must answer with. Forced where the model allows it, asked for where not. */
  answerWith?: string;
}

const answerWithTool = (name: string) => `Answer by calling the ${name} tool once, with everything in it. Don't write anything outside the call.`;

/** The request, in the shape this model accepts. Exported for the tests. */
export function claudeParams(call: ClaudeCall) {
  const t = claudeTraits(call.model);
  const answer = t.newTokenizer ? Math.ceil(call.maxTokens * NEW_TOKENIZER) : call.maxTokens;
  const ask = call.answerWith && t.refusesForcedTool ? answerWithTool(call.answerWith) : null;
  return {
    model: call.model,
    max_tokens: answer + (t.alwaysThinks ? THINKING_ROOM : 0),
    // After the business's own instructions, so their cached prefix is the same with or without it.
    system: ask ? [...(typeof call.system === "string" ? [{ type: "text" as const, text: call.system }] : call.system), { type: "text" as const, text: ask }] : call.system,
    messages: call.messages,
    ...(call.tools ? { tools: call.tools } : {}),
    ...(call.answerWith ? { tool_choice: t.refusesForcedTool ? { type: "auto" as const } : { type: "tool" as const, name: call.answerWith } } : {}),
    ...(t.canStopThinking ? { thinking: { type: "disabled" as const } } : {}),
    ...(t.alwaysThinks ? { output_config: { effort: "low" as const } } : {}),
    ...(t.hasFallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
  };
}

/**
 * One call to Claude, in the shape its model accepts. Read the reply with `claudeText`.
 * A model that can only be asked to use a tool now and then answers in words instead, so that one
 * case is asked again, once. The usage is both calls': both are billed.
 */
export async function askClaude(client: Anthropic, call: ClaudeCall): Promise<Anthropic.Beta.BetaMessage> {
  const params = claudeParams(call) as Anthropic.Beta.MessageCreateParamsNonStreaming;
  const reply = await client.beta.messages.create(params);
  const wordsInstead = call.answerWith && claudeTraits(call.model).refusesForcedTool && reply.stop_reason === "end_turn";
  if (!wordsInstead) return reply;
  const again = await client.beta.messages.create(params);
  const both = (k: "input_tokens" | "output_tokens" | "cache_read_input_tokens" | "cache_creation_input_tokens") => (reply.usage?.[k] ?? 0) + (again.usage?.[k] ?? 0);
  return {
    ...again,
    usage: {
      ...again.usage,
      input_tokens: both("input_tokens"),
      output_tokens: both("output_tokens"),
      cache_read_input_tokens: both("cache_read_input_tokens"),
      cache_creation_input_tokens: both("cache_creation_input_tokens"),
    },
  };
}

/** The words of a reply. Never `content[0]`: a thinking model's first block is its thinking. */
export function claudeText(reply: { content: ReadonlyArray<{ type: string }> }): string {
  return reply.content
    .map((b) => (b.type === "text" ? (b as { text?: string }).text ?? "" : ""))
    .join("")
    .trim();
}

/**
 * The output cap for the providers that speak OpenAI's language. Its reasoning models refuse
 * `max_tokens` and Gemini's take it; both spend it on thinking first, so both get room for that.
 */
export function chatCap(provider: AiProvider, model: string, maxTokens: number): {
  max_tokens?: number;
  max_completion_tokens?: number;
  reasoning_effort?: "low";
} {
  const m = model.toLowerCase();
  if (provider === "OPENAI" && /^(gpt-[5-9]|o\d)/.test(m)) {
    return { max_completion_tokens: maxTokens + THINKING_ROOM, reasoning_effort: "low" };
  }
  if (provider === "GEMINI" && /^gemini-(2\.5|[3-9])|-latest$/.test(m)) {
    return { max_tokens: maxTokens + THINKING_ROOM, reasoning_effort: "low" };
  }
  // Groq counts the cap against a per-minute limit, and its models think briefly: less room.
  if (provider === "GROQ" && m.includes("gpt-oss")) return { max_tokens: maxTokens + 1_000, reasoning_effort: "low" };
  return { max_tokens: maxTokens };
}
