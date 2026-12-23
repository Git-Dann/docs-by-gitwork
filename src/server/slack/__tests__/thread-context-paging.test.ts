/**
 * A long Slack thread is read up to the message being answered, not just its first page (§430).
 * conversations.replies returns oldest first, so one page of a long thread was its start.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const slack = vi.hoisted(() => ({ replies: vi.fn() }));
vi.mock("@/server/slack/client", () => ({
  conversationReplies: (...a: unknown[]) => slack.replies(...a),
  conversationHistory: vi.fn(),
  usersInfo: vi.fn(),
}));
vi.mock("@/server/slack-channel-updates", () => ({ formatSlackText: (t: string) => t }));

import { readSlackMessages } from "../thread-context";

const msgs = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ ts: `${from + i}.000100`, user: "U1", text: `m${from + i}` }));

beforeEach(() => slack.replies.mockReset());

describe("readSlackMessages in a thread", () => {
  it("pages through a long thread and keeps the messages just before the current one", async () => {
    slack.replies
      .mockResolvedValueOnce({ ok: true, data: { messages: msgs(1, 200) }, response_metadata: { next_cursor: "c2" } })
      .mockResolvedValueOnce({ ok: true, data: { messages: msgs(201, 400) }, response_metadata: { next_cursor: "c3" } })
      .mockResolvedValueOnce({ ok: true, data: { messages: msgs(401, 450) }, response_metadata: { next_cursor: "" } });
    const out = await readSlackMessages("t", { channel: "C", threadTs: "1.000100", currentTs: "450.000100" });
    expect(slack.replies).toHaveBeenCalledTimes(3);
    expect(slack.replies.mock.calls[1][1]).toMatchObject({ cursor: "c2" });
    expect(out.at(-1)?.text).toBe("m450");
    expect(out.some((m) => m.text === "m449")).toBe(true);
    expect(out.some((m) => m.text === "m2")).toBe(false);
  });

  it("stops once it has reached the current message, and at five pages", async () => {
    slack.replies.mockImplementation(async (...args: unknown[]) => {
      const input = args[1] as { cursor?: string } | undefined;
      const page = input?.cursor ? Number(input.cursor) : 0;
      return { ok: true, data: { messages: msgs(page * 200 + 1, page * 200 + 200) }, response_metadata: { next_cursor: String(page + 1) } };
    });
    await readSlackMessages("t", { channel: "C", threadTs: "1.000100", currentTs: "300.000100" });
    expect(slack.replies).toHaveBeenCalledTimes(2);
    slack.replies.mockClear();
    await readSlackMessages("t", { channel: "C", threadTs: "1.000100", currentTs: "99999.000100" });
    expect(slack.replies).toHaveBeenCalledTimes(5);
  });
});
