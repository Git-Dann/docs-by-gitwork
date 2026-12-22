/**
 * Searching the knowledge layer (§364): by words (Postgres full-text, ranked by how many of the
 * question's words a passage holds, then ts_rank_cd) and,
 * when the workspace has embeddings, by meaning (pgvector cosine distance), merged with
 * reciprocal rank fusion. Every query is bounded by workspace and by the clients the caller
 * passes; the caller decides those from the asker's access, and documents are re-checked here.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { LEGACY_EMBEDDING_MODEL, fuseRankings, tsQueryTerms, tsQueryText, vectorLiteral, type KnowledgeType } from "@/lib/knowledge";

export interface KnowledgeHit {
  id: string;
  sourceType: KnowledgeType;
  sourceId: string;
  clientId: string;
  title: string;
  sourceDate: Date;
  text: string;
  meta: Record<string, unknown> | null;
}

/** How far apart (cosine distance) a passage may be and still count as "about" the question. */
export const MAX_DISTANCE = 0.6;
const CANDIDATES = 40;

export interface KnowledgeQuery {
  workspaceId: string;
  /** The clients the asker may see. Empty: nothing is searched. */
  clientIds: string[];
  question: string;
  types?: KnowledgeType[];
  /** Restrict candidates before ranking. An empty list matches nothing. */
  sourceIds?: string[];
  /** False for someone who can't see costs: passages that carry prices are left out. */
  allowPrices: boolean;
  /** The question's embedding, when the workspace has a key; null searches words only. */
  questionEmbedding?: number[] | null;
  /**
   * The model that embedded the question (§373). Only passages embedded by the same model are
   * compared with it: OpenAI's and Gemini's vectors share a column but not a meaning.
   */
  embeddingModel?: string | null;
  limit?: number;
}

const COLS = Prisma.sql`"id", "sourceType", "sourceId", "clientId", "title", "sourceDate", "text", "meta"`;

function filters(q: KnowledgeQuery) {
  return Prisma.sql`"workspaceId" = ${q.workspaceId}
    AND "clientId" IN (${Prisma.join(q.clientIds)})
    ${q.sourceIds?.length ? Prisma.sql`AND "sourceId" IN (${Prisma.join(q.sourceIds)})` : Prisma.empty}
    ${q.types?.length ? Prisma.sql`AND "sourceType" IN (${Prisma.join(q.types)})` : Prisma.empty}
    ${q.allowPrices ? Prisma.empty : Prisma.sql`AND coalesce(("meta"->>'price')::boolean, false) = false`}`;
}

/** Passages embedded by `model`. Those from before §373 carry no model and were OpenAI's. */
export function sameModel(model: string) {
  return Prisma.sql`coalesce("embeddingModel", ${LEGACY_EMBEDDING_MODEL}) = ${model}`;
}

export async function searchKnowledge(q: KnowledgeQuery): Promise<Array<KnowledgeHit & { score: number }>> {
  if (!q.clientIds.length || q.sourceIds?.length === 0) return [];
  const limit = Math.min(Math.max(q.limit ?? 8, 1), 20);
  const tsq = tsQueryText(q.question);
  const terms = tsQueryTerms(q.question);
  // How many of the question's words a passage holds comes first, then how densely
  // (ts_rank_cd): a passage with "loyalty" and "launch" beats one that says "loyalty" five times.
  // Built only when there are terms (§430): Prisma.join([]) throws, and a question of only stop
  // words or non-Latin script has none, which used to fail search_knowledge outright. With no
  // terms the meaning search runs alone (or nothing is found without embeddings).
  const matched = terms.length
    ? Prisma.join(
        terms.map((t) => Prisma.sql`("tsv" @@ to_tsquery('english', ${t}))::int`),
        " + ",
      )
    : null;

  const [byWords, byMeaning] = await Promise.all([
    tsq && matched
      ? prisma.$queryRaw<KnowledgeHit[]>(Prisma.sql`
          SELECT ${COLS} FROM "KnowledgeChunk", to_tsquery('english', ${tsq}) query
          WHERE ${filters(q)} AND "tsv" @@ query
          ORDER BY (${matched}) DESC, ts_rank_cd("tsv", query, 32) DESC, "sourceDate" DESC, "id" ASC
          LIMIT ${CANDIDATES}`)
      : Promise.resolve([] as KnowledgeHit[]),
    q.questionEmbedding?.length && q.embeddingModel
      ? prisma.$queryRaw<KnowledgeHit[]>(Prisma.sql`
          SELECT ${COLS} FROM "KnowledgeChunk"
          WHERE ${filters(q)} AND "embedding" IS NOT NULL
            AND ${sameModel(q.embeddingModel)}
            AND ("embedding" <=> ${vectorLiteral(q.questionEmbedding)}::vector) <= ${MAX_DISTANCE}
          ORDER BY "embedding" <=> ${vectorLiteral(q.questionEmbedding)}::vector ASC, "id" ASC
          LIMIT ${CANDIDATES}`)
      : Promise.resolve([] as KnowledgeHit[]),
  ]);
  return fuseRankings([byWords, byMeaning], limit);
}

/** Does this workspace have passages embedded by this model? (No point embedding a question otherwise.) */
export async function hasEmbeddings(workspaceId: string, model: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ one: number }>>(Prisma.sql`
    SELECT 1 AS one FROM "KnowledgeChunk" WHERE "workspaceId" = ${workspaceId} AND "embedding" IS NOT NULL AND ${sameModel(model)} LIMIT 1`);
  return rows.length > 0;
}

/** How much is indexed, for Settings and the tool's empty answer. */
export async function knowledgeStats(workspaceId: string): Promise<{ passages: number; sources: number; embedded: number }> {
  const [row] = await prisma.$queryRaw<Array<{ passages: bigint; sources: bigint; embedded: bigint }>>`
    SELECT count(*) AS passages,
           count(DISTINCT ("sourceType", "sourceId")) AS sources,
           count("embedding") AS embedded
    FROM "KnowledgeChunk" WHERE "workspaceId" = ${workspaceId}`;
  return { passages: Number(row?.passages ?? 0), sources: Number(row?.sources ?? 0), embedded: Number(row?.embedded ?? 0) };
}

/** Passages and sources per kind, for Dispatch → Knowledge base (§373). */
export async function knowledgeCounts(workspaceId: string): Promise<Record<string, { passages: number; sources: number }>> {
  const rows = await prisma.$queryRaw<Array<{ sourceType: string; passages: bigint; sources: bigint }>>`
    SELECT "sourceType", count(*) AS passages, count(DISTINCT "sourceId") AS sources
    FROM "KnowledgeChunk" WHERE "workspaceId" = ${workspaceId} GROUP BY "sourceType"`;
  return Object.fromEntries(rows.map((r) => [r.sourceType, { passages: Number(r.passages), sources: Number(r.sources) }]));
}
