// §430: assertAiBudget ran once before a loop of up to 21 model calls. The budget is now
// checked before every call, and the run stops cleanly when the hard stop comes into force.
import { describe, expect, it, vi } from "vitest";

const create = vi.fn();
const aiBudgetStop = vi.fn();

vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create: (...args: unknown[]) => create(...args) };
  },
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    pulseScan: {
      findUnique: async () => ({
        id: "scan1",
        workspaceId: "ws1",
        inputGithubRepo: "o/r",
        checks: [{ checkKey: "security_txt", status: "FAIL", label: "security.txt", detail: null, trustBucket: "CONFIRMED" }],
      }),
    },
  },
}));
vi.mock("@/lib/github", () => ({
  githubRequest: async () => [],
  githubHeaders: () => ({}),
  githubToken: () => "t",
  parseGithubRepo: () => ({ owner: "o", repo: "r" }),
}));
vi.mock("@/server/ai-usage", () => ({ recordAiUsage: () => {}, usageFromAnthropic: () => ({}), usageFromOpenAI: () => ({}) }));
vi.mock("@/server/pulse-ai", () => ({ getModelForTask: () => "m", UNTRUSTED_DATA_POLICY: "" }));
vi.mock("@/server/ai-budget-gate", () => ({
  assertAiBudget: async () => {},
  aiBudgetStop: (...args: unknown[]) => aiBudgetStop(...args),
}));

import { runFixAgent } from "../fix-agent";

describe("runFixAgent budget", () => {
  it("checks the budget before each model call and stops when it runs out", async () => {
    create.mockResolvedValue({
      stop_reason: "tool_use",
      content: [{ type: "tool_use", id: "t1", name: "list_directory", input: { path: "" } }],
      usage: {},
    });
    aiBudgetStop.mockResolvedValueOnce(null).mockResolvedValue("The AI budget for December is used up.");

    const result = await runFixAgent("scan1", { provider: "ANTHROPIC", apiKey: "k", model: "m" } as never);

    // The first call, one more after the first check, then the stop.
    expect(create).toHaveBeenCalledTimes(2);
    expect(aiBudgetStop).toHaveBeenCalledTimes(2);
    expect(result.prUrl).toBeNull();
    expect(result.summary).toContain("Stopped early: The AI budget for December is used up.");
  });
});
