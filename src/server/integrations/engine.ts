/**
 * The one sync engine behind every integration (CLAUDE.md §193, §443). An adapter hands it plain
 * items; for each one it decides:
 *
 *   - linked already        → the three-way compare (src/lib/integrations/three-way.ts): a field
 *                             only the tool changed is taken, one only Foundry changed is kept,
 *                             and where both did, the client's tool wins and a comment says what
 *                             Foundry had.
 *   - same title as a card  → linked to it. The card is left exactly as it is.
 *   - nearly the same       → a person decides (IntegrationReview).
 *   - collected by the AI   → a person decides, always.
 *   - anything else         → a new card.
 *
 * ⚠️ Per §125.1, a loop over a whole project yields between items and has a time budget. A run
 * that hits it says so, and the next one carries on.
 *
 * Never deletes or archives a card, and never makes one from an item archived in the tool. A card
 * deleted in Foundry whose item still exists is made again: the client's tool is the source.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { BoardMatcher, type BoardMatch } from "@/lib/integrations/board-match";
import type { ExternalItem } from "@/lib/integrations/item";
import { mergeFields, type FieldMap } from "@/lib/integrations/three-way";
import { taskFields } from "@/lib/integrations/jira-map";
import { providerInfo, type IntegrationProviderId } from "@/lib/integrations/providers";
import { ADAPTERS } from "@/server/integrations/adapters";
import { markNeedsReconnect, openSecrets } from "@/server/integrations/credentials";
import type { IntegrationSyncStats } from "@/types/integrations";

/** Wall-clock budget for one run, comfortably under the cron route's maxDuration. */
export const SYNC_BUDGET_MS = 4 * 60_000;
/** How long a run holds the connection; a crashed run's claim lapses after this. */
const LOCK_MS = 10 * 60_000;
/** Overlap with the previous run, so an item edited during it is never missed. */
const OVERLAP_MS = 10 * 60_000;
/** A board bigger than this is matched on its most recently touched cards. */
const MATCH_CARDS_MAX = 5_000;

const TASK_FIELDS = { id: true, title: true, description: true, status: true, priority: true, dueDate: true, parentId: true, startedAt: true, completedAt: true, metadata: true } as const satisfies Prisma.TaskSelect;

export type SyncOutcome = { status: "synced"; stats: IntegrationSyncStats } | { status: "busy" } | { status: "skipped"; reason: string };

/** Every count, where a stored run from before §443 may lack some. */
type RunStats = Required<IntegrationSyncStats>;

export function emptyStats(): RunStats {
  return { issues: 0, created: 0, matched: 0, updated: 0, toReview: 0, overwritten: 0, waitingToPush: 0, partial: false, failed: 0, failures: [], notes: [] };
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((r) => setImmediate(r));
}

