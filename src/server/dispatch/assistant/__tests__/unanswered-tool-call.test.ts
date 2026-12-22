/**
 * A reply that runs out of tokens part-way through a tool call is stored without that tool_use:
 * nothing will answer it, and a tool_use with no tool_result makes every later turn in the chat
 * fail at the provider.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DISPATCH_MODELS } from "@/server/ai-provider";
import { EMPTY_CONFIG } from "@/lib/dispatch/tuning-config";

const replies = vi.hoisted(() => [] as unknown[]);
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    beta = {
      messages: {
        stream: () => {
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

const stored = vi.hoisted(() => [] as { role: string; content: unknown }[]);
vi.mock("../store", () => ({
  appendMessage: vi.fn(async (_id: string, role: string, content: unknown) => {
    stored.push({ role, content });
  }),
  createConversation: vi.fn(),
  getOwnConversation: vi.fn(async () => ({ id: "conv1", clientId: "c1", model: DISPATCH_MODELS.everyday })),
  loadMessages: vi.fn(async () => [
    { role: "user", content: [{ type: "text", text: "Hi" }] },
    { role: "assistant", content: [{ type: "text", text: "Hello." }] },
  ]),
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
vi.mock("@/server/knowledge/ask", () => ({ findInKnowledge: vi.fn(), clientsVisibleTo: vi.fn() }));

const { runTurn, withoutUnansweredCalls } = await import("../loop");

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
  stored.length = 0;
  replies.length = 0;
});

describe("a reply cut off mid tool call", () => {
  it("is stored with its text and without the unanswered tool_use", async () => {
    replies.push({
      model: DISPATCH_MODELS.everyday,
      stop_reason: "max_tokens",
      usage: {},
      content: [
        { type: "text", text: "Let me look that up." },
        { type: "tool_use", id: "toolu_cut", name: "search_knowledge", input: {} },
      ],
    });
    await runTurn({ scope, question: "When's the launch?", conversationId: "conv1", tuning: EMPTY_CONFIG, emit });
    const assistant = stored.filter((m) => m.role === "assistant");
    expect(assistant).toHaveLength(1);
    expect(assistant[0].content).toEqual([{ type: "text", text: "Let me look that up." }]);
  });

  it("leaves a note when nothing but the call was written", () => {
    const out = withoutUnansweredCalls([
      { type: "text", text: "" },
      { type: "tool_use", id: "t", name: "search_knowledge", input: {} },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ type: "text" });
    expect((out[0] as { text: string }).text.length).toBeGreaterThan(0);
  });

  it("leaves a reply with no tool calls exactly as it was", () => {
    const content = [{ type: "text" as const, text: "" }];
    expect(withoutUnansweredCalls(content)).toBe(content);
  });
});
