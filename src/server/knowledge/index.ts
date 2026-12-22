/**
 * Keeps the knowledge layer (§364) in step with Foundry: run every ten minutes by the
 * `knowledge-index` cron, one workspace at a time.
 *
 *  1. For each kind of source, read what changed since the last run (a cursor per workspace and
 *     kind, kept as a system marker), a few pages at a time.
 *  2. A source whose title, text, client or facts are unchanged (same hash) is left alone.
 *     Otherwise its passages are replaced. Archived, empty or client-less sources lose them.
 *  3. Slack (each client's internal channel) and Drive (a client folder the wiki already shows)
 *     are read by their own readers, slack.ts and drive.ts (§373), unless a Super Admin switched
 *     that source off in Dispatch → Knowledge base, in which case their passages are removed.
 *  4. Passages without an embedding from the workspace's embedder (OpenAI or Gemini, its own key,
 *     §373) are embedded, newest first, a bounded number a run. No key: words alone.
 *  5. Once a day, passages whose source was deleted outright are removed.
 *
 * The cursor re-reads rows at its own timestamp (the hash makes that free), so rows that share
 * one `updatedAt`, as a bulk update leaves them, are never skipped.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { LEGACY_EMBEDDING_MODEL, ROW_TYPES, vectorLiteral, type RowKnowledgeType } from "@/lib/knowledge";
import { disabledSources } from "@/lib/dispatch/sources";
import { LOADERS, PAGE_SIZE, existingIds } from "@/server/knowledge/sources";
import { applySources, removeType } from "@/server/knowledge/store";
import { indexSlack } from "@/server/knowledge/slack";
import { indexDrive } from "@/server/knowledge/drive";
import { embedTexts, type Embedder } from "@/server/knowledge/embed";
import { markSystem, readSystemMarkers } from "@/server/system-markers";
import { aiBudgetStop } from "@/server/ai-budget-gate";

export { passagesOf } from "@/server/knowledge/store";

/** Pages of sources read per kind per run: enough to keep up, bounded so one run stays short. */
export const PAGES_PER_RUN = 3;
/** Documents carry their .docx bytes, so they're read in smaller pages. */
const PAGE_FOR: Partial<Record<RowKnowledgeType, number>> = { document: 20 };
/** Passages embedded per workspace per run, and per request. */
export const EMBED_PER_RUN = 400;
const EMBED_BATCH = 64;
/** At most this many rows sharing one updatedAt are read in one go. */
const TIE_CAP = 5000;
const SWEEP_EVERY_MS = 24 * 60 * 60_000;

const cursorName = (workspaceId: string, type: RowKnowledgeType) => `knowledge:${workspaceId}:${type}`;
const sweepName = (workspaceId: string) => `knowledge-sweep:${workspaceId}`;

export interface IndexReport {
  read: number;
  indexed: number;
  removed: number;
  embedded: number;
  swept: number;
  embedSkipped: string | null;
  /** Why embedding failed this run (a bad or revoked key, the provider down), if it did. */
  embedError: string | null;
  /** Slack and Drive this run (§373): what was read, or why not. */
  slack: string;
  drive: string;
}

/**
 * Index one workspace. `embedder` is the workspace's own (chooseEmbedder), or null: no key, or
 * the Dispatch budget's hard stop is on.
 */
