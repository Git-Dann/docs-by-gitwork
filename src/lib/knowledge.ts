/**
 * The knowledge layer's pure rules (§364): how a source is split into passages, when it must be
 * indexed again, how a question becomes a search, and how the word and meaning searches are
 * merged. The server side is src/server/knowledge/.
 */

import { createHash } from "node:crypto";
import { searchWords } from "@/lib/dispatch/library";

export const KNOWLEDGE_TYPES = ["meeting", "wiki", "page", "task", "document", "slack", "drive"] as const;
export type KnowledgeType = (typeof KNOWLEDGE_TYPES)[number];

/**
 * The kinds read from Foundry's own tables, a page of `updatedAt` at a time (src/server/knowledge/
 * sources.ts). Slack and Drive (§373) live outside Foundry and have their own readers.
 */
export const ROW_TYPES = ["meeting", "wiki", "page", "task", "document"] as const satisfies readonly KnowledgeType[];
export type RowKnowledgeType = (typeof ROW_TYPES)[number];

export const KNOWLEDGE_LABEL: Record<KnowledgeType, string> = {
  meeting: "Meeting",
  wiki: "Wiki page",
  page: "Page",
  task: "Task",
  document: "Document",
  slack: "Slack",
  drive: "Drive file",
};

/**
 * The Dispatch source (Dispatch → Knowledge base) that each kind comes from, for the kinds a
 * Super Admin can switch off there (§373). Switched off, the kind isn't indexed, its passages are
 * removed by the next run, and search leaves it out straight away.
 */
export const KNOWLEDGE_SOURCE_OF: Partial<Record<KnowledgeType, "slack" | "drive">> = { slack: "slack", drive: "drive" };

/** The kinds a search may return while these Dispatch sources are switched off. */
export function searchableTypes(disabledSources: readonly string[] | undefined, asked?: readonly KnowledgeType[]): KnowledgeType[] {
  const off = new Set(disabledSources ?? []);
  const base = asked?.length ? asked : KNOWLEDGE_TYPES;
  return base.filter((t) => {
    const source = KNOWLEDGE_SOURCE_OF[t];
    return !source || !off.has(source);
  });
}

/** About 250 words: long enough to hold a point, short enough that a hit is specific. */
export const CHUNK_CHARS = 1400;
/** Carried into the next passage, so a sentence split across two is still found. */
export const CHUNK_OVERLAP = 200;
/** A source longer than this is cut: the rest is rarely what's asked about, and it costs to embed. */
export const MAX_SOURCE_CHARS = 120_000;

/**
 * Splits text into passages of about CHUNK_CHARS, breaking at a paragraph, then a sentence, then
 * a space, with CHUNK_OVERLAP carried over. Whitespace is tidied; empty text gives no passages.
 */
export function chunkText(raw: string, size = CHUNK_CHARS, overlap = CHUNK_OVERLAP): string[] {
  const text = raw
    .slice(0, MAX_SOURCE_CHARS)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!text) return [];
  if (text.length <= size) return [text];
  const out: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + size);
    if (end < text.length) {
      const window = text.slice(start, end);
      const floor = Math.floor(size * 0.5);
      const para = window.lastIndexOf("\n\n");
      const sentence = Math.max(window.lastIndexOf(". "), window.lastIndexOf("? "), window.lastIndexOf("! "), window.lastIndexOf("\n"));
      const space = window.lastIndexOf(" ");
      const cut = para > floor ? para : sentence > floor ? sentence + 1 : space > floor ? space : size;
      end = start + cut;
    }
    const piece = text.slice(start, end).trim();
    if (piece) out.push(piece);
    if (end >= text.length) break;
    start = Math.max(end - overlap, start + 1);
    // Start the overlap on a word, not mid-word.
    const nextSpace = text.indexOf(" ", start);
    if (nextSpace > -1 && nextSpace < end) start = nextSpace + 1;
  }
  return out;
}

