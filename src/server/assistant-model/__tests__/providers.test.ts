/** Which AI the assistants answer with (§397). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { ASSISTANT_MODELS, chooseAssistantProvider, keyGoneFor, providerOfModel } from "../providers";
import { DISPATCH_MODELS } from "@/server/ai-provider";

const own = (keys: Partial<Record<"anthropicApiKey" | "openaiApiKey" | "geminiApiKey", string>>, aiProvider?: string) => ({
  anthropicApiKey: null,
  openaiApiKey: null,
  geminiApiKey: null,
  ...keys,
  aiProvider,
  platformAiKeysAllowed: false,
});

afterEach(() => vi.unstubAllEnvs());

describe("chooseAssistantProvider", () => {
  it("answers on Anthropic whenever there's an Anthropic key, whatever else is chosen (nothing changes for today's businesses)", () => {
    expect(chooseAssistantProvider(own({ anthropicApiKey: "sk-ant", openaiApiKey: "sk-oa" }, "OPENAI"))).toEqual({ provider: "ANTHROPIC", apiKey: "sk-ant" });
  });

  it("without one, uses the provider the business chose, then OpenAI, then Gemini", () => {
    expect(chooseAssistantProvider(own({ openaiApiKey: "sk-oa", geminiApiKey: "g" }, "GEMINI"))?.provider).toBe("GEMINI");
    expect(chooseAssistantProvider(own({ openaiApiKey: "sk-oa", geminiApiKey: "g" }, "GROQ"))?.provider).toBe("OPENAI");
    expect(chooseAssistantProvider(own({ geminiApiKey: "g" }, "ANTHROPIC"))?.provider).toBe("GEMINI");
  });

  it("finds nothing with no key, and never borrows the server's for a business that may not use it", () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "server-key");
    expect(chooseAssistantProvider(own({}))).toBeNull();
    expect(chooseAssistantProvider({ ...own({}), platformAiKeysAllowed: true })).toEqual({ provider: "ANTHROPIC", apiKey: "server-key" });
  });

  it("a chat pinned to a provider carries on there or not at all", () => {
    expect(chooseAssistantProvider(own({ anthropicApiKey: "sk-ant" }), "OPENAI")).toBeNull();
    expect(chooseAssistantProvider(own({ anthropicApiKey: "sk-ant", openaiApiKey: "sk-oa" }), "OPENAI")).toEqual({ provider: "OPENAI", apiKey: "sk-oa" });
  });
});

describe("models", () => {
  it("Anthropic keeps Dispatch's own two models", () => {
    expect(ASSISTANT_MODELS.ANTHROPIC).toBe(DISPATCH_MODELS);
  });

  it("a stored chat's model says which provider it's on", () => {
    expect(providerOfModel(DISPATCH_MODELS.everyday)).toBe("ANTHROPIC");
    expect(providerOfModel(ASSISTANT_MODELS.OPENAI.everyday)).toBe("OPENAI");
    expect(providerOfModel(ASSISTANT_MODELS.GEMINI.deep)).toBe("GEMINI");
    expect(providerOfModel("o4-mini")).toBe("OPENAI");
    expect(providerOfModel(null)).toBeNull();
  });

  it("names the provider when a chat's key has gone", () => {
    expect(keyGoneFor("OPENAI")).toMatch(/started on OpenAI, and there's no OpenAI key now/);
  });
});
