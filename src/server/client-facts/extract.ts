/**
 * The fact extractor (§374): keeps each client's fact sheet and decisions log in step with its
 * meetings and request threads. Run by the `client-facts` cron, one workspace at a time.
 *
 *  1. For each kind of source, read what changed since the last run (a cursor per workspace and
 *     kind, kept as a system marker, the knowledge layer's pattern, §364).
 *  2. A source whose content is unchanged (same hash as last read, ClientFactSource) is left
 *     alone. A changed one gets ONE light-tier model call: the client's current facts (bounded)
 *     and the source in, strict JSON out (src/lib/client-facts.ts). That source's facts are then
 *     replaced, and the earlier facts it supersedes are marked so.
 *  3. A source that lost its client or its text loses its facts. A source deleted outright, or a
 *     client that's gone, is caught by a daily sweep.
 *
 * Bounded: at most CALLS_PER_TYPE model calls per kind of source per run; the cursor stops at the
 * last source read, so the rest are picked up next time. A provider error stops the workspace's
 * run where it is, so nothing is skipped; a reply that isn't the expected JSON skips only that
 * source (§430). Facts someone hid as wrong are kept, and the same line
 * from the same source isn't brought back.
 */

import { prisma } from "@/lib/prisma";
import {
  FACT_SOURCE_TYPES,
  MAX_CONTEXT_FACTS,
  buildExtractionPrompt,
  mayReplace,
  normaliseFactText,
  parseExtraction,
  type FactSourceType,
} from "@/lib/client-facts";
import { sourceHash } from "@/lib/knowledge";
import { completeText, parseJsonObject, resolveAiConfig, type WorkspaceAiFields } from "@/server/ai-provider";
import { budgetStopReason } from "@/server/dispatch/assistant/budget";
import { FACT_LOADERS, existingFactSourceIds, type FactSource } from "@/server/client-facts/sources";
import { markSystem, readSystemMarkers } from "@/server/system-markers";
import type { Prisma } from "@prisma/client";

/** Model calls per kind of source per workspace per run. A backlog drains over a few runs. */
export const CALLS_PER_TYPE = 10;
const PAGE = 50;
const PAGES_PER_RUN = 4;
/** At most this many rows sharing one change instant are read in one go. */
const TIE_CAP = 2000;
const SWEEP_EVERY_MS = 24 * 60 * 60_000;
/** Bump to have every source read again (a changed prompt). Each bump costs a full re-read. */
const EXTRACTOR_VERSION = 1;

const cursorName = (workspaceId: string, type: FactSourceType) => `client-facts:${workspaceId}:${type}`;
const sweepName = (workspaceId: string) => `client-facts-sweep:${workspaceId}`;

/** One completion: the system and user messages in, the model's text out. */
export type Complete = (prompt: { system: string; user: string }) => Promise<string>;

export interface FactsReport {
  read: number;
  /** Sources sent to the model. */
  extracted: number;
  /** Facts written. */
  facts: number;
  /** Sources whose facts were removed (no client or no text any more). */
  removed: number;
  /** Facts removed by the daily sweep (source or client deleted). */
  swept: number;
  /** Why the model wasn't asked at all this run, if it wasn't. */
  skipped: string | null;
  /** A provider error that stopped this workspace's run early. */
  error: string | null;
  /** Sources skipped because the model's reply for them wasn't the expected JSON (§430). */
  unreadable: number;
}

/** The model answered, but not with the expected JSON: that one source is skipped, not the run. */
export class FactsReplyError extends Error {}

const emptyReport = (): FactsReport => ({ read: 0, extracted: 0, facts: 0, removed: 0, swept: 0, skipped: null, error: null, unreadable: 0 });

/** The hash of what a source says: a re-read happens only when this changes. */
export function factSourceHash(s: FactSource): string {
  return sourceHash(s.title, s.text ?? "", { clientId: s.clientId, date: s.sourceDate.toISOString().slice(0, 10), v: EXTRACTOR_VERSION });
}

