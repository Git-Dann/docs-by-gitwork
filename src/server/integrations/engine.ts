/**
 * The one sync engine behind every integration (CLAUDE.md §193, §445). An adapter hands it plain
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
 * Then, for a tool that can be written to, Foundry's own changes go back (§447). Nothing records
 * them as they are made: a card's `updatedAt` moves on every write, whichever screen made it, so
 * a card touched since its link last looked is one to compare. The item is read afresh first, and
 * anything the client changed meanwhile wins, as always.
 *
 * What the tool plans by (versions, milestones, projects) becomes releases first (§448,
 * releases.ts), so a card's release is one more field to compare; an epic becomes a product card
 * and its items the work that delivers it.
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
import type { ExternalItem, FoundryTaskStatus } from "@/lib/integrations/item";
import { currentHolds, holdDifferences, isHeld, isStuck, parseHolds, toSend, type Holds } from "@/lib/integrations/holds";
import { mapStatus, noteStatus, parseSeen, parseStatusMap, statusKey, type SeenStatus } from "@/lib/integrations/status-map";
import { mergeFields, type FieldMap, type FieldValue } from "@/lib/integrations/three-way";
import { taskFields } from "@/lib/integrations/jira-map";
import { cardPeople, matchedPeople, parsePeople, peopleIds, stillMatched, takePeople, withPeople } from "@/lib/integrations/people";
import { providerInfo, type IntegrationProviderId } from "@/lib/integrations/providers";
import { ADAPTERS } from "@/server/integrations/adapters";
import { ProviderError, ReadOnlyKeyError, type FetchContext, type ItemRef, type ProviderWriter, type WriteContext } from "@/server/integrations/adapters/types";
import { settlePeople } from "@/server/integrations/people";
import { commentReader } from "@/server/integrations/comments";
import { markNeedsReconnect, openSecrets } from "@/server/integrations/credentials";
import { emptyReleaseRun, externalReleaseId, localReleaseId, onlyInFoundry, releaseWords, syncReleases, withRelease, type ReleaseRun } from "@/server/integrations/releases";
import type { IntegrationSyncStats } from "@/types/integrations";

/** Wall-clock budget for one run, comfortably under the cron route's maxDuration. */
export const SYNC_BUDGET_MS = 4 * 60_000;
/** How long a run holds the connection; a crashed run's claim lapses after this. */
const LOCK_MS = 10 * 60_000;
/** Overlap with the previous run, so an item edited during it is never missed. */
const OVERLAP_MS = 10 * 60_000;
/** A board bigger than this is matched on its most recently touched cards. */
const MATCH_CARDS_MAX = 5_000;

const TASK_FIELDS = { id: true, title: true, description: true, status: true, priority: true, dueDate: true, parentId: true, startedAt: true, completedAt: true, metadata: true, updatedAt: true, releaseId: true, itemType: true, productCardId: true, assigneeId: true, assignees: { select: { id: true } } } as const satisfies Prisma.TaskSelect;

export type SyncOutcome = { status: "synced"; stats: IntegrationSyncStats } | { status: "busy" } | { status: "skipped"; reason: string };

/** Every count, where a stored run from before §445 may lack some. */
type RunStats = Required<IntegrationSyncStats>;

export function emptyStats(): RunStats {
  return { issues: 0, created: 0, matched: 0, updated: 0, toReview: 0, overwritten: 0, waitingToPush: 0, sent: 0, refused: 0, releases: 0, comments: 0, partial: false, failed: 0, failures: [], notes: [], statuses: [] };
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
export function itemMeta(item: Pick<ExternalItem, "meta" | "url" | "epicId" | "isEpic">): Record<string, string | null> {
  return { ...item.meta, url: item.url, ...(item.epicId === undefined ? {} : { epic: item.epicId }), ...(item.isEpic ? { card: "feature" } : {}) };
}

export interface BoardTarget {
  connectionId: string;
  provider: IntegrationProviderId;
  workspaceId: string;
  clientId: string;
  actorId: string | null;
  /** The tool's people who are somebody here, and whether its items have room for only one (§484). */
  people?: { matched: ReadonlyMap<string, string>; names: ReadonlyMap<string, string>; one: boolean };
}

export function peopleOf(provider: IntegrationProviderId, config: unknown): BoardTarget["people"] {
  const matched = matchedPeople(config);
  return matched.size ? { matched, names: new Map(parsePeople(config).flatMap((p) => (p.id ? [[p.id, p.name ?? "somebody"] as const] : []))), one: providerInfo(provider).assigns === "one" } : undefined;
}

/** Whoever is on a card. The older single field only counts when the list is empty. */
const onCard = (t: { assigneeId: string | null; assignees: { id: string }[] }): string[] => (t.assignees.length ? t.assignees.map((a) => a.id) : t.assigneeId ? [t.assigneeId] : []);

type Tx = Prisma.TransactionClient;

/** A new card for an item, and its link, in the caller's transaction. */
export async function createLinkedTask(
  tx: Tx,
  target: BoardTarget,
  item: { id: string; key: string | null; fields: FieldMap; meta: Prisma.JsonObject; updatedAt: Date | null },
  orderKey: number,
  existingLinkId: string | null = null,
): Promise<string> {
  // An automation may have sent no more than a title. The rest is as the card starts out, so
  // hearing about it later isn't both sides changing it.
  const fields: FieldMap = { description: null, status: "TODO", priority: "MEDIUM", dueDate: null, ...item.fields };
  // Asked again here: an item can wait for review while its release is deleted.
  const releaseId = await localReleaseId(tx, target, fields.release);
  if (fields.release && !releaseId) delete fields.release;
  const status = String(fields.status);
  // It may have waited for an answer, and the matches may have changed meanwhile.
  if (!target.people) delete fields.assignee;
  else if (fields.assignee) fields.assignee = stillMatched(fields.assignee, target.people.matched);
  const people = target.people ? takePeople([], target.people.matched, target.people.one, null, fields.assignee) : [];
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
      releaseId,
      ...(people.length ? { assignees: { connect: people.map((id) => ({ id })) } } : {}),
      // Only ever on a card made here from the tool's own words: a product card's description is
      // shown to the client, and one that was already on the board may hold ours.
      itemType: item.meta.card === "feature" ? "feature" : null,
      orderKey,
      externalRef: `${metaKey(target.provider)}:${item.key ?? item.id}`.slice(0, 300),
      startedAt: status === "DOING" || status === "IN_REVIEW" ? new Date() : null,
      completedAt: status === "DONE" ? new Date() : null,
      metadata: { [metaKey(target.provider)]: item.meta },
    },
    select: { id: true, updatedAt: true },
  });
  const link = { localId: task.id, externalKey: item.key, base: fields as Prisma.InputJsonObject, externalUpdatedAt: item.updatedAt, holds: {}, localSeenAt: task.updatedAt, stuck: false };
  if (existingLinkId) await tx.integrationLink.update({ where: { id: existingLinkId }, data: link });
  else await tx.integrationLink.create({ data: { connectionId: target.connectionId, entityType: "TASK", externalId: item.id, ...link } });
  return task.id;
}

