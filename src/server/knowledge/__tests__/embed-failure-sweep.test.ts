/**
 * A failing embedder (a bad or revoked key) used to throw out of indexWorkspace before the daily
 * sweep, so passages of deleted records stayed searchable for as long as the key was broken.
 */
import { describe, expect, it, vi } from "vitest";

const sweepQueries = vi.hoisted(() => ({ count: 0 }));
const prisma = vi.hoisted(() => ({
  workspace: { findUnique: vi.fn(async () => ({ dispatchConfig: { disabledSources: ["slack", "drive"] } })) },
  $queryRaw: vi.fn(async (sql: { strings?: readonly string[]; sql?: string }) => {
    const text = sql.sql ?? (sql.strings ?? []).join("?");
    if (text.includes("DISTINCT")) {
      sweepQueries.count += 1;
      return [{ sourceId: "gone1" }];
    }
    // Pending passages to embed.
    return [{ id: "k1", title: "T", text: "body" }];
  }),
  $executeRaw: vi.fn(async () => 1),
}));
vi.mock("@/lib/prisma", () => ({ prisma }));
vi.mock("@/server/system-markers", () => ({
  readSystemMarkers: vi.fn(async () => ({})),
  markSystem: vi.fn(async () => undefined),
}));
vi.mock("@/server/knowledge/sources", () => ({
  LOADERS: new Proxy({}, { get: () => vi.fn(async () => []) }),
  PAGE_SIZE: 50,
  existingIds: vi.fn(async () => new Set()),
}));
vi.mock("@/server/knowledge/store", () => ({ applySources: vi.fn(), removeType: vi.fn(async () => 0), passagesOf: vi.fn() }));
vi.mock("@/server/knowledge/slack", () => ({ indexSlack: vi.fn() }));
vi.mock("@/server/knowledge/drive", () => ({ indexDrive: vi.fn() }));
vi.mock("@/server/knowledge/embed", () => ({
  embedTexts: vi.fn(async () => {
    throw new Error("401 Incorrect API key provided");
  }),
}));
vi.mock("@/server/ai-budget-gate", () => ({ aiBudgetStop: vi.fn(async () => null) }));

const { indexWorkspace } = await import("../index");

describe("knowledge index with a broken embedding key", () => {
  it("records the error and still sweeps deleted records", async () => {
    const report = await indexWorkspace("ws1", { provider: "OPENAI", model: "text-embedding-3-small", key: "bad" } as never, new Date());
    expect(report.embedError).toMatch(/Incorrect API key/);
    expect(report.embedded).toBe(0);
    expect(sweepQueries.count).toBeGreaterThan(0);
    expect(report.swept).toBeGreaterThan(0);
  });
});