function toDate(day: unknown): Date | null {
  return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T00:00:00.000Z`) : null;
}

/** The task columns to write for the fields being taken from the tool. */
function taskData(fields: FieldMap, take: readonly string[], current: { status: string; startedAt: Date | null; completedAt: Date | null }) {
  const data: Prisma.TaskUpdateManyMutationInput = {};
  for (const f of take) {
    const v = fields[f];
    if (f === "title" && typeof v === "string") data.title = v;
    else if (f === "description") data.description = typeof v === "string" ? v : null;
    else if (f === "status" && typeof v === "string") {
      data.status = v as Prisma.TaskUpdateManyMutationInput["status"];
      if (v === "DONE" && !current.completedAt) data.completedAt = new Date();
      if (v !== "DONE" && current.completedAt) data.completedAt = null;
      if ((v === "DOING" || v === "IN_REVIEW") && !current.startedAt) data.startedAt = new Date();
    } else if (f === "priority" && typeof v === "string") data.priority = v as Prisma.TaskUpdateManyMutationInput["priority"];
    else if (f === "dueDate") data.dueDate = toDate(v);
  }
  return data;
}

function describeValue(v: unknown): string {
  if (v === null || v === undefined || v === "") return "(empty)";
  const s = String(v);
  return s.length > 200 ? `${s.slice(0, 200)}…` : s;
}

const object = (v: unknown): Prisma.JsonObject | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Prisma.JsonObject) : null);

/** Where the tool's own facts sit on a card: `metadata.jira`, `metadata.linear`, … */
const metaKey = (provider: IntegrationProviderId) => provider.toLowerCase();

/** What an item's card remembers about where it came from. */
export function itemMeta(item: Pick<ExternalItem, "meta" | "url">): Record<string, string | null> {
  return { ...item.meta, url: item.url };
}

export interface BoardTarget {
  connectionId: string;
  provider: IntegrationProviderId;
  workspaceId: string;
  clientId: string;
  actorId: string | null;
}

type Tx = Prisma.TransactionClient;

/** A new card for an item, and its link, in the caller's transaction. */
export async function createLinkedTask(
  tx: Tx,
  target: BoardTarget,
  item: { id: string; key: string | null; fields: FieldMap; meta: Prisma.JsonObject; updatedAt: Date | null },
  orderKey: number,
  existingLinkId: string | null = null,
): Promise<string> {
  const { fields } = item;
  const status = String(fields.status);
  const task = await tx.task.create({
    data: {
      workspaceId: target.workspaceId,
      clientId: target.clientId,
      createdById: target.actorId,
      title: String(fields.title),
      description: typeof fields.description === "string" ? fields.description : null,
      status: status as never,
      priority: String(fields.priority) as never,
      dueDate: toDate(fields.dueDate),
      orderKey,
      externalRef: `${metaKey(target.provider)}:${item.key ?? item.id}`.slice(0, 300),
      startedAt: status === "DOING" || status === "IN_REVIEW" ? new Date() : null,
      completedAt: status === "DONE" ? new Date() : null,
      metadata: { [metaKey(target.provider)]: item.meta },
    },
    select: { id: true },
  });
  const link = { localId: task.id, externalKey: item.key, base: fields as Prisma.InputJsonObject, externalUpdatedAt: item.updatedAt };
  if (existingLinkId) await tx.integrationLink.update({ where: { id: existingLinkId }, data: link });
  else await tx.integrationLink.create({ data: { connectionId: target.connectionId, entityType: "TASK", externalId: item.id, ...link } });
  return task.id;
}

/**
 * Link an item to a card that was already there. The card isn't touched: the values the tool has
 * now become the base, so where the two differ Foundry's stays, and only what the tool changes
 * from here on comes across.
 */
export async function linkExistingTask(tx: Tx, connectionId: string, taskId: string, item: { id: string; key: string | null; fields: FieldMap; updatedAt: Date | null }): Promise<void> {
  // Two people, or a person and a sync, can reach for the same card at once: one at a time.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`integration-card:${taskId}`}))`;
  if (await tx.integrationLink.findFirst({ where: { entityType: "TASK", localId: taskId }, select: { id: true } })) {
    throw new Error("That card is already linked to something else.");
  }
  await tx.integrationLink.create({
    data: { connectionId, entityType: "TASK", externalId: item.id, localId: taskId, externalKey: item.key, base: item.fields as Prisma.InputJsonObject, externalUpdatedAt: item.updatedAt },
  });
}

/** The next place at the foot of a status lane. */
export async function nextOrderKey(workspaceId: string, clientId: string, status: string): Promise<number> {
  const agg = await prisma.task.aggregate({ where: { workspaceId, clientId, status: status as never }, _max: { orderKey: true } });
  return (agg._max.orderKey ?? 0) + 1;
}

/** Cards an item may be matched to: live, top-level, and not already tied to any tool. */
export async function matchableCards(workspaceId: string, clientId: string): Promise<{ id: string; title: string }[]> {
  const [cards, links] = await Promise.all([
    prisma.task.findMany({
      where: { workspaceId, clientId, archivedAt: null, parentId: null },
      select: { id: true, title: true },
      orderBy: { updatedAt: "desc" },
      take: MATCH_CARDS_MAX,
    }),
    prisma.integrationLink.findMany({ where: { entityType: "TASK", connection: { workspaceId, clientId } }, select: { localId: true } }),
  ]);
  const linked = new Set(links.map((l) => l.localId));
  return cards.filter((c) => !linked.has(c.id));
}

