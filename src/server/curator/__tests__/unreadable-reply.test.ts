// §430: an unparseable AI reply was cached as `proposals: []` (Curator) / `narrative: null`
// (Foreman) under the inputs hash, so every later run on the same inputs reused the empty
// answer and never asked again. Now the compute throws, nothing is cached, and the run records it.
import { beforeEach, describe, expect, it, vi } from "vitest";

const completeText = vi.fn();
const upsert = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: { aiResponseCache: { findUnique: async () => null, upsert: (...a: unknown[]) => upsert(...a) } },
}));
vi.mock("@/server/ai-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/ai-provider")>();
  return {
    ...actual,
    resolveAiConfig: () => ({ provider: "ANTHROPIC", apiKey: "k", model: "m" }),
    completeText: (...a: unknown[]) => completeText(...a),
  };
});

import { UnreadableAiReplyError } from "@/server/ai-provider";
import { runConsolidation } from "../consolidate";
import { runNarrative } from "../../foreman/narrate";

const checks = [{ checkKey: "k1", label: "K1", signal: "dead", fireCount: 0, passRate: 0 }] as never;

describe("unreadable AI replies are not cached", () => {
  beforeEach(() => {
    completeText.mockReset();
    upsert.mockReset();
  });

  it("Curator: throws and caches nothing", async () => {
    completeText.mockResolvedValue("Sorry, I can't help with that.");
    await expect(runConsolidation({ workspaceId: "ws", aiFields: {} as never, starters: [], checks })).rejects.toBeInstanceOf(UnreadableAiReplyError);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("Curator: a readable reply is still cached", async () => {
    completeText.mockResolvedValue('{"proposals":[{"kind":"CHECK_DISABLE","target":"k1","rationale":"never runs"}]}');
    const out = await runConsolidation({ workspaceId: "ws", aiFields: {} as never, starters: [], checks });
    expect(out.proposals).toHaveLength(1);
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it("Foreman: throws and caches nothing", async () => {
    completeText.mockResolvedValue("no json here");
    await expect(runNarrative({ workspaceId: "ws", aiFields: {} as never, findings: [] })).rejects.toBeInstanceOf(UnreadableAiReplyError);
    expect(upsert).not.toHaveBeenCalled();
  });
});
