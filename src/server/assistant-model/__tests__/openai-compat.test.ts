/** OpenAI and Gemini through Chat Completions, with chats kept in Anthropic's shape (§397). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const created = vi.hoisted(() => [] as Record<string, unknown>[]);
const chunks = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock("openai", () => ({
  default: class {
    opts: unknown;
    constructor(opts: unknown) {
      this.opts = opts;
    }
    chat = {
      completions: {
        create: async (body: Record<string, unknown>) => {
          created.push(JSON.parse(JSON.stringify(body)));
          return (async function* () {
            for (const c of chunks.list) yield c;
          })();
        },
      },
    };
  },
}));

const { ASSISTANT_OTHER_MODELS: M, DEFAULT_MODELS } = await import("@/server/ai-provider");
const { geminiSchema, openAiCompatStep, reasoningEffort, toBlocks, toChatMessages, toChatTools, toolCallCollector } = await import("../openai-compat");
type ToolCallDelta = import("../openai-compat").ToolCallDelta;

beforeEach(() => {
  created.length = 0;
  chunks.list = [];
});

describe("toChatMessages", () => {
  it("translates a stored chat: thinking dropped, calls and results paired, text after the results", () => {
    const out = toChatMessages(
      [{ type: "text", text: "You are Dispatch." }, { type: "text", text: "House words." }],
      [
        { role: "user", content: [{ type: "text", text: "When's the launch?" }] },
        {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "", signature: "s" },
            { type: "text", text: "Looking." },
            { type: "tool_use", id: "call_1", name: "search_knowledge", input: { query: "launch" }, provider_extra: { google: { thought_signature: "abc" } } } as never,
          ],
        },
        {
          role: "user",
          content: [
            { type: "tool_result", tool_use_id: "call_1", content: "Launch is 14 March." },
            { type: "text", text: "That was your last lookup." },
          ],
        },
      ],
    );
    expect(out[0]).toEqual({ role: "system", content: "You are Dispatch.\n\nHouse words." });
    expect(out[2]).toEqual({
      role: "assistant",
      content: "Looking.",
      tool_calls: [{ id: "call_1", type: "function", function: { name: "search_knowledge", arguments: '{"query":"launch"}' }, extra_content: { google: { thought_signature: "abc" } } }],
    });
    expect(out[3]).toEqual({ role: "tool", tool_call_id: "call_1", content: "Launch is 14 March." });
    expect(out[4]).toEqual({ role: "user", content: [{ type: "text", text: "That was your last lookup." }] });
  });

  it("marks a failed lookup, and moves a result's pictures into a user message after it", () => {
    const out = toChatMessages([], [
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "a", content: "No such repo.", is_error: true },
          {
            type: "tool_result",
            tool_use_id: "b",
            content: [
              { type: "text", text: "The home page." },
              { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } },
            ],
          },
        ],
      },
    ]);
    expect(out[0]).toEqual({ role: "tool", tool_call_id: "a", content: "Error: No such repo." });
    expect(out[1]).toEqual({ role: "tool", tool_call_id: "b", content: "The home page." });
    expect(out[2]).toEqual({
      role: "user",
      content: [{ type: "text", text: "The pictures from the lookup above:" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }],
    });
  });
});

describe("tool schemas", () => {
  const schema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    properties: {
      query: { type: "string", maxLength: 200, description: "Words" },
      days: { type: ["integer", "null"], minimum: 1, enum: [1, 7] },
      mode: { type: "string", enum: ["VOICE_NOTE", "MEETING"] },
      tags: { type: "array", items: { type: "string", pattern: "^x" } },
    },
    required: ["query", "gone"],
  };

  it("Gemini gets only the keywords it accepts", () => {
    expect(geminiSchema(schema)).toEqual({
      type: "object",
      properties: {
        query: { type: "string", description: "Words" },
        days: { type: "integer", minimum: 1, nullable: true },
        mode: { type: "string", enum: ["VOICE_NOTE", "MEETING"] },
        tags: { type: "array", items: { type: "string" } },
      },
      required: ["query"],
    });
  });

  it("a tool with no inputs declares no parameters on Gemini; OpenAI keeps the schema", () => {
    const tools = [
      { name: "whoami", description: "Who", input_schema: { type: "object", properties: {} } },
      { name: "search", description: "Find", input_schema: schema, cache_control: { type: "ephemeral" as const } },
    ];
    const gemini = toChatTools(tools, "gemini");
    expect(gemini[0]).toEqual({ type: "function", function: { name: "whoami", description: "Who" } });
    const openai = toChatTools(tools, "openai") as { function: { parameters?: unknown } }[];
    expect(openai[1].function.parameters).not.toHaveProperty("$schema");
    expect(openai[1].function.parameters).toHaveProperty("additionalProperties", false);
    expect(JSON.stringify(openai)).not.toContain("cache_control");
  });
});

describe("toBlocks", () => {
  it("stores calls as tool_use blocks, makes up a missing id and keeps bad arguments for the tool to reject", () => {
    const { content, stop } = toBlocks("", [{ name: "list_tasks", arguments: '{"status":"open"}' }, { id: "x", name: "get_task", arguments: "{oops" }], "stop");
    expect(stop).toBe("tool_use");
    expect(content[0]).toMatchObject({ type: "tool_use", name: "list_tasks", input: { status: "open" } });
    expect((content[0] as { id: string }).id).toMatch(/^call_/);
    expect(content[1]).toMatchObject({ id: "x", input: { _unreadable: "{oops" } });
  });

  it("says why it stopped", () => {
    expect(toBlocks("Hi", [], "stop").stop).toBe("end");
    expect(toBlocks("Hi", [], "length").stop).toBe("max_tokens");
    expect(toBlocks("", [], "stop", "I can't help with that.")).toEqual({ content: [{ type: "text", text: "I can't help with that." }], stop: "refusal" });
  });
});

describe("reasoning effort", () => {
  it("is sent only to models that take it", () => {
    expect(reasoningEffort("openai", M.OPENAI.everyday, { thinking: false, effort: "low" })).toBe("low");
    expect(reasoningEffort("openai", M.OPENAI.deep, { thinking: true, effort: "medium" })).toBe("medium");
    expect(reasoningEffort("openai", "gpt-4o", { thinking: true, effort: "medium" })).toBeNull();
    expect(reasoningEffort("gemini", M.GEMINI.everyday, { thinking: false, effort: "low" })).toBe("low");
    expect(reasoningEffort("gemini", "gemini-2.0-flash", { thinking: false, effort: "low" })).toBeNull();
  });

  it("is off on OpenAI when there are tools: its current models refuse the two together (§494)", () => {
    for (const model of [M.OPENAI.everyday, M.OPENAI.deep]) {
      expect(reasoningEffort("openai", model, { thinking: true, effort: "medium" }, true)).toBe("none");
    }
    expect(reasoningEffort("gemini", M.GEMINI.deep, { thinking: true, effort: "medium" }, true)).toBe("medium");
  });
});

describe("a streamed step", () => {
  it("streams the text, puts tool calls back together from their pieces and counts the tokens", async () => {
    chunks.list = [
      { model: M.GEMINI.everyday, choices: [{ index: 0, delta: { content: "Let me " } }] },
      { choices: [{ index: 0, delta: { content: "look." } }] },
      {
        choices: [
          { index: 0, delta: { tool_calls: [{ index: 0, id: "fc_1", function: { name: "list_tasks", arguments: '{"sta' }, extra_content: { google: { thought_signature: "sig" } } }] } },
        ],
      },
      { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: 'tus":"open"}' } }] }, finish_reason: "tool_calls" }] },
      { choices: [], usage: { prompt_tokens: 120, completion_tokens: 30, prompt_tokens_details: { cached_tokens: 100 } } },
    ];
    const streamed: string[] = [];
    const out = await openAiCompatStep("gemini", "g-key", {
      model: M.GEMINI.everyday,
      system: [{ type: "text", text: "You are Dispatch." }],
      tools: [{ name: "list_tasks", description: "Tasks", input_schema: { type: "object", properties: { status: { type: "string" } } } }],
      messages: [{ role: "user", content: "What's open?" }],
      maxTokens: 2500,
      thinking: false,
      effort: "low",
      toolChoiceNone: true,
      onText: (d) => streamed.push(d),
    });
    expect(streamed.join("")).toBe("Let me look.");
    expect(out.stop).toBe("tool_use");
    expect(out.provider).toBe("gemini");
    expect(out.content).toEqual([
      { type: "text", text: "Let me look." },
      { type: "tool_use", id: "fc_1", name: "list_tasks", input: { status: "open" }, provider_extra: { google: { thought_signature: "sig" } } },
    ]);
    expect(out.usage).toEqual({ inputTokens: 120, outputTokens: 30, cachedInputTokens: 100, cacheWriteTokens: 0 });
    // Gemini takes max_tokens, with room to think; the last round offers no lookups.
    expect(created[0]).toMatchObject({ model: M.GEMINI.everyday, max_tokens: 5500, reasoning_effort: "low", tool_choice: "none", stream: true });
    expect(created[0]).not.toHaveProperty("max_completion_tokens");
  });
});

describe("putting streamed tool calls back together (§430)", () => {
  const run = (deltas: ToolCallDelta[]) => {
    const c = toolCallCollector();
    for (const d of deltas) c.add(d);
    return c.calls();
  };

  it("keeps two parallel calls apart when Gemini leaves index out", () => {
    const calls = run([
      { id: "a", function: { name: "list_tasks", arguments: '{"status":' } },
      { function: { arguments: '"open"}' } },
      { id: "b", function: { name: "get_task", arguments: '{"id":"t1"}' } },
    ]);
    expect(calls).toEqual([
      { id: "a", name: "list_tasks", arguments: '{"status":"open"}' },
      { id: "b", name: "get_task", arguments: '{"id":"t1"}' },
    ]);
  });

  it("keeps two calls apart that share an index but not an id", () => {
    const calls = run([
      { index: 0, id: "a", function: { name: "list_tasks", arguments: "{}" } },
      { index: 0, id: "b", function: { name: "get_task", arguments: '{"id":"t1"}' } },
    ]);
    expect(calls.map((c) => c.name)).toEqual(["list_tasks", "get_task"]);
  });

  it("still joins OpenAI's indexed pieces, in index order", () => {
    const calls = run([
      { index: 1, id: "b", function: { name: "get_task", arguments: '{"id"' } },
      { index: 0, id: "a", function: { name: "list_tasks", arguments: "{}" } },
      { index: 1, function: { arguments: ':"t1"}' } },
    ]);
    expect(calls).toEqual([
      { id: "a", name: "list_tasks", arguments: "{}" },
      { id: "b", name: "get_task", arguments: '{"id":"t1"}' },
    ]);
  });
});
