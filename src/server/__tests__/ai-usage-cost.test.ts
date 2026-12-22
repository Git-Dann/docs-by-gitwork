import { describe, expect, it, vi } from "vitest";

const create = vi.fn(async (_args: { data: Record<string, unknown> }) => ({}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: { findUnique: vi.fn(async () => ({ aiUsageLoggingEnabled: true })) },
    aiUsageLog: { create: (args: { data: Record<string, unknown> }) => create(args) },
  },
}));

import { estimateCostUsd } from "@/server/ai-pricing";
import { recordAiUsage, usageFromAnthropic, usageFromOpenAI } from "@/server/ai-usage";

// A cached Anthropic call: 1,000 fresh input, 9,000 read from the cache, 500 written to it.
const anthropicRaw = {
  input_tokens: 1000,
  output_tokens: 200,
  cache_read_input_tokens: 9000,
  cache_creation_input_tokens: 500,
};

describe("AI cost with prompt caching", () => {
  it("costs a cached Anthropic call at full price for fresh input and the cache rate for reads", () => {
    // claude-sonnet-4-6: $3 input, $0.30 cache read, $3.75 cache write, $15 output per 1M.
    // 1000×3 + 9000×0.3 + 500×3.75 + 200×15 = 10,575 → $0.010575. Before the fix the fresh
    // input was max(0, 1000 − 9000) = 0, so the call came out at $0.007575.
    expect(estimateCostUsd("claude-sonnet-4-6", usageFromAnthropic(anthropicRaw))).toBeCloseTo(0.010575, 6);
  });

  it("gives Anthropic and OpenAI the same meaning for inputTokens (cache reads included)", () => {
    const a = usageFromAnthropic(anthropicRaw);
    expect(a.inputTokens).toBe(10_000);
    expect(a.cachedInputTokens).toBe(9000);
    const o = usageFromOpenAI({ prompt_tokens: 10_000, completion_tokens: 200, prompt_tokens_details: { cached_tokens: 9000 } });
    expect(o.inputTokens).toBe(10_000);
    expect(o.cachedInputTokens).toBe(9000);
  });

  it("an uncached Anthropic call costs the same as before", () => {
    const u = usageFromAnthropic({ input_tokens: 1000, output_tokens: 100 });
    expect(estimateCostUsd("claude-sonnet-4-6", u)).toBeCloseTo((1000 * 3 + 100 * 15) / 1e6, 6);
  });

  it("totalTokens counts cache reads once", async () => {
    recordAiUsage({
      module: "DISPATCH",
      workspaceId: "ws1",
      provider: "ANTHROPIC",
      model: "claude-sonnet-4-6",
      usage: usageFromAnthropic(anthropicRaw),
    });
    await vi.waitFor(() => expect(create).toHaveBeenCalled());
    const data = create.mock.calls[0][0].data;
    // 10,000 input (incl. 9,000 cached) + 200 output + 500 cache write.
    expect(data.totalTokens).toBe(10_700);
    expect(data.costUsd).toBeCloseTo(0.010575, 6);
  });

  it("a local model's call costs nothing, whatever its model is named (§430)", async () => {
    create.mockClear();
    recordAiUsage({
      module: "DISPATCH",
      workspaceId: "ws1",
      provider: "local",
      model: "llama3.1:8b",
      usage: { inputTokens: 100_000, outputTokens: 10_000, cachedInputTokens: 0 },
    });
    await vi.waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][0].data.costUsd).toBe(0);
  });
});
