/**
 * Jira → Foundry: the live mirror (docs/jira-sync-plan.md phase 1, CLAUDE.md §193).
 *
 * Each run reads the issues in the connected project that changed since the last run (all of
 * them the first time) and, per issue:
 *   - no link yet → a new task on the client's board, linked to the issue
 *   - linked      → the three-way compare (src/lib/integrations/three-way.ts): a field only
 *                   Jira changed is taken; a field only Foundry changed is kept (it goes back to
 *                   Jira once write-back ships); a field BOTH changed takes Jira's value, and a
 *                   comment on the task records what was overwritten.
 *
 * ⚠️ Per §125.1, a loop over a whole project yields between issues and has a time budget. A run
 * that hits the budget records how far it got and the next run carries on from there.
 *
 * Never deletes, archives or re-statuses anything Jira didn't change. A Foundry task whose
 * issue is linked but was deleted in Foundry is recreated: the client's Jira is the source.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { mergeFields, type FieldMap } from "@/lib/integrations/three-way";
import {
  jiraIssueFields,
  jiraIssueMeta,
  jiraParentId,
  parseJiraConfig,
  taskFields,
  type JiraIssue,
  type JiraMappingConfig,
} from "@/lib/integrations/jira-map";
import { JiraApi, jqlString } from "@/server/integrations/jira/api";
import { JiraAuthError } from "@/server/integrations/jira/oauth";
import type { IntegrationSyncStats } from "@/types/integrations";

/** Wall-clock budget for one run, comfortably under the cron route's maxDuration. */
export const SYNC_BUDGET_MS = 4 * 60_000;
/** How long a run holds the connection; a crashed run's claim lapses after this. */
const LOCK_MS = 10 * 60_000;
/** Overlap with the previous run, so an issue edited during it is never missed. */
const OVERLAP_MINUTES = 10;

const TASK_FIELDS = { id: true, title: true, description: true, status: true, priority: true, dueDate: true, parentId: true, startedAt: true, completedAt: true, metadata: true } as const satisfies Prisma.TaskSelect;

export type SyncOutcome = { status: "synced"; stats: IntegrationSyncStats } | { status: "busy" } | { status: "skipped"; reason: string };

function yieldToEventLoop(): Promise<void> {
  return new Promise((r) => setImmediate(r));
}