interface SyncContext extends BoardTarget {
  label: string;
  collects: boolean;
  matcher: BoardMatcher | null;
  nextOrder: Map<string, number>;
  stats: RunStats;
}

async function orderKeyFor(ctx: SyncContext, status: string): Promise<number> {
  const n = ctx.nextOrder.get(status) ?? (await nextOrderKey(ctx.workspaceId, ctx.clientId, status));
  ctx.nextOrder.set(status, n + 1);
  return n;
}

async function create(ctx: SyncContext, item: ExternalItem, existingLinkId: string | null): Promise<void> {
  const orderKey = await orderKeyFor(ctx, String(item.fields.status));
  await prisma.$transaction((tx) => createLinkedTask(tx, ctx, { ...item, meta: itemMeta(item) }, orderKey, existingLinkId));
  ctx.stats.created++;
}

/** An item seen for the first time: match it, ask about it, or make a card. */
async function placeNew(ctx: SyncContext, item: ExternalItem): Promise<void> {
  if (item.archived) return;
  const asked = await prisma.integrationReview.findFirst({
    where: { connectionId: ctx.connectionId, externalId: item.id },
    select: { id: true, status: true },
    orderBy: { createdAt: "desc" },
  });
  if (asked?.status === "SKIPPED") return;

  let match: BoardMatch = { kind: "none" };
  // A sub-task's title ("QA", "Backend") says little without its parent, so it isn't matched.
  if (!item.parentId) {
    ctx.matcher ??= new BoardMatcher(await matchableCards(ctx.workspaceId, ctx.clientId));
    match = ctx.matcher.find(String(item.fields.title));
  }
  if (match.kind === "link" && !ctx.collects) {
    const { taskId } = match;
    await prisma.$transaction(async (tx) => {
      await linkExistingTask(tx, ctx.connectionId, taskId, item);
      if (asked?.status === "PENDING") await tx.integrationReview.deleteMany({ where: { id: asked.id, status: "PENDING" } });
    });
    ctx.matcher?.take(taskId);
    ctx.stats.matched++;
    return;
  }
  if (match.kind === "none" && !ctx.collects && asked?.status !== "PENDING") {
    await create(ctx, item, null);
    return;
  }

  const candidates =
    match.kind === "review"
      ? match.candidates
      : match.kind === "link"
        ? [{ taskId: match.taskId, title: String(item.fields.title), score: 1, why: "same title" }]
        : [];
  const data = {
    externalKey: item.key,
    url: item.url,
    title: String(item.fields.title),
    fields: item.fields as Prisma.InputJsonObject,
    meta: itemMeta(item) as Prisma.InputJsonObject,
    reason: match.kind === "review" ? match.reason : match.kind === "link" ? "A card already has this title" : "Not on the board yet",
    candidates: candidates as unknown as Prisma.InputJsonArray,
  };
  if (asked?.status === "PENDING") {
    // Still waiting: keep what it says up to date. Decided meanwhile → nothing to change.
    await prisma.integrationReview.updateMany({ where: { id: asked.id, status: "PENDING" }, data });
  } else {
    await prisma.integrationReview.create({ data: { connectionId: ctx.connectionId, externalId: item.id, ...data } });
    ctx.stats.toReview++;
  }
}

