import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  versionFindFirst: vi.fn(),
  versionCreate: vi.fn(),
  versionUpdate: vi.fn(async (_a: { where: { id: string }; data: { config: { rules: { custom: string[] } } } }) => ({})),
  testFindFirst: vi.fn(),
  testUpdate: vi.fn(),
  clients: vi.fn(),
  delActions: vi.fn((a: unknown) => ({ op: "actions", a })),
  delMessages: vi.fn((a: unknown) => ({ op: "messages", a })),
  delConv: vi.fn((a: unknown) => ({ op: "conv", a })),
  transaction: vi.fn(async (ops: unknown): Promise<unknown> => ops),
  lock: vi.fn(async () => 1),
  runTurn: vi.fn(),
  versionFindMany: vi.fn(),
  testFindMany: vi.fn(async () => []),
  useGroupBy: vi.fn(),
  users: vi.fn(async () => []),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    dispatchTuningVersion: { findFirst: db.versionFindFirst, create: db.versionCreate, findMany: db.versionFindMany, update: db.versionUpdate },
    dispatchTestQuestion: { findFirst: db.testFindFirst, update: db.testUpdate, findMany: db.testFindMany },
    dispatchApprovedUse: { groupBy: db.useGroupBy },
    user: { findMany: db.users },
    workspaceClient: { findMany: db.clients },
    dispatchAction: { deleteMany: db.delActions },
    dispatchMessage: { deleteMany: db.delMessages },
    dispatchConversation: { deleteMany: db.delConv },
    $transaction: db.transaction,
  },
}));
vi.mock("@/server/dispatch/assistant/scope", () => ({ openScope: vi.fn(async () => ({ scope: true })) }));
vi.mock("@/server/dispatch/assistant/own-clients", () => ({ ownClients: vi.fn(async () => []), activeOnly: (x: unknown[]) => x }));
vi.mock("@/server/dispatch/assistant/loop", () => ({ runTurn: db.runTurn }));

const { discardDraft, publishDraft, runTest, tuningState, NothingToPublishError } = await import("../tuning-config");

// An interactive transaction runs its callback with a client that has the same tables plus the lock.
db.transaction.mockImplementation(async (ops: unknown) =>
  typeof ops === "function"
    ? (ops as (tx: unknown) => Promise<unknown>)({
        $executeRaw: db.lock,
        dispatchTuningVersion: { findFirst: db.versionFindFirst, create: db.versionCreate, findUnique: async () => ({ config: DRAFT.config }) },
      })
    : ops,
);

const user = { id: "u1", workspaceId: "w1" } as Parameters<typeof publishDraft>[0];
const DRAFT = { id: "d1", config: { rules: { custom: ["Quote prices without VAT"] } }, updatedAt: new Date() };
const TEST = { id: "t1", question: "Day rate?", clientId: "c1", mustInclude: ["£650"], mustNotInclude: [], lastRunAt: null, lastRanOn: null, lastPassed: null, lastAnswer: null, lastDetail: null };

describe("publishing (§305)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("refuses when the draft is the same as what's live", async () => {
    db.versionFindFirst.mockImplementation(async ({ where }: { where: { status: string } }) => (where.status === "draft" ? DRAFT : { id: "p1", version: 3, config: DRAFT.config }));
    await expect(publishDraft(user, null)).rejects.toBeInstanceOf(NothingToPublishError);
    expect(db.versionCreate).not.toHaveBeenCalled();
  });

  it("publishes a changed draft as the next version, in the caller's business", async () => {
    db.versionFindFirst.mockImplementation(async ({ where }: { where: { status: string } }) => (where.status === "draft" ? DRAFT : { id: "p1", version: 3, config: {} }));
    await expect(publishDraft(user, "  VAT rule  ")).resolves.toEqual({ version: 4 });
    expect(db.versionCreate.mock.calls[0][0].data).toMatchObject({ workspaceId: "w1", status: "published", version: 4, note: "VAT rule", publishedById: "u1" });
    // The business's publish lock is taken first, so two at once can't both write v4.
    expect(db.lock).toHaveBeenCalledTimes(1);
    expect(db.lock.mock.invocationCallOrder[0]).toBeLessThan(db.versionCreate.mock.invocationCallOrder[0]);
  });
});

describe("running a test question (§305)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.testFindFirst.mockResolvedValue(TEST);
    db.versionFindFirst.mockResolvedValue(DRAFT);
    db.testUpdate.mockImplementation(async ({ data }: { data: object }) => ({ ...TEST, ...data }));
    db.clients.mockResolvedValue([{ id: "c1", name: "Acme" }]);
  });

  it("asks Dispatch with the draft, checks the answer, and leaves no chat behind", async () => {
    db.runTurn.mockImplementation(async ({ emit, tuning, dryRun }: { emit: { conversation: (id: string) => void; text: (t: string) => void }; tuning: { rules: { custom: string[] } }; dryRun?: boolean }) => {
      expect(tuning.rules.custom).toEqual(["Quote prices without VAT"]);
      // Nothing it does outlasts it: the asker's memories are neither read nor written.
      expect(dryRun).toBe(true);
      emit.conversation("conv9");
      emit.text("It's £650 a day.");
      return { conversationId: "conv9" };
    });
    const row = await runTest(user, "t1", "draft");
    expect(row).toMatchObject({ lastPassed: true, lastRanOn: "draft", client: { id: "c1", name: "Acme" } });
    expect(db.delMessages).toHaveBeenCalledWith({ where: { conversationId: "conv9" } });
    expect(db.delConv).toHaveBeenCalledWith({ where: { id: "conv9", userId: "u1" } });
  });

  it("still deletes the chat when Dispatch fails part-way, and records a fail", async () => {
    db.runTurn.mockImplementation(async ({ emit }: { emit: { conversation: (id: string) => void } }) => {
      emit.conversation("conv10");
      throw new Error("Over budget");
    });
    const row = await runTest(user, "t1", "draft");
    expect(row?.lastPassed).toBe(false);
    expect(row?.lastAnswer).toMatch(/Over budget/);
    expect(db.delConv).toHaveBeenCalledWith({ where: { id: "conv10", userId: "u1" } });
  });

  it("finds nothing in another business", async () => {
    db.testFindFirst.mockResolvedValue(null);
    expect(await runTest(user, "t1", "draft")).toBeNull();
    expect(db.testFindFirst.mock.calls[0][0].where).toEqual({ id: "t1", workspaceId: "w1" });
    expect(db.runTurn).not.toHaveBeenCalled();
  });
});

