/**
 * Shared AI-provider resolution + completion.
 *
 * The same provider-resolution block (ANTHROPIC / OPENAI / GEMINI / LOCAL → apiKey + model +
 * baseUrl) was copy-pasted across several routes (meeting-summary, slack-activity). New code
 * (Scribe) uses this helper instead. Existing routes can be migrated to it incrementally.
 *
 * Which key wins (the server's or the workspace's) is decided in src/server/ai-keys.ts.
 */

import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { askClaude, chatCap, claudeText } from "@/server/ai-call";
import {
  recordAiUsage,
  usageFromAnthropic,
  usageFromOpenAI,
  type AiUsageContext,
} from "@/server/ai-usage";
import { aiKeyFor } from "@/server/ai-keys";
import { readSecret } from "@/server/stored-secret";

export interface WorkspaceAiFields {
  aiProvider: string;
  anthropicApiKey: string | null;
  anthropicModel: string | null;
  openaiApiKey: string | null;
  openaiModel: string | null;
  geminiApiKey: string | null;
  geminiModel: string | null;
  localLlmUrl: string | null;
  localLlmModel: string | null;
  /** See src/server/ai-keys.ts — whether the server's keys may stand in for this workspace's. */
  platformAiKeysAllowed: boolean;
}

export type AiProvider = "ANTHROPIC" | "OPENAI" | "GROQ" | "GEMINI" | "LOCAL";

export interface ResolvedAiConfig {
  provider: AiProvider;
  apiKey: string | null;
  model: string;
  baseUrl: string | null;
}

/**
 * Current-generation default model per provider — the single source of truth for
 * fallback models when a workspace hasn't pinned its own.
 */
export const DEFAULT_MODELS: Record<AiProvider, string> = {
  // Reviewed 24 Dec 2026 (§494). See the LIGHT_MODELS warning below for why this gets a date.
  // A newer model can refuse a request an older one took: src/server/ai-call.ts holds what each
  // accepts, so check there as well as here when this moves.
  ANTHROPIC: "claude-sonnet-5-6",
  // gpt-4o, the default before, is shut down on 14 January 2027.
  OPENAI: "gpt-6.1-terra",
  GROQ: "openai/gpt-oss-120b",
  // 2.0 Flash was the default until it was shut down on 1 June 2026, and nothing said so.
  GEMINI: "gemini-3.8-flash",
  LOCAL: "llama3.1",
};

/**
 * The model each assistant is asked with in Pulse → AI search (buyer questions). Chosen to be
 * close to what a person gets in that company's own app, with web search on.
 *
 * ⚠️ Version-pinned, like LIGHT_MODELS below: a retired id makes every answer from that
 * assistant fail. It fails loudly (the page shows the assistant as "couldn't ask" with the
 * provider's error), but it still needs a review. Reviewed 24 Dec 2026: Gemini 2.5 Flash went on
 * 1 December and GPT-5 on the 11th.
 */
/**
 * Dispatch, the team assistant (Nov 2026). Haiku 5.5 answers most chats; Sonnet 5.5 only the
 * code and design-against-build ones (src/lib/dispatch/model.ts), to keep the $200 pot going
 * (Dan, 25 Nov 2026). Kept apart from DEFAULT_MODELS on purpose: changing the platform default
 * would move every AI feature. Review when Anthropic retires either; reviewed 25 Nov 2026.
 */
export const DISPATCH_MODELS = {
  everyday: "claude-haiku-5-5",
  deep: "claude-sonnet-5-5",
} as const;

/**
 * Dispatch and the phone assistant on a business with no Anthropic key (§397,
 * src/server/assistant-model/providers.ts): the cheap model and the stronger one, per provider.
 * Version-pinned like DISPATCH_MODELS. ⚠️ OpenAI's must take tools on Chat Completions: luna and
 * gpt-6-sol do (with reasoning off, see openai-compat.ts); gpt-6.1-terra and gpt-6.2-sol don't.
 * The pair before these, gpt-5 and gpt-5-mini, was shut down on 11 December 2026. Gemini's are Google's
 * "-latest" aliases, which move to the newest Flash and Pro, so they don't retire but can change
 * price (ai-pricing.ts errs high for them). Reviewed 24 Dec 2026.
 */
export const ASSISTANT_OTHER_MODELS = {
  OPENAI: { everyday: "gpt-6-luna", deep: "gpt-6-sol" },
  GEMINI: { everyday: "gemini-flash-latest", deep: "gemini-pro-latest" },
} as const;

export const AI_ANSWER_MODELS = {
  chatgpt: "gpt-6.2-sol",
  claude: "claude-opus-5-5",
  perplexity: "sonar",
  gemini: "gemini-3.8-flash",
} as const;