async function syncItem(ctx: SyncContext, item: ExternalItem): Promise<void> {
  const link = await prisma.integrationLink.findFirst({
    where: { connectionId: ctx.connectionId, entityType: "TASK", externalId: item.id },
    select: { id: true, localId: true, base: true },
  });
  if (!link) return placeNew(ctx, item);
  // What the AI collected is a starting point, not a tool to stay in step with: once it's a card,
  // it's the team's.
  if (ctx.collects) return;
  const task = await prisma.task.findFirst({ where: { id: link.localId, workspaceId: ctx.workspaceId, clientId: ctx.clientId }, select: TASK_FIELDS });
  if (!task) {
    if (!item.archived) await create(ctx, item, link.id);
    return;
  }

  const external = item.fields;
  const merged = mergeFields({ base: object(link.base) as FieldMap | null, local: taskFields(task), external });
  const take = merged.decisions.filter((d) => d.action === "take-external");
  const lost = take.filter((d) => d.overwrittenLocal !== undefined);
  ctx.stats.waitingToPush += merged.decisions.filter((d) => d.action === "push-local").length;

  const prevMeta = object(task.metadata) ?? {};
  const meta = itemMeta(item);
  const key = metaKey(ctx.provider);
  const metaChanged = JSON.stringify(prevMeta[key] ?? null) !== JSON.stringify(meta);

  await prisma.$transaction(async (tx) => {
    if (take.length || metaChanged) {
      await tx.task.updateMany({
        where: { id: task.id, workspaceId: ctx.workspaceId, clientId: ctx.clientId },
        data: {
          ...taskData(external, take.map((d) => d.field), task),
          ...(metaChanged ? { metadata: { ...prevMeta, [key]: meta } as Prisma.InputJsonObject } : {}),
        },
      });
    }
    if (lost.length) {
      await tx.taskComment.create({
        data: {
          taskId: task.id,
          authorId: null,
          body: [
            `${ctx.label} (${item.key}) and Foundry both changed this, so ${ctx.label}'s version was kept:`,
            ...lost.map((d) => `- ${d.field}: Foundry had ${describeValue(d.overwrittenLocal)}, now ${describeValue(external[d.field])}`),
          ].join("\n"),
        },
      });
    }
    await tx.integrationLink.update({ where: { id: link.id }, data: { base: merged.nextBase as Prisma.InputJsonObject, externalKey: item.key, externalUpdatedAt: item.updatedAt } });
  });
  if (take.length) ctx.stats.updated++;
  ctx.stats.overwritten += lost.length;
}

/** Sub-tasks hang under their parent's card, once both exist. Only fills an empty parent. */
async function linkSubtasks(ctx: SyncContext, pairs: readonly { child: string; parent: string }[]): Promise<void> {
  const linkFor = (externalId: string) =>
    prisma.integrationLink.findFirst({ where: { connectionId: ctx.connectionId, entityType: "TASK", externalId }, select: { localId: true } });
  for (const pair of pairs) {
    const [child, parent] = await Promise.all([linkFor(pair.child), linkFor(pair.parent)]);
    if (!child || !parent || child.localId === parent.localId) continue;
    const parentTask = await prisma.task.findFirst({ where: { id: parent.localId, workspaceId: ctx.workspaceId, clientId: ctx.clientId }, select: { id: true, parentId: true } });
    if (!parentTask) continue;
    // One level deep, like the rest of the board: under the parent's parent if the parent is itself a subtask.
    const target = parentTask.parentId ?? parentTask.id;
    if (target === child.localId) continue;
    await prisma.task.updateMany({ where: { id: child.localId, workspaceId: ctx.workspaceId, clientId: ctx.clientId, parentId: null }, data: { parentId: target } });
    await yieldToEventLoop();
  }
}

