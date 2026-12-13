import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  messages: vi.fn(),
  findRating: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  getOwn: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    dispatchMessage: { findMany: db.messages },
    dispatchAnswerRating: { findFirst: db.findRating, create: db.create, update: db.update },
  },
}));
vi.mock("@/server/dispatch/assistant/store", () => ({ getOwnConversation: db.getOwn }));
vi.mock("@/server/dispatch/assistant/tools", () => ({ toolStatus: (n: string) => n }));

const { rateAnswer, RatingTurnError } = await import("../tuning");

const user = { id: "u1", workspaceId: "w1" } as Parameters<typeof rateAnswer>[0];
const CHAT = [
  { role: "user", content: [{ type: "text", text: "First?" }] },
  { role: "assistant", content: [{ type: "text", text: "First answer." }] },
  { role: "user", content: [{ type: "text", text: "Private follow-up about my salary" }] },
  { role: "assistant", content: [{ type: "text", text: "Second answer." }] },
];

describe("rateAnswer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.getOwn.mockResolvedValue({ id: "c1", clientId: "cl1", surface: "web" });
    db.messages.mockResolvedValue(CHAT);
    db.findRating.mockResolvedValue(null);
    db.create.mockResolvedValue({ id: "r1" });
    db.update.mockResolvedValue({ id: "r1" });
  });

  it("only rates the caller's own chat", async () => {
    db.getOwn.mockRejectedValue(new Error("That chat doesn't exist, or isn't yours."));
    await expect(rateAnswer(user, { conversationId: "c9", turn: 0, rating: "down" })).rejects.toThrow(/isn't yours/);
    expect(db.messages).not.toHaveBeenCalled();
    expect(db.create).not.toHaveBeenCalled();
  });

  it("copies that one question and answer, and nothing else from the chat", async () => {
    await rateAnswer(user, { conversationId: "c1", turn: 0, rating: "down", comment: "  Out of date  ", answerStart: "First answer" });
    const data = db.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ workspaceId: "w1", userId: "u1", conversationId: "c1", turn: 0, question: "First?", answer: "First answer.", comment: "Out of date", status: "open", clientId: "cl1" });
    expect(JSON.stringify(data)).not.toContain("salary");
  });

  it("a thumbs up needs no review, and drops any comment", async () => {
    await rateAnswer(user, { conversationId: "c1", turn: 1, rating: "up", comment: "nice" });
    expect(db.create.mock.calls[0][0].data).toMatchObject({ rating: "up", status: "resolved", comment: null, turn: 1 });
  });

  it("rating the same answer again replaces the rating and reopens it", async () => {
    db.findRating.mockResolvedValue({ id: "r1" });
    await rateAnswer(user, { conversationId: "c1", turn: 1, rating: "down" });
    expect(db.create).not.toHaveBeenCalled();
    expect(db.update.mock.calls[0][0]).toMatchObject({ where: { id: "r1" }, data: { rating: "down", status: "open", cause: null, resolvedAt: null } });
    expect(db.findRating.mock.calls[0][0].where).toEqual({ workspaceId: "w1", userId: "u1", conversationId: "c1", turn: 1 });
  });

  it("refuses an answer that isn't in the chat", async () => {
    await expect(rateAnswer(user, { conversationId: "c1", turn: 7, rating: "down" })).rejects.toBeInstanceOf(RatingTurnError);
  });
});