/** The card's side of the compare, with its release and its people as the tool knows them (§448, §484). `was`: who the two last agreed on. */
async function localFields(db: Tx | typeof prisma, target: Pick<BoardTarget, "connectionId" | "people">, task: Parameters<typeof taskFields>[0] & Parameters<typeof onCard>[0] & { releaseId: string | null }, was: FieldValue | undefined): Promise<FieldMap> {
  const { people } = target;
  return { ...taskFields(task), release: await externalReleaseId(db, target.connectionId, task.releaseId), ...(people ? { assignee: cardPeople(onCard(task), people.matched, people.one, was) } : {}) };
}

/**
 * Link an item to a card that was already there. The card isn't touched, but for being put in the
 * item's release when it's in none: the values the tool has now become the base, so where the two
 * differ Foundry's stays, and only what the tool changes from here on comes across. The same goes
 * the other way: what differs today isn't sent (§447).
 */
export async function linkExistingTask(tx: Tx, target: Pick<BoardTarget, "connectionId" | "clientId" | "people">, taskId: string, item: { id: string; key: string | null; fields: FieldMap; updatedAt: Date | null }): Promise<void> {
  const { connectionId } = target;
  // Two people, or a person and a sync, can reach for the same card at once: one at a time.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`integration-card:${taskId}`}))`;
  if (await tx.integrationLink.findFirst({ where: { entityType: "TASK", localId: taskId }, select: { id: true } })) {
    throw new Error("That card is already linked to something else.");
  }
  let task = await tx.task.findUniqueOrThrow({ where: { id: taskId }, select: TASK_FIELDS });
  const fields = { ...item.fields };
  const releaseId = await localReleaseId(tx, target, fields.release);
  if (fields.release && !releaseId) delete fields.release;
  if (releaseId && !task.releaseId) task = await tx.task.update({ where: { id: taskId }, data: { releaseId }, select: TASK_FIELDS });
  if (!target.people) delete fields.assignee;
  else if (fields.assignee) fields.assignee = stillMatched(fields.assignee, target.people.matched);
  if (target.people && fields.assignee && !onCard(task).length) {
    const people = takePeople([], target.people.matched, target.people.one, null, fields.assignee);
    task = await tx.task.update({ where: { id: taskId }, data: { assignees: { set: people.map((id) => ({ id })) } }, select: TASK_FIELDS });
  }
  await tx.integrationLink.create({
    data: {
      connectionId,
      entityType: "TASK",
      externalId: item.id,
      localId: taskId,
      externalKey: item.key,
      base: fields as Prisma.InputJsonObject,
      externalUpdatedAt: item.updatedAt,
      holds: holdDifferences(await localFields(tx, target, task, fields.assignee), fields) as unknown as Prisma.InputJsonObject,
      localSeenAt: task.updatedAt,
    },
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
  /** Set when Foundry's changes go back to this tool. */
  write: { writer: ProviderWriter; ctx: WriteContext } | null;
  /** The tool's releases couldn't be read this time, so an unknown one may only be missing for now. */
  releasesFailed: boolean;
  /** Where the team has said this tool's statuses go, by name. */
  placedStatuses: ReadonlyMap<string, FoundryTaskStatus>;
  /** Why changes can't be sent at all, whatever the card (§452). */
  sendBlocked: string | null;
  /** The tool asked us to slow down. */
  toldToWait: boolean;
  config: unknown;
  /** Its first run, or everything being read again: nobody is told they've been given work. */
  quiet: boolean;
  /** We have asked, and the key can see what's connected. */
  scopeSeen: boolean;
  /** The item just synced is in one of those: come back for it. */
  unplaced: boolean;
  now: Date;
}

/** Add what happened to releases to the run's figures. */
function countReleases(ctx: SyncContext, run: ReleaseRun): void {
  ctx.stats.releases += run.created + run.matched + run.updated;
  for (const n of run.notes) if (ctx.stats.notes.length < 5 && !ctx.stats.notes.includes(n)) ctx.stats.notes.push(n);
}

/** The item with its release, once that is a release here. */
async function placed(ctx: SyncContext, item: ExternalItem): Promise<ExternalItem> {
  const r = await withRelease(ctx, item, ctx.now);
  if (r.made) countReleases(ctx, r.made);
  if (r.unknown && ctx.releasesFailed) ctx.unplaced = true;
  return withPeople(r.item, ctx.config);
}

async function orderKeyFor(ctx: SyncContext, status: string): Promise<number> {
  const n = ctx.nextOrder.get(status) ?? (await nextOrderKey(ctx.workspaceId, ctx.clientId, status));
  ctx.nextOrder.set(status, n + 1);
  return n;
}

/** Somebody has been given work in the client's tool, which is as good as being given it here. */
async function tellPeople(ctx: SyncContext, taskId: string, userIds: string[]): Promise<void> {
  if (ctx.quiet || !userIds.length) return;
  try {
    const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId }, select: { title: true, client: { select: { slug: true } } } });
    const { dispatchNotification } = await import("@/server/notifications");
    const title = (n: number) => (n === 1 ? `A task was assigned to you in ${ctx.label}` : `${n} tasks were assigned to you in ${ctx.label}`);
    dispatchNotification({
      event: "tasks.assigned",
      workspaceId: ctx.workspaceId,
      target: { kind: "users", userIds },
      clientId: ctx.clientId,
      title: title(1),
      titleForCount: title,
      body: task.title,
      actionUrl: `/app/portal/${task.client.slug}/tasks?task=${taskId}`,
      groupKey: `tasks.assigned:${ctx.clientId}`,
      metadata: { taskIds: [taskId] },
    });
  } catch (err) {
    console.warn("[integrations] couldn't tell somebody about a task", { taskId, error: (err as Error).message });
  }
}

const NO_TITLE = "It isn't on the board yet, so it needs a title.";