export async function runConnectionSync(connectionId: string, opts: { full?: boolean; now?: () => number } = {}): Promise<SyncOutcome> {
  const now = opts.now ?? Date.now;
  const startedAt = new Date(now());
  const claimed = await prisma.integrationConnection.updateMany({
    where: { id: connectionId, status: "CONNECTED", OR: [{ syncLockedUntil: null }, { syncLockedUntil: { lt: startedAt } }] },
    data: { syncLockedUntil: new Date(startedAt.getTime() + LOCK_MS) },
  });
  if (claimed.count === 0) {
    const c = await prisma.integrationConnection.findUnique({ where: { id: connectionId }, select: { status: true } });
    return c?.status === "CONNECTED" ? { status: "busy" } : { status: "skipped", reason: c ? "it isn't connected" : "it isn't there any more" };
  }

  const conn = await prisma.integrationConnection.findUniqueOrThrow({ where: { id: connectionId } });
  const adapter = ADAPTERS[conn.provider];
  const { label } = providerInfo(conn.provider);
  const stats = emptyStats();
  try {
    if (!conn.scopeKey) return { status: "skipped", reason: `no ${providerInfo(conn.provider).scope} has been chosen` };
    const ctx: SyncContext = {
      connectionId,
      provider: conn.provider,
      label,
      collects: conn.provider === "AI",
      workspaceId: conn.workspaceId,
      clientId: conn.clientId,
      actorId: conn.createdById,
      matcher: null,
      nextOrder: new Map(),
      stats,
    };
    const items = adapter.items({
      connectionId,
      workspaceId: conn.workspaceId,
      secrets: openSecrets(conn.credentials) ?? {},
      sites: conn.siteId && conn.siteUrl ? [{ id: conn.siteId, url: conn.siteUrl, name: conn.siteName ?? conn.siteUrl }] : [],
      siteId: conn.siteId,
      scopeKey: conn.scopeKey,
      config: conn.config,
      since: conn.lastSyncedAt && !opts.full ? new Date(conn.lastSyncedAt.getTime() - OVERLAP_MS) : null,
      startedAt,
      note: (m) => void (stats.notes.length < 5 && stats.notes.push(m)),
    });

    const parents: { child: string; parent: string }[] = [];
    let reached = null as Date | null;
    // §430: the earliest change that failed. The next run must start no later than this, or the
    // failed item falls behind the cursor and is never tried again. `true` when a failed item had
    // no date: then the cursor doesn't move at all.
    let failedFrom = null as Date | true | null;
    for await (const item of items) {
      if (now() - startedAt.getTime() > SYNC_BUDGET_MS) {
        stats.partial = true;
        break;
      }
      stats.issues++;
      try {
        await syncItem(ctx, item);
        if (item.parentId) parents.push({ child: item.id, parent: item.parentId });
        if (item.updatedAt) reached = item.updatedAt;
      } catch (err) {
        if (failedFrom !== true) failedFrom = !item.updatedAt ? true : !failedFrom || item.updatedAt < failedFrom ? item.updatedAt : failedFrom;
        stats.failed++;
        if (stats.failures.length < 5) stats.failures.push(`${item.key}: ${(err as Error).message.slice(0, 200)}`);
      }
      await yieldToEventLoop();
    }
    await linkSubtasks(ctx, parents);

    // A finished run resumes from when it started. One cut short resumes from the last item it
    // reached, but only if items came oldest first; otherwise it starts from the same place again
    // (what is already linked is quick to pass over).
    let resumeFrom: Date | null = !stats.partial ? startedAt : adapter.oldestFirst ? (reached ?? conn.lastSyncedAt) : conn.lastSyncedAt;
    if (failedFrom === true) resumeFrom = conn.lastSyncedAt;
    else if (failedFrom && resumeFrom && failedFrom < resumeFrom) resumeFrom = failedFrom;
    await prisma.integrationConnection.update({
      where: { id: connectionId },
      data: {
        lastSyncedAt: resumeFrom,
        lastSyncStats: stats as unknown as Prisma.InputJsonObject,
        lastSyncError: stats.failed ? `${stats.failed} ${stats.failed === 1 ? "item" : "items"} couldn't be synced: ${stats.failures[0] ?? ""}` : null,
      },
    });
    return { status: "synced", stats };
  } catch (err) {
    const message = (err as Error).message || "Sync failed.";
    // A refused key won't fix itself, so stop asking every five minutes and say so.
    if ((err as { needsReconnect?: unknown }).needsReconnect === true) await markNeedsReconnect(connectionId, message).catch(() => undefined);
    else await prisma.integrationConnection.update({ where: { id: connectionId }, data: { lastSyncError: message.slice(0, 2000) } }).catch(() => undefined);
    throw err;
  } finally {
    await prisma.integrationConnection.update({ where: { id: connectionId }, data: { syncLockedUntil: null } }).catch(() => undefined);
  }
}
