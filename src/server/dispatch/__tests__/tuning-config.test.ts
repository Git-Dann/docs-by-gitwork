import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  versionFindFirst: vi.fn(),
  versionCreate: vi.fn(),
  testFindFirst: vi.fn(),
  testUpdate: vi.fn(),
  clients: vi.fn(),
  delActions: vi.fn((a: unknown) => ({ op: "actions", a })),
  delMessages: vi.fn((a: unknown) => ({ op: "messages", a })),
  delConv: vi.fn((a: unknown) => ({ op: "conv", a })),
  transaction: vi.fn(async (ops: unknown[]) => ops),
  runTurn: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    dispatchTuningVersion: { findFirst: db.versionFindFirst, create: db.versionCreate },
    dispatchTestQuestion: { findFirst: db.testFindFirst, update: db.testUpdate },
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

const { publishDraft, runTest, NothingToPublishError } = await import("../tuning-config");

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
