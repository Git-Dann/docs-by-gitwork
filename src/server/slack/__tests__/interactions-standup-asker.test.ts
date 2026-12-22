/** Standup-card buttons and the comment modal act only as an active Foundry member (§430). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  asker: null as null | { id: string; workspaceId: string },
  updateTask: vi.fn(async () => ({})),
  addTaskComment: vi.fn(async () => ({})),
  taskUpdate: vi.fn(),
  commentCreate: vi.fn(),
  ephemeral: vi.fn(async () => ({ ok: true })),
}));

vi.mock("@/server/slack/workspace-routing", () => ({
  slackWorkspaceForTeam: async () => ({ id: "w1", slackBotToken: "xoxb", slackBotTokenEncrypted: null }),
}));
vi.mock("../client", () => ({
  getSlackBotToken: () => "xoxb",
  openView: vi.fn(),
  updateMessage: vi.fn(async () => ({ ok: true })),
  deleteMessage: vi.fn(),
  postEphemeral: h.ephemeral,
}));
vi.mock("../asker", () => ({ resolveSlackAsker: async () => h.asker }));
vi.mock("@/server/tasks", () => ({ updateTask: h.updateTask, addTaskComment: h.addTaskComment }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    slackMessageRef: {
      findUnique: async () => ({
        id: "r1",
        workspaceId: "w1",
        taskId: "t1",
        channelId: "C1",
        messageTs: "1.1",
        task: { id: "t1", title: "T", description: null, acceptanceCriteria: null, client: { slug: "c" }, comments: [] },
      }),
      findMany: async () => [],
    },
    task: { update: h.taskUpdate },
    taskComment: { create: h.commentCreate },
  },
}));

import { handleInteraction } from "../interactions";

const markDone = {
  type: "block_actions",
  team: { id: "T1" },
  user: { id: "U1" },
  channel: { id: "C1" },
  message: { ts: "1.1" },
  actions: [{ action_id: "task.menu", selected_option: { value: "task.markDone|r1:t1" } }],
} as never;

const comment = {
  type: "view_submission",
  team: { id: "T1" },
  user: { id: "U1", name: "someone" },
  view: {
    callback_id: "task.addComment",
    private_metadata: JSON.stringify({ taskId: "t1" }),
    state: { values: { comment: { body: { value: "hello" } } } },
  },
} as never;

beforeEach(() => {
  h.asker = null;
  vi.clearAllMocks();
});

describe("standup card Mark done", () => {
  it("is refused for a Slack user who isn't an active member", async () => {
    await handleInteraction(markDone);
    expect(h.updateTask).not.toHaveBeenCalled();
    expect(h.taskUpdate).not.toHaveBeenCalled();
    expect(h.ephemeral).toHaveBeenCalled();
  });

  it("goes through updateTask as the resolved member", async () => {
    h.asker = { id: "u1", workspaceId: "w1" };
    await handleInteraction(markDone);
    expect(h.updateTask).toHaveBeenCalledWith(h.asker, "t1", { status: "DONE" });
    expect(h.taskUpdate).not.toHaveBeenCalled();
  });
});

describe("comment modal", () => {
  it("writes nothing for an unmatched Slack user", async () => {
    await handleInteraction(comment);
    expect(h.addTaskComment).not.toHaveBeenCalled();
    expect(h.commentCreate).not.toHaveBeenCalled();
  });

  it("is attributed to the resolved member through addTaskComment", async () => {
    h.asker = { id: "u1", workspaceId: "w1" };
    await handleInteraction(comment);
    expect(h.addTaskComment).toHaveBeenCalledWith(h.asker, "t1", expect.stringContaining("hello"));
  });
});
