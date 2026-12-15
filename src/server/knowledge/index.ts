/**
 * Keeps the knowledge layer (§364) in step with Foundry: run every ten minutes by the
 * `knowledge-index` cron, one workspace at a time.
 *
 *  1. For each kind of source, read what changed since the last run (a cursor per workspace and
 *     kind, kept as a system marker), a few pages at a time.
 *  2. A source whose title, text, client or facts are unchanged (same hash) is left alone.
 *     Otherwise its passages are replaced. Archived, empty or client-less sources lose them.
 *  3. Passages without an embedding are embedded with the workspace's own OpenAI key, newest
 *     first, a bounded number a run. No key, no embeddings: search falls back to words alone.
 *  4. Once a day, passages whose source was deleted outright are removed.
 *
 * The cursor re-reads rows at its own timestamp (the hash makes that free), so rows that share
 * one `updatedAt`, as a bulk update leaves them, are never skipped.
 */

import { randomUUID } from "node:crypto";
import OpenAI from "openai";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { KNOWLEDGE_TYPES, chunkText, sourceHash, vectorLiteral, type KnowledgeType } from "@/lib/knowledge";
import { LOADERS, PAGE_SIZE, existingIds, type KnowledgeSource } from "@/server/knowledge/sources";
import { markSystem, readSystemMarkers } from "@/server/system-markers";
import { recordAiUsage, usageFromOpenAI } from "@/server/ai-usage";
import { aiBudgetStop } from "@/server/ai-budget-gate";

export const EMBEDDING_MODEL = "text-embedding-3-small";
/** Pages of sources read per kind per run: enough to keep up, bounded so one run stays short. */
export const PAGES_PER_RUN = 3;
/** Documents carry their .docx bytes, so they're read in smaller pages. */
const PAGE_FOR: Partial<Record<KnowledgeType, number>> = { document: 20 };
/** Passages embedded per workspace per run, and per request. */
export const EMBED_PER_RUN = 400;
const EMBED_BATCH = 64;
/** At most this many rows sharing one updatedAt are read in one go. */
const TIE_CAP = 5000;
const SWEEP_EVERY_MS = 24 * 60 * 60_000;

const cursorName = (workspaceId: string, type: KnowledgeType) => `knowledge:${workspaceId}:${type}`;
const sweepName = (workspaceId: string) => `knowledge-sweep:${workspaceId}`;

export interface IndexReport {
  read: number;
  indexed: number;
  removed: number;
  embedded: number;
  swept: number;
  embedSkipped: string | null;
}

/** Index one workspace. `openAiKey` is the workspace's own key (aiKeyFor), or null. */
export async function indexWorkspace(workspaceId: string, openAiKey: string | null, now: Date = new Date()): Promise<IndexReport> {
  const report: IndexReport = { read: 0, indexed: 0, removed: 0, embedded: 0, swept: 0, embedSkipped: null };
  const markers = await readSystemMarkers([...KNOWLEDGE_TYPES.map((t) => cursorName(workspaceId, t)), sweepName(workspaceId)]);

  for (const type of KNOWLEDGE_TYPES) {
    let cursor = markers[cursorName(workspaceId, type)];
    const take = PAGE_FOR[type] ?? PAGE_SIZE;
    for (let page = 0; page < PAGES_PER_RUN; page++) {
      const since = cursor ? new Date(cursor.getTime() - 1) : null;
      let rows = await LOADERS[type](workspaceId, since, take);
      if (!rows.length) break;
      const last = rows[rows.length - 1].updatedAt;
      // A full page that never moves past the cursor's own instant: read that instant whole.
      if (rows.length === take && cursor && last.getTime() === cursor.getTime()) {
        rows = (await LOADERS[type](workspaceId, since, TIE_CAP)).filter((r) => r.updatedAt.getTime() === cursor!.getTime());
        cursor = new Date(cursor.getTime() + 1);
      } else {
        cursor = last;
      }
      report.read += rows.length;
      const r = await applySources(workspaceId, type, rows);
      report.indexed += r.indexed;
      report.removed += r.removed;
      await markSystem(cursorName(workspaceId, type), cursor);
      if (rows.length < take) break;
    }
  }

  if (openAiKey) report.embedded = await embedPending(workspaceId, openAiKey);
  else report.embedSkipped = "No OpenAI key, so passages are found by their words only.";

  const lastSweep = markers[sweepName(workspaceId)];
  if (!lastSweep || now.getTime() - lastSweep.getTime() >= SWEEP_EVERY_MS) {
    report.swept = await sweepDeleted(workspaceId);
    await markSystem(sweepName(workspaceId), now);
  }
  return report;
}

/** Splits a source into passages, each flagged when it carries prices. */
export function passagesOf(s: KnowledgeSource): Array<{ text: string; price: boolean }> {
  if (!s.text) return [];
  if (!s.parts?.length) return chunkText(s.text).map((text) => ({ text, price: false }));
  // Consecutive parts with the same flag are chunked together, so a priced section is hidden
  // whole and an unpriced one isn't hidden with it.
  const groups: Array<{ text: string; price: boolean }> = [];
  for (const p of s.parts) {
    const prev = groups[groups.length - 1];
    if (prev && prev.price === p.price) prev.text += `\n\n${p.text}`;
    else groups.push({ ...p });
  }
  return groups.flatMap((g) => chunkText(g.text).map((text) => ({ text, price: g.price })));
}

