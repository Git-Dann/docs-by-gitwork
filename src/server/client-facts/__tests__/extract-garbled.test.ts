/**
 * A garbled or cut-off reply from the model must not wipe a source's facts. It used to parse to
 * null → no facts → the transaction deleted the live facts and stored the new hash, so the source
 * was never read again.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  clientFactSource: { findMany: vi.fn(), deleteMany: vi.fn(), create: vi.fn() },
  workspaceClient: { findFirst: vi.fn() },
  clientFact: { findMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma }));

const now = new Date("2026-12-22T10:00:00Z");
vi.mock("@/server/system-markers", () => ({
  // The sweep ran just now, so only extraction happens.
  readSystemMarkers: vi.fn(async (names: string[]) => Object.fromEntries(names.map((n) => [n, n.startsWith("client-facts-sweep") ? now : null]))),
  markSystem: vi.fn(async () => undefined),
}));
const source = { sourceId: "m1", clientId: "c1", title: "Kickoff", sourceDate: now, updatedAt: now, text: "We agreed launch is 14 March." };
vi.mock("@/server/client-facts/sources", () => ({
  FACT_LOADERS: { meeting: vi.fn(async () => [source]), request: vi.fn(async () => []) },
  existingFactSourceIds: vi.fn(async () => new Set()),
}));
vi.mock("@/server/dispatch/assistant/budget", () => ({ budgetStopReason: async () => null }));

const { extractWorkspaceFacts } = await import("../extract");
const { markSystem } = await import("@/server/system-markers");
const { FACT_LOADERS } = await import("@/server/client-facts/sources");

beforeEach(() => {
  vi.clearAllMocks();
  prisma.clientFactSource.findMany.mockResolvedValue([{ sourceId: "m1", sourceHash: "an older hash" }]);
  prisma.workspaceClient.findFirst.mockResolvedValue({ name: "Acme" });
  prisma.clientFact.findMany.mockImplementation(async (args: { where: { sourceId?: string } }) =>
    args.where.sourceId ? [{ id: "f1", text: "Launch is 7 March.", hiddenAt: null }] : [],
  );
  prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) =>
    fn({
      clientFact: { updateMany: vi.fn(), deleteMany: vi.fn(), create: vi.fn(async () => ({ id: "new" })) },
      clientFactSource: { deleteMany: vi.fn(), create: vi.fn() },
    }),
  );
});

describe("client facts: a reply that isn't the expected JSON", () => {
  it("leaves the source's facts alone, and skips past it rather than stalling (§430)", async () => {
    const report = await extractWorkspaceFacts("ws1", async () => '{"items": [{"kind": "decision", "te', now);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(report.error).toBeNull();
    expect(report.unreadable).toBe(1);
    expect(report.extracted).toBe(0);
    // The cursor moves past it, so the next run doesn't pay for it again.
    expect(markSystem).toHaveBeenCalledWith("client-facts:ws1:meeting", now);
    // And the next kind of source is still read.
    expect(FACT_LOADERS.request).toHaveBeenCalled();
  });

  it("JSON with no items list is refused the same way", async () => {
    const report = await extractWorkspaceFacts("ws1", async () => '{"facts": []}', now);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(report.unreadable).toBe(1);
  });

  it("a provider error still stops the run without moving the cursor", async () => {
    const report = await extractWorkspaceFacts("ws1", async () => {
      throw new Error("rate limited");
    }, now);
    expect(report.error).toBe("rate limited");
    expect(report.unreadable).toBe(0);
    expect(markSystem).not.toHaveBeenCalled();
    expect(FACT_LOADERS.request).not.toHaveBeenCalled();
  });

  it("a real empty list still clears the source's facts", async () => {
    const report = await extractWorkspaceFacts("ws1", async () => '{"items": []}', now);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(report.error).toBeNull();
    expect(report.extracted).toBe(1);
  });
});