export async function indexWorkspace(workspaceId: string, embedder: Embedder | null, now: Date = new Date()): Promise<IndexReport> {
  const report: IndexReport = { read: 0, indexed: 0, removed: 0, embedded: 0, swept: 0, embedSkipped: null, embedError: null, slack: "", drive: "" };
  const markers = await readSystemMarkers([...ROW_TYPES.map((t) => cursorName(workspaceId, t)), sweepName(workspaceId)]);

  for (const type of ROW_TYPES) {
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

  // Slack and Drive (§373), each only while its Dispatch source is on. A failure in one is
  // reported and doesn't stop the rest of the run.
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { dispatchConfig: true } });
  const config = ws?.dispatchConfig && typeof ws.dispatchConfig === "object" ? (ws.dispatchConfig as Record<string, unknown>) : {};
  const off = new Set<string>(disabledSources(config.disabledSources));
  for (const kind of ["slack", "drive"] as const) {
    if (off.has(kind)) {
      const gone = await removeType(workspaceId, kind);
      report.removed += gone;
      report[kind] = gone ? `Switched off: ${gone} removed.` : "Switched off.";
      continue;
    }
    try {
      if (kind === "slack") {
        const r = await indexSlack(workspaceId, now);
        report.read += r.read;
        report.indexed += r.indexed;
        report.removed += r.removed;
        report.slack = `${r.channels} channel${r.channels === 1 ? "" : "s"}, ${r.calls} call${r.calls === 1 ? "" : "s"}${r.limited ? ", rate limited" : ""}`;
      } else {
        const r = await indexDrive(workspaceId, now);
        report.read += r.read;
        report.indexed += r.indexed;
        report.removed += r.removed;
        report.drive = `${r.folders} folder${r.folders === 1 ? "" : "s"}, ${r.read} file${r.read === 1 ? "" : "s"} read`;
      }
    } catch (err) {
      report[kind] = `Failed: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  if (embedder) {
    // Caught, so a bad embedding key can't stop the run here: the sweep below has to keep
    // running, or passages of deleted records stay searchable for as long as the key is broken.
    try {
      report.embedded = await embedPending(workspaceId, embedder);
    } catch (err) {
      report.embedError = err instanceof Error ? err.message : String(err);
    }
  } else report.embedSkipped = "No OpenAI or Gemini key, so passages are found by their words only.";

  const lastSweep = markers[sweepName(workspaceId)];
  if (!lastSweep || now.getTime() - lastSweep.getTime() >= SWEEP_EVERY_MS) {
    report.swept = await sweepDeleted(workspaceId);
    await markSystem(sweepName(workspaceId), now);
  }
  return report;
}

/**
 * Embeds passages that have no embedding from this embedder's model, newest first: new passages,
 * and (§373) passages embedded by another model before the workspace's embedder changed. Passages
 * embedded before §373 carry no model and were OpenAI's. Returns how many were embedded.
 */
async function embedPending(workspaceId: string, embedder: Embedder): Promise<number> {
  const pending = await prisma.$queryRaw<Array<{ id: string; title: string; text: string }>>(Prisma.sql`
    SELECT "id", "title", "text" FROM "KnowledgeChunk"
    WHERE "workspaceId" = ${workspaceId}
      AND ("embedding" IS NULL OR coalesce("embeddingModel", ${LEGACY_EMBEDDING_MODEL}) <> ${embedder.model})
    ORDER BY "sourceDate" DESC, "id" ASC
    LIMIT ${EMBED_PER_RUN}`);
  if (!pending.length) return 0;
  let done = 0;
  for (let i = 0; i < pending.length; i += EMBED_BATCH) {
    const batch = pending.slice(i, i + EMBED_BATCH);
    const vectors = await embedTexts(embedder, batch.map((p) => `${p.title}\n\n${p.text}`), "document", { workspaceId, operation: "knowledge-embed" });
    for (const [j, p] of batch.entries()) {
      const v = vectors[j];
      if (!v?.length) continue;
      await prisma.$executeRaw`UPDATE "KnowledgeChunk" SET "embedding" = ${vectorLiteral(v)}::vector, "embeddingModel" = ${embedder.model} WHERE "id" = ${p.id} AND "workspaceId" = ${workspaceId}`;
      done += 1;
    }
  }
  return done;
}

/** The embedding of a question with the workspace's embedder, or null when it can't be made. */
export async function embedQuestion(workspaceId: string, embedder: Embedder | null, question: string): Promise<number[] | null> {
  // §376: with the AI budget's hard stop in force, search by words only. (embedPending is
  // reached only from the knowledge-index cron, which passes no embedder while the stop is on.)
  if (!embedder || (await aiBudgetStop(workspaceId))) return null;
  try {
    const [v] = await embedTexts(embedder, [question.slice(0, 2000)], "query", { workspaceId, operation: "knowledge-query" });
    return v?.length ? v : null;
  } catch (err) {
    console.warn(`[knowledge] question not embedded, searching by words only: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

/** Removes passages whose Foundry record no longer exists at all. Slack and Drive tidy their own (§373). */
async function sweepDeleted(workspaceId: string): Promise<number> {
  let removed = 0;
  for (const type of ROW_TYPES) {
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
