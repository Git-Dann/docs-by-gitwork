/**
 * One model call for a review. Not `completeText`: a review needs to know when a reply was cut
 * short or declined (a cut reply read as "no findings" would be a lie), needs the token counts,
 * and is long enough that it has to be streamed.
 *
 * The provider, key and model are the workspace's own (`resolveAiConfig`), always the standard
 * model, never the light tier. The AI budget is checked before every call.
 */

import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import type { ResolvedAiConfig } from "@/server/ai-provider";
import { assertAiBudget } from "@/server/ai-budget-gate";
import { estimateCostUsd, type TokenUsage } from "@/server/ai-pricing";
import { recordAiUsage, usageFromAnthropic, usageFromOpenAI } from "@/server/ai-usage";
import { assertSafeAiBaseUrl } from "@/server/outbound-url";
import type { PulseReviewUsage } from "@/types/pulse";

export interface AskArgs {
  system: string;
  /** Same bytes on every call of a review, so it is cached. */
  shared: string;
  body: string;
  operation: "review" | "review-verify";
  /** Stops the call when the review as a whole runs out of time. */
  signal?: AbortSignal;
}

export interface Answer {
  text: string;
  /** "cut": ran out of room, and what came before the cut is still good. */
  stop: "end" | "cut" | "declined";
}

export interface ReviewModel {
  provider: string;
  /** The model that answered, once one has. */
  model: string;
  usage: PulseReviewUsage;
  ask(args: AskArgs): Promise<Answer>;
}

/** A failure that will happen again on the next call, so the review stops. */
export class ReviewModelError extends Error {
  constructor(message: string, readonly fatal: boolean) {
    super(message);
    this.name = "ReviewModelError";
  }
}

const CALL_TIMEOUT_MS = 9 * 60_000;
const MAX_TOKENS = 32_000;

/**
 * Claude models that think adaptively and take an effort level. Sent to an older one these are a
 * 400, and a workspace chooses its own model, so it is decided by the id and never assumed.
 */
