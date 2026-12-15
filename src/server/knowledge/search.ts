/**
 * Searching the knowledge layer (§364): by words (Postgres full-text, ranked by how many of the
 * question's words a passage holds, then ts_rank_cd) and,
 * when the workspace has embeddings, by meaning (pgvector cosine distance), merged with
 * reciprocal rank fusion. Every query is bounded by workspace and by the clients the caller
 * passes; the caller decides those from the asker's access, and documents are re-checked here.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { fuseRankings, tsQueryTerms, tsQueryText, vectorLiteral, type KnowledgeType } from "@/lib/knowledge";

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
  /** False for someone who can't see costs: passages that carry prices are left out. */
  allowPrices: boolean;
  /** The question's embedding, when the workspace has a key; null searches words only. */
  questionEmbedding?: number[] | null;
  limit?: number;
}

const COLS = Prisma.sql`"id", "sourceType", "sourceId", "clientId", "title", "sourceDate", "text", "meta"`;

function filters(q: KnowledgeQuery) {
  return Prisma.sql`"workspaceId" = ${q.workspaceId}
    AND "clientId" IN (${Prisma.join(q.clientIds)})
    ${q.types?.length ? Prisma.sql`AND "sourceType" IN (${Prisma.join(q.types)})` : Prisma.empty}
    ${q.allowPrices ? Prisma.empty : Prisma.sql`AND coalesce(("meta"->>'price')::boolean, false) = false`}`;
}

export async function searchKnowledge(q: KnowledgeQuery): Promise<Array<KnowledgeHit & { score: number }>> {
  if (!q.clientIds.length) return [];
  const limit = Math.min(Math.max(q.limit ?? 8, 1), 20);
  const tsq = tsQueryText(q.question);
  // How many of the question's words a passage holds comes first, then how densely
  // (ts_rank_cd): a passage with "loyalty" and "launch" beats one that says "loyalty" five times.
  const matched = Prisma.join(
    tsQueryTerms(q.question).map((t) => Prisma.sql`("tsv" @@ to_tsquery('english', ${t}))::int`),
    " + ",
  );

  const [byWords, byMeaning] = await Promise.all([
    tsq
      ? prisma.$queryRaw<KnowledgeHit[]>(Prisma.sql`
          SELECT ${COLS} FROM "KnowledgeChunk", to_tsquery('english', ${tsq}) query
          WHERE ${filters(q)} AND "tsv" @@ query
          ORDER BY (${matched}) DESC, ts_rank_cd("tsv", query, 32) DESC, "sourceDate" DESC, "id" ASC
          LIMIT ${CANDIDATES}`)
      : Promise.resolve([] as KnowledgeHit[]),
    q.questionEmbedding?.length
      ? prisma.$queryRaw<KnowledgeHit[]>(Prisma.sql`
          SELECT ${COLS} FROM "KnowledgeChunk"
          WHERE ${filters(q)} AND "embedding" IS NOT NULL
            AND ("embedding" <=> ${vectorLiteral(q.questionEmbedding)}::vector) <= ${MAX_DISTANCE}
          ORDER BY "embedding" <=> ${vectorLiteral(q.questionEmbedding)}::vector ASC, "id" ASC
          LIMIT ${CANDIDATES}`)
      : Promise.resolve([] as KnowledgeHit[]),
  ]);
  return fuseRankings([byWords, byMeaning], limit);
}

/** Does this workspace have any passages with embeddings? (No point embedding a question otherwise.) */
export async function hasEmbeddings(workspaceId: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ one: number }>>`
    SELECT 1 AS one FROM "KnowledgeChunk" WHERE "workspaceId" = ${workspaceId} AND "embedding" IS NOT NULL LIMIT 1`;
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
