/**
 * Writing passages (§364, §373): one source's passages replaced in a transaction when its hash
 * changes, and removed when it stops being indexable. Shared by the readers of Foundry's own
 * records (index.ts), Slack (slack.ts) and Drive (drive.ts).
 */

import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { chunkText, sourceHash, type KnowledgeType } from "@/lib/knowledge";
import type { KnowledgeSource } from "@/server/knowledge/sources";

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

/** The hash a live source is stored under: title, text, client, facts and which parts are priced. */
export function liveHash(s: KnowledgeSource): string | null {
  if (!s.clientId || !s.text) return null;
  return sourceHash(s.title, s.text, { clientId: s.clientId, meta: s.meta ?? null, parts: s.parts?.map((p) => p.price) ?? null });
}

/** Replaces the passages of each source whose hash changed; removes those that aren't indexable. */
export async function applySources(workspaceId: string, type: KnowledgeType, rows: KnowledgeSource[]): Promise<{ indexed: number; removed: number }> {
  if (!rows.length) return { indexed: 0, removed: 0 };
  const ids = rows.map((r) => r.sourceId);
  const existing = await prisma.$queryRaw<Array<{ sourceId: string; sourceHash: string }>>(Prisma.sql`
    SELECT DISTINCT "sourceId", "sourceHash" FROM "KnowledgeChunk"
    WHERE "workspaceId" = ${workspaceId} AND "sourceType" = ${type} AND "sourceId" IN (${Prisma.join(ids)})`);
  const hashOf = new Map(existing.map((e) => [e.sourceId, e.sourceHash]));
  let indexed = 0;
  let removed = 0;
  for (const s of rows) {
    const hash = liveHash(s);
    const live = hash !== null;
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

/** Removes every passage of one kind in a workspace (its source was switched off). Returns how many sources. */
export async function removeType(workspaceId: string, type: KnowledgeType): Promise<number> {
  const [row] = await prisma.$queryRaw<Array<{ n: bigint }>>`
    SELECT count(DISTINCT "sourceId") AS n FROM "KnowledgeChunk" WHERE "workspaceId" = ${workspaceId} AND "sourceType" = ${type}`;
  const n = Number(row?.n ?? 0);
  if (n) await prisma.$executeRaw`DELETE FROM "KnowledgeChunk" WHERE "workspaceId" = ${workspaceId} AND "sourceType" = ${type}`;
  return n;
}

/** One fact from the meta of each indexed source of a kind, for one client: `sourceId → meta[key]`. */
export async function indexedFacts(workspaceId: string, type: KnowledgeType, clientId: string, key: string): Promise<Map<string, string | null>> {
  const rows = await prisma.$queryRaw<Array<{ sourceId: string; fact: string | null }>>`
    SELECT DISTINCT "sourceId", "meta"->>(${key}::text) AS fact FROM "KnowledgeChunk"
    WHERE "workspaceId" = ${workspaceId} AND "sourceType" = ${type} AND "clientId" = ${clientId}`;
  return new Map(rows.map((r) => [r.sourceId, r.fact]));
}

/** Which clients, and which value of `meta[key]`, a kind's passages are held under. */
export async function indexedOwners(workspaceId: string, type: KnowledgeType, key: string): Promise<Array<{ clientId: string; fact: string | null }>> {
  return prisma.$queryRaw<Array<{ clientId: string; fact: string | null }>>`
    SELECT DISTINCT "clientId", "meta"->>(${key}::text) AS fact FROM "KnowledgeChunk"
    WHERE "workspaceId" = ${workspaceId} AND "sourceType" = ${type}`;
}

/** Removes a kind's passages held under one client and fact value (a channel unlinked, a folder changed). */
export async function removeOwned(workspaceId: string, type: KnowledgeType, clientId: string, key: string, fact: string | null): Promise<number> {
  return fact === null
    ? prisma.$executeRaw`DELETE FROM "KnowledgeChunk" WHERE "workspaceId" = ${workspaceId} AND "sourceType" = ${type} AND "clientId" = ${clientId} AND "meta"->>(${key}::text) IS NULL`
    : prisma.$executeRaw`DELETE FROM "KnowledgeChunk" WHERE "workspaceId" = ${workspaceId} AND "sourceType" = ${type} AND "clientId" = ${clientId} AND "meta"->>(${key}::text) = ${fact}`;
}

/** Removes some sources of a kind by id. */
export async function removeSources(workspaceId: string, type: KnowledgeType, sourceIds: string[]): Promise<number> {
  let n = 0;
  for (let i = 0; i < sourceIds.length; i += 500) {
    const batch = sourceIds.slice(i, i + 500);
    await prisma.$executeRaw`DELETE FROM "KnowledgeChunk" WHERE "workspaceId" = ${workspaceId} AND "sourceType" = ${type} AND "sourceId" IN (${Prisma.join(batch)})`;
    n += batch.length;
  }
  return n;
}