/** Resolve the active provider, API key, model and (OpenAI-compatible) base URL. */
export function resolveAiConfig(ws: WorkspaceAiFields): ResolvedAiConfig {
  const provider = (ws.aiProvider || (process.env.GROQ_API_KEY ? "GROQ" : "ANTHROPIC")) as AiProvider;

  if (provider === "GROQ") {
    return {
      provider: "GROQ",
      apiKey: aiKeyFor("GROQ", ws, "workspace"),
      model: modelFor("GROQ", ws.openaiModel),
      baseUrl: "https://api.groq.com/openai/v1",
    };
  }
  if (provider === "OPENAI") {
    return {
      provider,
      apiKey: aiKeyFor("OPENAI", ws, "env"),
      model: modelFor("OPENAI", ws.openaiModel),
      baseUrl: null,
    };
  }
  if (provider === "GEMINI") {
    return {
      provider,
      apiKey: aiKeyFor("GEMINI", ws, "env"),
      model: modelFor("GEMINI", ws.geminiModel),
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    };
  }
  if (provider === "LOCAL") {
    return {
      provider,
      apiKey: readSecret(ws.openaiApiKey) ?? "local",
      model: modelFor("LOCAL", ws.localLlmModel),
      baseUrl: ws.localLlmUrl ?? "http://localhost:11434/v1",
    };
  }

  // Default: ANTHROPIC (Claude 3.5 Sonnet / Claude Sonnet)
  return {
    provider: "ANTHROPIC",
    apiKey: aiKeyFor("ANTHROPIC", ws, "workspace"),
    model: modelFor("ANTHROPIC", ws.anthropicModel),
    baseUrl: null,
  };
}

/**
 * Cheaper models used when tier="light".
 *
 * ⚠️ **THESE ARE VERSION-PINNED CONSTANTS AND THEY GO STALE SILENTLY.** A retired model
 * id does not degrade — every call 404s, and because each caller wraps its request in a
 * `catch`, the failure arrives as "the AI returned nothing" rather than as an error.
 *
 * `ANTHROPIC` was pinned to `claude-3-5-haiku-20241022`, **retired 19 Feb 2026**. Nine
 * features route through `tier: "light"` — Dispatch, Foreman's narrative, the Curator's
 * consolidation pass, Scribe summaries, Slack activity, two Care narratives, the Care
 * agents, and the Wedge course-request classifier. When the classifier came back empty
 * the importer filed 389 unclassified feedback emails onto a client's wiki as
 * "Untitled Course" (§53).
 *
 * Treat this like `PLAY_TARGET_SDK_FLOOR` and the Electron/RN floors in §37.5: a dated
 * constant with a review cadence, not a value to leave alone because nothing is red.
 * Check against the current model list before assuming a "the AI isn't working" report
 * is anything more subtle than this.
 */
const LIGHT_MODELS: Partial<Record<AiProvider, string>> = {
  // Current Haiku. Anthropic's ids are complete as-is — never append a date suffix.
  ANTHROPIC: "claude-haiku-5-5",
  OPENAI: "gpt-6-luna",
  GROQ: "openai/gpt-oss-20b",
  GEMINI: "gemini-3.5-flash-lite",
};

/**
 * Models that have stopped answering, and from when. A business that saved one in Settings gets
 * Foundry's choice instead, so a provider's shutdown date can't quietly turn its AI off: moving
 * DEFAULT_MODELS only helps a business that never chose (§494). Dates are the providers' own, from
 * their deprecation pages, reviewed whole on 24 Dec 2026 (§497): Google's, OpenAI's, Groq's and
 * Anthropic's. Go by those, not by which models Foundry itself uses: Settings offered every
 * OpenAI model starting gpt-3.5, gpt-4, o1, o3 or o4, so any of them can be saved.
 */
