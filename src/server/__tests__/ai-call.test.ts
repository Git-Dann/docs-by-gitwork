/**
 * Every AI call goes through `ai-call.ts`, so what it sends has to be what each model takes. A
 * wrong field is a 400 that most callers catch, which reads as "the AI returned nothing" (§494).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";

const create = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    beta = { messages: { create } };
  },
}));
const chat = vi.hoisted(() => vi.fn());
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: chat } };
  },
}));

const { askClaude, chatCap, claudeParams, claudeText, claudeTraits, THINKING_ROOM } = await import("@/server/ai-call");
const { AI_ANSWER_MODELS, completeText, DEFAULT_MODELS, isShutDown, lightModelFor, modelFor } = await import("@/server/ai-provider");
const { ASSISTANT_MODELS, chatModel } = await import("@/server/assistant-model/providers");
const { anthropicStep } = await import("@/server/assistant-model/anthropic");

const call = { maxTokens: 1000, system: "S", messages: [{ role: "user" as const, content: "U" }] };
const tools = [{ name: "submit", input_schema: { type: "object" as const } }];

beforeEach(() => {
  create.mockReset();
  chat.mockReset();
});

describe("what a Claude model is sent", () => {
  it.each(["claude-sonnet-5-6", "claude-opus-5-6", "claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-2"])(
    "%s: never told to stop thinking, given room for it, and never forced to use a tool",
    (model) => {
      const p = claudeParams({ ...call, model, tools, answerWith: "submit" });
      expect(p).not.toHaveProperty("thinking");
      expect(p.output_config).toEqual({ effort: "low" });
      expect(p.max_tokens).toBe(1350 + THINKING_ROOM);
      expect(p.tool_choice).toEqual({ type: "auto" });
      // Not forced, so asked: after the caller's own words, which keep their cached prefix.
      expect(p.system).toEqual([{ type: "text", text: "S" }, { type: "text", text: expect.stringContaining("submit tool") }]);
      expect(p.fallbacks).toBe("default");
    },
  );

  it("Haiku 5.5 is told not to think, can be made to use a tool, and has no fallback to ask for", () => {
    const p = claudeParams({ ...call, model: "claude-haiku-5-5", tools, answerWith: "submit" });
    expect(p.thinking).toEqual({ type: "disabled" });
    expect(p.max_tokens).toBe(1350);
    expect(p.tool_choice).toEqual({ type: "tool", name: "submit" });
    expect(p.system).toBe("S");
    expect(p).not.toHaveProperty("fallbacks");
  });

  it.each(["claude-sonnet-4-6", "claude-haiku-4-5", "claude-sonnet-4-20250514", "something-else"])("%s: the plain request, unchanged", (model) => {
    expect(claudeParams({ ...call, model, tools, answerWith: "submit" })).toEqual({
      model, max_tokens: 1000, system: "S", messages: call.messages, tools, tool_choice: { type: "tool", name: "submit" },
    });
  });

  it("assumes a Claude newer than this list can't be told to stop thinking", () => {
    expect(claudeTraits("claude-haiku-6").alwaysThinks).toBe(true);
    expect(claudeTraits("claude-sonnet-6-1")).toMatchObject({ alwaysThinks: true, refusesForcedTool: true });
  });
});

describe("a tool it can only be asked for", () => {
  const client = { beta: { messages: { create } } } as never;
  const ask = (model: string) => askClaude(client, { ...call, model, tools, answerWith: "submit" });
  it("is asked for again, once, when the answer comes back in words", async () => {
    create.mockResolvedValue({ stop_reason: "end_turn", content: [{ type: "text", text: "Here you go" }] });
    await ask("claude-sonnet-5-6");
    expect(create).toHaveBeenCalledTimes(2);
  });
  it("counts both calls, because both are billed", async () => {
    const usage = { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: 1 };
    create.mockResolvedValue({ stop_reason: "end_turn", content: [], usage });
    expect((await ask("claude-sonnet-5-6")).usage).toMatchObject({ input_tokens: 200, output_tokens: 20, cache_read_input_tokens: 10, cache_creation_input_tokens: 2 });
  });
  it("isn't when it answered, was cut off, or the model could be made to", async () => {
    create.mockResolvedValue({ stop_reason: "tool_use", content: [] });
    await ask("claude-sonnet-5-6");
    create.mockResolvedValue({ stop_reason: "max_tokens", content: [] });
    await ask("claude-sonnet-5-6");
    create.mockResolvedValue({ stop_reason: "end_turn", content: [] });
    await ask("claude-haiku-5-5");
    expect(create).toHaveBeenCalledTimes(3);
  });
});

describe("reading a reply", () => {
  const reply = { content: [{ type: "thinking", thinking: "" }, { type: "text", text: " Hello " }, { type: "tool_use", name: "submit", input: { a: 1 } }] };
  it("finds the words after the thinking", () => {
    expect(claudeText(reply)).toBe("Hello");
    expect(claudeText({ content: [{ type: "thinking" }] })).toBe("");
  });
});

describe("the output cap on OpenAI and Gemini", () => {
  it("gives a thinking model room, under the name it accepts", () => {
    expect(chatCap("OPENAI", "gpt-5-mini", 500)).toEqual({ max_completion_tokens: 500 + THINKING_ROOM, reasoning_effort: "low" });
    expect(chatCap("GEMINI", DEFAULT_MODELS.GEMINI, 500)).toEqual({ max_tokens: 500 + THINKING_ROOM, reasoning_effort: "low" });
    expect(chatCap("GROQ", DEFAULT_MODELS.GROQ, 500)).toEqual({ max_tokens: 1500, reasoning_effort: "low" });
  });
  it("leaves the rest alone", () => {
    expect(chatCap("OPENAI", "gpt-4o", 500)).toEqual({ max_tokens: 500 });
    expect(chatCap("GROQ", "llama-3.3-70b-versatile", 500)).toEqual({ max_tokens: 500 });
    expect(chatCap("LOCAL", "llama3.1", 500)).toEqual({ max_tokens: 500 });
  });
});

describe("completeText", () => {
  const config = (provider: "ANTHROPIC" | "GEMINI") => ({ provider, apiKey: "k", model: DEFAULT_MODELS[provider], baseUrl: null });

  it("reads the default Claude's answer from behind its thinking", async () => {
    create.mockResolvedValue({ model: "claude-sonnet-5-6", stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: "Answer" }] });
    expect(await completeText({ config: config("ANTHROPIC"), system: "S", user: "U", maxTokens: 200 })).toBe("Answer");
    expect(create.mock.calls[0][0].max_tokens).toBe(270 + THINKING_ROOM);
  });

  it("still says so when a request is declined", async () => {
    create.mockResolvedValue({ stop_reason: "refusal", content: [] });
    await expect(completeText({ config: config("ANTHROPIC"), system: "S", user: "U" })).rejects.toThrow("refusal");
  });

  it("sends short work to each provider's cheap model", async () => {
    create.mockResolvedValue({ stop_reason: "end_turn", content: [{ type: "text", text: "a" }] });
    chat.mockResolvedValue({ choices: [{ message: { content: "b" } }] });
    await completeText({ config: config("ANTHROPIC"), system: "S", user: "U", tier: "light" });
    await completeText({ config: config("GEMINI"), system: "S", user: "U", tier: "light" });
    expect(create.mock.calls[0][0]).toMatchObject({ model: "claude-haiku-5-5", thinking: { type: "disabled" } });
    expect(chat.mock.calls[0][0]).toMatchObject({ model: "gemini-3.5-flash-lite", reasoning_effort: "low" });
  });
});

describe("a model the provider has shut down", () => {
  const day = (d: string) => new Date(`${d}T12:00:00Z`);
  it("is swapped for ours, even where the business saved it", () => {
    expect(modelFor("GEMINI", "gemini-2.0-flash")).toBe(DEFAULT_MODELS.GEMINI);
    expect(modelFor("GEMINI", "gemini-2.0-flash-lite")).toBe(lightModelFor("GEMINI", ""));
    expect(modelFor("ANTHROPIC", "claude-sonnet-4-20250514")).toBe(DEFAULT_MODELS.ANTHROPIC);
    expect(modelFor("ANTHROPIC", "claude-3-5-haiku-20241022")).toBe(lightModelFor("ANTHROPIC", ""));
    expect(modelFor("OPENAI", "gpt-4o", day("2027-01-13"))).toBe("gpt-4o");
    expect(modelFor("OPENAI", "gpt-4o", day("2027-01-14"))).toBe(DEFAULT_MODELS.OPENAI);
    expect(modelFor("OPENAI", "gpt-4o-mini", day("2027-01-14"))).toBe(lightModelFor("OPENAI", ""));
  });
  it("leaves a live choice alone, and an empty one gets the default", () => {
    for (const m of ["claude-sonnet-4-6", "claude-opus-4-8", "claude-sonnet-5", "claude-haiku-4-5"]) expect(modelFor("ANTHROPIC", m)).toBe(m);
    expect(modelFor("OPENAI", "gpt-5.6-terra")).toBe("gpt-5.6-terra");
    expect(modelFor("ANTHROPIC", " ")).toBe(DEFAULT_MODELS.ANTHROPIC);
  });
  it("knows every model Settings used to offer that has gone (§497)", () => {
    const gone = {
      OPENAI: ["gpt-3.5-turbo", "gpt-3.5-turbo-0125", "gpt-4", "gpt-4-0613", "gpt-4-turbo", "gpt-4-turbo-2024-04-09", "gpt-4.1-nano", "o1", "o1-2024-12-17", "o1-pro", "o3", "o3-2025-04-16", "o3-mini", "o4-mini", "o4-mini-2025-04-16", "gpt-5-chat-latest", "gpt-5.1-codex-max", "gpt-5.2-codex"],
      GEMINI: ["gemini-1.5-pro", "gemini-2.0-flash-001", "gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-preview-05-20", "gemini-2.5-flash-lite-preview-09-2025", "gemini-3-pro-preview", "gemini-4-argon"],
      GROQ: ["llama-3.3-70b-versatile", "llama3-8b-8192", "meta-llama/llama-4-scout-17b-16e-instruct", "qwen/qwen3-32b", "groq/compound"],
    } as const;
    for (const [provider, ids] of Object.entries(gone)) {
      for (const id of ids) expect(modelFor(provider as keyof typeof gone, id, day("2026-12-24")), id).not.toBe(id);
    }
  });
  it("doesn't touch their neighbours that still answer", () => {
    for (const m of ["gpt-4o", "gpt-4.1", "gpt-4.1-mini", "gpt-5.1", "gpt-5.3-codex", "gpt-5.4", "gpt-5.4-mini", "gpt-5.6-sol", "gpt-6-luna"]) expect(modelFor("OPENAI", m, day("2026-12-24"))).toBe(m);
    for (const m of ["gemini-2.5-flash-lite", "gemini-3-flash-preview", "gemini-3.1-pro-preview", "gemini-3.1-flash-lite", "gemini-4-carbon"]) expect(modelFor("GEMINI", m, day("2026-12-24"))).toBe(m);
    for (const m of ["openai/gpt-oss-120b", "qwen/qwen3.8-27b"]) expect(modelFor("GROQ", m, day("2026-12-24"))).toBe(m);
  });
  it("never swaps a model on the business's own server, whatever it's called", () => {
    for (const m of ["gpt-4", "llama-3.1-8b-instant", "meta-llama/llama-4-scout-17b-16e-instruct"]) expect(modelFor("LOCAL", m)).toBe(m);
  });
  it("doesn't end a stored chat: it carries on with today's equivalent", () => {
    expect(chatModel("gpt-5-mini")).toBe(ASSISTANT_MODELS.OPENAI.everyday);
    expect(chatModel("gpt-5")).toBe(ASSISTANT_MODELS.OPENAI.deep);
    expect(chatModel("claude-sonnet-5-5")).toBe("claude-sonnet-5-5");
  });
  it("is never one of ours, today or in a month (no silent expiry)", () => {
    const soon = new Date(Date.now() + 30 * 86_400_000);
    const ours = [
      ...Object.values(DEFAULT_MODELS),
      ...Object.values(AI_ANSWER_MODELS),
      ...Object.values(ASSISTANT_MODELS).flatMap((m) => [m.everyday, m.deep]),
      ...(["ANTHROPIC", "OPENAI", "GROQ", "GEMINI"] as const).map((p) => lightModelFor(p, "")),
    ];
    expect(ours.filter((m) => isShutDown(m, soon))).toEqual([]);
  });
});

describe("the phone assistant on a model that ties its thinking to the chat", () => {
  const step = { system: [], tools: [], messages: [], maxTokens: 100, effort: "medium" as const };
  it("asks for outdated thinking to be dropped, not for the chat to be refused", async () => {
    create.mockResolvedValue({ content: [], stop_reason: "end_turn", usage: {} });
    await anthropicStep("k", { ...step, model: DEFAULT_MODELS.ANTHROPIC, thinking: true });
    expect(create.mock.calls[0][0]).toMatchObject({
      thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } },
      betas: expect.arrayContaining(["thinking-binding-controls-2026-08-01"]),
    });
    await anthropicStep("k", { ...step, model: "claude-sonnet-4-6", thinking: true });
    expect(create.mock.calls[1][0].thinking).toEqual({ type: "adaptive" });
    expect(create.mock.calls[1][0]).not.toHaveProperty("fallbacks");
  });
  it("does the same on Haiku 5.5, which has the rule too, and asks for no fallback", async () => {
    create.mockResolvedValue({ content: [], stop_reason: "end_turn", usage: {} });
    await anthropicStep("k", { ...step, model: "claude-haiku-5-5", thinking: true });
    expect(create.mock.calls[0][0]).toMatchObject({ thinking: { block_binding: { prefix_mismatch_behavior: "drop_block" } }, betas: ["thinking-binding-controls-2026-08-01"] });
    expect(create.mock.calls[0][0]).not.toHaveProperty("fallbacks");
    // The setting is refused with thinking off, which is how Dispatch uses Haiku.
    await anthropicStep("k", { ...step, model: "claude-haiku-5-5", thinking: false });
    expect(create.mock.calls[1][0].thinking).toEqual({ type: "disabled" });
    expect(create.mock.calls[1][0]).not.toHaveProperty("betas");
  });
  it("sends an older model neither thinking nor an effort level, which it refuses", async () => {
    create.mockResolvedValue({ content: [], stop_reason: "end_turn", usage: {} });
    await anthropicStep("k", { ...step, model: "claude-haiku-4-5", thinking: true });
    for (const k of ["thinking", "output_config", "fallbacks", "betas"]) expect(create.mock.calls[0][0]).not.toHaveProperty(k);
  });
});

describe("nobody goes round it", () => {
  it("only these files call a Claude SDK method themselves", () => {
    const files = execFileSync("git", ["grep", "--untracked", "-lE", "\\.messages\\.(create|stream|parse)\\(", "--", "src/server", "src/app"], { encoding: "utf8" })
      .split("\n").filter((f) => f && !f.includes("__tests__") && !f.includes("/pulse-checks/"));
    // The assistants stream, a review needs its stop reason, and buyer questions pin their model.
    expect(files.sort()).toEqual([
      "src/server/ai-answers-engines.ts",
      "src/server/ai-call.ts",
      "src/server/assistant-model/anthropic.ts",
      "src/server/pulse-review/model.ts",
    ]);
  });
});