export function takesEffort(model: string): boolean {
  const m = /claude-(?:opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(model);
  if (!m) return false;
  const major = Number(m[1]);
  const minor = Number(m[2] ?? 0);
  return major > 4 || (major === 4 && minor >= 6);
}

function explain(error: unknown): ReviewModelError {
  if (error instanceof ReviewModelError) return error;
  const status = (error as { status?: number } | null)?.status;
  const code = (error as { code?: string } | null)?.code;
  if (code === "AI_BUDGET_STOPPED") return new ReviewModelError((error as Error).message, true);
  if (status === 401 || status === 403) return new ReviewModelError("The AI provider refused the key in Settings → Integrations.", true);
  if (status === 404) return new ReviewModelError("The AI model chosen in Settings → Integrations does not exist, or this key cannot use it.", true);
  if (status === 429) return new ReviewModelError("The AI provider's rate limit was reached, and waiting did not clear it.", false);
  if (status === 413 || status === 400) return new ReviewModelError("The AI provider would not accept this part of the code, most likely because it is too long for the chosen model.", false);
  if (status && status >= 500) return new ReviewModelError("The AI provider had a problem of its own.", false);
  if (/timed? ?out|abort/i.test((error as Error)?.message ?? "")) return new ReviewModelError("The AI provider took too long to answer.", false);
  return new ReviewModelError("The AI provider could not be reached.", false);
}

interface Raw {
  text: string;
  stop: Answer["stop"];
  usage: TokenUsage;
  model: string;
}

async function askAnthropic(client: Anthropic, model: string, a: AskArgs): Promise<Raw> {
  const params = (tuned: boolean) => ({
    model,
    max_tokens: MAX_TOKENS,
    system: [{ type: "text" as const, text: a.system, cache_control: { type: "ephemeral" as const } }],
    messages: [
      {
        role: "user" as const,
        content: [
          { type: "text" as const, text: a.shared, cache_control: { type: "ephemeral" as const } },
          { type: "text" as const, text: a.body },
        ],
      },
    ],
    // Security code trips refusal classifiers now and then: a declined call is answered by
    // Anthropic's own fallback model inside the same request.
    ...(tuned ? { thinking: { type: "adaptive" as const }, output_config: { effort: "high" as const }, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
  });
  const send = (tuned: boolean) => client.beta.messages.stream(params(tuned) as Parameters<typeof client.beta.messages.stream>[0], { signal: a.signal }).finalMessage();
  const tuned = takesEffort(model);
  const m = await send(tuned).catch((e) => {
    if (tuned && (e as { status?: number }).status === 400) return send(false);
    throw e;
  });
  return {
    text: m.content.map((b) => (b.type === "text" ? b.text : "")).join(""),
    stop: m.stop_reason === "refusal" ? "declined" : m.stop_reason === "max_tokens" || m.stop_reason === "model_context_window_exceeded" ? "cut" : "end",
    usage: usageFromAnthropic(m.usage),
    model: m.model || model,
  };
}

async function askOpenAi(client: OpenAI, model: string, a: AskArgs): Promise<Raw> {
  // No token cap: the parameter's name differs between these providers and their models, and a
  // wrong one is a 400. The instructions cap the number of findings instead.
  const r = await client.chat.completions.create({
    model,
    messages: [
      { role: "system", content: a.system },
      { role: "user", content: `${a.shared}\n\n${a.body}` },
    ],
  }, { signal: a.signal });
  const choice = r.choices[0];
  return {
    text: choice?.message?.content ?? "",
    stop: choice?.finish_reason === "content_filter" || choice?.message?.refusal ? "declined" : choice?.finish_reason === "length" ? "cut" : "end",
    usage: usageFromOpenAI(r.usage),
    model: r.model || model,
  };
}

export async function reviewModel(config: ResolvedAiConfig, ctx: { workspaceId: string; userId: string | null }): Promise<ReviewModel> {
  const { apiKey } = config;
  if (!apiKey) throw new ReviewModelError("No AI API key is set up. Add one in Settings → Integrations.", true);
  await assertSafeAiBaseUrl(config, ctx.workspaceId);
  let call: (a: AskArgs) => Promise<Raw>;
  if (config.provider === "ANTHROPIC") {
    // The SDK waits out a 429 or a 529 with the provider's own retry-after.
    const client = new Anthropic({ apiKey, maxRetries: 2, timeout: CALL_TIMEOUT_MS });
    call = (a) => askAnthropic(client, config.model, a);
  } else {
    const client = new OpenAI({ apiKey, baseURL: config.baseUrl ?? undefined, maxRetries: 2, timeout: CALL_TIMEOUT_MS });
    call = (a) => askOpenAi(client, config.model, a);
  }

  const self: ReviewModel = {
    provider: config.provider,
    model: config.model,
    usage: { calls: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, costUsd: 0 },
    async ask(a) {
      const started = Date.now();
      const base = { module: "PULSE" as const, workspaceId: ctx.workspaceId, userId: ctx.userId, operation: a.operation, provider: config.provider };
      try {
        await assertAiBudget(ctx.workspaceId);
        const r = await call(a);
        recordAiUsage({ ...base, model: r.model, usage: r.usage, latencyMs: Date.now() - started });
        self.model = r.model;
        self.usage.calls++;
        self.usage.inputTokens += r.usage.inputTokens + (r.usage.cacheWriteTokens ?? 0);
        self.usage.outputTokens += r.usage.outputTokens;
        self.usage.cachedInputTokens += r.usage.cachedInputTokens ?? 0;
        self.usage.costUsd += config.provider === "LOCAL" ? 0 : estimateCostUsd(r.model, r.usage);
        return { text: r.text, stop: r.stop };
      } catch (error) {
        const e = explain(error);
        // The message can carry a provider's request details, so only its shape is logged.
        console.warn(`[pulse-review] ${a.operation} failed: ${(error as { status?: number })?.status ?? (error as Error)?.name}`);
        if ((error as { code?: string })?.code !== "AI_BUDGET_STOPPED") {
          recordAiUsage({ ...base, model: config.model, usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 }, latencyMs: Date.now() - started, success: false, errorKind: String((error as { status?: number })?.status ?? "error") });
        }
        throw e;
      }
    },
  };
  return self;
}