const SHUT_DOWN: { ids: RegExp; from: string }[] = [
  { ids: /^claude-(instant|2|3-|opus-4(-0|-1)?(-\d{8})?$|sonnet-4(-0|-5)?(-\d{8})?$)/, from: "2026-11-30" },
  { ids: /^claude-opus-4-5(-\d{8})?$/, from: "2027-01-22" },
  { ids: /^gpt-5(\.[123])?-chat-latest$|^gpt-5(\.1)?-codex|^gpt-5\.2-codex/, from: "2026-08-10" },
  { ids: /^(gpt-3\.5|gpt-4$|gpt-4-|gpt-4\.5|gpt-4\.1-nano|gpt-4o-2024-05-13$|chatgpt-4o|o1$|o1-|o3-mini|o4-mini)/, from: "2026-10-23" },
  { ids: /^(gpt-5(-mini|-nano|-pro)?|o3(-pro)?)(-\d{4}-\d\d-\d\d)?$/, from: "2026-12-11" },
  { ids: /^gpt-4(o|\.1)(-mini)?(-\d{4}-\d\d-\d\d)?$/, from: "2027-01-14" },
  { ids: /^(gpt-5\.1|gpt-5\.4-nano)(-\d{4}-\d\d-\d\d)?$|^gpt-5\.3-codex$/, from: "2027-04-01" },
  { ids: /^gemini-(1\.|2\.0-|2\.5-(pro|flash|flash-lite)-preview|3-pro-preview|3\.1-flash-lite-preview)/, from: "2026-06-01" },
  // Not 2.5-flash-lite, which has no date.
  { ids: /^gemini-2\.5-(pro|flash)$/, from: "2026-12-01" },
  { ids: /^gemini-4-argon$/, from: "2026-12-15" },
  { ids: /^gemini-3\.1-flash-lite$/, from: "2027-05-07" },
  { ids: /^(llama-3\.[13]-|llama3-|meta-llama\/llama-4-|qwen\/qwen3-32b$|moonshotai\/kimi-k2-)/, from: "2026-08-16" },
  { ids: /^(groq\/compound|qwen\/qwen3\.6-27b$)/, from: "2026-09-21" },
];

export function isShutDown(model: string, now: Date = new Date()): boolean {
  const m = model.toLowerCase();
  return SHUT_DOWN.some((s) => s.ids.test(m) && now >= new Date(`${s.from}T00:00:00Z`));
}

/** Whether an id is one of its maker's small, cheap models. */
export const isSmallModel = (model: string) => /haiku|-(mini|nano|lite|luna|instant)\b/i.test(model);

/** The model a business's AI features use: its own choice while that still answers, else ours. */
export function modelFor(provider: AiProvider, saved: string | null | undefined, now: Date = new Date()): string {
  const chosen = saved?.trim();
  // A model on the business's own server can share a retired one's name, and nobody shuts it down.
  if (chosen && (provider === "LOCAL" || !isShutDown(chosen, now))) return chosen;
  return (chosen && isSmallModel(chosen) && LIGHT_MODELS[provider]) || DEFAULT_MODELS[provider];
}

/**
 * The cheaper model for a provider, or `standardModel` when the provider has no light tier
 * (Local). For routes that build their own provider client instead of using
 * `completeText` but still want light-tier pricing on short/simple output.
 */
export function lightModelFor(provider: AiProvider, standardModel: string): string {
  return LIGHT_MODELS[provider] ?? standardModel;
}

export interface CompleteArgs {
  config: ResolvedAiConfig;
  system: string;
  user: string;
  maxTokens?: number;
  /**
   * "light" routes to a cheaper model (Haiku and its equivalents) for tasks where
   * classification quality or short-form output doesn't need full Sonnet.
   * Defaults to "standard" (workspace-configured model).
   */
  tier?: "light" | "standard";
  /**
   * Optional attribution context — when provided, the call's token usage/cost is logged
   * (fire-and-forget) to AiUsageLog for the Super-Admin analytics dashboard, and the business's
   * AI budget hard stop is checked first (§376). Omit it and neither happens: a call with no
   * workspace in scope is not counted against any budget, so pass it whenever there is one.
   */
  usageContext?: AiUsageContext;
}

/**
 * Run a single completion and return the assistant's text. Throws if no API key is configured
 * so callers can surface a clear "configure AI in Settings" error.
 *
 * Anthropic calls always mark the system prompt with cache_control so repeated calls with the
 * same system (triage bursts, agentic loops, cached-response misses) benefit from prompt caching,
 * where a read costs a fraction of ordinary input.
 */
