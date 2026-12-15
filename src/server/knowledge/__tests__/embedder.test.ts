import { afterEach, describe, expect, it, vi } from "vitest";
import { EMBEDDERS, KNOWLEDGE_TYPES, LEGACY_EMBEDDING_MODEL, embeddingProviderOrder, searchableTypes } from "@/lib/knowledge";
import { chooseEmbedder, embedderLabel } from "../embed";

/**
 * Embeddings for any business (§373): whichever embedding-capable key the workspace has, its
 * chosen provider first, never another business's key; and Slack/Drive left out of search when
 * their Dispatch source is off.
 */

const ws = (over: Record<string, unknown> = {}) => ({ aiProvider: "ANTHROPIC", openaiApiKey: null, geminiApiKey: null, anthropicApiKey: null, platformAiKeysAllowed: false, ...over });

afterEach(() => vi.unstubAllEnvs());

describe("choosing the embedder", () => {
  it("puts the chosen provider first when it embeds, then OpenAI, then Gemini", () => {
    expect(embeddingProviderOrder("GEMINI")).toEqual(["GEMINI", "OPENAI"]);
    expect(embeddingProviderOrder("OPENAI")).toEqual(["OPENAI", "GEMINI"]);
    expect(embeddingProviderOrder("ANTHROPIC")).toEqual(["OPENAI", "GEMINI"]);
    expect(embeddingProviderOrder("LOCAL")).toEqual(["OPENAI", "GEMINI"]);
    // Groq's key lives in the OpenAI field, so it's never sent to OpenAI.
    expect(embeddingProviderOrder("GROQ")).toEqual(["GEMINI"]);
  });

  it("a Claude-only business embeds with nothing: words only", () => {
    expect(chooseEmbedder(ws({ anthropicApiKey: "sk-ant" }))).toBeNull();
  });

  it("a Claude business that also holds a Gemini key embeds with Gemini", () => {
    expect(chooseEmbedder(ws({ geminiApiKey: "g-key" }))).toEqual({ provider: "GEMINI", model: "gemini-embedding-001", key: "g-key" });
  });

  it("a Gemini business uses Gemini even when it also holds an OpenAI key", () => {
    expect(chooseEmbedder(ws({ aiProvider: "GEMINI", geminiApiKey: "g-key", openaiApiKey: "sk-open" }))?.provider).toBe("GEMINI");
  });

  it("anyone else with an OpenAI key uses OpenAI first", () => {
    expect(chooseEmbedder(ws({ openaiApiKey: "sk-open", geminiApiKey: "g-key" }))).toEqual({ provider: "OPENAI", model: "text-embedding-3-small", key: "sk-open" });
  });

  it("never falls back to the server's keys for a business that may not use them", () => {
    vi.stubEnv("OPENAI_API_KEY", "sk-gitwork");
    vi.stubEnv("GEMINI_API_KEY", "g-gitwork");
    expect(chooseEmbedder(ws())).toBeNull();
    // Gitwork (platform keys allowed) keeps embedding with OpenAI as before.
    expect(chooseEmbedder(ws({ platformAiKeysAllowed: true }))).toEqual({ provider: "OPENAI", model: "text-embedding-3-small", key: "sk-gitwork" });
  });

  it("labels the embedder for the knowledge base page", () => {
    expect(embedderLabel({ provider: "GEMINI", model: "gemini-embedding-001" })).toBe("Gemini (gemini-embedding-001)");
    expect(embedderLabel(null)).toBeNull();
  });

  it("treats passages from before §373 as OpenAI's", () => {
    expect(LEGACY_EMBEDDING_MODEL).toBe(EMBEDDERS.OPENAI.model);
  });
});

describe("searchable kinds", () => {
  it("leaves out Slack and Drive while their source is switched off, and nothing else", () => {
    expect(searchableTypes([])).toEqual([...KNOWLEDGE_TYPES]);
    expect(searchableTypes(["slack"])).not.toContain("slack");
    expect(searchableTypes(["slack", "drive"])).toEqual(["meeting", "wiki", "page", "task", "document"]);
    expect(searchableTypes(["drive"], ["drive", "task"])).toEqual(["task"]);
  });
});
