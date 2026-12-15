/**
 * A chat from before search_project was retired (§375) still works. Chats are replayed exactly as
 * stored (loop.ts: Sonnet checks earlier turns weren't edited), so its old tool_use and
 * tool_result blocks go back to the model unchanged. The model is no longer offered
 * search_project, and if it asks for it anyway, having seen it in the chat, search_knowledge runs.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DISPATCH_MODELS } from "@/server/ai-provider";
import { EMPTY_CONFIG } from "@/lib/dispatch/tuning-config";

type Params = { model: string; tools: { name: string }[]; messages: { role: string; content: unknown }[] };
const calls: Params[] = [];
const replies = vi.hoisted(() => [] as unknown[]);
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    beta = {
      messages: {
        stream: (params: Params) => {
          // A copy now: the loop goes on to push onto the same array.
          calls.push(JSON.parse(JSON.stringify(params)));
          const message = replies.shift();
          return { on: () => undefined, finalMessage: async () => message };
        },
      },
    };
  },
}));

const prisma = vi.hoisted(() => ({
  workspace: { findUnique: vi.fn(async () => ({ anthropicApiKey: "sk-test", platformAiKeysAllowed: false, dispatchConfig: {} })) },
  dispatchSourceUse: { create: vi.fn(async () => ({})) },
  dispatchConversation: { update: vi.fn(async () => ({})) },
}));
vi.mock("@/lib/prisma", () => ({ prisma }));

const history = [
  { role: "user", content: [{ type: "text", text: "When is the loyalty launch?" }] },
  {
    role: "assistant",
    content: [
      { type: "thinking", thinking: "", signature: "sig-from-before-375" },
      { type: "tool_use", id: "toolu_old", name: "search_project", input: { query: "loyalty launch" } },
    ],
  },
  { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_old", content: "Meetings:\n- [m1] Kickoff 2026-11-02: launch 14 March" }] },
  { role: "assistant", content: [{ type: "text", text: "It's 14 March, agreed at the kickoff." }] },
];
vi.mock("../store", () => ({
  appendMessage: vi.fn(async () => undefined),
  createConversation: vi.fn(),
  getOwnConversation: vi.fn(async () => ({ id: "conv1", clientId: "c1", model: DISPATCH_MODELS.deep })),
  loadMessages: vi.fn(async () => structuredClone(history)),
  questionsInLastHour: vi.fn(async () => 0),
}));
vi.mock("../time-zone", () => ({ askerTimeZone: async () => "Europe/London" }));
vi.mock("../budget", () => ({ budgetStopReason: async () => null }));
vi.mock("@/server/workspaces/gate", () => ({ workspaceRefusal: async () => null }));
vi.mock("../scope", () => ({ assertStillAllowed: vi.fn() }));
vi.mock("@/server/ai-keys", () => ({ aiKeyFor: () => "sk-test" }));
vi.mock("@/server/ai-usage", () => ({
  recordAiUsage: vi.fn(),
  usageFromAnthropic: () => ({ inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0 }),
}));
const findInKnowledge = vi.hoisted(() => vi.fn());
vi.mock("@/server/knowledge/ask", () => ({ findInKnowledge, clientsVisibleTo: vi.fn() }));

const { runTurn } = await import("../loop");

const scope = {
  user: { id: "u", name: "Syed", email: "s@x.test", role: "DEVELOPER", permissions: [], workspaceId: "ws", membershipId: "m" },
  client: { id: "c1", name: "Acme", slug: "acme" },
  surface: "web",
  canSeeMoney: false,
  isAdmin: false,
  documentTypes: ["PROPOSAL"],
} as unknown as Parameters<typeof runTurn>[0]["scope"];
const emit = { conversation: vi.fn(), text: vi.fn(), status: vi.fn(), action: vi.fn(), sources: vi.fn(), notice: vi.fn() };

beforeEach(() => {
  calls.length = 0;
  findInKnowledge.mockResolvedValue({
    hits: [{ sourceType: "meeting", sourceId: "m1", ref: "m1", label: "Meeting", title: "Kickoff", clientId: "c1", clientName: "Acme", date: "2026-11-02", teamOnly: false, snippet: "Launch moved to 21 March." }],
    byMeaning: false,
    indexEmpty: false,
  });
  replies.push(
    {
      model: DISPATCH_MODELS.deep,
      stop_reason: "tool_use",
      usage: {},
      content: [{ type: "tool_use", id: "toolu_new", name: "search_project", input: { query: "loyalty launch moved" } }],
    },
    { model: DISPATCH_MODELS.deep, stop_reason: "end_turn", usage: {}, content: [{ type: "text", text: "It moved to 21 March." }] },
  );
});

describe("an old chat that used search_project (§375)", () => {
  it("is replayed unchanged, isn't offered search_project, and a fresh call to it runs search_knowledge", async () => {
    const out = await runTurn({ scope, question: "Has it moved since?", conversationId: "conv1", tuning: EMPTY_CONFIG, emit });
    expect(out.outcome).toBe("answered");
    expect(emit.notice).not.toHaveBeenCalled();

    // The stored history goes back exactly as it was, its old tool call and thinking included.
    expect(calls[0].messages.slice(0, history.length)).toEqual(history);
    const offered = calls[0].tools.map((t) => t.name);
    expect(offered).toContain("search_knowledge");
    expect(offered).not.toContain("search_project");

    // The model asked for search_project again: it got search_knowledge's answer, not an error.
    const results = calls[1].messages.at(-1)!.content as { type: string; tool_use_id?: string; content?: string; is_error?: boolean }[];
    const answer = results.find((b) => b.type === "tool_result" && b.tool_use_id === "toolu_new");
    expect(answer?.is_error).toBeUndefined();
    expect(answer?.content).toContain("Launch moved to 21 March.");
    expect(findInKnowledge).toHaveBeenCalledWith(expect.objectContaining({ client: scope.client }), expect.objectContaining({ query: "loyalty launch moved" }));
    expect(emit.status).toHaveBeenCalledWith("Searching the project");
  });
});