function toDate(day: unknown): Date | null {
  return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T00:00:00.000Z`) : null;
}

/** The task columns to write for the fields being taken from Jira. */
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

interface SyncContext {
  connectionId: string;
  workspaceId: string;
  clientId: string;
  actorId: string | null;
  config: JiraMappingConfig;
  nextOrder: Map<string, number>;
  stats: IntegrationSyncStats;
}

async function nextOrderKey(ctx: SyncContext, status: string): Promise<number> {
  if (!ctx.nextOrder.has(status)) {
    const agg = await prisma.task.aggregate({
      where: { workspaceId: ctx.workspaceId, clientId: ctx.clientId, status: status as never },
      _max: { orderKey: true },
    });
    ctx.nextOrder.set(status, (agg._max.orderKey ?? 0) + 1);
  }
  const n = ctx.nextOrder.get(status) as number;
  ctx.nextOrder.set(status, n + 1);
  return n;
}

async function createLinkedTask(ctx: SyncContext, issue: JiraIssue, fields: FieldMap, existingLinkId: string | null): Promise<void> {
  const status = String(fields.status);
  const meta = jiraIssueMeta(issue);
  await prisma.$transaction(async (tx) => {
    const task = await tx.task.create({
      data: {
        workspaceId: ctx.workspaceId,
        clientId: ctx.clientId,
        createdById: ctx.actorId,
        title: String(fields.title),
        description: typeof fields.description === "string" ? fields.description : null,
        status: status as never,
        priority: String(fields.priority) as never,
        dueDate: toDate(fields.dueDate),
        orderKey: await nextOrderKey(ctx, status),
        externalRef: `jira:${issue.key}`,
        startedAt: status === "DOING" || status === "IN_REVIEW" ? new Date() : null,
        completedAt: status === "DONE" ? new Date() : null,
        metadata: { jira: meta } as Prisma.InputJsonObject,
      },
      select: { id: true },
    });
    const linkData = {
      localId: task.id,
      externalKey: issue.key,
      base: fields as Prisma.InputJsonObject,
      externalUpdatedAt: typeof issue.fields.updated === "string" ? new Date(issue.fields.updated) : null,
    };
    if (existingLinkId) await tx.integrationLink.update({ where: { id: existingLinkId }, data: linkData });
    else await tx.integrationLink.create({ data: { connectionId: ctx.connectionId, entityType: "TASK", externalId: issue.id, ...linkData } });
  });
  ctx.stats.created++;
}

async function syncIssue(ctx: SyncContext, issue: JiraIssue): Promise<void> {
  const external = jiraIssueFields(issue, ctx.config);
  const link = await prisma.integrationLink.findFirst({
    where: { connectionId: ctx.connectionId, entityType: "TASK", externalId: issue.id },
    select: { id: true, localId: true, base: true },
  });
  const task = link
    ? await prisma.task.findFirst({ where: { id: link.localId, workspaceId: ctx.workspaceId, clientId: ctx.clientId }, select: TASK_FIELDS })
    : null;
  if (!task) {
    await createLinkedTask(ctx, issue, external, link?.id ?? null);
    return;
  }

  const base = link?.base && typeof link.base === "object" && !Array.isArray(link.base) ? (link.base as FieldMap) : null;
  const merged = mergeFields({ base, local: taskFields(task), external });
  const take = merged.decisions.filter((d) => d.action === "take-external");
  const lost = take.filter((d) => d.overwrittenLocal !== undefined);
  ctx.stats.waitingToPush += merged.decisions.filter((d) => d.action === "push-local").length;

  const prevMeta = task.metadata && typeof task.metadata === "object" && !Array.isArray(task.metadata) ? (task.metadata as Prisma.JsonObject) : {};
  const meta = jiraIssueMeta(issue);
  const metaChanged = JSON.stringify(prevMeta.jira ?? null) !== JSON.stringify(meta);

  await prisma.$transaction(async (tx) => {
    if (take.length || metaChanged) {
      await tx.task.updateMany({
        where: { id: task.id, workspaceId: ctx.workspaceId, clientId: ctx.clientId },
        data: {
          ...taskData(external, take.map((d) => d.field), task),
          ...(metaChanged ? { metadata: { ...prevMeta, jira: meta } as Prisma.InputJsonObject } : {}),
        },
      });
    }
    if (lost.length) {
      await tx.taskComment.create({
        data: {
          taskId: task.id,
          authorId: null,
          body: [
            `Jira (${issue.key}) and Foundry both changed this, so Jira's version was kept:`,
            ...lost.map((d) => `- ${d.field}: Foundry had ${describeValue(d.overwrittenLocal)}, now ${describeValue(external[d.field])}`),
          ].join("\n"),
        },
      });
    }
    await tx.integrationLink.update({
      where: { id: link!.id },
      data: {
        base: merged.nextBase as Prisma.InputJsonObject,
        externalKey: issue.key,
        externalUpdatedAt: typeof issue.fields.updated === "string" ? new Date(issue.fields.updated) : null,
      },
    });
  });
  if (take.length) ctx.stats.updated++;
  ctx.stats.overwritten += lost.length;
}

/**
 * Sub-tasks hang under their parent's task, once both exist. Only fills an empty parent, and only
 * for Jira sub-tasks: epics become product cards in a later phase, not parents.
 */
async function linkSubtasks(ctx: SyncContext, issues: JiraIssue[]): Promise<void> {
  for (const issue of issues) {
    const type = issue.fields.issuetype as Record<string, unknown> | undefined;
    if (!type || type.subtask !== true) continue;
    const parentExternal = jiraParentId(issue);
    if (!parentExternal) continue;
    const [child, parent] = await Promise.all([
      prisma.integrationLink.findFirst({ where: { connectionId: ctx.connectionId, entityType: "TASK", externalId: issue.id }, select: { localId: true } }),
      prisma.integrationLink.findFirst({ where: { connectionId: ctx.connectionId, entityType: "TASK", externalId: parentExternal }, select: { localId: true } }),
    ]);
    if (!child || !parent || child.localId === parent.localId) continue;
    const parentTask = await prisma.task.findFirst({
      where: { id: parent.localId, workspaceId: ctx.workspaceId, clientId: ctx.clientId },
      select: { id: true, parentId: true },
    });
    if (!parentTask) continue;
    // One level deep, like the rest of the board: under the parent's parent if the parent is itself a subtask.
    const target = parentTask.parentId ?? parentTask.id;
    if (target === child.localId) continue;
    await prisma.task.updateMany({
      where: { id: child.localId, workspaceId: ctx.workspaceId, clientId: ctx.clientId, parentId: null },
      data: { parentId: target },
    });
    await yieldToEventLoop();
  }
}