/** What decides whether a source must be indexed again: its title, its text and its facts. */
export function sourceHash(title: string, text: string, meta?: unknown): string {
  return createHash("sha1")
    .update(title)
    .update("\u0000")
    .update(text)
    .update("\u0000")
    .update(JSON.stringify(meta ?? null))
    .digest("hex");
}

/**
 * A question as a Postgres tsquery: each content word, as a prefix, ORed, so a passage holding
 * any of them matches and ts_rank_cd puts the ones holding most first. Only letters and digits
 * reach the query, so nothing typed can break its syntax. Null when no word is left.
 */
export function tsQueryText(question: string): string | null {
  const terms = tsQueryTerms(question);
  return terms.length ? terms.join(" | ") : null;
}

/** Each content word of a question as its own prefix tsquery (`launch:*`), for counting matches. */
export function tsQueryTerms(question: string): string[] {
  const words = searchWords(question)
    .map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, ""))
    .filter((w) => w.length >= 2);
  return [...new Set(words)].slice(0, 12).map((w) => `${w}:*`);
}

export interface RankedHit {
  id: string;
  sourceType: string;
  sourceId: string;
}

/** Reciprocal rank fusion's constant: dampens the gap between first and fifth. */
export const RRF_K = 60;

/**
 * Merges the word search and the meaning search into one ranking (reciprocal rank fusion): a
 * passage both searches rank high comes first; one only a single search finds still counts. At
 * most `perSource` passages of one source, so one long transcript can't fill every slot.
 */
export function fuseRankings<T extends RankedHit>(lists: T[][], limit: number, perSource = 2): Array<T & { score: number }> {
  const score = new Map<string, number>();
  const item = new Map<string, T>();
  for (const list of lists) {
    list.forEach((hit, rank) => {
      score.set(hit.id, (score.get(hit.id) ?? 0) + 1 / (RRF_K + rank + 1));
      if (!item.has(hit.id)) item.set(hit.id, hit);
    });
  }
  const ordered = [...score.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const perKey = new Map<string, number>();
  const out: Array<T & { score: number }> = [];
  for (const [id, s] of ordered) {
    const hit = item.get(id)!;
    const key = `${hit.sourceType}:${hit.sourceId}`;
    const n = perKey.get(key) ?? 0;
    if (n >= perSource) continue;
    perKey.set(key, n + 1);
    out.push({ ...hit, score: s });
    if (out.length >= limit) break;
  }
  return out;
}

/** A vector as pgvector's text form: `[0.1,0.2,…]`. Non-finite values are refused. */
export function vectorLiteral(v: number[]): string {
  if (!v.length || v.some((x) => !Number.isFinite(x))) throw new Error("Not a vector.");
  return `[${v.join(",")}]`;
}

/* ── Embeddings: whichever provider the workspace has a key for (§373) ── */

/** The providers that embed, each with the one model the index uses. Both give 1536 numbers. */
export const EMBEDDERS = {
  OPENAI: { model: "text-embedding-3-small", label: "OpenAI" },
  GEMINI: { model: "gemini-embedding-001", label: "Gemini" },
} as const;
export type EmbeddingProvider = keyof typeof EMBEDDERS;
export const EMBEDDING_DIMENSIONS = 1536;
/** Passages embedded before §373 carry no model: they were all OpenAI's. */
export const LEGACY_EMBEDDING_MODEL = EMBEDDERS.OPENAI.model;

/**
 * The order to look for an embedding key in: the workspace's chosen AI provider first when it
 * embeds, then OpenAI, then Gemini. Anthropic, Groq and a local model have no embeddings, so a
 * workspace on one of them embeds only if it also holds an OpenAI or Gemini key. Groq is left out
 * of OpenAI's turn too: it reuses the OpenAI key field, so that key is Groq's, not OpenAI's.
 */
export function embeddingProviderOrder(aiProvider: string | null | undefined): EmbeddingProvider[] {
  const chosen = (aiProvider ?? "").toUpperCase();
  const order: EmbeddingProvider[] = chosen === "GEMINI" ? ["GEMINI", "OPENAI"] : ["OPENAI", "GEMINI"];
  return chosen === "GROQ" ? order.filter((p) => p !== "OPENAI") : order;
}
