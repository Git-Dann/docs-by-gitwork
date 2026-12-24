/** The library reads scans and pictures on whichever AI key the business has (§490). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const keys = vi.hoisted(() => ({ has: new Set<string>() }));
vi.mock("@/server/ai-keys", () => ({ aiKeyFor: (p: string) => (keys.has.has(p) ? `key-${p}` : null) }));
vi.mock("@/lib/prisma", () => ({ prisma: { workspace: { findUnique: vi.fn(async () => ({ aiProvider: null, platformAiKeysAllowed: false })) } } }));
const budget = vi.hoisted(() => ({ stop: null as string | null }));
vi.mock("@/server/ai-budget-gate", () => ({ aiBudgetStop: async () => budget.stop }));
const recordAiUsage = vi.hoisted(() => vi.fn());
vi.mock("@/server/ai-usage", () => ({
  recordAiUsage,
  usageFromAnthropic: (u?: { input_tokens?: number; output_tokens?: number }) => ({
    inputTokens: u?.input_tokens ?? 0,
    outputTokens: u?.output_tokens ?? 0,
    cachedInputTokens: 0,
    cacheWriteTokens: 0,
  }),
  usageFromOpenAI: (u?: { prompt_tokens?: number; completion_tokens?: number }) => ({
    inputTokens: u?.prompt_tokens ?? 0,
    outputTokens: u?.completion_tokens ?? 0,
    cachedInputTokens: 0,
    cacheWriteTokens: 0,
  }),
}));
// A scan: pdf-parse finds no text, so the AI is asked.
vi.mock("pdf-parse/lib/pdf-parse.js", () => ({ default: async () => ({ text: "", numpages: 2 }) }));

const openaiBodies = vi.hoisted(() => [] as Record<string, unknown>[]);
const openaiReply = vi.hoisted(() => ({ finish: "stop", text: "INVOICE 42 | £1,200" }));
vi.mock("openai", () => ({
  default: class {
    chat = {
      completions: {
        create: async (body: Record<string, unknown>) => {
          openaiBodies.push(JSON.parse(JSON.stringify(body)));
          return {
            model: body.model,
            choices: [{ finish_reason: openaiReply.finish, message: { content: openaiReply.text } }],
            usage: { prompt_tokens: 900, completion_tokens: 40 },
          };
        },
      },
    };
  },
}));

const anthropicBodies = vi.hoisted(() => [] as Record<string, unknown>[]);
const anthropicOptions = vi.hoisted(() => [] as { timeout?: number }[]);
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    constructor(options: { timeout?: number }) {
      anthropicOptions.push(options);
    }
    beta = {
      messages: {
        create: async (body: Record<string, unknown>) => {
          anthropicBodies.push(JSON.parse(JSON.stringify(body)));
          return { model: body.model, content: [{ type: "text", text: "Signed by both parties." }], stop_reason: "end_turn", usage: { input_tokens: 500, output_tokens: 20 } };
        },
      },
    };
  },
}));

const { ASSISTANT_MODELS } = await import("@/server/assistant-model");
const { readLibraryFile } = await import("../library-read");

const PDF = Buffer.from("%PDF-1.4 scanned");
const fetchMock = vi.fn();

beforeEach(() => {
  keys.has = new Set();
  budget.stop = null;
  openaiBodies.length = 0;
  anthropicBodies.length = 0;
  anthropicOptions.length = 0;
  openaiReply.finish = "stop";
  recordAiUsage.mockClear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("reading a scan without an Anthropic key (§490)", () => {
  it("reads it on OpenAI, sending the PDF as a file part, on the cheap model", async () => {
    keys.has = new Set(["OPENAI"]);
    const read = await readLibraryFile("ws", "pdf", "application/pdf", PDF);
    expect(read).toEqual({ text: "INVOICE 42 | £1,200", status: "ready", detail: null });
    const body = openaiBodies[0] as { model: string; messages: { role: string; content: unknown }[] };
    expect(body.model).toBe(ASSISTANT_MODELS.OPENAI.everyday);
    const user = body.messages.find((m) => m.role === "user")!.content as { type: string; file?: { file_data: string } }[];
    expect(user[0].type).toBe("file");
    expect(user[0].file!.file_data).toBe(`data:application/pdf;base64,${PDF.toString("base64")}`);
    expect(recordAiUsage).toHaveBeenCalledWith(expect.objectContaining({ provider: "OPENAI", operation: "libraryRead", usage: expect.objectContaining({ inputTokens: 900 }) }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says when only part of a long scan was read", async () => {
    keys.has = new Set(["OPENAI"]);
    openaiReply.finish = "length";
    const read = await readLibraryFile("ws", "pdf", "application/pdf", PDF);
    expect(read.status).toBe("review");
    expect(read.detail).toMatch(/only the first part/);
  });

  it("reads it on Gemini through its own API, the file inline and the key in a header", async () => {
    keys.has = new Set(["GEMINI"]);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [{ finishReason: "STOP", content: { parts: [{ text: "thinking", thought: true }, { text: "Lease for Unit 4" }] } }],
        usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 30, thoughtsTokenCount: 400 },
      }),
    });
    const read = await readLibraryFile("ws", "pdf", "application/pdf", PDF);
    expect(read).toEqual({ text: "Lease for Unit 4", status: "ready", detail: null });
    const [url, init] = fetchMock.mock.calls[0] as [string, { headers: Record<string, string>; body: string }];
    expect(url).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(ASSISTANT_MODELS.GEMINI.everyday)}:generateContent`);
    expect(url).not.toContain("key-GEMINI");
    expect(init.headers["x-goog-api-key"]).toBe("key-GEMINI");
    const sent = JSON.parse(init.body) as { contents: { parts: { inline_data?: { mime_type: string; data: string } }[] }[] };
    expect(sent.contents[0].parts[0].inline_data).toEqual({ mime_type: "application/pdf", data: PDF.toString("base64") });
    // Thinking is billed as output.
    expect(recordAiUsage).toHaveBeenCalledWith(expect.objectContaining({ provider: "GEMINI", usage: expect.objectContaining({ inputTokens: 1200, outputTokens: 430 }) }));
    expect(openaiBodies).toHaveLength(0);
  });

  it("marks a Gemini refusal as declined, not as empty", async () => {
    keys.has = new Set(["GEMINI"]);
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ candidates: [{ finishReason: "SAFETY" }] }) });
    const read = await readLibraryFile("ws", "pdf", "application/pdf", PDF);
    expect(read.status).toBe("review");
    expect(read.detail).toMatch(/declined/);
  });

  it("passes Gemini's own error on, so the file says why", async () => {
    keys.has = new Set(["GEMINI"]);
    fetchMock.mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: { message: "Request payload size exceeds the limit" } }) });
    await expect(readLibraryFile("ws", "pdf", "application/pdf", PDF)).rejects.toThrow(/Gemini couldn't read it: Request payload size/);
  });

  it("still uses Anthropic first when the business has its key", async () => {
    keys.has = new Set(["ANTHROPIC", "OPENAI", "GEMINI"]);
    const read = await readLibraryFile("ws", "pdf", "application/pdf", PDF);
    expect(read.text).toBe("Signed by both parties.");
    const body = anthropicBodies[0] as { model: string; messages: { content: { type: string }[] }[] };
    expect(body.model).toBe(ASSISTANT_MODELS.ANTHROPIC.everyday);
    expect(body.messages[0].content[0].type).toBe("document");
    expect(body).not.toHaveProperty("tools");
    expect(anthropicOptions[0].timeout).toBe(180_000);
    expect(openaiBodies).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("with no key at all, keeps the file and says any of the three keys will do", async () => {
    const read = await readLibraryFile("ws", "pdf", "application/pdf", PDF);
    expect(read.status).toBe("review");
    expect(read.detail).toBe("It's a scan or a picture, so it needs an AI key in Settings → Integrations to be read: Anthropic, OpenAI or Gemini.");
  });

  it("asks nobody once the AI budget's hard stop is on", async () => {
    keys.has = new Set(["OPENAI"]);
    budget.stop = "The AI budget is used up.";
    const read = await readLibraryFile("ws", "pdf", "application/pdf", PDF);
    expect(read).toEqual({ text: "", status: "review", detail: "The AI budget is used up." });
    expect(openaiBodies).toHaveLength(0);
  });
});