export const FACTS_AI_SELECT = {
  aiProvider: true,
  anthropicApiKey: true,
  anthropicModel: true,
  openaiApiKey: true,
  openaiModel: true,
  geminiApiKey: true,
  geminiModel: true,
  localLlmUrl: true,
  localLlmModel: true,
  platformAiKeysAllowed: true,
} as const;

/**
 * One workspace's run, as the cron calls it: skipped (but still swept) when the workspace has no
 * AI key or the Dispatch budget's hard stop is on (§357). The call is light tier and logged to
 * AiUsageLog as FACTS.
 */
export async function runWorkspaceFacts(ws: WorkspaceAiFields & { id: string }, now: Date = new Date()): Promise<FactsReport> {
  const stopped = await budgetStopReason(ws.id, now);
  const config = resolveAiConfig(ws);
  const skipped = stopped
    ? "The AI budget is used up and its hard stop is on."
    : !config.apiKey
      ? "No AI key, so facts can't be read from meetings and requests."
      : null;
  const complete: Complete | null = skipped
    ? null
    : ({ system, user }) =>
        completeText({
          config,
          system,
          user,
          maxTokens: 1500,
          tier: "light",
          usageContext: { module: "FACTS", workspaceId: ws.id, operation: "client-facts.extract" },
        });
  const report = await extractWorkspaceFacts(ws.id, complete, now);
  return { ...report, skipped };
}

/** Read what changed for one workspace. `complete` null: only the sweep runs. */
export async function extractWorkspaceFacts(workspaceId: string, complete: Complete | null, now: Date = new Date()): Promise<FactsReport> {
  const report = emptyReport();
  const markers = await readSystemMarkers([...FACT_SOURCE_TYPES.map((t) => cursorName(workspaceId, t)), sweepName(workspaceId)]);

  if (complete) {
    types: for (const type of FACT_SOURCE_TYPES) {
      let cursor = markers[cursorName(workspaceId, type)];
      let calls = 0;
      for (let page = 0; page < PAGES_PER_RUN; page++) {
        const since = cursor ? new Date(cursor.getTime() - 1) : null;
        let rows = await FACT_LOADERS[type](workspaceId, since, PAGE);
        if (!rows.length) break;
        // A full page that never moves past the cursor's own instant: read that instant whole.
        let wholeInstant = false;
        if (rows.length === PAGE && cursor && rows[rows.length - 1].updatedAt.getTime() === cursor.getTime()) {
          const at = cursor.getTime();
          rows = (await FACT_LOADERS[type](workspaceId, since, TIE_CAP)).filter((r) => r.updatedAt.getTime() === at);
          wholeInstant = true;
        }
        const read = await readState(workspaceId, type, rows.map((r) => r.sourceId));
        let stopped = false;
        for (const source of rows) {
          const state = read.get(source.sourceId);
          const live = Boolean(source.clientId && source.text);
          const hash = live ? factSourceHash(source) : null;
          if (live && state?.hash === hash) {
            report.read += 1;
            cursor = source.updatedAt;
            continue;
          }
          if (!live) {
            report.read += 1;
            if (state) {
              await removeSourceFacts(workspaceId, type, [source.sourceId]);
              report.removed += 1;
            }
            cursor = source.updatedAt;
            continue;
          }
          if (calls >= CALLS_PER_TYPE) {
            stopped = true;
            break;
          }
          calls += 1;
          try {
            report.facts += await extractSource(workspaceId, type, source, hash!, complete, now);
            report.extracted += 1;
            report.read += 1;
          } catch (err) {
            if (err instanceof FactsReplyError) {
              // One source whose reply never parses used to stall this kind of source for good,
              // re-spending a call on it every run, and stopped every kind after it (§430). Skip
              // it: its facts stay as they were, and it's read again only once it changes.
              console.warn(`[client-facts] ${workspaceId} ${type} ${source.sourceId}: ${err.message}`);
              report.unreadable += 1;
              report.read += 1;
              cursor = source.updatedAt;
              continue;
            }
            // Most likely the provider (a bad key, a rate limit): stop here, read it again next run.
            report.error = err instanceof Error ? err.message : String(err);
            if (cursor) await markSystem(cursorName(workspaceId, type), cursor);
            break types;
          }
          cursor = source.updatedAt;
        }
        if (wholeInstant && !stopped && cursor) cursor = new Date(cursor.getTime() + 1);
        if (cursor) await markSystem(cursorName(workspaceId, type), cursor);
        if (stopped || rows.length < PAGE) break;
      }
    }
  }

  const lastSweep = markers[sweepName(workspaceId)];
  if (!lastSweep || now.getTime() - lastSweep.getTime() >= SWEEP_EVERY_MS) {
    report.swept = await sweepFacts(workspaceId);
    await markSystem(sweepName(workspaceId), now);
  }
  return report;
}

