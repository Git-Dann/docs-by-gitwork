/**
 * Embedding for the knowledge layer (§373): with whichever embedding-capable key the workspace
 * has, its chosen AI provider first (`embeddingProviderOrder`). OpenAI's text-embedding-3-small
 * and Gemini's gemini-embedding-001 (asked for 1536 numbers) both fill the same column, but their
 * vectors can't be compared, so every passage records the model that embedded it and a search
 * only compares a question with passages of the same model.
 *
 * Always the workspace's OWN key through `aiKeyFor`, never another business's. No key: no
 * embeddings, and search finds passages by their words.
 */

import OpenAI from "openai";
import { aiKeyFor, type WorkspaceAiKeys } from "@/server/ai-keys";
import { recordAiUsage, usageFromOpenAI } from "@/server/ai-usage";
import { assertAiBudget } from "@/server/ai-budget-gate";
import { EMBEDDERS, EMBEDDING_DIMENSIONS, embeddingProviderOrder, type EmbeddingProvider } from "@/lib/knowledge";

export interface Embedder {
  provider: EmbeddingProvider;
  model: string;
  key: string;
}

/** The workspace row fields the choice reads. */
export const EMBEDDER_SELECT = { aiProvider: true, openaiApiKey: true, geminiApiKey: true, platformAiKeysAllowed: true } as const;

export type EmbedderWorkspace = WorkspaceAiKeys & { aiProvider?: string | null };

/** The embedder this workspace uses, or null (words only). */
export function chooseEmbedder(ws: EmbedderWorkspace | null | undefined): Embedder | null {
  if (!ws) return null;
  for (const provider of embeddingProviderOrder(ws.aiProvider)) {
    const key = aiKeyFor(provider, ws, "workspace");
    if (key) return { provider, model: EMBEDDERS[provider].model, key };
  }
  return null;
}

/** "OpenAI (text-embedding-3-small)", for Dispatch's knowledge base page. */
export function embedderLabel(e: Pick<Embedder, "provider" | "model"> | null): string | null {
  return e ? `${EMBEDDERS[e.provider].label} (${e.model})` : null;
}

const GEMINI_API = "https://generativelanguage.googleapis.com/v1beta/models";
/** Gemini takes at most 100 texts a request. */
export const GEMINI_BATCH = 100;
/** About 2,000 tokens: both models' input limit, with room. */
const MAX_INPUT_CHARS = 8000;

/**
 * Embeds texts with the workspace's embedder: "document" for passages, "query" for a question
 * (Gemini embeds the two differently; OpenAI doesn't mind). Records the usage under the provider
 * that's billed. Throws when the provider refuses.
 */
export async function embedTexts(
  e: Embedder,
  texts: string[],
  purpose: "document" | "query",
  ctx: { workspaceId: string; operation: string },
): Promise<number[][]> {
  if (!texts.length) return [];
  // §376: no embedding while the AI budget's hard stop is in force (the callers already skip,
  // this is the backstop: a question then searches by words, the cron leaves passages pending).
  await assertAiBudget(ctx.workspaceId);
  const input = texts.map((t) => t.slice(0, MAX_INPUT_CHARS));
  const t0 = Date.now();
  if (e.provider === "OPENAI") {
    const res = await new OpenAI({ apiKey: e.key }).embeddings.create({ model: e.model, input, encoding_format: "float" });
    recordAiUsage({ module: "EMBEDDING", workspaceId: ctx.workspaceId, operation: ctx.operation, provider: "OPENAI", model: e.model, usage: usageFromOpenAI(res.usage), latencyMs: Date.now() - t0 });
    const out: number[][] = new Array(input.length);
    res.data.forEach((row, j) => {
      out[row.index ?? j] = row.embedding;
    });
    return out;
  }
  const taskType = purpose === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT";
  const out: number[][] = [];
  for (let i = 0; i < input.length; i += GEMINI_BATCH) {
    const batch = input.slice(i, i + GEMINI_BATCH);
    const res = await fetch(`${GEMINI_API}/${encodeURIComponent(e.model)}:batchEmbedContents`, {
      method: "POST",
      // The key goes in a header, never the URL, so it can't end up in a log line.
      headers: { "x-goog-api-key": e.key, "Content-Type": "application/json" },
      body: JSON.stringify({
        requests: batch.map((text) => ({
          model: `models/${e.model}`,
          content: { parts: [{ text }] },
          taskType,
          outputDimensionality: EMBEDDING_DIMENSIONS,
        })),
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`Gemini embeddings answered ${res.status}`);
    const body = (await res.json()) as { embeddings?: Array<{ values?: number[] }> };
    const vectors = (body.embeddings ?? []).map((v) => v.values ?? []);
    if (vectors.length !== batch.length) throw new Error("Gemini embeddings came back short.");
    out.push(...vectors);
  }
  // Gemini's embedding answer carries no token count: about four characters a token.
  const inputTokens = Math.ceil(input.reduce((n, t) => n + t.length, 0) / 4);
  recordAiUsage({
    module: "EMBEDDING",
    workspaceId: ctx.workspaceId,
    operation: ctx.operation,
    provider: "GEMINI",
    model: e.model,
    usage: { inputTokens, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 },
    latencyMs: Date.now() - t0,
  });
  return out;
}