async function applySources(workspaceId: string, type: KnowledgeType, rows: KnowledgeSource[]): Promise<{ indexed: number; removed: number }> {
  const ids = rows.map((r) => r.sourceId);
  const existing = await prisma.$queryRaw<Array<{ sourceId: string; sourceHash: string }>>(Prisma.sql`
    SELECT DISTINCT "sourceId", "sourceHash" FROM "KnowledgeChunk"
    WHERE "workspaceId" = ${workspaceId} AND "sourceType" = ${type} AND "sourceId" IN (${Prisma.join(ids)})`);
  const hashOf = new Map(existing.map((e) => [e.sourceId, e.sourceHash]));
  let indexed = 0;
  let removed = 0;
  for (const s of rows) {
    const live = Boolean(s.clientId && s.text);
    const hash = live ? sourceHash(s.title, s.text!, { clientId: s.clientId, meta: s.meta ?? null, parts: s.parts?.map((p) => p.price) ?? null }) : null;
    const had = hashOf.get(s.sourceId);
    if (live && had === hash) continue;
    if (!live && !had) continue;
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`DELETE FROM "KnowledgeChunk" WHERE "workspaceId" = ${workspaceId} AND "sourceType" = ${type} AND "sourceId" = ${s.sourceId}`;
      if (!live) return;
      const passages = passagesOf(s);
      const values = passages.map((p, i) => {
        const meta = JSON.stringify({ ...(s.meta ?? {}), ...(p.price ? { price: true } : {}) });
        return Prisma.sql`(${randomUUID()}, ${workspaceId}, ${s.clientId}, ${type}, ${s.sourceId}, ${s.title}, ${s.sourceDate}, ${i}, ${p.text}, ${hash}, ${meta}::jsonb,
          setweight(to_tsvector('english', ${s.title}), 'A') || to_tsvector('english', ${p.text}))`;
      });
      for (let i = 0; i < values.length; i += 200) {
        await tx.$executeRaw`INSERT INTO "KnowledgeChunk"
          ("id", "workspaceId", "clientId", "sourceType", "sourceId", "title", "sourceDate", "position", "text", "sourceHash", "meta", "tsv")
          VALUES ${Prisma.join(values.slice(i, i + 200))}`;
      }
    });
    if (live) indexed += 1;
    else removed += 1;
  }
  return { indexed, removed };
}

/** Embeds passages that have none, newest first. Returns how many were embedded. */
async function embedPending(workspaceId: string, apiKey: string): Promise<number> {
  const pending = await prisma.$queryRaw<Array<{ id: string; title: string; text: string }>>(Prisma.sql`
    SELECT "id", "title", "text" FROM "KnowledgeChunk"
    WHERE "workspaceId" = ${workspaceId} AND "embedding" IS NULL
    ORDER BY "sourceDate" DESC, "id" ASC
    LIMIT ${EMBED_PER_RUN}`);
  if (!pending.length) return 0;
  const client = new OpenAI({ apiKey });
  let done = 0;
  for (let i = 0; i < pending.length; i += EMBED_BATCH) {
    const batch = pending.slice(i, i + EMBED_BATCH);
    const t0 = Date.now();
    const res = await client.embeddings.create({
      model: EMBEDDING_MODEL,
      input: batch.map((p) => `${p.title}\n\n${p.text}`.slice(0, 8000)),
      encoding_format: "float",
    });
    recordAiUsage({ module: "EMBEDDING", workspaceId, operation: "knowledge-embed", provider: "OPENAI", model: EMBEDDING_MODEL, usage: usageFromOpenAI(res.usage), latencyMs: Date.now() - t0 });
    for (const [j, row] of res.data.entries()) {
      const p = batch[row.index ?? j];
      if (!p) continue;
      await prisma.$executeRaw`UPDATE "KnowledgeChunk" SET "embedding" = ${vectorLiteral(row.embedding)}::vector WHERE "id" = ${p.id} AND "workspaceId" = ${workspaceId}`;
      done += 1;
    }
  }
  return done;
}

/** The embedding of a question, with the workspace's own key, or null when it can't be made. */
export async function embedQuestion(workspaceId: string, apiKey: string | null, question: string): Promise<number[] | null> {
  // §376: with the AI budget's hard stop in force, search by words only. (embedPending is
  // reached only from the knowledge-index cron, which passes no key while the stop is on.)
  if (!apiKey || (await aiBudgetStop(workspaceId))) return null;
  try {
    const t0 = Date.now();
    const res = await new OpenAI({ apiKey }).embeddings.create({ model: EMBEDDING_MODEL, input: question.slice(0, 2000), encoding_format: "float" });
    recordAiUsage({ module: "EMBEDDING", workspaceId, operation: "knowledge-query", provider: "OPENAI", model: EMBEDDING_MODEL, usage: usageFromOpenAI(res.usage), latencyMs: Date.now() - t0 });
    return res.data[0]?.embedding ?? null;
  } catch (err) {
    console.warn(`[knowledge] question not embedded, searching by words only: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

/** Removes passages whose source no longer exists at all. */
async function sweepDeleted(workspaceId: string): Promise<number> {
  let removed = 0;
  for (const type of KNOWLEDGE_TYPES) {
    const ids = (
      await prisma.$queryRaw<Array<{ sourceId: string }>>(Prisma.sql`
        SELECT DISTINCT "sourceId" FROM "KnowledgeChunk" WHERE "workspaceId" = ${workspaceId} AND "sourceType" = ${type}`)
    ).map((r) => r.sourceId);
    for (let i = 0; i < ids.length; i += 500) {
      const batch = ids.slice(i, i + 500);
      const alive = await existingIds(type, workspaceId, batch);
      const gone = batch.filter((id) => !alive.has(id));
      if (!gone.length) continue;
      removed += await prisma.$executeRaw`DELETE FROM "KnowledgeChunk" WHERE "workspaceId" = ${workspaceId} AND "sourceType" = ${type} AND "sourceId" IN (${Prisma.join(gone)})`;
    }
  }
  return removed;
}