/** What was last read of each source: its hash. */
async function readState(workspaceId: string, type: FactSourceType, ids: string[]): Promise<Map<string, { hash: string }>> {
  if (!ids.length) return new Map();
  const rows = await prisma.clientFactSource.findMany({
    where: { workspaceId, sourceType: type, sourceId: { in: ids } },
    select: { sourceId: true, sourceHash: true },
  });
  return new Map(rows.map((r) => [r.sourceId, { hash: r.sourceHash }]));
}

/**
 * One model call for one source, then its facts replaced in one transaction. Returns how many
 * facts were written. Throws when the provider does (the caller stops the run there).
 */
async function extractSource(workspaceId: string, type: FactSourceType, source: FactSource, hash: string, complete: Complete, now: Date): Promise<number> {
  const clientId = source.clientId!;
  const client = await prisma.workspaceClient.findFirst({ where: { id: clientId, workspaceId }, select: { name: true } });
  if (!client) {
    // A client in another workspace, or gone: never read across, and remember it as read.
    await saveState(prisma, workspaceId, clientId, type, source.sourceId, hash, 0);
    return 0;
  }

  // This source's own earlier facts are about to be replaced, so what they replaced counts as
  // current again while the model reads.
  const own = await prisma.clientFact.findMany({
    where: { workspaceId, sourceType: type, sourceId: source.sourceId },
    select: { id: true, text: true, hiddenAt: true },
  });
  const ownLive = own.filter((f) => !f.hiddenAt).map((f) => f.id);
  const current = await prisma.clientFact.findMany({
    where: {
      workspaceId,
      clientId,
      hiddenAt: null,
      NOT: { sourceType: type, sourceId: source.sourceId },
      OR: [{ supersededById: null }, ...(ownLive.length ? [{ supersededById: { in: ownLive } }] : [])],
    },
    select: { id: true, kind: true, text: true, sourceDate: true },
    orderBy: [{ sourceDate: "desc" }, { createdAt: "desc" }],
    take: MAX_CONTEXT_FACTS,
  });

  const prompt = buildExtractionPrompt({ clientName: client.name, source: { type, title: source.title, date: source.sourceDate, text: source.text! }, current });
  const raw = await complete(prompt);
  const shown = new Map(current.map((f) => [f.id, f]));
  const parsed = parseJsonObject<unknown>(raw);
  // Garbled or cut-off output parses to null (or to something with no items list). Treating that
  // as "no facts" would delete this source's live facts and remember it as read, so they'd never
  // come back. Throw instead: the caller skips this source, leaving its facts as they were (§430).
  // A real {"items": []} still clears.
  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { items?: unknown }).items)) {
    throw new FactsReplyError("The model's reply wasn't the expected JSON; this source's facts were left as they were.");
  }
  const extracted = parseExtraction(parsed, new Set(shown.keys()));
  // A line someone hid as wrong isn't brought back by reading the same source again.
  const hidden = new Set(own.filter((f) => f.hiddenAt).map((f) => normaliseFactText(f.text)));
  const keep = extracted.filter((f) => !hidden.has(normaliseFactText(f.text)));

  return prisma.$transaction(async (tx) => {
    if (ownLive.length) {
      await tx.clientFact.updateMany({ where: { workspaceId, supersededById: { in: ownLive } }, data: { supersededById: null, supersededAt: null } });
      await tx.clientFact.deleteMany({ where: { workspaceId, id: { in: ownLive } } });
    }
    for (const f of keep) {
      const created = await tx.clientFact.create({
        data: {
          workspaceId,
          clientId,
          kind: f.kind,
          text: f.text,
          price: f.price,
          sourceType: type,
          sourceId: source.sourceId,
          sourceTitle: source.title.slice(0, 300),
          sourceDate: source.sourceDate,
        },
        select: { id: true },
      });
      const replaced = f.supersedes.filter((id) => {
        const earlier = shown.get(id);
        // `shown` facts are all current (or current again, above), hence supersededById null.
        return earlier && mayReplace({ sourceDate: earlier.sourceDate, supersededById: null, hiddenAt: null }, source.sourceDate);
      });
      if (replaced.length) {
        await tx.clientFact.updateMany({
          where: { workspaceId, clientId, id: { in: replaced }, supersededById: null, hiddenAt: null },
          data: { supersededById: created.id, supersededAt: now },
        });
      }
    }
    await saveState(tx, workspaceId, clientId, type, source.sourceId, hash, keep.length);
    return keep.length;
  });
}

