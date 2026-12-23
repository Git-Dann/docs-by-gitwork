/** What Dispatch is asked is what the person wrote: names, links and "&", and a DM with a file. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const update = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("@/lib/prisma", () => ({ prisma: { dispatchExchange: { create: vi.fn(async () => ({ id: "x1" })), update } } }));
const answerInSlack = vi.hoisted(() => vi.fn(async (_: { question: string }) => "handled"));
vi.mock("@/server/dispatch/assistant/slack", () => ({ answerInSlack }));
vi.mock("@/server/workspaces/gate", () => ({ workspaceRefusal: vi.fn(async () => null) }));
vi.mock("../asker", () => ({ askerProblemMessage: vi.fn(), resolveSlackAskerDetailed: vi.fn(async () => ({ user: { id: "u1", workspaceId: "w1" } })) }));
vi.mock("../client", () => ({
  conversationsInfo: vi.fn(),
  conversationHistory: vi.fn(),
  conversationReplies: vi.fn(),
  openDirectMessage: vi.fn(),
  postMessage: vi.fn(),
  usersInfo: vi.fn(async (_t: string, id: string) => ({ ok: true, data: { user: { real_name: id === "U9" ? "Howard Jones" : "" } } })),
}));
import { handleSlackEvent, isQuestionEvent } from "../events";

const ask = async (event: object) => {
  await handleSlackEvent({
    workspaceId: "w1", botToken: "xoxb-test", botUserId: "UBOT",
    envelope: { event_id: "e1", event: { type: "message", channel_type: "im", channel: "D1", user: "U1", ts: "1.0", ...event } },
  });
  return answerInSlack.mock.calls[0]?.[0].question;
};
beforeEach(() => answerInSlack.mockClear());

describe("a question asked in Slack", () => {
  it("keeps the people, links and symbols that were typed", async () => {
    expect(await ask({ text: "<@UBOT> what's <@U9> doing for M&amp;S? <https://x.com/a>" })).toBe("what's @Howard Jones doing for M&S? https://x.com/a");
  });
  it("answers a DM with a picture, and is told there was one", async () => {
    expect(await ask({ subtype: "file_share", files: [{}], text: "is this right?" })).toMatch(/^is this right\?\n\(They attached a file/);
  });
  it("still ignores edits and joins", () => {
    for (const subtype of ["message_changed", "message_deleted", "channel_join"]) expect(isQuestionEvent({ type: "message", channel_type: "im", subtype })).toBe(false);
  });
});