export async function completeText({ config, system, user, maxTokens = 1024, tier = "standard", usageContext }: CompleteArgs): Promise<string> {
  if (!config.apiKey) {
    throw new Error("No AI API key configured. Add one in Settings → Integrations.");
  }
  // §376: the AI budget's hard stop. Known only when the caller says whose call this is, which
  // is why every caller passes a usageContext (ai-budget-gate-coverage.test.ts checks).
  if (usageContext?.workspaceId) {
    const { assertAiBudget } = await import("@/server/ai-budget-gate");
    await assertAiBudget(usageContext.workspaceId);
  }
  // §353: a LOCAL server is called at whatever URL the business saved. Re-checked here, where
  // the workspace is known, so an address re-pointed into a private network is refused.
  if (config.provider === "LOCAL" && usageContext?.workspaceId) {
    const { safeLocalLlmUrl } = await import("@/server/outbound-url");
    if (!(await safeLocalLlmUrl(config.baseUrl, usageContext.workspaceId))) {
      throw new Error("The local AI server must be a public address on the internet. Change it in Settings → Integrations.");
    }
  }

  const model = (tier === "light" && LIGHT_MODELS[config.provider]) ? LIGHT_MODELS[config.provider]! : config.model;
  const t0 = Date.now();
  const logErr = (kind: string) => {
    if (usageContext) {
      recordAiUsage({
        ...usageContext,
        provider: config.provider,
        model,
        usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 },
        latencyMs: Date.now() - t0,
        success: false,
        errorKind: kind,
      });
    }
  };

  try {
    if (config.provider === "ANTHROPIC") {
      const client = new Anthropic({ apiKey: config.apiKey });
      const res = await askClaude(client, {
        model,
        maxTokens,
        system: [{ type: "text" as const, text: system, cache_control: { type: "ephemeral" as const } }],
        messages: [{ role: "user", content: user }],
      });
      // Current models return HTTP 200 with stop_reason "refusal" (empty/partial content) when a
      // safety classifier declines — surface it rather than returning silent empty text.
      if (res.stop_reason === "refusal") {
        logErr("refusal");
        throw new Error("AI request was declined by a safety classifier (stop_reason: refusal).");
      }
      if (usageContext) {
        recordAiUsage({
          ...usageContext,
          provider: "ANTHROPIC",
          model: res.model || model,
          usage: usageFromAnthropic(res.usage),
          latencyMs: Date.now() - t0,
        });
      }
      return claudeText(res);
    }

    const openai = new OpenAI({ apiKey: config.apiKey, ...(config.baseUrl ? { baseURL: config.baseUrl } : {}) });
    const res = await openai.chat.completions.create({
      model,
      ...chatCap(config.provider, model, maxTokens),
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    });
    if (usageContext) {
      recordAiUsage({
        ...usageContext,
        provider: config.provider,
        model,
        usage: usageFromOpenAI(res.usage),
        latencyMs: Date.now() - t0,
      });
    }
    return res.choices[0]?.message?.content?.trim() ?? "";
  } catch (err) {
    // The refusal path already logged; only log unexpected SDK/transport errors here.
    if (!(err instanceof Error && err.message.includes("stop_reason: refusal"))) {
      logErr(classifyAiError(err));
    }
    throw err;
  }
}

/** Map an SDK/transport error to a short errorKind classifier for AiUsageLog. */
function classifyAiError(err: unknown): string {
  const status = (err as { status?: unknown } | null)?.status;
  if (typeof status === "number") {
    if (status === 401 || status === 403) return "no_key";
    if (status === 429) return "rate_limit";
    if (status >= 400 && status < 500) return "http_4xx";
    if (status >= 500) return "http_5xx";
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : "";
  if (msg.includes("timeout") || msg.includes("timed out")) return "timeout";
  if (msg.includes("api key")) return "no_key";
  return "unknown";
}

/**
 * A model reply that could not be read. Thrown from inside a `cachedOrCompute` compute so the
 * unreadable reply is never cached as an empty answer (§430): the Curator and Foreman cached
 * `proposals: []` / `narrative: null` under the inputs hash, so later runs on the same inputs
 * never asked again. Their run records it in its `error` column and carries on.
 */
export class UnreadableAiReplyError extends Error {
  constructor(what: string) {
    super(`${what}: the AI reply could not be read, so nothing was saved and the next run will ask again.`);
    this.name = "UnreadableAiReplyError";
  }
}

/** Best-effort extraction of a JSON object from a model response (handles ```json fences & truncated JSON). */
export function parseJsonObject<T>(raw: string): T | null {
  if (!raw) return null;
  let text = raw.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) text = fence[1].trim();
  const start = text.indexOf("{");
  if (start === -1) return null;

  let jsonCandidate = text.slice(start);
  const end = jsonCandidate.lastIndexOf("}");
  if (end !== -1) {
    jsonCandidate = jsonCandidate.slice(0, end + 1);
  }

  try {
    return JSON.parse(jsonCandidate) as T;
  } catch {
    // Attempt best-effort JSON repair for truncated outputs
    try {
      let repaired = jsonCandidate;
      const quoteCount = (repaired.match(/(?<!\\)"/g) || []).length;
      if (quoteCount % 2 !== 0) repaired += '"';

      const openBrackets = Math.max(0, (repaired.match(/\[/g) || []).length - (repaired.match(/\]/g) || []).length);
      const openBraces = Math.max(0, (repaired.match(/\{/g) || []).length - (repaired.match(/\}/g) || []).length);

      for (let i = 0; i < openBrackets; i++) repaired += "]";
      for (let i = 0; i < openBraces; i++) repaired += "}";

      return JSON.parse(repaired) as T;
    } catch {
      return null;
    }
  }
}
