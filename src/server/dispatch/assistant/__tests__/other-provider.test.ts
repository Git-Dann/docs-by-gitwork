/**
 * Dispatch on a business with no Anthropic key (§397): its chat runs on OpenAI with the same tools
 * and rules, and is stored in the same block shape as every other chat. A chat started on Anthropic
 * stays there, and says so plainly when that key has gone.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_CONFIG } from "@/lib/dispatch/tuning-config";
import { ASSISTANT_OTHER_MODELS, DISPATCH_MODELS } from "@/server/ai-provider";

const MINI = ASSISTANT_OTHER_MODELS.OPENAI.everyday;

const bodies = vi.hoisted(() => [] as { model: string; messages: { role: string; content: unknown; tool_calls?: unknown }[]; tools: { function: { name: string } }[] }[]);
const streams = vi.hoisted(() => ({ list: [] as unknown[][] }));
vi.mock("openai", () => ({
  default: class {
    chat = {
      completions: {
        create: async (body: (typeof bodies)[number]) => {
          bodies.push(JSON.parse(JSON.stringify(body)));
          const chunks = streams.list.shift() ?? [];
          return (async function* () {
            for (const c of chunks) yield c;
          })();
        },
      },
    };
  },
}));
const anthropicCalled = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    constructor() {
      anthropicCalled();
    }
  },
}));

const keys = vi.hoisted(() => ({ has: new Set<string>(["OPENAI"]) }));
vi.mock("@/server/ai-keys", () => ({ aiKeyFor: (p: string) => (keys.has.has(p) ? `key-${p}` : null) }));

const prisma = vi.hoisted(() => ({
  workspace: { findUnique: vi.fn(async () => ({ dispatchConfig: {}, aiProvider: "OPENAI", platformAiKeysAllowed: false })) },
  dispatchSourceUse: { create: vi.fn(async () => ({})) },
  dispatchConversation: { update: vi.fn(async () => ({})) },
}));
vi.mock("@/lib/prisma", () => ({ prisma }));

const conv = vi.hoisted(() => ({ model: "" }));
const stored = vi.hoisted(() => [] as { role: string; content: unknown }[]);
const history = [
  { role: "user", content: [{ type: "text", text: "Hi" }] },
  { role: "assistant", content: [{ type: "text", text: "Hello. What can I find for you?" }] },
];
vi.mock("../store", () => ({
  appendMessage: vi.fn(async (_id: string, role: string, content: unknown) => {
    stored.push({ role, content });
  }),
  createConversation: vi.fn(),
  getOwnConversation: vi.fn(async () => ({ id: "conv1", clientId: "c1", model: conv.model })),
  loadMessages: vi.fn(async () => structuredClone(history)),
  questionsInLastHour: vi.fn(async () => 0),
}));
vi.mock("../time-zone", () => ({ askerTimeZone: async () => "Europe/London" }));
vi.mock("../budget", () => ({ budgetStopReason: async () => null }));
vi.mock("@/server/workspaces/gate", () => ({ workspaceRefusal: async () => null }));
vi.mock("../scope", () => ({ assertStillAllowed: vi.fn() }));
const recordAiUsage = vi.hoisted(() => vi.fn());
vi.mock("@/server/ai-usage", () => ({
  recordAiUsage,
  usageFromAnthropic: () => ({ inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 }),
  usageFromOpenAI: (u?: { prompt_tokens?: number; completion_tokens?: number }) => ({
    inputTokens: u?.prompt_tokens ?? 0,
    outputTokens: u?.completion_tokens ?? 0,
    cachedInputTokens: 0,
    cacheWriteTokens: 0,
  }),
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
  bodies.length = 0;
  stored.length = 0;
  vi.clearAllMocks();
  keys.has = new Set(["OPENAI"]);
  conv.model = MINI;
  findInKnowledge.mockResolvedValue({
    hits: [{ sourceType: "meeting", sourceId: "m1", ref: "m1", label: "Meeting", title: "Kickoff", clientId: "c1", clientName: "Acme", date: "2026-11-02", teamOnly: false, snippet: "Launch is 14 March." }],
    byMeaning: false,
    indexEmpty: false,
  });
  streams.list = [
    [
      { model: MINI, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "call_a", function: { name: "search_knowledge", arguments: '{"query":"launch"}' } }] } }] },
      { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
      { choices: [], usage: { prompt_tokens: 900, completion_tokens: 20 } },
    ],
    [
      { model: MINI, choices: [{ index: 0, delta: { content: "It's 14 March." } }] },
      { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
      { choices: [], usage: { prompt_tokens: 1000, completion_tokens: 8 } },
    ],
  ];
});

describe("Dispatch on OpenAI (§397)", () => {
  it("looks things up with the same tools, answers, and stores the chat in the usual shape", async () => {
    const out = await runTurn({ scope, question: "When's the launch?", conversationId: "conv1", tuning: EMPTY_CONFIG, emit });
    expect(out.outcome).toBe("answered");
    expect(emit.notice).not.toHaveBeenCalled();
    expect(anthropicCalled).not.toHaveBeenCalled();
    expect(emit.text).toHaveBeenCalledWith("It's 14 March.");

    // Same tools on offer, and the stored chat went out translated.
    expect(bodies[0].model).toBe(MINI);
    expect(bodies[0].tools.map((t) => t.function.name)).toContain("search_knowledge");
    expect(bodies[0].messages[0].role).toBe("system");
    expect(bodies[0].messages.slice(1, 3)).toEqual([
      { role: "user", content: [{ type: "text", text: "Hi" }] },
      { role: "assistant", content: "Hello. What can I find for you?" },
    ]);
    // The lookup ran as the asker and went back as a tool message.
    expect(findInKnowledge).toHaveBeenCalledWith(expect.objectContaining({ client: scope.client }), expect.objectContaining({ query: "launch" }));
    const toolMsg = bodies[1].messages.find((m) => m.role === "tool") as { tool_call_id: string; content: string } | undefined;
    expect(toolMsg?.tool_call_id).toBe("call_a");
    expect(toolMsg?.content).toContain("Launch is 14 March.");

    // Stored as blocks, like any chat; usage counted against OpenAI.
    expect(stored[1]).toEqual({ role: "assistant", content: [{ type: "tool_use", id: "call_a", name: "search_knowledge", input: { query: "launch" } }] });
    expect(stored.at(-1)).toEqual({ role: "assistant", content: [{ type: "text", text: "It's 14 March." }] });
    expect(recordAiUsage).toHaveBeenCalledWith(expect.objectContaining({ module: "DISPATCH", provider: "openai", model: MINI, success: true }));
  });

  it("a chat started on Anthropic stays there, and says so when that key has gone", async () => {
    conv.model = DISPATCH_MODELS.everyday;
    const out = await runTurn({ scope, question: "And the one after?", conversationId: "conv1", tuning: EMPTY_CONFIG, emit });
    expect(out.outcome).toBe("no_key");
    expect(bodies).toHaveLength(0);
    expect(emit.notice).toHaveBeenCalledWith(expect.stringMatching(/started on Anthropic, and there's no Anthropic key now/));
  });

  it("with no key at all, names the three it can use", async () => {
    keys.has = new Set();
    const out = await runTurn({ scope, question: "Anything?", conversationId: "conv1", tuning: EMPTY_CONFIG, emit });
    expect(out.outcome).toBe("no_key");
    expect(emit.notice).toHaveBeenCalledWith("Dispatch needs an AI key in Settings → Integrations: Anthropic, OpenAI or Gemini.");
  });
});
