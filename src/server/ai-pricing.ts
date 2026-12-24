/**
 * Model → price map for estimating per-call AI cost (USD) from token usage.
 *
 * Prices are USD per 1,000,000 tokens. Cache-read ≈ 0.1× input; cache-write (5-minute ephemeral,
 * which this codebase uses via cache_control: ephemeral) = 1.25× input — see the Anthropic pricing
 * + prompt-caching docs. Verified against the claude-api skill's model catalog on 2026-07-15;
 * re-check when adding a model or when intro pricing changes.
 *
 * These figures are LIST prices — the summed per-call cost is an *estimate* for attribution
 * (which module/model/user spent what). The authoritative billed total comes from the provider
 * Cost APIs via `getAiCostSummary` (ai-cost.ts); the analytics UI shows both and never forces
 * them equal.
 *
 * Cache-token asymmetry (critical): Anthropic `input_tokens` EXCLUDES cache reads/writes (separate
 * counters); OpenAI `prompt_tokens` INCLUDES cached tokens. `TokenUsage.inputTokens` always means
 * INCLUDING cache reads: `usageFromAnthropic` adds `cache_read_input_tokens` back in, and
 * `estimateCostUsd` subtracts `cachedInputTokens` to get the fresh input.
 */

export interface TokenUsage {
  inputTokens: number; // every provider: input INCLUDING cache reads (excluding cache writes)
  outputTokens: number;
  cachedInputTokens: number; // billed at the cache-READ rate
  cacheWriteTokens?: number; // billed at the cache-WRITE rate (Anthropic only)
}

interface ModelPrice {
  input: number; // USD per 1M input tokens
  output: number; // USD per 1M output tokens
  cachedInput: number; // USD per 1M cache-READ tokens (~0.1× input)
  cacheWrite?: number; // USD per 1M cache-WRITE tokens (~1.25× input, 5-min TTL)
  /** What the whole call costs instead once its prompt is longer than `over` tokens. */
  longPrompt?: Omit<ModelPrice, "longPrompt"> & { over: number };
}

