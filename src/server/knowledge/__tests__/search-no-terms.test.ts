import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * §430: a question with no searchable words (only stop words, or non-Latin script) used to throw
 * from Prisma.join([]) before any query ran, failing search_knowledge everywhere.
 */

const queryRaw = vi.fn();
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: (...a: unknown[]) => queryRaw(...a) } }));

import { searchKnowledge } from "../search";

const base = { workspaceId: "ws1", clientIds: ["c1"], allowPrices: true };

beforeEach(() => {
  queryRaw.mockReset();
  queryRaw.mockResolvedValue([]);
});

describe("searchKnowledge with a question that has no words to match", () => {
  it("does not throw and returns nothing without embeddings", async () => {
    await expect(searchKnowledge({ ...base, question: "日本語の質問" })).resolves.toEqual([]);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it("runs the meaning search alone when there is an embedding", async () => {
    queryRaw.mockResolvedValueOnce([
      { id: "k1", sourceType: "MEETING", sourceId: "m1", clientId: "c1", title: "t", sourceDate: new Date(), text: "x", meta: null },
    ]);
    const hits = await searchKnowledge({ ...base, question: "?? !!", questionEmbedding: [0.1, 0.2], embeddingModel: "text-embedding-3-small" });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(hits.map((h) => h.id)).toEqual(["k1"]);
  });

  it("still searches by words when there are terms", async () => {
    await searchKnowledge({ ...base, question: "loyalty launch" });
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });
});