async function create(ctx: SyncContext, item: ExternalItem, existingLinkId: string | null): Promise<void> {
  const orderKey = await orderKeyFor(ctx, String(item.fields.status ?? "TODO"));
  const taskId = await prisma.$transaction((tx) => createLinkedTask(tx, ctx, { ...item, meta: itemMeta(item) }, orderKey, existingLinkId));
  ctx.stats.created++;
  if (ctx.people && item.fields.assignee) await tellPeople(ctx, taskId, takePeople([], ctx.people.matched, ctx.people.one, null, item.fields.assignee));
}

/** An item seen for the first time: match it, ask about it, or make a card. */
async function placeNew(ctx: SyncContext, given: ExternalItem): Promise<void> {
  if (given.archived) return;
  let item = given;
  const asked = await prisma.integrationReview.findFirst({
    where: { connectionId: ctx.connectionId, externalId: item.id },
    select: { id: true, status: true, externalKey: true, url: true, fields: true, meta: true },
    orderBy: { createdAt: "desc" },
  });
  if (asked?.status === "SKIPPED") return;
  // A pushed item says only what changed, so what it said before still stands while it waits.
  if (asked?.status === "PENDING" && ctx.provider === "PUSH") {
    const told = Object.fromEntries(Object.entries(item.meta).filter(([, v]) => v !== null));
    item = { ...item, key: item.key ?? asked.externalKey, url: item.url ?? asked.url, fields: { ...((object(asked.fields) ?? {}) as FieldMap), ...item.fields }, meta: { ...((object(asked.meta) ?? {}) as ExternalItem["meta"]), ...told } };
  }
  // Only an automation can leave the title out, and only about something that's here (§448).
  if (typeof item.fields.title !== "string") throw new Error(NO_TITLE);

  let match: BoardMatch = { kind: "none" };
  // A sub-task's title ("QA", "Backend") says little without its parent, so it isn't matched.
  if (!item.parentId) {
    ctx.matcher ??= new BoardMatcher(await matchableCards(ctx.workspaceId, ctx.clientId));
    match = ctx.matcher.find(String(item.fields.title));
  }
  if (match.kind === "link" && !ctx.collects) {
    const { taskId } = match;
    await prisma.$transaction(async (tx) => {
      await linkExistingTask(tx, ctx, taskId, item);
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

/**
 * What the two last agreed on, as far as releases (§448) and people (§484) go.
 *   - Linked before either came across: an empty one here is there to be filled, and one somebody
 *     has chosen stays.
 *   - The release was deleted here, or nobody is matched any more: nothing to compare, and nothing
 *     to undo in the tool.
 */
async function agreedBase(ctx: SyncContext, stored: FieldMap | null, external: FieldMap, local: FieldMap): Promise<{ base: FieldMap | null; first: string[] }> {
  if (!stored) return { base: stored, first: [] };
  const base = { ...stored };
  if (typeof base.release === "string" && (await localReleaseId(prisma, ctx, base.release)) === null) delete base.release;
  if (!Object.hasOwn(local, "assignee")) delete base.assignee;
  const first = ["release", "assignee"].filter((f) => !Object.hasOwn(base, f) && Object.hasOwn(external, f));
  for (const f of first) base[f] = (local[f] ?? null) === null ? null : external[f];
  return { base, first };
}

/** Whether the tool has moved an item to another epic, and from which: worked out before the card forgets. */
interface EpicChange {
  child: string;
  epic: string | null;
  was: string | null;
}

async function syncItem(ctx: SyncContext, given: ExternalItem): Promise<EpicChange | null> {
  const item = await placed(ctx, given);
  const link = await prisma.integrationLink.findFirst({
    where: { connectionId: ctx.connectionId, entityType: "TASK", externalId: item.id },
    select: { id: true, localId: true, base: true, holds: true, externalUpdatedAt: true },
  });
  const epicFrom = (was: string | null): EpicChange | null => (item.epicId === undefined || (item.epicId === null && was === null) ? null : { child: item.id, epic: item.epicId, was });
  if (!link) {
    await placeNew(ctx, item);
    return epicFrom(null);
  }
  // A tool's search can lag behind its own records. Straight after we've changed something, an
  // answer from before the change would read as the client undoing it.
  if (ctx.write && link.externalUpdatedAt && item.updatedAt && item.updatedAt < link.externalUpdatedAt) return null;
  // What the AI collected is a starting point, not a tool to stay in step with: once it's a card,
  // it's the team's.
  if (ctx.collects) return null;
  const task = await prisma.task.findFirst({ where: { id: link.localId, workspaceId: ctx.workspaceId, clientId: ctx.clientId }, select: TASK_FIELDS });
  if (!task) {
    if (typeof item.fields.title !== "string") throw new Error(NO_TITLE);
    if (!item.archived) await create(ctx, item, link.id);
    return epicFrom(null);
  }

  const external = item.fields;
  const agreedOn = (object(link.base) as FieldMap | null)?.assignee;
  const local = await localFields(prisma, ctx, task, agreedOn);
  const agreed = await agreedBase(ctx, object(link.base) as FieldMap | null, external, local);
  const prevMeta = object(task.metadata) ?? {};
  const key = metaKey(ctx.provider);
  const before = object(prevMeta[key]) ?? {};
  // Under the same status there as last time, and the team has since said where that goes: their
  // answer isn't the client moving it, so it doesn't win over a card somebody has moved here.
  const name = item.meta.status;
  if (agreed.base && name && !item.finished && name === before.status && ctx.placedStatuses.has(statusKey(name)) && local.status !== agreed.base.status) agreed.base = { ...agreed.base, status: external.status ?? agreed.base.status };
  const merged = mergeFields({ base: agreed.base, local, external });
  const holds = parseHolds(link.holds);
  // Something the tool has no place of its own for (a due date on a GitHub issue, which only has its
  // milestone's): once somebody has set it here, it's ours until they change it.
  const take = merged.decisions.filter((d) => d.action === "take-external" && !(Object.hasOwn(holds, d.field) && holds[d.field].own && isHeld(holds, d.field, local)));
  // Something already sent, that the tool words differently, isn't lost when the tool changes it.
  const lost = take.filter((d) => d.overwrittenLocal !== undefined && !(Object.hasOwn(holds, d.field) && holds[d.field].sent && holds[d.field].value === d.overwrittenLocal));
  if (!ctx.write) ctx.stats.waitingToPush += merged.decisions.filter((d) => d.action === "push-local").length;

  // A pushed item says only what changed (§448); from anywhere else, what's missing is gone.
  const meta = ctx.provider === "PUSH" ? { ...before, ...Object.fromEntries(Object.entries(itemMeta(item)).filter(([, v]) => v !== null)) } : itemMeta(item);
  const metaChanged = Object.keys({ ...before, ...meta }).some((k) => (before[k] ?? null) !== ((meta as Prisma.JsonObject)[k] ?? null));
  const releaseTo = take.some((d) => d.field === "release") ? { releaseId: await localReleaseId(prisma, ctx, external.release) } : {};
  const peopleTo = ctx.people && take.some((d) => d.field === "assignee") ? takePeople(onCard(task), ctx.people.matched, ctx.people.one, local.assignee, external.assignee) : null;
  const words = async (f: string, v: FieldValue | undefined) => (f === "release" ? await releaseWords(ctx, v) : f === "assignee" ? peopleIds(v).map((id) => ctx.people?.names.get(id) ?? "somebody").join(", ") : v);
  const lines = await Promise.all(lost.map(async (d) => `- ${d.field}: Foundry had ${describeValue(await words(d.field, d.overwrittenLocal))}, now ${describeValue(await words(d.field, external[d.field]))}`));

  await prisma.$transaction(async (tx) => {
    if (take.length || metaChanged) {
      await tx.task.updateMany({
        where: { id: task.id, workspaceId: ctx.workspaceId, clientId: ctx.clientId },
        data: {
          ...taskData(external, take.map((d) => d.field), task),
          ...releaseTo,
          ...(metaChanged ? { metadata: { ...prevMeta, [key]: meta } as Prisma.InputJsonObject } : {}),
        },
      });
    }
    // A list of its own, so it can't go with the rest. The older single field would outvote an empty one.
    if (peopleTo) await tx.task.update({ where: { id: task.id }, data: { assignees: { set: peopleTo.map((id) => ({ id })) }, assigneeId: null } });
    if (lost.length) {
      await tx.taskComment.create({
        data: {
          taskId: task.id,
          authorId: null,
          body: [
            `${ctx.label} (${item.key}) and Foundry both changed this, so ${ctx.label}'s version was kept:`,
            ...lines,
          ].join("\n"),
        },
      });
    }
    const kept: Holds = Object.fromEntries(Object.entries(holds).filter(([f]) => !take.some((d) => d.field === f)));
    // Compared for the first time and different: ours stays here, and isn't sent either.
    for (const f of agreed.first) if ((local[f] ?? null) !== null && local[f] !== external[f]) kept[f] = { value: local[f] };
    // The tool has room for one and says nobody, or somebody we don't know, but the card has others
    // on it still. They stay, and aren't put on it there.
    if (peopleTo && ctx.people) {
      const left = cardPeople(peopleTo, ctx.people.matched, ctx.people.one, external.assignee);
      if (left !== (external.assignee ?? null)) kept.assignee = { value: left };
    }
    await tx.integrationLink.update({
      where: { id: link.id },
      data: {
        base: merged.nextBase as Prisma.InputJsonObject,
        externalKey: item.key,
        externalUpdatedAt: item.updatedAt,
        ...(link.holds ? { holds: kept as unknown as Prisma.InputJsonObject, stuck: isStuck(kept) } : {}),
      },
    });
  });
  if (take.length) ctx.stats.updated++;
  if (peopleTo && !agreed.first.includes("assignee")) await tellPeople(ctx, task.id, peopleTo.filter((id) => !onCard(task).includes(id)));
  ctx.stats.overwritten += lost.length;
  return epicFrom(typeof before.epic === "string" ? before.epic : null);
}

/**
 * What's held, with a release under the id the tool has for it now. Without this, the client making
 * a version with the same name would look like somebody here moving the card, and take the issue
 * out of the version it's in. One somebody asked for, or was told about, is meant to go then.
 */
async function heldNow(connectionId: string, raw: unknown): Promise<Holds> {
  const holds = parseHolds(raw);
  const r = holds.release;
  if (!r || r.later || r.why !== undefined || !onlyInFoundry(r.value)) return holds;
  return { ...holds, release: { ...r, value: await externalReleaseId(prisma, connectionId, String(r.value).slice(String(r.value).indexOf(":") + 1)) } };
}

const FIELD_NAMES: Record<string, string> = { title: "Title", description: "Description", status: "Status", priority: "Priority", dueDate: "Due date", release: "Release", assignee: "Who's on it" };

/**
 * One item, or null when it's gone. A tool answers "not allowed" both for an item made private and
 * for a key that's no good, so before blaming the key we ask to see what's connected: that throws
 * if it's the key.
 */
async function readItem(ctx: SyncContext, ref: ItemRef): Promise<ExternalItem | null> {
  const { writer, ctx: at } = ctx.write!;
  try {
    return await writer.read(at, ref);
  } catch (err) {
    if (!(err instanceof ProviderError) || !err.needsReconnect || (err.http !== 401 && err.http !== 403)) throw err;
    if (!ctx.scopeSeen) for await (const item of ADAPTERS[ctx.provider].items({ ...at, since: ctx.now, startedAt: ctx.now, note: () => undefined })) if (item) break;
    ctx.scopeSeen = true;
    return null;
  }
}

/** Send what Foundry has changed on one linked card. Throws when it's worth trying again later. */
async function sendChanges(ctx: SyncContext, linkId: string, opts: { retry?: boolean; denied?: string } = {}): Promise<void> {
  if (!ctx.write) return;
  const { writer, ctx: at } = ctx.write;
  const load = async () => {
    const link = await prisma.integrationLink.findFirst({ where: { id: linkId, connectionId: ctx.connectionId }, select: { id: true, localId: true, externalId: true, externalKey: true, externalUpdatedAt: true, base: true, holds: true } });
    const task = link ? await prisma.task.findFirst({ where: { id: link.localId, workspaceId: ctx.workspaceId, clientId: ctx.clientId }, select: TASK_FIELDS }) : null;
    if (!link || !task) return null;
    const local = await localFields(prisma, ctx, task, (object(link.base) as FieldMap | null)?.assignee);
    return { link, task, base: (await agreedBase(ctx, (object(link.base) ?? {}) as FieldMap, {}, local)).base ?? {}, local };
  };
  const save = (holds: Holds, seen: Date, more: Prisma.IntegrationLinkUpdateInput = {}) =>
    prisma.integrationLink.update({ where: { id: linkId }, data: { holds: holds as unknown as Prisma.InputJsonObject, stuck: isStuck(holds), localSeenAt: seen, ...more } });

  let now = await load();
  if (!now) return;
  // Never compared: linked before two-way was switched on. Only edits from here on are sent.
  if (now.link.holds === null) {
    await save(holdDifferences(now.local, now.base), now.task.updatedAt);
    return;
  }
  const before = await heldNow(ctx.connectionId, now.link.holds);
  const inForce = (holds: Holds) => (opts.retry ? Object.fromEntries(Object.entries(holds).filter(([, h]) => h.why === undefined)) : holds);
  if (!Object.keys(toSend(now.base, now.local, inForce(before))).length) {
    await save(currentHolds(before, now.local, now.base), now.task.updatedAt);
    return;
  }

  const ref = { id: now.link.externalId, key: now.link.externalKey };
  const item = await readItem(ctx, ref);
  // The client may have changed it since the last sync: theirs first, then whatever of ours is left.
  if (item) {
    await syncItem(ctx, item);
    now = await load();
    if (!now) return;
  }
  const { base, local, task } = now;
  const held = await heldNow(ctx.connectionId, now.link.holds);
  const changes = toSend(base, local, inForce(held));
  // Put in a release the tool doesn't have. There is nothing to send, and it only needs saying
  // when the card has come out of one the tool does have.
  const homeless = onlyInFoundry(changes.release);
  if (homeless && base.release === null) {
    held.release = { value: local.release, later: true };
    delete changes.release;
  }
  const fields = Object.keys(changes);
  if (!fields.length) {
    await save(currentHolds(held, local, base), task.updatedAt);
    return;
  }
  const ours: Record<string, string> = {};
  // The client has moved it to a version we know nothing of. The compare can't see that, so ours
  // would replace theirs without a word.
  if (changes.release !== undefined && item?.releaseId && !Object.hasOwn((await placed(ctx, item)).fields, "release")) ours.release = `In ${ctx.label} this is now in a release Foundry doesn't have. Change it in ${ctx.label}.`;
  else if (homeless && changes.release !== undefined) ours.release = `That release isn't in ${ctx.label}, where this is still in ${(await releaseWords(ctx, base.release)) ?? "another"}.`;
  const asked = Object.fromEntries(Object.entries(changes).filter(([f]) => !Object.hasOwn(ours, f)));
  const { denied } = opts;
  const answer = item
    ? denied
      ? { sent: {} as FieldMap, refused: Object.fromEntries(Object.keys(asked).map((f) => [f, denied])), keeps: [] as string[] }
      : Object.keys(asked).length
      ? await writer.send(at, ref, asked)
      : { sent: {} as FieldMap, refused: {} as Record<string, string>, keeps: [] as string[] }
    : { sent: {} as FieldMap, refused: Object.fromEntries(fields.map((f) => [f, `It isn't in ${ctx.label} any more, or has moved out of what's connected.`])), keeps: [] as string[] };
  const result = { sent: answer.sent, refused: { ...answer.refused, ...ours } };

  const nextBase = { ...base };
  const holds = currentHolds(held, local, base);
  for (const f of fields) {
    delete holds[f];
    if (Object.hasOwn(result.sent, f)) {
      nextBase[f] = result.sent[f];
      if (result.sent[f] !== local[f]) holds[f] = { value: local[f], sent: true };
    } else if (answer.keeps?.includes(f)) holds[f] = { value: local[f], own: true };
    else holds[f] = { value: local[f], why: result.refused[f] ?? `${ctx.label} wouldn't take it.` };
  }
  const sent = fields.filter((f) => Object.hasOwn(result.sent, f));
  // The tool's own time for our change, so an older answer from its search is known to be old.
  const after = sent.length ? await writer.read(at, ref).catch(() => null) : null;
  const externalUpdatedAt = after?.updatedAt ?? (sent.length && item?.updatedAt ? new Date(item.updatedAt.getTime() + 1) : now.link.externalUpdatedAt);
  await save(holds, task.updatedAt, { base: nextBase as Prisma.InputJsonObject, externalUpdatedAt });

  const news = fields.filter((f) => holds[f]?.why !== undefined && !(before[f]?.why === holds[f].why && before[f]?.value === holds[f].value));
  if (news.length) {
    await prisma.taskComment.create({
      data: { taskId: task.id, authorId: null, body: [`This was changed here but not in ${ctx.label}${item?.key ? ` (${item.key})` : ""}:`, ...news.map((f) => `- ${FIELD_NAMES[f] ?? f}: ${holds[f].why}`)].join("\n") },
    });
  }
  ctx.stats.sent += sent.length ? 1 : 0;
  ctx.stats.refused += news.length;
}

/** Links whose card has been touched since they last looked, longest-waiting first. */
async function touchedLinks(connectionId: string, retry: boolean): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT l."id" FROM "IntegrationLink" l
    JOIN "Task" t ON t."id" = l."localId"
    WHERE l."connectionId" = ${connectionId} AND l."entityType" = 'TASK'
      AND (l."localSeenAt" IS NULL OR t."updatedAt" > l."localSeenAt" OR (${retry} AND l."stuck"))
    ORDER BY t."updatedAt" ASC
    LIMIT 2000`;
  return rows.map((r) => r.id);
}

/** Half of a run at most, so a burst of edits never keeps the client's own changes out. */
const SEND_BUDGET_MS = SYNC_BUDGET_MS / 2;
const MAX_DENIED = 5;

async function sendAll(ctx: SyncContext, retry: boolean, outOfTime: () => boolean): Promise<void> {
  const denied: string[] = [];
  let says = "";
  const already = ctx.stats.sent;
  for (const id of await touchedLinks(ctx.connectionId, retry)) {
    if (outOfTime()) {
      ctx.stats.partial = true;
      break;
    }
    try {
      await sendChanges(ctx, id, { retry });
    } catch (err) {
      const e = err as Error & { needsReconnect?: boolean; status?: number };
      if (e.needsReconnect) throw err;
      if (err instanceof ReadOnlyKeyError) {
        denied.push(id);
        says = e.message;
        // Enough to say it's the key and not the card. Each one's change is still waiting.
        if (denied.length >= MAX_DENIED && ctx.stats.sent === already) break;
        continue;
      }
      ctx.stats.failed++;
      if (ctx.stats.failures.length < 5) ctx.stats.failures.push(`Sending a change to ${ctx.label}: ${e.message.slice(0, 200)}`);
      // Told to slow down: the rest can wait for the next run.
      if (e.status === 429 || e.status === 503) {
        ctx.toldToWait = true;
        break;
      }
    }
    await yieldToEventLoop();
  }
  if (!denied.length) return;
  if (ctx.stats.sent === already) {
    ctx.sendBlocked = says;
    return;
  }
  // The key can change other cards, so it's these ones: say so on each, and don't keep asking.
  for (const id of denied) await sendChanges(ctx, id, { denied: `The account that connected isn't allowed to change this one in ${ctx.label}.` }).catch(() => void ctx.stats.failed++);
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

/**
 * An epic's items point at its product card (§124, §448). Fills an empty link, and follows the
 * tool when IT moves an item to another epic; a card somebody here has linked elsewhere stays.
 */
async function linkEpics(ctx: SyncContext, changes: readonly EpicChange[]): Promise<void> {
  const cardOf = async (externalId: string | null) =>
    externalId ? ((await prisma.integrationLink.findFirst({ where: { connectionId: ctx.connectionId, entityType: "TASK", externalId }, select: { localId: true } }))?.localId ?? null) : null;
  const here = { workspaceId: ctx.workspaceId, clientId: ctx.clientId };
  for (const c of changes) {
    const [childId, epicId, wasId] = await Promise.all([cardOf(c.child), cardOf(c.epic), cardOf(c.was)]);
    const child = childId ? await prisma.task.findFirst({ where: { id: childId, ...here }, select: { id: true, itemType: true, parentId: true, productCardId: true } }) : null;
    // One level only (product-cards.ts): a product card delivers nothing, and a subtask is its parent's.
    if (!child || child.itemType || child.parentId) continue;
    const epic = epicId ? await prisma.task.findFirst({ where: { id: epicId, ...here, itemType: { not: null } }, select: { id: true } }) : null;
    // In an epic that isn't a product card here: nothing to point at, and nothing to undo.
    if (c.epic && !epic) continue;
    const next = epic?.id ?? null;
    const theirs = child.productCardId === null || (c.was !== c.epic && child.productCardId === wasId);
    if (theirs && next !== child.productCardId) await prisma.task.updateMany({ where: { id: child.id, ...here, productCardId: child.productCardId }, data: { productCardId: next } });
    await yieldToEventLoop();
  }
}

type Connection = Prisma.IntegrationConnectionGetPayload<object>;

export function writeContext(conn: Connection & { scopeKey: string }): WriteContext {
  return {
    connectionId: conn.id,
    workspaceId: conn.workspaceId,
    secrets: openSecrets(conn.credentials) ?? {},
    sites: conn.siteId && conn.siteUrl ? [{ id: conn.siteId, url: conn.siteUrl, name: conn.siteName ?? conn.siteUrl }] : [],
    siteId: conn.siteId,
    scopeKey: conn.scopeKey,
    config: conn.config,
  };
}

function syncContext(conn: Connection, source: WriteContext, stats: RunStats, now = new Date()): SyncContext {
  const { writer } = ADAPTERS[conn.provider];
  return {
    connectionId: conn.id,
    provider: conn.provider,
    label: providerInfo(conn.provider).label,
    collects: conn.provider === "AI",
    workspaceId: conn.workspaceId,
    clientId: conn.clientId,
    actorId: conn.createdById,
    matcher: null,
    nextOrder: new Map(),
    stats,
    write: conn.sendChanges && writer ? { writer, ctx: source } : null,
    releasesFailed: false,
    placedStatuses: parseStatusMap(providerInfo(conn.provider).namedStatuses ? conn.config : null),
    sendBlocked: null,
    toldToWait: false,
    config: source.config,
    quiet: !conn.lastSyncedAt,
    people: peopleOf(conn.provider, source.config),
    scopeSeen: false,
    unplaced: false,
    now,
  };
}

/** Take the connection for a run; false when something else has it or it isn't connected. */
async function claim(connectionId: string, at: Date): Promise<boolean> {
  const { count } = await prisma.integrationConnection.updateMany({
    where: { id: connectionId, status: "CONNECTED", OR: [{ syncLockedUntil: null }, { syncLockedUntil: { lt: at } }] },
    data: { syncLockedUntil: new Date(at.getTime() + LOCK_MS) },
  });
  return count > 0;
}

/** For somebody waiting at a button: most runs are over in a second or two (§480). */
export async function claimSoon(connectionId: string): Promise<boolean> {
  for (const ms of [300, 700, 1500]) {
    if (await claim(connectionId, new Date())) return true;
    await new Promise((r) => setTimeout(r, ms));
  }
  return claim(connectionId, new Date());
}

export const release = (connectionId: string) => prisma.integrationConnection.update({ where: { id: connectionId }, data: { syncLockedUntil: null } }).catch(() => undefined);

/**
 * Make one Foundry card in the client's tool, and link the two (§447). Only ever because somebody
 * asked for that card: most of a board is Gitwork's own working, and isn't the client's to see.
 */
export async function createFromCard(conn: Connection, taskId: string): Promise<{ key: string | null; url: string | null; refused: string[] }> {
  const { writer } = ADAPTERS[conn.provider];
  const { label } = providerInfo(conn.provider);
  if (!writer || !conn.sendChanges || !conn.scopeKey) throw new ProviderError(`Changes aren't being sent to ${label}.`, false, 409);
  if (conn.status !== "CONNECTED") throw new ProviderError(`${label} needs connecting again first.`, false, 409);
  if (!(await claimSoon(conn.id))) throw new ProviderError(`${label} is syncing at the moment. Try again in a minute.`, false, 409);
  try {
    const source = writeContext({ ...conn, scopeKey: conn.scopeKey });
    source.config = (await settlePeople(conn, source, new Date(), false)).config;
    const ctx = syncContext(conn, source, emptyStats());
    // Checked again now the connection is ours: a sync may have linked it a moment ago.
    if (await prisma.integrationLink.findFirst({ where: { entityType: "TASK", localId: taskId }, select: { id: true } })) throw new ProviderError("That card is already linked.", false, 409);
    const task = await prisma.task.findFirstOrThrow({ where: { id: taskId, workspaceId: conn.workspaceId, clientId: conn.clientId }, select: TASK_FIELDS });
    const local = await localFields(prisma, ctx, task, undefined);
    if (onlyInFoundry(local.release)) delete local.release;
    const made = await writer.create(source, local);
    // Whatever goes wrong now, it exists there.
    const read = await writer.read(source, made).catch(() => null);
    const item = read && (await placed(ctx, read));
    if (!item) throw new ProviderError(`${label} made it, but wouldn't show it to us. The next sync will link it by its title.`);
    const linkId = await prisma.$transaction(async (tx) => {
      await linkExistingTask(tx, ctx, taskId, item);
      const link = await tx.integrationLink.findFirstOrThrow({ where: { connectionId: conn.id, entityType: "TASK", externalId: item.id }, select: { id: true } });
      // Unlike a link between two things that already existed, what differs here is still to be sent.
      await tx.integrationLink.update({ where: { id: link.id }, data: { holds: onlyInFoundry((await externalReleaseId(tx, conn.id, task.releaseId)) ?? undefined) ? { release: { value: `foundry:${task.releaseId}`, later: true } } : {}, localSeenAt: null } });
      await tx.task.updateMany({ where: { id: taskId, workspaceId: conn.workspaceId, clientId: conn.clientId }, data: { metadata: { ...(object(task.metadata) ?? {}), [metaKey(conn.provider)]: itemMeta(item) } } });
      return link.id;
    });
    // Its status, and anything the new-item form didn't take. If that fails, the next sync has it.
    await sendChanges(ctx, linkId).catch((err: unknown) => console.error("[integrations] sending a new card's details failed", { id: conn.id, error: (err as Error).message }));
    const link = await prisma.integrationLink.findFirst({ where: { id: linkId }, select: { holds: true } });
    return { key: item.key, url: item.url, refused: whyStuck(link?.holds) };
  } finally {
    await release(conn.id);
  }
}

/** "Status: Jira's workflow can't…", for each change the tool wouldn't take. */
export function whyStuck(holds: unknown): string[] {
  return Object.entries(parseHolds(holds)).flatMap(([f, h]) => (h.why === undefined ? [] : [`${FIELD_NAMES[f] ?? f}: ${h.why}`]));
}

/** How long the little run below may take: it's called every minute. */
const WAITING_BUDGET_MS = 45_000;
/** With more than this waiting it's quicker to ask what changed than to read them one by one. */
const WAITING_MAX = 100;

/** Some tools allow so many calls a day (providers.ts, `every`): theirs are gathered up this long. */
const GATHER_MS = 5 * 60_000;
/** After being told to slow down. The scheduled run may need what's left of the allowance. */
const WAIT_MS = 30 * 60_000;

/** What a nudge says when it isn't about one item: look at what changed, or read it all again. */
export const NUDGE_ALL = "*";
export const NUDGE_AFRESH = "**";

export type WaitingOutcome = { status: "busy" | "skipped" } | { status: "everything"; full: boolean } | { status: "done"; looked: number; sent: number };

/**
 * Only what's waiting (§480): the items the tool has said changed, and the cards changed here. It
 * reads those and nothing else, and leaves the scheduled run's place and figures alone, so
 * whatever this misses, that still finds. For the same reason a failure here isn't reported: if
 * something is really wrong, the scheduled run meets it too, and that's the one that says so.
 * "everything": the tool can't say which, or it's too many. The caller should run an ordinary sync.
 */
export async function runWaiting(connectionId: string, now: () => number = Date.now): Promise<WaitingOutcome> {
  const startedAt = new Date(now());
  if (!(await claim(connectionId, startedAt))) return { status: "busy" };
  const outOfTime = () => now() - startedAt.getTime() > WAITING_BUDGET_MS;
  try {
    const conn = await prisma.integrationConnection.findUniqueOrThrow({ where: { id: connectionId } });
    const { writer } = ADAPTERS[conn.provider];
    if (!conn.scopeKey || !writer || (conn.waitUntil && conn.waitUntil > startedAt)) return { status: "skipped" };
    const source = writeContext({ ...conn, scopeKey: conn.scopeKey });
    source.config = (await settlePeople(conn, source, startedAt, false)).config;
    const ctx = syncContext(conn, source, emptyStats(), startedAt);
    const named = providerInfo(conn.provider).namedStatuses === true;
    const parents: { child: string; parent: string }[] = [];
    const epics: EpicChange[] = [];
    const talk = commentReader(ctx, source, ADAPTERS[conn.provider].comments, conn.commentsFrom, () => undefined);
    let looked = 0;
    let everything: { full: boolean } | null = null;
    await sendAll(ctx, false, outOfTime);
    while (!outOfTime() && !ctx.toldToWait) {
      const waiting = await prisma.integrationNudge.findMany({ where: { connectionId }, orderBy: { createdAt: "asc" }, take: WAITING_MAX });
      if (!waiting.length) break;
      const all = waiting.length === WAITING_MAX || waiting.some((w) => w.externalId === NUDGE_ALL || w.externalId === NUDGE_AFRESH);
      if (all) {
        everything = { full: (await prisma.integrationNudge.count({ where: { connectionId, externalId: NUDGE_AFRESH } })) > 0 };
        await prisma.integrationNudge.deleteMany({ where: { connectionId } });
        break;
      }
      // Taken off first: one that arrives while we're reading is about a later change.
      await prisma.integrationNudge.deleteMany({ where: { id: { in: waiting.map((w) => w.id) } } });
      const refs = new Map(waiting.map((w) => [w.externalId, { id: w.externalId, key: w.externalKey }]));
      for (const ref of refs.values()) {
        if (outOfTime()) break;
        try {
          const read = await writer.read(source, ref);
          looked++;
          if (!read) continue;
          const item = named ? mapStatus(read, ctx.placedStatuses) : read;
          const epic = await syncItem(ctx, item);
          if (epic) epics.push(epic);
          if (item.parentId) parents.push({ child: item.id, parent: item.parentId });
          // A comment may be all that's new, which not every tool counts as the item changing.
          await talk.item(item, null);
        } catch (err) {
          console.warn("[integrations] an item that changed couldn't be read just now", { connectionId, error: (err as Error).message });
          if ([429, 503].includes((err as { status?: number }).status ?? 0)) {
            ctx.toldToWait = true;
            break;
          }
        }
        await yieldToEventLoop();
      }
    }
    if (looked && !ctx.toldToWait) await talk.rest(new Date(startedAt.getTime() - OVERLAP_MS));
    // However it ended: these have been read, and no later run would tie them up.
    await linkSubtasks(ctx, parents);
    await linkEpics(ctx, epics);
    const pause = ctx.toldToWait ? WAIT_MS : providerInfo(conn.provider).every ? GATHER_MS : 0;
    if (pause) await prisma.integrationConnection.update({ where: { id: connectionId }, data: { waitUntil: new Date(now() + pause) } });
    if (everything) return { status: "everything", ...everything };
    return { status: "done", looked, sent: ctx.stats.sent };
  } finally {
    await release(connectionId);
  }
}

/**
 * One run. `items` are ones the tool has just sent us (§448), taken instead of asking it for any.
 */
export async function runConnectionSync(connectionId: string, opts: { full?: boolean; retry?: boolean; now?: () => number; items?: readonly ExternalItem[] } = {}): Promise<SyncOutcome> {
  const now = opts.now ?? Date.now;
  const startedAt = new Date(now());
  if (!(await claim(connectionId, startedAt))) {
    const c = await prisma.integrationConnection.findUnique({ where: { id: connectionId }, select: { status: true } });
    return c?.status === "CONNECTED" ? { status: "busy" } : { status: "skipped", reason: c ? "it isn't connected" : "it isn't there any more" };
  }

  const conn = await prisma.integrationConnection.findUniqueOrThrow({ where: { id: connectionId } });
  const adapter = ADAPTERS[conn.provider];
  const stats = emptyStats();
  try {
    if (!conn.scopeKey) return { status: "skipped", reason: `no ${providerInfo(conn.provider).scope} has been chosen` };
    const source = writeContext({ ...conn, scopeKey: conn.scopeKey });
    // Somebody newly matched may be on items read long ago: go over them all once.
    const people = await settlePeople(conn, source, startedAt, true);
    source.config = people.config;
    if (people.changed && conn.lastSyncedAt) {
      conn.lastSyncedAt = null;
      await prisma.integrationConnection.update({ where: { id: connectionId }, data: { lastSyncedAt: null } });
    }
    const ctx = syncContext(conn, source, stats, startedAt);
    const from: FetchContext = {
      ...source,
      since: conn.lastSyncedAt && !opts.full ? new Date(conn.lastSyncedAt.getTime() - OVERLAP_MS) : null,
      startedAt,
      note: (m) => void (stats.notes.length < 5 && stats.notes.push(m)),
    };
    await prisma.integrationConnection.update({ where: { id: connectionId }, data: { lastPulledAt: startedAt, ...(conn.commentsFrom ? {} : { commentsFrom: startedAt }) } });
    // What the client plans by, before anything that points at it.
    const releases = emptyReleaseRun();
    if (adapter.releases) {
      try {
        Object.assign(releases, await syncReleases(ctx, await adapter.releases(from), startedAt));
      } catch (err) {
        // The cards matter more. If it's the key that's been refused, reading them will say so.
        ctx.releasesFailed = true;
        from.note(`${ctx.label}'s releases couldn't be read this time: ${(err as Error).message.slice(0, 200)}`);
      }
      countReleases(ctx, releases);
    }
    // A release seen for the first time may hold items read long ago: go over them all once.
    // Saved first, so a run that dies half way still leaves the next one to finish it.
    if (releases.linked > 0 && conn.lastSyncedAt) {
      from.since = null;
      conn.lastSyncedAt = null;
      await prisma.integrationConnection.update({ where: { id: connectionId }, data: { lastSyncedAt: null } });
    }
    // Ours first: it reads each item afresh anyway, and the pull below then sees the result.
    await sendAll(ctx, opts.retry === true, () => now() - startedAt.getTime() > SEND_BUDGET_MS);
    const sendingCutShort = stats.partial;
    stats.partial = false;
    const items = opts.items ?? adapter.items(from);

    // The names its statuses have (§448). Going over everything starts the list again.
    const named = providerInfo(conn.provider).namedStatuses === true;
    const seen = new Map<string, SeenStatus>(from.since || opts.items ? parseSeen(conn.lastSyncStats).map((s) => [statusKey(s.name), s]) : []);
    const epics: EpicChange[] = [];
    const parents: { child: string; parent: string }[] = [];
    const talk = commentReader(ctx, source, adapter.comments, conn.commentsFrom, from.note);
    let reached = null as Date | null;
    // §430: the earliest change that failed. The next run must start no later than this, or the
    // failed item falls behind the cursor and is never tried again. `true` when a failed item had
    // no date: then the cursor doesn't move at all.
    let failedFrom = null as Date | true | null;
    const goBackFor = (at: Date | null) => {
      if (failedFrom !== true) failedFrom = !at ? true : !failedFrom || at < failedFrom ? at : failedFrom;
    };
    for await (const given of items) {
      if (now() - startedAt.getTime() > SYNC_BUDGET_MS) {
        stats.partial = true;
        break;
      }
      stats.issues++;
      if (named) noteStatus(seen, given);
      const item = named ? mapStatus(given, ctx.placedStatuses) : given;
      try {
        ctx.unplaced = false;
        const epic = await syncItem(ctx, item);
        if (epic) epics.push(epic);
        if (item.parentId) parents.push({ child: item.id, parent: item.parentId });
        if (item.updatedAt) reached = item.updatedAt;
        if (ctx.unplaced) goBackFor(item.updatedAt);
        if (!(await talk.item(item, item.updatedAt))) goBackFor(item.updatedAt);
      } catch (err) {
        goBackFor(item.updatedAt);
        stats.failed++;
        if (stats.failures.length < 5) stats.failures.push(`${item.key}: ${(err as Error).message.slice(0, 200)}`);
      }
      await yieldToEventLoop();
    }
    await linkSubtasks(ctx, parents);
    await linkEpics(ctx, epics);
    // Last, so a card made a moment ago has its comments too.
    if (!(await talk.rest(conn.lastSyncedAt ? new Date(conn.lastSyncedAt.getTime() - OVERLAP_MS) : new Date(0)))) goBackFor(conn.lastSyncedAt);
    stats.comments = talk.taken();

    // A finished run resumes from when it started. One cut short resumes from the last item it
    // reached, but only if items came oldest first; otherwise it starts from the same place again
    // (what is already linked is quick to pass over).
    let resumeFrom: Date | null = !stats.partial ? startedAt : adapter.oldestFirst ? (reached ?? conn.lastSyncedAt) : conn.lastSyncedAt;
    if (failedFrom === true) resumeFrom = conn.lastSyncedAt;
    else if (failedFrom && resumeFrom && failedFrom < resumeFrom) resumeFrom = failedFrom;
    if (sendingCutShort) stats.partial = true;
    if (seen.size) stats.statuses = [...seen.values()];
    await prisma.integrationConnection.update({
      where: { id: connectionId },
      data: {
        lastSyncedAt: resumeFrom,
        lastSyncStats: stats as unknown as Prisma.InputJsonObject,
        lastSyncError: ctx.sendBlocked ?? (stats.failed ? `${stats.failed} ${stats.failed === 1 ? "item" : "items"} couldn't be synced: ${stats.failures[0] ?? ""}` : null),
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
    await release(connectionId);
  }
}