// Keys matched case-insensitively by LONGEST prefix (so "claude-haiku-4-5" beats "claude-haiku").
const PRICES: Record<string, ModelPrice> = {
  // Anthropic — current families ($ per 1M)
  "claude-opus-4": { input: 5.0, output: 25.0, cachedInput: 0.5, cacheWrite: 6.25 },
  "claude-opus": { input: 15.0, output: 75.0, cachedInput: 1.5, cacheWrite: 18.75 }, // 4.1/4.0/3 fallback
  "claude-sonnet": { input: 3.0, output: 15.0, cachedInput: 0.3, cacheWrite: 3.75 }, // Sonnet 5/4.6/4.5
  "claude-haiku": { input: 1.0, output: 5.0, cachedInput: 0.1, cacheWrite: 1.25 }, // Haiku 4.5
  // Claude 5 generation (claude-api skill catalog, cached 2026-11-03). Longest prefix wins, so
  // these override the family rows above for the newer models only.
  "claude-sonnet-5": { input: 2.0, output: 10.0, cachedInput: 0.2, cacheWrite: 2.5 },
  "claude-sonnet-5-5": { input: 2.0, output: 10.0, cachedInput: 0.1, cacheWrite: 2.5 }, // Dispatch
  "claude-sonnet-5-6": { input: 2.0, output: 10.0, cachedInput: 0.1, cacheWrite: 2.5 }, // the default (§494)
  "claude-opus-5": { input: 5.0, output: 25.0, cachedInput: 0.5, cacheWrite: 6.25 },
  "claude-opus-5-5": { input: 4.0, output: 20.0, cachedInput: 0.2, cacheWrite: 5.0 },
  "claude-opus-5-6": { input: 4.0, output: 20.0, cachedInput: 0.2, cacheWrite: 5.0 },
  // Five times the price once a prompt passes 100K tokens, on the whole call.
  "claude-haiku-5-5": {
    input: 0.1, output: 0.5, cachedInput: 0.01, cacheWrite: 0.125,
    longPrompt: { over: 100_000, input: 0.5, output: 2.5, cachedInput: 0.05, cacheWrite: 0.625 },
  },
  "claude-fable": { input: 10.0, output: 50.0, cachedInput: 1.0, cacheWrite: 12.5 },
  "claude-fable-5-2": { input: 8.0, output: 40.0, cachedInput: 0.2, cacheWrite: 10.0 },
  // OpenAI
  "gpt-4o-mini": { input: 0.15, output: 0.6, cachedInput: 0.075 },
  "gpt-4o": { input: 2.5, output: 10.0, cachedInput: 1.25 },
  "gpt-4.1-mini": { input: 0.4, output: 1.6, cachedInput: 0.1 },
  "gpt-4.1": { input: 2.0, output: 8.0, cachedInput: 0.5 },
  // Dispatch and the phone on OpenAI (§397). Checked against OpenAI's model pages, 17 Dec 2026.
  "gpt-5": { input: 1.25, output: 10.0, cachedInput: 0.125 },
  "gpt-5-mini": { input: 0.25, output: 2.0, cachedInput: 0.025 },
  // OpenAI's page, 24 Dec 2026 (§494). Dearer once a prompt passes 272K tokens, on the whole call.
  "gpt-6-luna": { input: 0.1, output: 0.5, cachedInput: 0.01, longPrompt: { over: 272_000, input: 0.2, output: 0.75, cachedInput: 0.02 } },
  "gpt-6.1-terra": { input: 1.0, output: 5.0, cachedInput: 0.05, longPrompt: { over: 272_000, input: 2.0, output: 7.5, cachedInput: 0.1 } },
  "gpt-6-sol": { input: 2.0, output: 10.0, cachedInput: 0.2, longPrompt: { over: 272_000, input: 4.0, output: 15.0, cachedInput: 0.4 } },
  "gpt-6.2-sol": { input: 2.0, output: 10.0, cachedInput: 0.1, longPrompt: { over: 272_000, input: 4.0, output: 15.0, cachedInput: 0.2 } },
  // Groq
  "openai/gpt-oss-120b": { input: 0.33, output: 0.71, cachedInput: 0.33 },
  "openai/gpt-oss-20b": { input: 0.17, output: 0.36, cachedInput: 0.17 },
  "text-embedding-3-small": { input: 0.02, output: 0, cachedInput: 0.02 },
  "text-embedding-3-large": { input: 0.13, output: 0, cachedInput: 0.13 },
  // Google
  "gemini-2.0-flash": { input: 0.1, output: 0.4, cachedInput: 0.025 },
  // Google's page, 24 Dec 2026. 3.8 and 3.6 Flash are half this until 31 December; the 2027 price
  // is used now so the budget errs early.
  "gemini-3.8-flash": { input: 1.5, output: 7.5, cachedInput: 0.15 },
  "gemini-3.6-flash": { input: 1.5, output: 7.5, cachedInput: 0.15 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5, cachedInput: 0.03 },
  "gemini-3.1-flash-lite": { input: 0.25, output: 1.5, cachedInput: 0.025 },
  "gemini-1.5-flash": { input: 0.075, output: 0.3, cachedInput: 0.01875 },
  "gemini-1.5-pro": { input: 1.25, output: 5.0, cachedInput: 0.3125 },
  // Dispatch and the phone on Gemini (§397). The "-latest" aliases move to Google's newest Flash
  // and Pro, so these are the higher published rates (Flash's 2027 list price, Pro's from 1 Dec
  // 2026): the budget's hard stop should err early, never late. Reviewed 17 Dec 2026.
  "gemini-flash-latest": { input: 1.5, output: 7.5, cachedInput: 0.15 },
  "gemini-pro-latest": { input: 4.0, output: 20.0, cachedInput: 0.4 },
  // The knowledge layer's embeddings for a Gemini-only business (§373).
  "gemini-embedding-001": { input: 0.15, output: 0, cachedInput: 0.15 },
  // Local / self-hosted — free
  llama: { input: 0, output: 0, cachedInput: 0 },
};

// Unknown models bill at a Sonnet-equivalent rate so cost isn't wildly off.
const FALLBACK: ModelPrice = { input: 3.0, output: 15.0, cachedInput: 0.3, cacheWrite: 3.75 };

const warnedModels = new Set<string>();

function resolvePrice(model: string): ModelPrice {
  const m = model.toLowerCase();
  let best: { key: string; price: ModelPrice } | null = null;
  for (const [key, price] of Object.entries(PRICES)) {
    if (m.startsWith(key) && (best == null || key.length > best.key.length)) {
      best = { key, price };
    }
  }
  if (best) return best.price;
  if (!warnedModels.has(m)) {
    warnedModels.add(m);
    console.warn(`[ai-pricing] no price for model "${model}" — using Sonnet-equivalent fallback`);
  }
  return FALLBACK;
}

/** Estimate the USD cost of one call from its normalised token usage. Rounded to 6dp. */
export function estimateCostUsd(model: string, u: TokenUsage): number {
  const base = resolvePrice(model);
  const promptTokens = u.inputTokens + (u.cacheWriteTokens ?? 0);
  const p = base.longPrompt && promptTokens > base.longPrompt.over ? base.longPrompt : base;
  // inputTokens includes cache reads for every provider (normalised in ai-usage.ts), so this is
  // the fresh, full-price input.
  const freshInput = Math.max(0, u.inputTokens - u.cachedInputTokens);
  const cost =
    (freshInput * p.input +
      u.cachedInputTokens * p.cachedInput +
      (u.cacheWriteTokens ?? 0) * (p.cacheWrite ?? p.input) +
      u.outputTokens * p.output) /
    1_000_000;
  return Math.round(cost * 1e6) / 1e6;
}