type Db = Pick<Prisma.TransactionClient, "clientFactSource">;

/** One state row per source, kept so in code (no @unique, CLAUDE.md §2). */
async function saveState(db: Db, workspaceId: string, clientId: string, type: FactSourceType, sourceId: string, hash: string, factCount: number) {
  await db.clientFactSource.deleteMany({ where: { workspaceId, sourceType: type, sourceId } });
  await db.clientFactSource.create({ data: { workspaceId, clientId, sourceType: type, sourceId, sourceHash: hash, factCount } });
}

/**
 * Removes every fact of these sources (hidden ones too: the source is gone) and their read
 * state, and makes current again what those facts had replaced.
 */
export async function removeSourceFacts(workspaceId: string, type: string, sourceIds: string[]): Promise<number> {
  if (!sourceIds.length) return 0;
  return prisma.$transaction(async (tx) => {
    const ids = (await tx.clientFact.findMany({ where: { workspaceId, sourceType: type, sourceId: { in: sourceIds } }, select: { id: true } })).map((f) => f.id);
    if (ids.length) {
      await tx.clientFact.updateMany({ where: { workspaceId, supersededById: { in: ids } }, data: { supersededById: null, supersededAt: null } });
      await tx.clientFact.deleteMany({ where: { workspaceId, id: { in: ids } } });
    }
    await tx.clientFactSource.deleteMany({ where: { workspaceId, sourceType: type, sourceId: { in: sourceIds } } });
    return ids.length;
  });
}

/** Daily: facts whose source or client no longer exists. */
async function sweepFacts(workspaceId: string): Promise<number> {
  let removed = 0;
  const clients = new Set((await prisma.workspaceClient.findMany({ where: { workspaceId }, select: { id: true } })).map((c) => c.id));
  const orphanedClients = (await prisma.clientFact.findMany({ where: { workspaceId }, select: { clientId: true }, distinct: ["clientId"] }))
    .map((r) => r.clientId)
    .filter((id) => !clients.has(id));
  if (orphanedClients.length) {
    removed += (await prisma.clientFact.deleteMany({ where: { workspaceId, clientId: { in: orphanedClients } } })).count;
    await prisma.clientFactSource.deleteMany({ where: { workspaceId, clientId: { in: orphanedClients } } });
  }
  for (const type of FACT_SOURCE_TYPES) {
    const [factRows, stateRows] = await Promise.all([
      prisma.clientFact.findMany({ where: { workspaceId, sourceType: type }, select: { sourceId: true }, distinct: ["sourceId"] }),
      prisma.clientFactSource.findMany({ where: { workspaceId, sourceType: type }, select: { sourceId: true }, distinct: ["sourceId"] }),
    ]);
    const ids = [...new Set([...factRows, ...stateRows].map((r) => r.sourceId))];
    for (let i = 0; i < ids.length; i += 500) {
      const batch = ids.slice(i, i + 500);
      const alive = await existingFactSourceIds(type, workspaceId, batch);
      removed += await removeSourceFacts(workspaceId, type, batch.filter((id) => !alive.has(id)));
    }
  }
  return removed;
}