describe("approved-answer use (§307)", () => {
  it("counts uses in the caller's business over 90 days, and lists the live answers", async () => {
    const approved = [{ id: "a1", question: "Day rate?", answer: "£650", clientId: null }];
    db.versionFindFirst.mockResolvedValueOnce({ id: "d1", config: { approved }, updatedAt: new Date() });
    db.versionFindMany.mockResolvedValueOnce([{ version: 2, config: { approved }, note: null, publishedById: null, createdAt: new Date() }]);
    const last = new Date("2026-12-10T09:00:00Z");
    db.useGroupBy.mockResolvedValueOnce([{ approvedId: "a1", _count: { _all: 3 }, _max: { createdAt: last } }]);
    const state = await tuningState("w1");
    expect(state.approvedUse).toEqual({ a1: { count: 3, lastAt: last.toISOString() } });
    expect(state.liveApprovedIds).toEqual(["a1"]);
    const where = db.useGroupBy.mock.calls[0][0].where;
    expect(where.workspaceId).toBe("w1");
    expect(Date.now() - where.createdAt.gte.getTime()).toBeGreaterThan(89 * 86_400_000);
  });

  it("has no live answers before the first publish", async () => {
    db.versionFindFirst.mockResolvedValueOnce({ id: "d1", config: { approved: [{ id: "a1", question: "Q", answer: "A", clientId: null }] }, updatedAt: new Date() });
    db.versionFindMany.mockResolvedValueOnce([]);
    db.useGroupBy.mockResolvedValueOnce([]);
    const state = await tuningState("w1");
    expect(state.liveApprovedIds).toEqual([]);
    expect(state.approvedUse).toEqual({});
  });
});

describe("discarding the draft (§311)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("puts what's live back in the caller's draft", async () => {
    const live = { rules: { custom: ["Always say hello"] } };
    db.versionFindFirst.mockImplementation(async ({ where }: { where: { workspaceId: string; status: string } }) => {
      expect(where.workspaceId).toBe("w1");
      return where.status === "draft" ? DRAFT : { id: "p1", version: 3, config: live };
    });
    const out = await discardDraft("w1");
    expect(out.rules.custom).toEqual(["Always say hello"]);
    expect(db.versionUpdate.mock.calls[0][0].where).toEqual({ id: "d1" });
    expect(db.versionUpdate.mock.calls[0][0].data.config.rules.custom).toEqual(["Always say hello"]);
  });

  it("empties the draft when nothing has been published", async () => {
    db.versionFindFirst.mockImplementation(async ({ where }: { where: { status: string } }) => (where.status === "draft" ? DRAFT : null));
    const out = await discardDraft("w1");
    expect(out.rules.custom).toEqual([]);
  });
});

describe("what each published version changed (§317)", () => {
  const term = (id: string, t: string) => ({ id, term: t, meaning: "m", aliases: [] });
  const row = (version: number, config: unknown) => ({ version, config, note: null, publishedById: null, createdAt: new Date() });

  it("compares each version with the one before, and the first with nothing", async () => {
    db.versionFindFirst.mockResolvedValueOnce({ id: "d1", config: {}, updatedAt: new Date() });
    db.versionFindMany.mockResolvedValueOnce([
      row(3, { vocabulary: [term("v2", "MSA")] }),
      row(2, { vocabulary: [term("v1", "SOW"), term("v2", "MSA")] }),
      row(1, { vocabulary: [term("v1", "SOW")] }),
    ]);
    db.useGroupBy.mockResolvedValueOnce([]);
    const state = await tuningState("w1");
    expect(state.history.map((h) => h.changes)).toEqual([
      [{ area: "vocabulary", kind: "removed", label: "SOW" }],
      [{ area: "vocabulary", kind: "added", label: "MSA" }],
      [{ area: "vocabulary", kind: "added", label: "SOW" }],
    ]);
  });

  it("reads one version past the list, so the oldest listed one is compared with its real predecessor", async () => {
    db.versionFindFirst.mockResolvedValueOnce({ id: "d1", config: {}, updatedAt: new Date() });
    const rows = Array.from({ length: 21 }, (_, i) => row(21 - i, { vocabulary: [term("v1", "SOW")] }));
    db.versionFindMany.mockResolvedValueOnce(rows);
    db.useGroupBy.mockResolvedValueOnce([]);
    const state = await tuningState("w1");
    expect(db.versionFindMany.mock.calls.at(-1)?.[0].take).toBe(21);
    expect(state.history).toHaveLength(20);
    expect(state.history.at(-1)?.changes).toEqual([]);
  });
});