export async function runJiraSync(connectionId: string, opts: { full?: boolean; now?: () => number } = {}): Promise<SyncOutcome> {
  const now = opts.now ?? Date.now;
  const startedAt = new Date(now());
  const claimed = await prisma.integrationConnection.updateMany({
    where: {
      id: connectionId,
      provider: "JIRA",
      status: "CONNECTED",
      OR: [{ syncLockedUntil: null }, { syncLockedUntil: { lt: startedAt } }],
    },
    data: { syncLockedUntil: new Date(startedAt.getTime() + LOCK_MS) },
  });
  if (claimed.count === 0) {
    const c = await prisma.integrationConnection.findUnique({ where: { id: connectionId }, select: { status: true } });
    return c?.status === "CONNECTED" ? { status: "busy" } : { status: "skipped", reason: `connection is ${c?.status ?? "missing"}` };
  }

  const conn = await prisma.integrationConnection.findUniqueOrThrow({ where: { id: connectionId } });
  const stats: IntegrationSyncStats = { issues: 0, created: 0, updated: 0, overwritten: 0, waitingToPush: 0, partial: false, failed: 0, failures: [] };
  try {
    if (!conn.siteId || !conn.scopeKey) {
      return { status: "skipped", reason: "no project chosen" };
    }
    const ctx: SyncContext = {
      connectionId,
      workspaceId: conn.workspaceId,
      clientId: conn.clientId,
      actorId: conn.createdById,
      config: parseJiraConfig(conn.config),
      nextOrder: new Map(),
      stats,
    };
    const api = new JiraApi(connectionId, conn.siteId);

    // A relative date ("-90m") rather than a timestamp: JQL reads absolute dates in the
    // approving user's own timezone, which we don't know.
    let jql = `project = ${jqlString(conn.scopeKey)}`;
    if (conn.lastSyncedAt && !opts.full) {
      const minutes = Math.ceil((startedAt.getTime() - conn.lastSyncedAt.getTime()) / 60_000) + OVERLAP_MINUTES;
      jql += ` AND updated >= -${minutes}m`;
    }
    jql += " ORDER BY updated ASC";

    const seen: JiraIssue[] = [];
    let cursor: Date | null = null;
    // §430: the earliest change that failed to sync. The next run must start no later than this,
    // or the failed issue falls behind the cursor and is never tried again. `true` when a failed
    // issue had no readable date: then the cursor doesn't move at all.
    let failedFrom: Date | true | null = null;
    let page: string | null | undefined = undefined;
    do {
      const res = await api.searchIssues(jql, page ?? undefined);
      for (const issue of res.issues) {
        if (now() - startedAt.getTime() > SYNC_BUDGET_MS) {
          stats.partial = true;
          break;
        }
        stats.issues++;
        try {
          await syncIssue(ctx, issue);
          seen.push(issue);
          if (typeof issue.fields.updated === "string") {
            const u = new Date(issue.fields.updated);
            if (!Number.isNaN(u.getTime())) cursor = u;
          }
        } catch (err) {
          if (failedFrom === null) {
            const u = typeof issue.fields?.updated === "string" ? new Date(issue.fields.updated) : null;
            failedFrom = u && !Number.isNaN(u.getTime()) ? u : true;
          }
          stats.failed++;
          if (stats.failures.length < 5) stats.failures.push(`${issue.key}: ${(err as Error).message.slice(0, 200)}`);
        }
        await yieldToEventLoop();
      }
      page = stats.partial ? null : res.nextPageToken;
    } while (page);

    await linkSubtasks(ctx, seen);

    // A finished run resumes from when it started; a partial one from the last issue it reached
    // (issues come oldest-change first, so everything before that is done).
    let resumeFrom: Date | null = stats.partial ? (cursor ?? conn.lastSyncedAt) : startedAt;
    // …but never past an issue that failed (issues arrive oldest change first, so the first
    // failure is the earliest).
    if (failedFrom === true) resumeFrom = conn.lastSyncedAt;
    else if (failedFrom && resumeFrom && failedFrom < resumeFrom) resumeFrom = failedFrom;
    await prisma.integrationConnection.update({
      where: { id: connectionId },
      data: {
        lastSyncedAt: resumeFrom,
        lastSyncStats: stats as unknown as Prisma.InputJsonObject,
        lastSyncError: stats.failed ? `${stats.failed} issue${stats.failed === 1 ? "" : "s"} couldn't be synced: ${stats.failures[0] ?? ""}` : null,
      },
    });
    return { status: "synced", stats };
  } catch (err) {
    const message = err instanceof JiraAuthError ? err.message : `Sync failed: ${(err as Error).message}`;
    await prisma.integrationConnection.update({ where: { id: connectionId }, data: { lastSyncError: message.slice(0, 2000) } }).catch(() => undefined);
    throw err;
  } finally {
    await prisma.integrationConnection.update({ where: { id: connectionId }, data: { syncLockedUntil: null } }).catch(() => undefined);
  }
}
