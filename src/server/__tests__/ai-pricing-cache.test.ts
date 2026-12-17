import { describe, expect, it, vi } from "vitest";

// ai-usage imports Prisma for its writer; the extractors under test never touch it.
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { estimateCostUsd, totalTokensOf } from "@/server/ai-pricing";
import { usageFromAnthropic, usageFromOpenAI } from "@/server/ai-usage";

// §398: Anthropic's input_tokens excludes cache reads, OpenAI's prompt_tokens includes them.
// Both must price the same way once normalised. Expected figures are worked by hand from the
// list prices in ai-pricing.ts (USD per 1M tokens).

describe("estimateCostUsd with cached input", () => {
  it("prices a cached Anthropic call without subtracting the cache reads twice", () => {
    // claude-haiku-5-5: input 0.1, cache read 0.01, output 0.5.
    const usage = usageFromAnthropic({
      input_tokens: 100,
      cache_read_input_tokens: 10_000,
      cache_creation_input_tokens: 0,
      output_tokens: 50,
    });
    expect(usage).toEqual({ inputTokens: 100, cachedInputTokens: 10_000, cacheWriteTokens: 0, outputTokens: 50 });
    // 100 × 0.1 + 10,000 × 0.01 + 50 × 0.5 = 10 + 100 + 25 = 135 per 1M → $0.000135.
    // (The bug priced fresh input as max(0, 100 − 10,000) = 0 and gave $0.000125.)
    expect(estimateCostUsd("claude-haiku-5-5", usage)).toBe(0.000135);
    expect(totalTokensOf(usage)).toBe(10_150);
  });

  it("prices a cached OpenAI call, whose prompt_tokens includes the cached tokens", () => {
    // gpt-4.1: input 2.0, cached 0.5, output 8.0.
    const usage = usageFromOpenAI({
      prompt_tokens: 10_100,
      prompt_tokens_details: { cached_tokens: 10_000 },
      completion_tokens: 50,
    });
    expect(usage).toEqual({ inputTokens: 100, cachedInputTokens: 10_000, cacheWriteTokens: 0, outputTokens: 50 });
    // 100 × 2.0 + 10,000 × 0.5 + 50 × 8.0 = 200 + 5,000 + 400 = 5,600 per 1M → $0.0056.
    expect(estimateCostUsd("gpt-4.1", usage)).toBe(0.0056);
    // 10,100 prompt + 50 output: the cached 10,000 is counted once, not twice.
    expect(totalTokensOf(usage)).toBe(10_150);
  });

  it("bills an Anthropic cache write at the write rate, on top of fresh input", () => {
    // claude-haiku-5-5: input 0.1, cache write 0.125.
    const usage = usageFromAnthropic({ input_tokens: 100, cache_creation_input_tokens: 8_000, output_tokens: 0 });
    // 100 × 0.1 + 8,000 × 0.125 = 10 + 1,000 = 1,010 per 1M → $0.00101.
    expect(estimateCostUsd("claude-haiku-5-5", usage)).toBe(0.00101);
    expect(totalTokensOf(usage)).toBe(8_100);
  });

  it("never reports more cached tokens than OpenAI's prompt held", () => {
    const usage = usageFromOpenAI({ prompt_tokens: 10, prompt_tokens_details: { cached_tokens: 50 }, completion_tokens: 0 });
    expect(usage.inputTokens).toBe(0);
    expect(usage.cachedInputTokens).toBe(10);
  });
});
