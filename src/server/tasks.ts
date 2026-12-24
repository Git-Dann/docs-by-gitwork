// Tasks — Portal task tracker (CRUD + board + notes).
//
// All functions take an `EffectiveUser` and scope to that user's workspace and,
// for restricted developers (`seeAllClients` off), to the clients they're
// assigned to. Mirrors the Backstage server-module conventions.

import type { Prisma } from "@prisma/client";
import { deriveSignOff } from "@/lib/wiki-board";
import { prisma } from "@/lib/prisma";
import { bytesForPrisma } from "@/lib/prisma-bytes";
import {
  type EffectiveUser,
  ForbiddenError,
  NotFoundError,
  canSeeAllClients,
} from "@/server/auth/effective-user";
import { placementClientIds } from "@/server/client-assignments";
import { dispatchNotification } from "@/server/notifications";
import { providerInfo } from "@/lib/integrations/providers";
import { NOTE_LAPSED_MS } from "@/lib/tasks/note-lapsed";
import { extractMentionIds, stripMentionTokens } from "@/lib/mentions";
import type {
  TaskDTO,
  TaskDetailDTO,
  TaskCommentDTO,
  TaskAttachmentDTO,
  TaskStatus,
  TaskPriority,
  TaskLabel,
  TaskUserRef,
  TaskScribeSourceRef,
  ClientTaskSummary,
  TaskCounts,
  TaskAttentionDTO,
} from "@/types/tasks";
import { TASK_STATUSES, TASK_STATUS_LABELS } from "@/types/tasks";
import { BoardColumnError, laneKeyFor, parseBoardColumns, type BoardColumnDef } from "@/lib/tasks/board-columns";
import { BOARD_LIST_MAX, cardProgress, isProductCard, linkProblem } from "@/lib/tasks/product-cards";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { importRowPatch, planImportRows } from "@/lib/tasks/task-csv";
import { assertProjectInClient } from "@/server/projects";
import { shownVersion } from "@/lib/tasks/releases";

// ─── Row shapes + mappers ──────────────────────────────────────────────────

const userSelect = { select: { id: true, name: true, email: true, avatarUrl: true } };

const taskInclude = {
  client: { select: { id: true, name: true, slug: true } },
  assignee: userSelect, // legacy single assignee (fallback for pre-v3 rows)
  assignees: userSelect,
  createdBy: userSelect,
  flaggedBy: userSelect,
  featureBlock: { select: { id: true, name: true } },
  release: { select: { id: true, version: true, name: true, changelogVersion: true, client: { select: { releasesUseChangelog: true } } } },
  // Screenshots taken off a card on the client's Board (`removedAt`) don't count: they're kept
  // only so the team can put them back.
  _count: { select: { comments: true, subtasks: true, attachments: { where: { removedAt: null } } } },
} satisfies Prisma.TaskInclude;

type TaskRow = Prisma.TaskGetPayload<{ include: typeof taskInclude }>;

type CommentRow = Prisma.TaskCommentGetPayload<{
  include: { author: { select: { id: true; name: true; email: true; avatarUrl: true } } };
}>;

type AttachmentRow = Prisma.TaskAttachmentGetPayload<{
  select: {
    id: true;
    taskId: true;
    mime: true;
    filename: true;
    createdAt: true;
    uploadedBy: { select: { id: true; name: true; email: true; avatarUrl: true } };
  };
}>;

function displayName(u: { name: string | null; email: string }): string {
  return u.name?.trim() ? u.name : u.email;
}

function userRef(
  u: { id: string; name: string | null; email: string; avatarUrl: string | null } | null,
): TaskUserRef | null {
  return u ? { id: u.id, name: displayName(u), avatarUrl: u.avatarUrl } : null;
}

function taskRowToDTO(row: TaskRow): TaskDTO {
  // Prefer the m-n assignees; fall back to the legacy single assignee for old rows.
  const assignees =
    row.assignees.length > 0
      ? row.assignees.map((a) => userRef(a)).filter((x): x is TaskUserRef => x !== null)
      : row.assignee
        ? [userRef(row.assignee)].filter((x): x is TaskUserRef => x !== null)
        : [];
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    client: { id: row.client.id, name: row.client.name, slug: row.client.slug },
    assignees,
    createdBy: userRef(row.createdBy),
    featureBlock: row.featureBlock ? { id: row.featureBlock.id, name: row.featureBlock.name } : null,
    release: row.release
      ? { id: row.release.id, version: row.release.version, name: row.release.name, displayVersion: shownVersion(row.release) }
      : null,
    parentId: row.parentId,
    title: row.title,
    description: row.description,
    acceptanceCriteria: row.acceptanceCriteria,
    // "UI Done" was removed as a board column (July 2026 — devs found it
    // redundant; use the task title or the UI/UX label instead). The DB enum
    // value is kept (dropping it is a data-losing migration), so coalesce any
    // legacy UI_DONE row to In Review on read — it renders/behaves as In Review
    // everywhere and can be moved on normally. No new task can be set to it.
    status: (row.status === "UI_DONE" ? "IN_REVIEW" : row.status) as TaskStatus,
    boardColumnId: row.boardColumnId,
    priority: row.priority as TaskPriority,
    label: row.label as TaskLabel | null,
    orderKey: row.orderKey,
    dueDate: row.dueDate ? row.dueDate.toISOString() : null,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
    blockedReason: row.blockedReason,
    blockedAt: row.blockedAt ? row.blockedAt.toISOString() : null,
    blockedResponse: row.blockedResponse,
    blockedResponseAt: row.blockedResponseAt ? row.blockedResponseAt.toISOString() : null,
    flag: row.flaggedAt
      ? { at: row.flaggedAt.toISOString(), by: userRef(row.flaggedBy), note: row.flagNote }
      : null,
    commentCount: row._count.comments,
    subtaskCount: row._count.subtasks,
    subtaskDoneCount: 0,
    attachmentCount: row._count.attachments,
    metadata: (row.metadata as Record<string, unknown> | null) ?? null,
    scribeSource: null,
    itemType: row.itemType,
    tier: row.tier,
    area: row.area,
    estimateHours: row.estimateHours,
    externalRef: row.externalRef,
    boardList: row.boardList,
    projectId: row.projectId,
    // Title and progress are filled in by attachCardInfo (one query each per list).
    productCard: row.productCardId ? { id: row.productCardId, title: "", itemType: null } : null,
    cardProgress: null,
    clientSignOff: null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Board/list consumers only need task card fields. Descriptions, acceptance
 * criteria, and imported ClickUp metadata can be arbitrarily large, so keep
 * them behind the detail endpoint instead of repeating them for every card.
 */
function taskListDTO(task: TaskDTO, withDescription = false): TaskDTO {
  return {
    // Keep this an explicit allowlist. Spreading TaskDTO here would make a
    // future large field leak into every board/list response again.
    id: task.id,
    workspaceId: task.workspaceId,
    client: task.client,
    assignees: task.assignees,
    createdBy: task.createdBy,
    featureBlock: task.featureBlock,
    release: task.release,
    parentId: task.parentId,
    title: task.title,
    description: withDescription ? task.description : null,
    acceptanceCriteria: null,
    status: task.status,
    boardColumnId: task.boardColumnId,
    priority: task.priority,
    label: task.label,
    orderKey: task.orderKey,
    dueDate: task.dueDate,
    startedAt: task.startedAt,
    completedAt: task.completedAt,
    archivedAt: task.archivedAt,
    // Short, so a card can say it's blocked and counts of blocked work are right.
    blockedReason: task.blockedReason?.slice(0, 200) ?? null,
    blockedAt: task.blockedAt,
    blockedResponse: null,
    blockedResponseAt: task.blockedResponseAt,
    flag: task.flag ?? null,
    commentCount: task.commentCount,
    subtaskCount: task.subtaskCount,
    subtaskDoneCount: task.subtaskDoneCount,
    attachmentCount: task.attachmentCount,
    metadata: null,
    scribeSource: task.scribeSource,
    itemType: task.itemType,
    tier: task.tier,
    area: task.area,
    estimateHours: task.estimateHours,
    externalRef: task.externalRef,
    boardList: task.boardList ?? null,
    projectId: task.projectId ?? null,
    productCard: task.productCard,
    cardProgress: task.cardProgress,
    clientSignOff: task.clientSignOff,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

function metadataString(metadata: Record<string, unknown> | null, key: string): string | null {
  const value = metadata?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function scribeMetadata(task: Pick<TaskDTO, "metadata">): {
  meetingId: string;
  meetingTitle: string | null;
  meetingStartedAt: string | null;
  actionItemId: string | null;
  actionTitle: string | null;
  actionText: string | null;
} | null {
  if (metadataString(task.metadata, "source") !== "scribe_meeting") return null;
  const meetingId = metadataString(task.metadata, "sourceMeetingId");
  if (!meetingId) return null;
  return {
    meetingId,
    meetingTitle: metadataString(task.metadata, "sourceMeetingTitle"),
    meetingStartedAt: metadataString(task.metadata, "sourceMeetingStartedAt"),
    actionItemId: metadataString(task.metadata, "sourceActionItemId"),
    actionTitle: metadataString(task.metadata, "sourceActionTitle"),
    actionText: metadataString(task.metadata, "sourceActionText"),
  };
}

async function attachScribeSources<T extends TaskDTO>(
  workspaceId: string,
  tasks: T[],
): Promise<T[]> {
  const taskIds = tasks.map((task) => task.id);
  if (taskIds.length === 0) return tasks;
  const metadataByTaskId = new Map<string, NonNullable<ReturnType<typeof scribeMetadata>>>();
  const metadataMeetingIds = new Set<string>();
  for (const task of tasks) {
    const meta = scribeMetadata(task);
    if (!meta) continue;
    metadataByTaskId.set(task.id, meta);
    metadataMeetingIds.add(meta.meetingId);
  }
  const actionItems = await prisma.meetingActionItem.findMany({
    where: { taskId: { in: taskIds }, meeting: { workspaceId } },
    select: {
      id: true,
      taskId: true,
      title: true,
      text: true,
      meeting: {
        select: {
          id: true,
          title: true,
          startedAt: true,
          createdAt: true,
        },
      },
    },
  });
  const byTaskId = new Map<string, TaskScribeSourceRef>();
  for (const item of actionItems) {
    if (!item.taskId) continue;
    byTaskId.set(item.taskId, {
      kind: "ACTION_ITEM",
      meetingId: item.meeting.id,
      meetingTitle: item.meeting.title,
      meetingStartedAt: (item.meeting.startedAt ?? item.meeting.createdAt).toISOString(),
      actionItemId: item.id,
      actionTitle: item.title,
      actionText: item.text,
    });
  }
  const meetingIds = [...metadataMeetingIds];
  const meetingRows = meetingIds.length
    ? await prisma.meeting.findMany({
        where: { id: { in: meetingIds }, workspaceId },
        select: { id: true, title: true, startedAt: true, createdAt: true },
      })
    : [];
  const meetingsById = new Map(meetingRows.map((meeting) => [meeting.id, meeting]));
  for (const task of tasks) {
    if (byTaskId.has(task.id)) continue;
    const meta = metadataByTaskId.get(task.id);
    if (!meta) continue;
    const meeting = meetingsById.get(meta.meetingId);
    byTaskId.set(task.id, {
      kind: meta.actionItemId ? "ACTION_ITEM" : "MANUAL",
      meetingId: meta.meetingId,
      meetingTitle: meeting?.title ?? meta.meetingTitle ?? "Meeting notes",
      meetingStartedAt:
        (meeting?.startedAt ?? meeting?.createdAt)?.toISOString() ?? meta.meetingStartedAt,
      actionItemId: meta.actionItemId,
      actionTitle: meta.actionTitle,
      actionText: meta.actionText,
    });
  }
  // Strip the raw `metadata` blob from the wire. It's only ever read server-side
  // (to derive scribeSource, just above); the client never touches it. ClickUp-
  // imported tasks carry large metadata payloads, which bloated /api/tasks to
  // tens of MB and made the tasks screen crawl. scribeSource is already resolved
  // by this point, so nulling metadata here is lossless for the client.
  return attachCardInfo(
    workspaceId,
    tasks.map((task) => ({
      ...task,
      metadata: null,
      scribeSource: byTaskId.get(task.id) ?? task.scribeSource,
    })),
  );
}

/**
 * Fill in each dev task's card title and each card's progress: one query for the titles and one
 * groupBy for the progress, however many tasks are in the list. Archived dev tasks don't count
 * towards a card's progress; an archived card still shows as the card a task delivers.
 */
async function attachCardInfo<T extends TaskDTO>(workspaceId: string, tasks: T[]): Promise<T[]> {
  const cardIds = [...new Set(tasks.map((t) => t.productCard?.id).filter((x): x is string => Boolean(x)))];
  const ownCardIds = tasks.filter((t) => isProductCard(t)).map((t) => t.id);
  const allIds = tasks.map((t) => t.id);
  if (allIds.length === 0) return tasks;
  const [cards, counts, signOffs] = await Promise.all([
    cardIds.length
      ? prisma.task.findMany({
          where: { id: { in: cardIds }, workspaceId },
          select: { id: true, title: true, itemType: true },
        })
      : Promise.resolve([]),
    ownCardIds.length
      ? prisma.task.groupBy({
          by: ["productCardId", "status"],
          where: { workspaceId, productCardId: { in: ownCardIds }, archivedAt: null },
          _count: { _all: true },
        })
      : Promise.resolve([]),
    // The client's sign-off from their wiki Board, derived from their latest Approved / Changes
    // needed entry. One query for the whole list.
    prisma.taskClientFeedback.findMany({
      where: { taskId: { in: allIds }, kind: { in: ["approved", "go_ahead", "changes_requested"] } },
      select: { taskId: true, kind: true, createdAt: true },
    }),
  ]);
  const signOffEntries = new Map<string, Array<{ kind: string; createdAt: Date }>>();
  for (const e of signOffs) {
    const list = signOffEntries.get(e.taskId) ?? [];
    list.push(e);
    signOffEntries.set(e.taskId, list);
  }
  const cardById = new Map(cards.map((c) => [c.id, c]));
  const statusesByCard = new Map<string, TaskStatus[]>();
  for (const row of counts) {
    if (!row.productCardId) continue;
    const list = statusesByCard.get(row.productCardId) ?? [];
    for (let i = 0; i < row._count._all; i++) list.push(row.status as TaskStatus);
    statusesByCard.set(row.productCardId, list);
  }
  return tasks.map((t) => {
    const card = t.productCard ? cardById.get(t.productCard.id) : undefined;
    return {
      ...t,
      // A link to a card that's gone reads as no link, never as a nameless card.
      productCard: t.productCard && card ? { id: card.id, title: card.title, itemType: card.itemType } : null,
      cardProgress: isProductCard(t) ? cardProgress(statusesByCard.get(t.id) ?? []) : null,
      clientSignOff: deriveSignOff(signOffEntries.get(t.id) ?? [], t),
    };
  });
}

function commentRowToDTO(row: CommentRow): TaskCommentDTO {
  return {
    id: row.id,
    taskId: row.taskId,
    author: userRef(row.author),
    body: row.body,
    mentions: Array.isArray(row.mentions) ? (row.mentions as string[]) : [],
    createdAt: row.createdAt.toISOString(),
    ...noteTool(row),
  };
}

/** Whether a note came from the client's tool, or went there (§483). */
function noteTool(row: Pick<CommentRow, "via" | "externalAuthor" | "sendState" | "sendError" | "sendAt">): Pick<TaskCommentDTO, "from" | "sent"> {
  if (!row.via) return { from: null, sent: null };
  const tool = providerInfo(row.via).label;
  if (!row.sendState) return { from: { tool, author: row.externalAuthor ?? "Someone" }, sent: null };
  // Cut off part way, by a deploy say: nothing is still trying.
  const lapsed = row.sendState === "SENDING" && (!row.sendAt || Date.now() - row.sendAt.getTime() > NOTE_LAPSED_MS);
  if (lapsed) return { from: null, sent: { tool, state: "failed", error: `It may not have reached ${tool}. Look there before sending it again.` } };
  return { from: null, sent: { tool, state: row.sendState === "SENT" ? "sent" : row.sendState === "SENDING" ? "sending" : "failed", error: row.sendError } };
}

function attachmentRowToDTO(row: AttachmentRow): TaskAttachmentDTO {
  return {
    id: row.id,
    taskId: row.taskId,
    uploadedBy: userRef(row.uploadedBy),
    mime: row.mime,
    filename: row.filename,
    createdAt: row.createdAt.toISOString(),
  };
}

// ─── Scoping ───────────────────────────────────────────────────────────────

/**
 * The client IDs a restricted user may see (empty array = none). Union of two sources:
 *  1. Explicit ClientAssignment rows (Settings → Team).
 *  2. Open Code placements on a Candidate matching their email (placementClientIds) —
 *     so a dev placed on a client in Code sees it in Portal/tasks without a manual assign.
 */
export async function assignedClientIds(user: EffectiveUser): Promise<string[]> {
  const [rows, placementIds] = await Promise.all([
    prisma.clientAssignment.findMany({
      where: { workspaceId: user.workspaceId, userId: user.id },
      select: { clientId: true },
    }),
    placementClientIds(user),
  ]);
  return [...new Set([...rows.map((r) => r.clientId), ...placementIds])];
}

/**
 * Prisma `where` fragment that limits a query to the clients this user may see.
 * Admins / `seeAllClients` holders get the whole workspace; everyone else is
 * limited to their ClientAssignment rows (and an impossible filter when they
 * have none, so they see nothing rather than everything).
 */
async function clientScopeWhere(user: EffectiveUser): Promise<Prisma.TaskWhereInput> {
  // §430: a deleted client is `hidden: true`, and its tasks kept counting in My tasks, the HQ
  // counts and the standup. Cross-client reads skip it, as the Desk and Needs you already do.
  // (Every task has a client, so nothing internal is dropped.) A read of one named client
  // lifts this in listTasks, so that client's own board still opens.
  if (canSeeAllClients(user)) return { workspaceId: user.workspaceId, client: { hidden: false } };
  const ids = await assignedClientIds(user);
  return { workspaceId: user.workspaceId, clientId: { in: ids.length ? ids : ["__none__"] }, client: { hidden: false } };
}

/** Throw unless the user may act on this client. */
export async function assertClientInScope(user: EffectiveUser, clientId: string): Promise<void> {
  if (canSeeAllClients(user)) {
    const client = await prisma.workspaceClient.findFirst({
      where: { id: clientId, workspaceId: user.workspaceId },
      select: { id: true },
    });
    if (!client) throw new ForbiddenError("Client not found");
    return;
  }
  const ids = await assignedClientIds(user);
  if (!ids.includes(clientId)) {
    throw new ForbiddenError("You are not assigned to this client");
  }
}

/** Stamp startedAt/completedAt based on a status transition. */
function statusTimestamps(
  prevStatus: TaskStatus | null,
  nextStatus: TaskStatus,
  row: { startedAt: Date | null },
): { startedAt?: Date | null; completedAt?: Date | null; boardColumnId?: null } {
  const out: { startedAt?: Date | null; completedAt?: Date | null; boardColumnId?: null } = {};
  // A custom board column is a lane inside one status, so leaving the status leaves the lane.
  if (prevStatus !== null && prevStatus !== nextStatus) out.boardColumnId = null;
  const startedStates: TaskStatus[] = ["DOING", "IN_REVIEW", "UI_DONE", "DONE"];
  if (startedStates.includes(nextStatus) && !row.startedAt) {
    out.startedAt = new Date();
  }
  if (nextStatus === "DONE" && prevStatus !== "DONE") {
    out.completedAt = new Date();
  }
  if (nextStatus !== "DONE" && prevStatus === "DONE") {
    out.completedAt = null;
  }
  return out;
}

// ─── Read ──────────────────────────────────────────────────────────────────

export async function listTasks(
  user: EffectiveUser,
  opts: {
    clientId?: string;
    /** Several clients at once; each must still be in the caller's scope. */
    clientIds?: string[];
    status?: TaskStatus;
    assigneeId?: string;
    sourceMeetingId?: string;
    /** Only archived tasks (the Archived tab). Default: only active ones. */
    archived?: boolean;
    /** Active AND archived together (the MCP's `includeArchived`). Wins over `archived`. */
    includeArchived?: boolean;
    includeSubtasks?: boolean;
    limit?: number;
    doneWithinDays?: number;
    blocked?: boolean;
    /** Only tasks nobody is assigned to (neither the m-n join nor the legacy column). */
    unassignedOnly?: boolean;
    /** Only tasks on the plan: in a category (feature block) or a release. */
    plannedOnly?: boolean;
    /** Exclude DONE. */
    openOnly?: boolean;
    /** Send each task's description too. Off for boards: they can be very long. */
    withDescriptions?: boolean;
  } = {},
): Promise<TaskDTO[]> {
  const where = await clientScopeWhere(user);
  // Active views exclude archived; the Archived tab passes archived:true for only-archived;
  // includeArchived drops the filter so both come back (§177).
  if (!opts.includeArchived) where.archivedAt = opts.archived ? { not: null } : null;
  // Blocked-only (the wiki "Action needed" surface): tasks flagged blocked, any status.
  if (opts.blocked) where.blockedReason = { not: null };
  if (opts.clientId) {
    // Intersect the requested client with the scope — a restricted user asking
    // for a client they aren't assigned to gets nothing.
    await assertClientInScope(user, opts.clientId);
    where.clientId = opts.clientId;
    delete where.client; // one named client reads its own tasks, hidden or not (§430)
  }
  if (opts.clientIds) {
    // Intersect with the caller's scope, exactly as `clientId` does — a restricted user
    // naming a client they aren't assigned to gets nothing for it, not an error.
    const scoped = where.clientId as { in?: string[] } | undefined;
    const allowed = scoped?.in ? opts.clientIds.filter((id) => scoped.in!.includes(id)) : opts.clientIds;
    where.clientId = { in: allowed.length ? allowed : ["__none__"] };
  }
  if (opts.status) where.status = opts.status;
  else if (opts.openOnly) where.status = { not: "DONE" };
  // "On the plan" = in a category or in a release (CLAUDE.md §124).
  if (opts.plannedOnly) {
    const existingAnd = Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : [];
    where.AND = [...existingAnd, { OR: [{ featureBlockId: { not: null } }, { releaseId: { not: null } }] }];
  }
  if (opts.unassignedOnly) {
    const existingAnd = Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : [];
    where.AND = [...existingAnd, { assigneeId: null, assignees: { none: {} } }];
  }
  // Board / list show top-level tasks only; subtasks live in the detail drawer. The standup
  // opts into subtasks so a parent's updated subtasks each appear in the Slack update.
  if (!opts.includeSubtasks) where.parentId = null;
  // Cap DONE to those completed within the window — a long-lived board accretes
  // hundreds of done tasks, and shipping them all is a big payload to parse/render.
  // Non-DONE is never capped; DONE rows with no completedAt (legacy) are kept.
  if (opts.doneWithinDays && opts.doneWithinDays > 0) {
    const cutoff = new Date(Date.now() - opts.doneWithinDays * 86_400_000);
    const doneWindow: Prisma.TaskWhereInput = {
      OR: [
        { status: { not: "DONE" } },
        { AND: [{ status: "DONE" }, { OR: [{ completedAt: { gte: cutoff } }, { completedAt: null }] }] },
      ],
    };
    const existingAnd = Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : [];
    where.AND = [...existingAnd, doneWindow];
  }
  if (opts.assigneeId) {
    const id = opts.assigneeId === "me" ? user.id : opts.assigneeId;
    const mine: Prisma.TaskWhereInput[] = [{ assignees: { some: { id } } }, { assigneeId: id }];
    where.OR = opts.includeSubtasks
      ? // A subtask nobody is assigned to belongs to whoever owns its parent — the same
        // rule as reportOwnerIds (src/lib/standup-report.ts). Most live subtasks predate
        // inheriting the parent's assignees, so without this they are reported for nobody.
        [...mine, { assigneeId: null, assignees: { none: {} }, parent: { OR: mine } }]
      : mine;
  }
  if (opts.sourceMeetingId) {
    const linkedItems = await prisma.meetingActionItem.findMany({
      where: {
        meetingId: opts.sourceMeetingId,
        meeting: { workspaceId: user.workspaceId },
        taskId: { not: null },
      },
      select: { taskId: true },
    });
    const linkedTaskIds = linkedItems
      .map((item) => item.taskId)
      .filter((id): id is string => Boolean(id));
    const sourceFilters: Prisma.TaskWhereInput[] = [
      ...(linkedTaskIds.length > 0 ? [{ id: { in: linkedTaskIds } }] : []),
      { metadata: { path: ["sourceMeetingId"], equals: opts.sourceMeetingId } },
    ];
    const existingAnd = Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : [];
    where.AND = [...existingAnd, { OR: sourceFilters }];
  }

  const rows = await prisma.task.findMany({
    where,
    orderBy: [{ orderKey: "asc" }, { createdAt: "asc" }],
    include: taskInclude,
    ...(opts.limit ? { take: opts.limit } : {}),
  });
  const [tasks, doneSubtasks] = await Promise.all([
    attachScribeSources(user.workspaceId, rows.map(taskRowToDTO)),
    countDoneSubtasks(user.workspaceId, rows.filter((r) => r._count.subtasks > 0).map((r) => r.id)),
  ]);
  return tasks.map((t) => taskListDTO({ ...t, subtaskDoneCount: doneSubtasks.get(t.id) ?? 0 }, opts.withDescriptions));
}

/** How many of each parent's subtasks are done: one query for the whole list. */
async function countDoneSubtasks(workspaceId: string, parentIds: string[]): Promise<Map<string, number>> {
  if (parentIds.length === 0) return new Map();
  const rows = await prisma.task.groupBy({
    by: ["parentId"],
    where: { workspaceId, parentId: { in: parentIds }, status: "DONE" },
    _count: { _all: true },
  });
  return new Map(rows.map((r) => [r.parentId as string, r._count._all]));
}

/**
 * A product card's dev tasks, and the tasks that could be linked to it, read from the server.
 *
 * The drawer used to read both from the board's cached list, which leaves out archived tasks and
 * done tasks older than 90 days. A card's history is exactly those, so a card that was delivered
 * months ago showed "No dev tasks linked" (Nov 2026). `linked` includes every linked task,
 * archived or not; `candidates` are live top-level dev tasks with no card yet.
 */
export async function listCardLinks(
  user: EffectiveUser,
  cardId: string,
): Promise<{ linked: TaskDTO[]; candidates: TaskDTO[] }> {
  const card = await prisma.task.findFirst({
    where: { id: cardId, workspaceId: user.workspaceId },
    select: { id: true, clientId: true, itemType: true },
  });
  // 404, not 403: the lookup is already limited to the caller's workspace, so "no such task" is
  // the true answer, and 403 would confirm an id exists. A task on a client the caller can't
  // reach is still refused by assertClientInScope.
  if (!card) throw new NotFoundError("Task not found");
  await assertClientInScope(user, card.clientId);
  if (!card.itemType) return { linked: [], candidates: [] };
  const scope = { workspaceId: user.workspaceId, clientId: card.clientId };
  const [linked, candidates] = await Promise.all([
    prisma.task.findMany({
      where: { ...scope, productCardId: card.id },
      orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { updatedAt: "desc" }],
      include: taskInclude,
    }),
    prisma.task.findMany({
      where: { ...scope, itemType: null, productCardId: null, archivedAt: null, parentId: null, id: { not: card.id } },
      orderBy: { updatedAt: "desc" },
      take: 500,
      include: taskInclude,
    }),
  ]);
  return { linked: linked.map((r) => taskListDTO(taskRowToDTO(r))), candidates: candidates.map((r) => taskListDTO(taskRowToDTO(r))) };
}

export async function getTask(user: EffectiveUser, id: string): Promise<TaskDetailDTO> {
  const row = await prisma.task.findFirst({
    where: { id, workspaceId: user.workspaceId },
    include: taskInclude,
  });
  if (!row) throw new ForbiddenError("Task not found");
  await assertClientInScope(user, row.clientId);

  const [comments, subtaskRows, attachmentRows] = await Promise.all([
    prisma.taskComment.findMany({
      where: { taskId: id },
      orderBy: { createdAt: "asc" },
      include: { author: userSelect },
    }),
    prisma.task.findMany({
      where: { parentId: id },
      orderBy: [{ orderKey: "asc" }, { createdAt: "asc" }],
      include: taskInclude,
    }),
    prisma.taskAttachment.findMany({
      where: { taskId: id, removedAt: null },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        taskId: true,
        mime: true,
        filename: true,
        createdAt: true,
        uploadedBy: userSelect,
      },
    }),
  ]);
  const subtasks = subtaskRows.map(taskRowToDTO);
  const [dtoWithSource] = await attachScribeSources(user.workspaceId, [taskRowToDTO(row)]);
  const dto = dtoWithSource ?? taskRowToDTO(row);
  dto.subtaskCount = subtasks.length;
  dto.subtaskDoneCount = subtasks.filter((s) => s.status === "DONE").length;
  return {
    ...dto,
    comments: comments.map(commentRowToDTO),
    subtasks,
    attachments: attachmentRows.map(attachmentRowToDTO),
  };
}

/** Status counts for a single client — powers the compact card on client detail. */
export async function getClientTaskSummary(
  user: EffectiveUser,
  clientId: string,
): Promise<ClientTaskSummary> {
  await assertClientInScope(user, clientId);
  const grouped = await prisma.task.groupBy({
    by: ["status"],
    where: { workspaceId: user.workspaceId, clientId, parentId: null, archivedAt: null },
    _count: { _all: true },
  });
  const counts = Object.fromEntries(TASK_STATUSES.map((s) => [s, 0])) as Record<TaskStatus, number>;
  for (const g of grouped) counts[g.status as TaskStatus] = g._count._all;
  const total = TASK_STATUSES.reduce((sum, s) => sum + counts[s], 0);
  return { clientId, counts, total, openTotal: total - counts.DONE };
}

/** Workspace-wide status counts, scoped to the caller's visible clients. Powers
 *  the HQ tasks widget with one cheap groupBy — no need to download every task. */
export async function getWorkspaceTaskCounts(user: EffectiveUser): Promise<TaskCounts> {
  const where = await clientScopeWhere(user);
  where.parentId = null; // top-level only, matching the board
  where.archivedAt = null; // active tasks only
  const grouped = await prisma.task.groupBy({
    by: ["status"],
    where,
    _count: { _all: true },
  });
  const counts = Object.fromEntries(TASK_STATUSES.map((s) => [s, 0])) as Record<TaskStatus, number>;
  for (const g of grouped) counts[g.status as TaskStatus] = g._count._all;
  const total = TASK_STATUSES.reduce((sum, s) => sum + counts[s], 0);
  return { counts, total, open: total - counts.DONE };
}

/**
 * Dashboard "needs attention" — scoped (overdue list capped at 8) + due-soon and
 * in-progress counts. One cheap pass; works for managers (whole scope), not just "me".
 */
export async function getTaskAttention(
  user: EffectiveUser,
  opts: { mine?: boolean } = {},
): Promise<TaskAttentionDTO> {
  const scope = await clientScopeWhere(user);
  const now = new Date();
  const startToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const in7 = new Date(startToday);
  in7.setUTCDate(in7.getUTCDate() + 7);

  // Mirror listTasks's "assignee" filter: assignees join wins, legacy assigneeId
  // is the fallback for tasks that haven't been migrated to the many-to-many.
  const mineFilter: Prisma.TaskWhereInput | null = opts.mine
    ? { OR: [{ assignees: { some: { id: user.id } } }, { assigneeId: user.id }] }
    : null;

  const open: Prisma.TaskWhereInput = {
    ...scope,
    parentId: null,
    archivedAt: null,
    status: { not: "DONE" },
    ...(mineFilter ?? {}),
  };
  const doingWhere: Prisma.TaskWhereInput = {
    ...scope,
    parentId: null,
    archivedAt: null,
    status: { in: ["DOING", "IN_REVIEW", "UI_DONE"] },
    ...(mineFilter ?? {}),
  };
  const [overdueRows, overdueCount, dueSoonCount, doingRows, doingCount] = await Promise.all([
    prisma.task.findMany({
      where: { ...open, dueDate: { lt: startToday } },
      orderBy: { dueDate: "asc" },
      take: 8,
      include: taskInclude,
    }),
    prisma.task.count({ where: { ...open, dueDate: { lt: startToday } } }),
    prisma.task.count({ where: { ...open, dueDate: { gte: startToday, lt: in7 } } }),
    prisma.task.findMany({
      where: doingWhere,
      // Soonest-due first; tasks without a due date sink to the bottom.
      orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }],
      take: 8,
      include: taskInclude,
    }),
    prisma.task.count({ where: doingWhere }),
  ]);

  return {
    overdue: await attachScribeSources(user.workspaceId, overdueRows.map(taskRowToDTO)),
    overdueCount,
    doing: await attachScribeSources(user.workspaceId, doingRows.map(taskRowToDTO)),
    dueSoonCount,
    doingCount,
  };
}

/**
 * One person's own open tasks with a date: overdue first, then the next 7 days (§443, the phone's
 * home screen). Same scope as `getTaskAttention`, in the few fields a list needs.
 */
export async function listMyDueTasks(user: EffectiveUser, take = 12) {
  const now = new Date();
  const startToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const in7 = new Date(startToday);
  in7.setUTCDate(in7.getUTCDate() + 7);
  const mine: Prisma.TaskWhereInput = {
    ...(await clientScopeWhere(user)),
    parentId: null,
    archivedAt: null,
    status: { not: "DONE" },
    OR: [{ assignees: { some: { id: user.id } } }, { assigneeId: user.id }],
  };
  const [tasks, overdue] = await Promise.all([
    prisma.task.findMany({
      where: { ...mine, dueDate: { lt: in7 } },
      orderBy: { dueDate: "asc" },
      take,
      select: { id: true, title: true, dueDate: true, client: { select: { name: true, slug: true } } },
    }),
    prisma.task.count({ where: { ...mine, dueDate: { lt: startToday } } }),
  ]);
  return { tasks, overdue };
}

const MY_OPEN_TASKS = 200;

/** A task that is this person's, open or not: theirs to move from the phone. */
const mineWhere = (user: EffectiveUser): Prisma.TaskWhereInput => ({
  parentId: null,
  archivedAt: null,
  OR: [{ assignees: { some: { id: user.id } } }, { assigneeId: user.id }],
});

/** Every open task of one person's, soonest due first and undated last (§465, the phone). */
export async function listMyOpenTasks(user: EffectiveUser) {
  const rows = await prisma.task.findMany({
    where: { ...(await clientScopeWhere(user)), ...mineWhere(user), status: { not: "DONE" } },
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
    take: MY_OPEN_TASKS + 1,
    select: { id: true, title: true, status: true, priority: true, blockedReason: true, dueDate: true, client: { select: { name: true, slug: true } } },
  });
  return { tasks: rows.slice(0, MY_OPEN_TASKS), more: rows.length > MY_OPEN_TASKS };
}

// ─── Write ─────────────────────────────────────────────────────────────────

/** Ensure a feature block exists under the given client + workspace. */
async function assertBlockInClient(
  workspaceId: string,
  clientId: string,
  blockId: string,
): Promise<void> {
  const block = await prisma.featureBlock.findFirst({
    where: { id: blockId, workspaceId, clientId },
    select: { id: true },
  });
  if (!block) throw new ForbiddenError("Feature block not found for this client");
}

/** Ensure a release exists under the given client + workspace (ClientRelease). */
export async function assertReleaseInClient(
  workspaceId: string,
  clientId: string,
  releaseId: string,
): Promise<void> {
  const release = await prisma.clientRelease.findFirst({
    where: { id: releaseId, workspaceId, clientId },
    select: { id: true },
  });
  if (!release) throw new ForbiddenError("That release isn't on this client");
}

/** An assignee who isn't a member of this workspace. 400. */
export class AssigneeNotMemberError extends Error {
  status = 400;
}

/**
 * Every assignee must be a member of the task's workspace (§355). Create, update and batch took
 * any user id, so a business could put a Gitwork person on its task, and the assignment
 * notification would reach them. Archived members still count: re-saving a task whose old
 * assignee has since left must not fail. The CSV import already filters on active members.
 */
export async function assertAssigneesInWorkspace(workspaceId: string, ids: readonly string[] | undefined | null): Promise<void> {
  const wanted = [...new Set((ids ?? []).filter(Boolean))];
  if (!wanted.length) return;
  // includes-archived: a task may still name someone who has since left; re-saving it must not fail.
  const found = await prisma.workspaceMember.findMany({
    where: { workspaceId, userId: { in: wanted } },
    select: { userId: true },
  });
  if (found.length !== wanted.length) {
    throw new AssigneeNotMemberError("Only people in this workspace can be assigned.");
  }
}

/** A dev task linked to a card it can't deliver. 409 with the reason as a sentence. */
export class ProductCardLinkError extends Error {
  status = 409;
}

/**
 * Check a dev task may deliver this card (src/lib/tasks/product-cards.ts → linkProblem): same
 * client, a real card, not itself, and one level only. Throws with the reason otherwise.
 */
export async function assertCardLink(
  workspaceId: string,
  task: { id: string | null; clientId: string; isCard: boolean },
  productCardId: string,
): Promise<void> {
  const card = await prisma.task.findFirst({
    where: { id: productCardId, workspaceId },
    select: { id: true, clientId: true, itemType: true, productCardId: true },
  });
  const problem = linkProblem(task, card);
  if (problem) throw new ProductCardLinkError(problem);
}

/** A card can't be turned back into a dev task-delivering task while tasks still point at it. */
async function assertNotLinkedTo(workspaceId: string, taskId: string): Promise<void> {
  const linked = await prisma.task.count({ where: { workspaceId, productCardId: taskId } });
  if (linked > 0) {
    throw new ProductCardLinkError(
      `${linked} dev task${linked === 1 ? " delivers" : "s deliver"} this card. Unlink them before removing its type.`,
    );
  }
}

/** A board list name as stored: trimmed, at most BOARD_LIST_MAX characters, blank → null. */
function boardListValue(v: string | null | undefined): string | null {
  const t = v?.trim();
  return t ? t.slice(0, BOARD_LIST_MAX) : null;
}

/** The card fields as written, trimmed. Undefined keys are left out so an update only touches what it names. */
function cardFieldsData(input: {
  itemType?: string | null;
  tier?: string | null;
  area?: string | null;
  estimateHours?: number | null;
  externalRef?: string | null;
  boardList?: string | null;
}): {
  itemType?: string | null;
  tier?: string | null;
  area?: string | null;
  estimateHours?: number | null;
  externalRef?: string | null;
  boardList?: string | null;
} {
  const out: ReturnType<typeof cardFieldsData> = {};
  if (input.itemType !== undefined) out.itemType = input.itemType || null;
  if (input.tier !== undefined) out.tier = input.tier || null;
  if (input.area !== undefined) out.area = input.area?.trim() ? input.area.trim().slice(0, 80) : null;
  if (input.estimateHours !== undefined) out.estimateHours = input.estimateHours ?? null;
  if (input.externalRef !== undefined) out.externalRef = input.externalRef?.trim() || null;
  if (input.boardList !== undefined) out.boardList = boardListValue(input.boardList);
  return out;
}

async function nextOrderKey(workspaceId: string, clientId: string, status: TaskStatus): Promise<number> {
  const top = await prisma.task.findFirst({
    where: { workspaceId, clientId, status },
    orderBy: { orderKey: "desc" },
    select: { orderKey: true },
  });
  return (top?.orderKey ?? 0) + 1;
}

// ─── Notification helpers (in-app bell/Desk) ────────────────────────────────
const clientTasksUrl = (slug: string) => `/app/portal/${slug}/tasks`;
// Per-client assignment title — groups many assignments for one client into a count
// ("4 tasks assigned to you · Wedge") rather than repeating identical rows.
const assignedTitle = (n: number, client?: string) =>
  (n === 1 ? "New task assigned to you" : `${n} tasks assigned to you`) +
  (client ? ` · ${client}` : "");

export async function createTask(
  user: EffectiveUser,
  input: {
    clientId: string;
    title: string;
    description?: string;
    acceptanceCriteria?: string | null;
    status?: TaskStatus;
    priority?: TaskPriority;
    label?: TaskLabel | null;
    assigneeIds?: string[];
    featureBlockId?: string | null;
    releaseId?: string | null;
    projectId?: string | null;
    parentId?: string | null;
    dueDate?: string | null;
    metadata?: Record<string, unknown> | null;
    clickupId?: string | null;
    itemType?: string | null;
    tier?: string | null;
    area?: string | null;
    estimateHours?: number | null;
    externalRef?: string | null;
    boardList?: string | null;
    productCardId?: string | null;
  },
): Promise<TaskDTO> {
  await assertClientInScope(user, input.clientId);
  if (input.productCardId) {
    await assertCardLink(
      user.workspaceId,
      { id: null, clientId: input.clientId, isCard: isProductCard({ itemType: input.itemType ?? null }) },
      input.productCardId,
    );
  }
  if (input.featureBlockId) {
    await assertBlockInClient(user.workspaceId, input.clientId, input.featureBlockId);
  }
  if (input.releaseId) {
    await assertReleaseInClient(user.workspaceId, input.clientId, input.releaseId);
  }
  if (input.projectId) {
    await assertProjectInClient(user.workspaceId, input.clientId, input.projectId);
  }
  // A subtask with no explicit assignees inherits the parent's current assignees
  // (falling back to the legacy single-assignee column) so "assign the parent,
  // subtasks follow" holds at creation time without extra clicks.
  let parentAssigneeIds: string[] = [];
  if (input.parentId) {
    const parent = await prisma.task.findFirst({
      where: { id: input.parentId, workspaceId: user.workspaceId, clientId: input.clientId },
      select: { id: true, assigneeId: true, assignees: { select: { id: true } } },
    });
    if (!parent) throw new ForbiddenError("Parent task not found for this client");
    parentAssigneeIds =
      parent.assignees.length > 0
        ? parent.assignees.map((a) => a.id)
        : parent.assigneeId
          ? [parent.assigneeId]
          : [];
  }
  const effectiveAssigneeIds =
    input.assigneeIds && input.assigneeIds.length > 0 ? input.assigneeIds : parentAssigneeIds;
  await assertAssigneesInWorkspace(user.workspaceId, effectiveAssigneeIds);
  const status = input.status ?? "BACKLOG";
  const ts = statusTimestamps(null, status, { startedAt: null });

  const row = await prisma.task.create({
    data: {
      workspaceId: user.workspaceId,
      clientId: input.clientId,
      createdById: user.id,
      featureBlockId: input.featureBlockId ?? null,
      releaseId: input.releaseId ?? null,
      projectId: input.projectId ?? null,
      parentId: input.parentId ?? null,
      title: input.title,
      description: input.description ?? null,
      acceptanceCriteria: input.acceptanceCriteria ?? null,
      status,
      priority: input.priority ?? "MEDIUM",
      label: input.label ?? null,
      orderKey: await nextOrderKey(user.workspaceId, input.clientId, status),
      dueDate: input.dueDate ? new Date(input.dueDate) : null,
      startedAt: ts.startedAt ?? null,
      completedAt: ts.completedAt ?? null,
      clickupId: input.clickupId ?? null,
      itemType: input.itemType || null,
      tier: input.tier || null,
      area: input.area?.trim() ? input.area.trim().slice(0, 80) : null,
      estimateHours: input.estimateHours ?? null,
      externalRef: input.externalRef?.trim() || null,
      boardList: boardListValue(input.boardList),
      productCardId: input.productCardId || null,
      ...(input.metadata !== undefined && input.metadata !== null
        ? { metadata: input.metadata as Prisma.InputJsonValue }
        : {}),
      ...(effectiveAssigneeIds.length > 0
        ? { assignees: { connect: effectiveAssigneeIds.map((id) => ({ id })) } }
        : {}),
    },
    include: taskInclude,
  });
  // Notify anyone assigned at creation (excluding the creator).
  const createdAssignees = effectiveAssigneeIds.filter((aid) => aid !== user.id);
  if (createdAssignees.length > 0) {
    dispatchNotification({
      event: "tasks.assigned",
      workspaceId: user.workspaceId,
      actorId: user.id,
      target: { kind: "users", userIds: createdAssignees },
      clientId: input.clientId,
      title: assignedTitle(1, row.client.name),
      titleForCount: (n) => assignedTitle(n, row.client.name),
      body: row.title,
      actionUrl: clientTasksUrl(row.client.slug),
      groupKey: `tasks.assigned:${row.client.id}`,
      metadata: { taskIds: [row.id] },
    });
  }

  const [task] = await attachScribeSources(user.workspaceId, [taskRowToDTO(row)]);
  return task;
}

/**
 * Bulk-create tasks from a CSV import. The client resolves names → ids (assignees,
 * category/feature-block) against the loaded lists before sending; here we
 * re-validate those ids belong to this client/workspace (dropping any that don't),
 * skip rows without a title, and assign a distinct orderKey per status.
 *
 * With `updateExisting`, a row carrying a Foundry task `id` (the Task ID column of an export)
 * UPDATES that task instead of creating one, through `updateTask`, so every edit rule applies.
 * Only fields the row actually carries change; a blank cell leaves the field alone. The task
 * must be on THIS client: an id from another client, or one that doesn't exist, is counted in
 * `notFound` and never created or touched. Nothing is ever deleted.
 */
export async function importTasks(
  user: EffectiveUser,
  clientId: string,
  rows: Array<{
    /** A Foundry task id. Only read when `updateExisting` is on. */
    id?: string;
    title: string;
    description?: string | null;
    status?: TaskStatus;
    priority?: TaskPriority;
    assigneeIds?: string[];
    featureBlockId?: string | null;
    releaseId?: string | null;
    dueDate?: string | null;
  }>,
  opts: { updateExisting?: boolean } = {},
): Promise<{ created: number; updated: number; skipped: number; notFound: number }> {
  await assertClientInScope(user, clientId);

  // Rows that update an existing task on this client, split off before anything is created.
  let updated = 0;
  let notFound = 0;
  if (opts.updateExisting) {
    const ids = [...new Set(rows.map((r) => r.id).filter((x): x is string => !!x))];
    const onThisClient = new Set(
      ids.length
        ? (
            await prisma.task.findMany({
              where: { id: { in: ids }, workspaceId: user.workspaceId, clientId },
              select: { id: true },
            })
          ).map((t) => t.id)
        : [],
    );
    const plan = planImportRows(rows, onThisClient);
    notFound = plan.notFound;
    for (const r of plan.updates) {
      await updateTask(user, r.id!, importRowPatch(r) as Parameters<typeof updateTask>[2]);
      updated++;
    }
    rows = plan.creates;
  }

  // Validate referenced blocks + assignees once (drop anything out of scope).
  const blockIds = [...new Set(rows.map((r) => r.featureBlockId).filter((x): x is string => !!x))];
  const validBlocks = new Set(
    blockIds.length
      ? (
          await prisma.featureBlock.findMany({
            where: { id: { in: blockIds }, workspaceId: user.workspaceId, clientId },
            select: { id: true },
          })
        ).map((b) => b.id)
      : [],
  );
  // Releases the same way: one that isn't this client's is dropped, never written.
  const releaseIds = [...new Set(rows.map((r) => r.releaseId).filter((x): x is string => !!x))];
  const validReleases = new Set(
    releaseIds.length
      ? (
          await prisma.clientRelease.findMany({
            where: { id: { in: releaseIds }, workspaceId: user.workspaceId, clientId },
            select: { id: true },
          })
        ).map((r) => r.id)
      : [],
  );
  const assigneeIds = [...new Set(rows.flatMap((r) => r.assigneeIds ?? []))];
  const validAssignees = new Set(
    assigneeIds.length
      ? (
          await prisma.workspaceMember.findMany({
            where: { workspaceId: user.workspaceId, userId: { in: assigneeIds }, ...ACTIVE_MEMBER },
            select: { userId: true },
          })
        ).map((m) => m.userId)
      : [],
  );

  // One starting orderKey per status, then increment locally (avoids a query per row).
  const seq: Partial<Record<TaskStatus, number>> = {};
  let created = 0;
  for (const r of rows) {
    const title = r.title?.trim();
    if (!title) continue;
    const status = r.status ?? "BACKLOG";
    if (seq[status] === undefined) seq[status] = await nextOrderKey(user.workspaceId, clientId, status);
    const orderKey = seq[status]!;
    seq[status] = orderKey + 1;
    const ts = statusTimestamps(null, status, { startedAt: null });
    const fbId = r.featureBlockId && validBlocks.has(r.featureBlockId) ? r.featureBlockId : null;
    const aIds = (r.assigneeIds ?? []).filter((id) => validAssignees.has(id));
    await prisma.task.create({
      data: {
        workspaceId: user.workspaceId,
        clientId,
        createdById: user.id,
        featureBlockId: fbId,
        releaseId: r.releaseId && validReleases.has(r.releaseId) ? r.releaseId : null,
        title: title.slice(0, 200),
        description: r.description ? r.description.slice(0, 10000) : null,
        status,
        priority: r.priority ?? "MEDIUM",
        orderKey,
        dueDate: r.dueDate ? new Date(r.dueDate) : null,
        startedAt: ts.startedAt ?? null,
        completedAt: ts.completedAt ?? null,
        ...(aIds.length ? { assignees: { connect: aIds.map((id) => ({ id })) } } : {}),
      },
    });
    created++;
  }
  return { created, updated, skipped: rows.length - created, notFound };
}


export async function updateTask(
  user: EffectiveUser,
  id: string,
  input: {
    title?: string;
    description?: string | null;
    acceptanceCriteria?: string | null;
    status?: TaskStatus;
    priority?: TaskPriority;
    label?: TaskLabel | null;
    assigneeIds?: string[];
    featureBlockId?: string | null;
    releaseId?: string | null;
    /** The client's project (§150); null or "" takes it out. */
    projectId?: string | null;
    dueDate?: string | null;
    metadata?: Record<string, unknown> | null;
    archived?: boolean;
    /** Set/clear the blocked flag. Empty/null clears the block (and its client response). */
    blockedReason?: string | null;
    /** Flag for follow-up: an object flags it (with an optional note), null clears the flag. */
    flag?: { note?: string | null } | null;
    itemType?: string | null;
    tier?: string | null;
    area?: string | null;
    estimateHours?: number | null;
    externalRef?: string | null;
    /** The named list on the client's board (§127); null or "" takes it out. */
    boardList?: string | null;
    /** The card this task delivers; null or "" unlinks. */
    productCardId?: string | null;
  },
): Promise<TaskDTO> {
  const existing = await prisma.task.findFirst({
    where: { id, workspaceId: user.workspaceId },
    select: {
      clientId: true,
      status: true,
      startedAt: true,
      assigneeId: true,
      assignees: { select: { id: true } },
      itemType: true,
      productCardId: true,
      flaggedAt: true,
      blockedReason: true,
      blockedAt: true,
      projectId: true,
    },
  });
  if (!existing) throw new ForbiddenError("Task not found");
  await assertClientInScope(user, existing.clientId);

  // Product card rules (src/lib/tasks/product-cards.ts). Checked against the task as it will be
  // after this edit, so "give it a type and link it" in one save is refused just the same.
  const nextItemType = input.itemType !== undefined ? input.itemType || null : existing.itemType;
  const nextCardId = input.productCardId !== undefined ? input.productCardId || null : existing.productCardId;
  if (existing.itemType && !nextItemType) await assertNotLinkedTo(user.workspaceId, id);
  if (nextCardId && (input.productCardId !== undefined || input.itemType !== undefined)) {
    await assertCardLink(
      user.workspaceId,
      { id, clientId: existing.clientId, isCard: isProductCard({ itemType: nextItemType }) },
      nextCardId,
    );
  }
  if (nextItemType && !existing.itemType) {
    // A task that dev tasks will point at must not itself point at a card.
    if (nextCardId) {
      throw new ProductCardLinkError("A product card can't deliver another card. Unlink it first.");
    }
  }

  const data: Prisma.TaskUpdateInput = {};
  if (input.title !== undefined) data.title = input.title;
  if (input.description !== undefined) data.description = input.description;
  if (input.acceptanceCriteria !== undefined) data.acceptanceCriteria = input.acceptanceCriteria;
  if (input.priority !== undefined) data.priority = input.priority;
  if (input.label !== undefined) data.label = input.label;
  if (input.metadata !== undefined && input.metadata !== null) {
    data.metadata = input.metadata as Prisma.InputJsonValue;
  }
  if (input.assigneeIds !== undefined) {
    await assertAssigneesInWorkspace(user.workspaceId, input.assigneeIds);
    // `set` replaces the full assignee list. Also clear the legacy single column
    // so it can't shadow an intentional "no assignees".
    data.assignees = { set: input.assigneeIds.map((id) => ({ id })) };
    // The list is in a table of its own, so by itself this wouldn't count as the card changing, and
    // two-way sync looks for cards that have (§484).
    data.updatedAt = new Date();
    data.assignee = { disconnect: true };
  }
  if (input.featureBlockId !== undefined) {
    if (input.featureBlockId) {
      await assertBlockInClient(user.workspaceId, existing.clientId, input.featureBlockId);
      data.featureBlock = { connect: { id: input.featureBlockId } };
    } else {
      data.featureBlock = { disconnect: true };
    }
  }
  if (input.releaseId !== undefined) {
    if (input.releaseId) {
      await assertReleaseInClient(user.workspaceId, existing.clientId, input.releaseId);
      data.release = { connect: { id: input.releaseId } };
    } else {
      data.release = { disconnect: true };
    }
  }
  if (input.projectId !== undefined) {
    // Only when it changes: a task on a project since archived could otherwise never be saved again.
    if (input.projectId && input.projectId !== existing.projectId) {
      await assertProjectInClient(user.workspaceId, existing.clientId, input.projectId);
    }
    data.projectId = input.projectId || null;
  }
  if (input.dueDate !== undefined) data.dueDate = input.dueDate ? new Date(input.dueDate) : null;
  Object.assign(data, cardFieldsData(input));
  if (input.productCardId !== undefined) data.productCardId = input.productCardId || null;
  if (input.archived !== undefined) data.archivedAt = input.archived ? new Date() : null;
  if (input.flag !== undefined) {
    if (input.flag === null) {
      data.flaggedAt = null;
      data.flagNote = null;
      data.flaggedBy = { disconnect: true };
    } else {
      // Re-flagging keeps the original time and who flagged it; only the note changes.
      if (!existing.flaggedAt) {
        data.flaggedAt = new Date();
        data.flaggedBy = { connect: { id: user.id } };
      }
      data.flagNote = input.flag.note?.trim().slice(0, 500) || null;
    }
  }
  if (input.blockedReason !== undefined) {
    const reason = input.blockedReason?.trim() || null;
    data.blockedReason = reason;
    // Stamp blockedAt only when newly blocking: re-saving a task that was already blocked must
    // not make it look blocked since just now. Clearing the block wipes the timestamp AND the
    // client's response (fresh slate — no stale reply lingering on an unblocked task).
    if (reason) {
      if (!existing.blockedAt) data.blockedAt = new Date();
      // A changed question needs a fresh answer: the client's reply was to the old wording.
      // The task was blocked all along, so blockedAt stays as it was.
      if (reason !== (existing.blockedReason?.trim() || null)) {
        data.blockedResponse = null;
        data.blockedResponseAt = null;
      }
    } else {
      data.blockedAt = null;
      data.blockedResponse = null;
      data.blockedResponseAt = null;
    }
  }
  if (input.status !== undefined && input.status !== existing.status) {
    data.status = input.status;
    Object.assign(data, statusTimestamps(existing.status as TaskStatus, input.status, existing));
  }

  const row = await prisma.task.update({ where: { id }, data, include: taskInclude });

  // Reassigning the parent task also reassigns its direct subtasks — "the main
  // task is assigned to a user, all of its subtasks should be assigned too".
  if (input.assigneeIds !== undefined) {
    const subtasks = await prisma.task.findMany({ where: { parentId: id }, select: { id: true } });
    if (subtasks.length > 0) {
      await Promise.all(
        subtasks.map((s) =>
          prisma.task.update({
            where: { id: s.id },
            data: {
              assignees: { set: input.assigneeIds!.map((aid) => ({ id: aid })) },
              updatedAt: new Date(),
              assignee: { disconnect: true },
            },
          }),
        ),
      );
    }
  }

  // Notify newly-added assignees (excluding the actor and anyone already assigned).
  if (input.assigneeIds !== undefined) {
    const prior = new Set(
      existing.assignees.length > 0
        ? existing.assignees.map((a) => a.id)
        : existing.assigneeId
          ? [existing.assigneeId]
          : [],
    );
    const added = input.assigneeIds.filter((aid) => !prior.has(aid) && aid !== user.id);
    if (added.length > 0) {
      dispatchNotification({
        event: "tasks.assigned",
        workspaceId: user.workspaceId,
        actorId: user.id,
        target: { kind: "users", userIds: added },
        clientId: existing.clientId,
        title: assignedTitle(1),
        titleForCount: assignedTitle,
        body: row.title,
        actionUrl: clientTasksUrl(row.client.slug),
        groupKey: `tasks.assigned:${row.client.id}`,
        metadata: { taskIds: [row.id] },
      });
    }
  }

  // Notify the task's assignees when its status changes (excluding the actor).
  if (input.status !== undefined && input.status !== existing.status) {
    const recipients = row.assignees.map((a) => a.id).filter((aid) => aid !== user.id);
    if (recipients.length > 0) {
      dispatchNotification({
        event: "tasks.status_changed",
        workspaceId: user.workspaceId,
        actorId: user.id,
        target: { kind: "users", userIds: recipients },
        clientId: row.clientId,
        title: `"${row.title}" → ${TASK_STATUS_LABELS[input.status]}`,
        actionUrl: clientTasksUrl(row.client.slug),
        groupKey: `tasks.status_changed:${row.id}`,
        metadata: { taskId: row.id, status: input.status },
      });
    }
  }

  const [task] = await attachScribeSources(user.workspaceId, [taskRowToDTO(row)]);
  return task;
}

/** Keys closer than this are treated as equal: no midpoint fits between them. */
const ORDER_KEY_EPSILON = 1e-6;
/** The gap between cards when a lane's keys are re-spaced. */
const ORDER_KEY_SPACING = 1000;

/**
 * §430: the board drops a card at the midpoint of its neighbours' keys, and new cards take
 * max + 1 with no lock, so two cards can share a key. A drop between them then asks for that
 * same key, and the move saved but the card never moved. When the requested key collides with
 * (or sits within ORDER_KEY_EPSILON of) a card already in the lane, every card in the lane is
 * given a fresh key, ORDER_KEY_SPACING apart in the board's own order (key, then created), with
 * the moved card placed before `beforeId` when the board names the card it dropped onto, else
 * after every card with a lower key. Returns null when the requested key is fine as it is.
 */
async function respacedLane(
  clientId: string,
  movedId: string,
  status: TaskStatus,
  boardColumnId: string | null,
  columns: readonly BoardColumnDef[],
  orderKey: number,
  beforeId: string | null,
): Promise<{ orderKey: number; others: Array<{ id: string; orderKey: number }> } | null> {
  // The lane as the board draws it (laneKeyFor): a status's default column also holds the
  // cards with no column, or one that has since gone.
  const target = laneKeyFor({ status, boardColumnId }, columns);
  const inStatus = await prisma.task.findMany({
    where: { clientId, status, parentId: null, archivedAt: null, id: { not: movedId } },
    orderBy: [{ orderKey: "asc" }, { createdAt: "asc" }],
    select: { id: true, orderKey: true, status: true, boardColumnId: true },
  });
  const lane = inStatus.filter((t) => laneKeyFor({ status: t.status as TaskStatus, boardColumnId: t.boardColumnId }, columns) === target);
  return planLaneRespace(lane, movedId, orderKey, beforeId);
}

/** The pure half of respacedLane: `lane` is the other cards in board order. Exported for tests. */
export function planLaneRespace(
  lane: ReadonlyArray<{ id: string; orderKey: number }>,
  movedId: string,
  orderKey: number,
  beforeId: string | null,
): { orderKey: number; others: Array<{ id: string; orderKey: number }> } | null {
  if (!lane.some((t) => Math.abs(t.orderKey - orderKey) < ORDER_KEY_EPSILON)) return null;
  const named = beforeId ? lane.findIndex((t) => t.id === beforeId) : -1;
  const index = named !== -1 ? named : lane.filter((t) => t.orderKey < orderKey - ORDER_KEY_EPSILON).length;
  const ids = [...lane.slice(0, index).map((t) => t.id), movedId, ...lane.slice(index).map((t) => t.id)];
  const keyed = ids.map((tid, i) => ({ id: tid, orderKey: (i + 1) * ORDER_KEY_SPACING }));
  return { orderKey: keyed[index].orderKey, others: keyed.filter((k) => k.id !== movedId) };
}

/** Drag move: set status + fractional order key, stamping timestamps. */
export async function moveTask(
  user: EffectiveUser,
  id: string,
  input: { status: TaskStatus; orderKey: number; boardColumnId?: string | null; beforeId?: string | null },
): Promise<TaskDTO> {
  const existing = await prisma.task.findFirst({
    where: { id, workspaceId: user.workspaceId },
    select: { clientId: true, status: true, startedAt: true, client: { select: { taskBoardColumns: true } } },
  });
  if (!existing) throw new ForbiddenError("Task not found");
  await assertClientInScope(user, existing.clientId);

  // Only a column this client has, inside the status being moved to.
  const columns = parseBoardColumns(existing.client.taskBoardColumns);
  const column = input.boardColumnId ? columns.find((c) => c.id === input.boardColumnId) : undefined;
  if (input.boardColumnId && (!column || column.stage !== input.status)) {
    throw new BoardColumnError("That column isn't on this board any more. Refresh and try again.");
  }

  const data = {
    status: input.status,
    ...statusTimestamps(existing.status as TaskStatus, input.status, existing),
    boardColumnId: column?.id ?? null,
  };
  const respaced = await respacedLane(existing.clientId, id, input.status, column?.id ?? null, columns, input.orderKey, input.beforeId ?? null);
  const row = respaced
    ? (
        await prisma.$transaction([
          ...respaced.others.map((o) => prisma.task.update({ where: { id: o.id }, data: { orderKey: o.orderKey }, select: { id: true } })),
          prisma.task.update({ where: { id }, data: { ...data, orderKey: respaced.orderKey }, include: taskInclude }),
        ])
      ).at(-1) as TaskRow
    : await prisma.task.update({ where: { id }, data: { ...data, orderKey: input.orderKey }, include: taskInclude });

  if (input.status !== existing.status) {
    const recipients = row.assignees.map((a) => a.id).filter((aid) => aid !== user.id);
    if (recipients.length > 0) {
      dispatchNotification({
        event: "tasks.status_changed",
        workspaceId: user.workspaceId,
        actorId: user.id,
        target: { kind: "users", userIds: recipients },
        clientId: row.clientId,
        title: `"${row.title}" → ${TASK_STATUS_LABELS[input.status]}`,
        actionUrl: clientTasksUrl(row.client.slug),
        groupKey: `tasks.status_changed:${row.id}`,
        metadata: { taskId: row.id, status: input.status },
      });
    }
  }

  const [moved] = await attachCardInfo(user.workspaceId, [taskRowToDTO(row)]);
  return moved;
}

/**
 * Move one of the caller's own tasks to the end of another status, with everything `moveTask`
 * does. Returns the status it was in, or null when it isn't theirs (§465).
 */
export async function moveMyTask(user: EffectiveUser, id: string, status: TaskStatus): Promise<TaskStatus | null> {
  const task = await prisma.task.findFirst({
    where: { ...(await clientScopeWhere(user)), ...mineWhere(user), id },
    select: { clientId: true, status: true },
  });
  if (!task) return null;
  if (task.status !== status) await moveTask(user, id, { status, orderKey: await nextOrderKey(user.workspaceId, task.clientId, status) });
  return task.status as TaskStatus;
}

/**
 * A client moving a card on their wiki Board (src/server/wiki-board.ts). The caller has already
 * checked the card is theirs, the lane exists, and the move doesn't cross into or out of Done.
 * Same status stamps as a team move; assignees are told, with the client named as the mover.
 */
export async function moveTaskForClient(
  taskId: string,
  input: {
    status: TaskStatus;
    orderKey: number;
    boardColumnId: string | null;
    movedBy: string;
    /**
     * What the caller checked the move against. The update only lands while the task is still on
     * this client, live and in this status; otherwise it changes nothing and this returns false,
     * so a client's drag never lands on a card someone else moved or archived meanwhile. The
     * client may move a card into and out of Done (Dan, Nov 2026).
     */
    expect: { clientId: string; fromStatus: TaskStatus };
  },
): Promise<boolean> {
  const existing = await prisma.task.findFirst({
    where: { id: taskId, clientId: input.expect.clientId, archivedAt: null },
    select: { status: true, startedAt: true },
  });
  if (!existing || existing.status !== input.expect.fromStatus) return false;
  const { count } = await prisma.task.updateMany({
    where: {
      id: taskId,
      clientId: input.expect.clientId,
      archivedAt: null,
      status: input.expect.fromStatus,
    },
    data: {
      status: input.status,
      orderKey: input.orderKey,
      ...statusTimestamps(existing.status as TaskStatus, input.status, existing),
      boardColumnId: input.boardColumnId,
    },
  });
  if (count === 0) return false;
  const row = await prisma.task.findUnique({
    where: { id: taskId },
    select: {
      id: true,
      title: true,
      workspaceId: true,
      clientId: true,
      client: { select: { slug: true } },
      assignees: { select: { id: true } },
    },
  });
  if (row && input.status !== existing.status && row.assignees.length > 0) {
    dispatchNotification({
      event: "tasks.status_changed",
      workspaceId: row.workspaceId,
      target: { kind: "users", userIds: row.assignees.map((a) => a.id) },
      clientId: row.clientId,
      title: `"${row.title}" → ${TASK_STATUS_LABELS[input.status]} (moved by ${input.movedBy})`,
      actionUrl: clientTasksUrl(row.client.slug),
      groupKey: `tasks.status_changed:${row.id}`,
      metadata: { taskId: row.id, status: input.status },
    });
  }
  return true;
}

export async function deleteTask(user: EffectiveUser, id: string): Promise<void> {
  const existing = await prisma.task.findFirst({
    where: { id, workspaceId: user.workspaceId },
    select: { clientId: true },
  });
  if (!existing) throw new ForbiddenError("Task not found");
  await assertClientInScope(user, existing.clientId);
  // Deleting a product card leaves the dev tasks that delivered it exactly where they are:
  // they just stop pointing at it. Archiving a card does not unlink (it can be restored).
  await prisma.$transaction([
    prisma.task.updateMany({ where: { workspaceId: user.workspaceId, productCardId: id }, data: { productCardId: null } }),
    prisma.task.delete({ where: { id } }),
  ]);
}

// ─── Batch (select-all + bulk edit/delete) ───────────────────────────────────

export interface TaskBatchPatch {
  status?: TaskStatus;
  priority?: TaskPriority;
  assigneeIds?: string[];
  featureBlockId?: string | null;
  releaseId?: string | null;
  dueDate?: string | null;
  archived?: boolean;
  itemType?: string | null;
  tier?: string | null;
  area?: string | null;
  /** The card every selected task delivers; null unlinks. One client only. */
  productCardId?: string | null;
}

/** Load the requested tasks that exist in this workspace; throw if any is out of scope. */
async function loadTasksInScope(
  user: EffectiveUser,
  ids: string[],
): Promise<{ id: string; clientId: string; status: string; startedAt: Date | null; itemType: string | null }[]> {
  const rows = await prisma.task.findMany({
    where: { id: { in: ids }, workspaceId: user.workspaceId },
    select: { id: true, clientId: true, status: true, startedAt: true, itemType: true },
  });
  if (!canSeeAllClients(user)) {
    const allowed = new Set(await assignedClientIds(user));
    for (const r of rows) {
      if (!allowed.has(r.clientId)) throw new ForbiddenError("A selected task is outside your clients");
    }
  }
  return rows;
}

/** Apply one patch to many tasks. Loops (relation `set` + per-row status stamps can't updateMany). */
export async function batchUpdateTasks(
  user: EffectiveUser,
  ids: string[],
  patch: TaskBatchPatch,
): Promise<{ updated: number }> {
  if (!ids.length) return { updated: 0 };
  const rows = await loadTasksInScope(user, ids);
  if (!rows.length) return { updated: 0 };

  // A feature block belongs to ONE client — only valid when every selected task shares it.
  if (patch.featureBlockId) {
    const clientsInSelection = new Set(rows.map((r) => r.clientId));
    if (clientsInSelection.size > 1) {
      throw new ForbiddenError("Selected tasks span multiple clients — can't move them into one block");
    }
    await assertBlockInClient(user.workspaceId, rows[0].clientId, patch.featureBlockId);
  }
  // A release belongs to ONE client too.
  if (patch.releaseId) {
    const clientsInSelection = new Set(rows.map((r) => r.clientId));
    if (clientsInSelection.size > 1) {
      throw new ForbiddenError("Selected tasks span multiple clients — can't put them in one release");
    }
    await assertReleaseInClient(user.workspaceId, rows[0].clientId, patch.releaseId);
  }
  // Linking to a card: one client, and every selected task must be allowed to deliver it.
  if (patch.productCardId) {
    if (new Set(rows.map((r) => r.clientId)).size > 1) {
      throw new ProductCardLinkError("Selected tasks span multiple clients, so they can't deliver one card.");
    }
    const nextType = (r: { itemType: string | null }) => (patch.itemType !== undefined ? patch.itemType || null : r.itemType);
    for (const r of rows) {
      await assertCardLink(user.workspaceId, { id: r.id, clientId: r.clientId, isCard: isProductCard({ itemType: nextType(r) }) }, patch.productCardId);
    }
  }
  if (patch.itemType === null || patch.itemType === "") {
    for (const r of rows) if (r.itemType) await assertNotLinkedTo(user.workspaceId, r.id);
  }

  if (patch.assigneeIds !== undefined) await assertAssigneesInWorkspace(user.workspaceId, patch.assigneeIds);

  let updated = 0;
  for (const r of rows) {
    const data: Prisma.TaskUpdateInput = {};
    if (patch.priority !== undefined) data.priority = patch.priority;
    if (patch.dueDate !== undefined) data.dueDate = patch.dueDate ? new Date(patch.dueDate) : null;
    if (patch.archived !== undefined) data.archivedAt = patch.archived ? new Date() : null;
    if (patch.assigneeIds !== undefined) {
      data.assignees = { set: patch.assigneeIds.map((id) => ({ id })) };
      data.updatedAt = new Date();
      data.assignee = { disconnect: true };
    }
    if (patch.featureBlockId !== undefined) {
      data.featureBlock = patch.featureBlockId
        ? { connect: { id: patch.featureBlockId } }
        : { disconnect: true };
    }
    if (patch.releaseId !== undefined) {
      data.release = patch.releaseId ? { connect: { id: patch.releaseId } } : { disconnect: true };
    }
    Object.assign(data, cardFieldsData(patch));
    if (patch.productCardId !== undefined) data.productCardId = patch.productCardId || null;
    if (patch.status !== undefined && patch.status !== r.status) {
      data.status = patch.status;
      Object.assign(data, statusTimestamps(r.status as TaskStatus, patch.status, r));
    }
    if (Object.keys(data).length === 0) continue;
    await prisma.task.update({ where: { id: r.id }, data });
    updated++;
  }
  return { updated };
}

export async function batchDeleteTasks(user: EffectiveUser, ids: string[]): Promise<{ deleted: number }> {
  if (!ids.length) return { deleted: 0 };
  const rows = await loadTasksInScope(user, ids);
  if (!rows.length) return { deleted: 0 };
  const deleting = rows.map((r) => r.id);
  // Dev tasks of a deleted card stay; they just stop pointing at it (see deleteTask).
  const [, res] = await prisma.$transaction([
    prisma.task.updateMany({
      where: { workspaceId: user.workspaceId, productCardId: { in: deleting }, id: { notIn: deleting } },
      data: { productCardId: null },
    }),
    prisma.task.deleteMany({ where: { id: { in: deleting } } }),
  ]);
  return { deleted: res.count };
}

/**
 * Auto-archive tasks that have been DONE for longer than `olderThanDays` (default 30) and aren't
 * already archived. Keeps the active board self-cleaning. Workspace-wide (the cron runs system-side);
 * never deletes. Returns the count archived.
 */
export async function autoArchiveDoneTasks(olderThanDays = 30): Promise<{ archived: number }> {
  const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);
  const res = await prisma.task.updateMany({
    where: {
      status: "DONE",
      archivedAt: null,
      // Never a product card (§124): a card is the client's record of what their product does, and
      // Live Features is a column they read. Archiving it after 30 days would empty that column
      // overnight. Cards are archived by a person, or not at all.
      itemType: null,
      // Completed >N days ago — OR, for imported/legacy done tasks that never got
      // a completedAt (bulk-imported as DONE), untouched for >N days. Without the
      // second clause those dateless done tasks never archive and pile up on the
      // board forever (exactly what happened after the ClickUp import).
      OR: [
        { completedAt: { not: null, lt: cutoff } },
        { completedAt: null, updatedAt: { lt: cutoff } },
      ],
    },
    data: { archivedAt: new Date() },
  });
  return { archived: res.count };
}

/**
 * Client responds to a blocker from the public wiki. Records the reply on the task and pings
 * the assignees (in-app). No-op if the task isn't (or is no longer) blocked. Caller (the public
 * wiki route) has already verified the task belongs to the token's wiki + the access cookie.
 */
export async function respondToWikiBlocker(taskId: string, response: string | null): Promise<void> {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: {
      id: true,
      title: true,
      workspaceId: true,
      clientId: true,
      blockedReason: true,
      assigneeId: true,
      assignees: { select: { id: true } },
      client: { select: { slug: true } },
    },
  });
  if (!task || !task.blockedReason) return; // unblocked or gone — nothing to record
  await prisma.task.update({
    where: { id: taskId },
    data: { blockedResponse: response?.trim() || null, blockedResponseAt: new Date() },
  });
  const assigneeIds =
    task.assignees.length > 0
      ? task.assignees.map((a) => a.id)
      : task.assigneeId
        ? [task.assigneeId]
        : [];
  if (assigneeIds.length > 0) {
    dispatchNotification({
      event: "tasks.blocker_response",
      workspaceId: task.workspaceId,
      target: { kind: "users", userIds: assigneeIds },
      clientId: task.clientId,
      title: "Client responded to a blocker",
      body: task.title,
      actionUrl: clientTasksUrl(task.client.slug),
      groupKey: "tasks.blocker_response",
      metadata: { taskIds: [task.id] },
    });
  }
}

/**
 * Bulk-create tasks for one client from a single source (Pulse scan, etc.).
 * Title-deduped against existing tasks that share the same `metadata.source` so
 * re-pushing a scan's action plan never double-creates. Returns created + skipped counts.
 */
export async function batchCreateTasks(
  user: EffectiveUser,
  clientId: string,
  tasks: Array<{
    title: string;
    description?: string | null;
    status?: TaskStatus;
    priority?: TaskPriority;
    metadata?: Record<string, unknown> | null;
  }>,
): Promise<{ created: number; skipped: number; tasks: TaskDTO[] }> {
  await assertClientInScope(user, clientId);
  if (!tasks.length) return { created: 0, skipped: 0, tasks: [] };

  // The source key these tasks come from (all in one batch share it). Used for
  // dedup so re-pushing the same scan plan is idempotent.
  const source = (tasks[0]?.metadata?.["source"] as string | undefined) ?? null;

  // Existing task titles for this client from the same source — for idempotent re-push.
  const existing = await prisma.task.findMany({
    where: { workspaceId: user.workspaceId, clientId },
    select: { title: true, metadata: true },
  });
  const existingTitles = new Set(
    existing
      .filter((t) => !source || metadataString(t.metadata as Record<string, unknown> | null, "source") === source)
      .map((t) => t.title.trim().toLowerCase()),
  );

  const created: TaskDTO[] = [];
  let skipped = 0;
  for (const input of tasks) {
    const titleKey = input.title.trim().toLowerCase();
    if (existingTitles.has(titleKey)) {
      skipped++;
      continue;
    }
    existingTitles.add(titleKey);
    const status = input.status ?? "BACKLOG";
    const ts = statusTimestamps(null, status, { startedAt: null });
    const row = await prisma.task.create({
      data: {
        workspaceId: user.workspaceId,
        clientId,
        createdById: user.id,
        title: input.title,
        description: input.description ?? null,
        status,
        priority: input.priority ?? "MEDIUM",
        orderKey: await nextOrderKey(user.workspaceId, clientId, status),
        startedAt: ts.startedAt ?? null,
        completedAt: ts.completedAt ?? null,
        ...(input.metadata != null ? { metadata: input.metadata as Prisma.InputJsonValue } : {}),
      },
      include: taskInclude,
    });
    created.push(taskRowToDTO(row));
  }
  return { created: created.length, skipped, tasks: created };
}

/**
 * After a Pulse re-scan: any non-DONE task created from a failing check whose
 * check now PASSes is auto-closed. Matched by `metadata.pulseCheckKey` within the
 * client (scan-id-agnostic, so a later scan closes tasks from an earlier one).
 * System-level (no EffectiveUser) — runs in the background scan pipeline.
 */
export async function reconcilePulseTasksAfterScan(
  workspaceId: string,
  clientId: string,
  passingCheckKeys: string[],
): Promise<{ closed: number }> {
  if (!passingCheckKeys.length) return { closed: 0 };
  const passing = new Set(passingCheckKeys);
  const open = await prisma.task.findMany({
    where: { workspaceId, clientId, status: { not: "DONE" } },
    select: { id: true, metadata: true },
  });
  const toClose = open
    .filter((t) => {
      const meta = t.metadata as Record<string, unknown> | null;
      if (metadataString(meta, "source") !== "pulse_scan") return false;
      const key = metadataString(meta, "pulseCheckKey");
      return key != null && passing.has(key);
    })
    .map((t) => t.id);
  if (!toClose.length) return { closed: 0 };
  const res = await prisma.task.updateMany({
    where: { id: { in: toClose } },
    data: { status: "DONE", completedAt: new Date() },
  });
  return { closed: res.count };
}

// ─── Notes ─────────────────────────────────────────────────────────────────

export async function listTaskComments(user: EffectiveUser, taskId: string): Promise<TaskCommentDTO[]> {
  const task = await prisma.task.findFirst({
    where: { id: taskId, workspaceId: user.workspaceId },
    select: { clientId: true },
  });
  if (!task) throw new ForbiddenError("Task not found");
  await assertClientInScope(user, task.clientId);
  // Bound the fetch: take the most recent 500 (desc) then restore chronological order. A
  // task realistically never reaches this, so it's a safety cap, not visible pagination.
  const rows = await prisma.taskComment.findMany({
    where: { taskId },
    orderBy: { createdAt: "desc" },
    take: 500,
    include: { author: { select: { id: true, name: true, email: true, avatarUrl: true } } },
  });
  return rows.reverse().map(commentRowToDTO);
}

export async function addTaskComment(
  user: EffectiveUser,
  taskId: string,
  body: string,
  /** Also add it to the client's own tool, where they'll read it (§483): only ever because the person writing it said so. */
  opts: { toClientTool?: boolean } = {},
): Promise<TaskCommentDTO> {
  const task = await prisma.task.findFirst({
    where: { id: taskId, workspaceId: user.workspaceId },
    select: {
      clientId: true,
      title: true,
      client: { select: { slug: true } },
      assigneeId: true,
      assignees: { select: { id: true } },
    },
  });
  if (!task) throw new ForbiddenError("Task not found");
  await assertClientInScope(user, task.clientId);

  // Resolve @mentions to real workspace members before persisting/notifying — a bad or
  // stale id in the token is silently dropped rather than trusted.
  const rawIds = extractMentionIds(body);
  let mentionIds: string[] = [];
  if (rawIds.length > 0) {
    const members = await prisma.workspaceMember.findMany({
      where: { workspaceId: user.workspaceId, userId: { in: rawIds }, ...ACTIVE_MEMBER },
      select: { userId: true },
    });
    const valid = new Set(members.map((m) => m.userId));
    mentionIds = rawIds.filter((id) => valid.has(id));
  }

  const sending = opts.toClientTool ? await import("@/server/integrations/comment-send") : null;
  const row = await prisma.taskComment.create({
    data: { taskId, authorId: user.id, body, mentions: mentionIds, ...(sending ? await sending.noteDestination(user, { id: taskId, clientId: task.clientId }) : {}) },
    include: { author: { select: { id: true, name: true, email: true, avatarUrl: true } } },
  });

  // Being @mentioned lands the note on that person's Desk (+ bell). Fire-and-forget:
  // the dispatcher excludes the author and respects each recipient's preferences.
  if (mentionIds.length > 0) {
    const actor = user.name?.trim() ? user.name : user.email;
    const preview = stripMentionTokens(body).trim().slice(0, 140);
    dispatchNotification({
      event: "tasks.mentioned",
      workspaceId: user.workspaceId,
      actorId: user.id,
      target: { kind: "users", userIds: mentionIds },
      title: `${actor} mentioned you on “${task.title}”`,
      body: preview || null,
      actionUrl: `/app/portal/${task.client.slug}/tasks?task=${taskId}`,
      clientId: task.clientId,
      groupKey: `task-mention:${taskId}`,
      metadata: { taskId, commentId: row.id, actorId: user.id },
    });
  }

  // Notify the task's assignees of the new comment (excluding the author and
  // anyone already @mentioned — they got the mention notification above).
  const assigneeIds = task.assignees.length > 0
    ? task.assignees.map((a) => a.id)
    : task.assigneeId
      ? [task.assigneeId]
      : [];
  const commentRecipients = assigneeIds.filter(
    (aid) => aid !== user.id && !mentionIds.includes(aid),
  );
  if (commentRecipients.length > 0) {
    dispatchNotification({
      event: "tasks.commented",
      workspaceId: user.workspaceId,
      actorId: user.id,
      target: { kind: "users", userIds: commentRecipients },
      clientId: task.clientId,
      title: `New comment on "${task.title}"`,
      titleForCount: (n) =>
        n === 1 ? `New comment on "${task.title}"` : `${n} new comments on "${task.title}"`,
      body: stripMentionTokens(body).trim().slice(0, 140),
      actionUrl: `/app/portal/${task.client.slug}/tasks?task=${taskId}`,
      groupKey: `tasks.commented:${taskId}`,
      metadata: { taskId, commentId: row.id },
    });
  }

  if (!sending) return commentRowToDTO(row);
  await sending.deliverNote(user, { id: taskId, clientId: task.clientId }, row.id);
  return commentRowToDTO(await prisma.taskComment.findUniqueOrThrow({ where: { id: row.id }, include: { author: { select: { id: true, name: true, email: true, avatarUrl: true } } } }));
}

// ─── Attachments ───────────────────────────────────────────────────────────

const ATTACHMENT_THUMB_SIZE = 320;

/** Attach a screenshot/image to a task. Bytes arrive pre-compressed client-side;
 * a small thumbnail is generated here for the attachments grid. */
export async function addTaskAttachment(
  user: EffectiveUser,
  taskId: string,
  bytes: Buffer,
  mime: string,
  filename: string | null,
): Promise<TaskAttachmentDTO> {
  const task = await prisma.task.findFirst({
    where: { id: taskId, workspaceId: user.workspaceId },
    select: { clientId: true },
  });
  if (!task) throw new ForbiddenError("Task not found");
  await assertClientInScope(user, task.clientId);

  const sharp = (await import("sharp")).default;
  let storedBytes = bytes;
  let storedMime = mime;
  // Transcode HEIC → JPEG (iOS screenshots/photos); browsers can't render HEIC.
  if (mime === "image/heic" || mime === "image/heif") {
    storedBytes = await sharp(bytes).rotate().jpeg({ quality: 85 }).toBuffer();
    storedMime = "image/jpeg";
  }
  const thumb = await sharp(storedBytes)
    .rotate()
    .resize(ATTACHMENT_THUMB_SIZE, ATTACHMENT_THUMB_SIZE, { fit: "inside" })
    .jpeg({ quality: 80 })
    .toBuffer();

  const row = await prisma.taskAttachment.create({
    data: {
      taskId,
      uploadedById: user.id,
      image: bytesForPrisma(storedBytes),
      thumb: bytesForPrisma(thumb),
      mime: storedMime,
      filename,
    },
    select: {
      id: true,
      taskId: true,
      mime: true,
      filename: true,
      createdAt: true,
      uploadedBy: userSelect,
    },
  });
  return attachmentRowToDTO(row);
}

/** Serve attachment bytes — the full image, or its thumb when `variant === "thumb"`. */
export async function getTaskAttachmentBytes(
  user: EffectiveUser,
  taskId: string,
  attachmentId: string,
  variant: "full" | "thumb" = "full",
): Promise<{ bytes: Buffer; mime: string } | null> {
  const task = await prisma.task.findFirst({
    where: { id: taskId, workspaceId: user.workspaceId },
    select: { clientId: true },
  });
  if (!task) throw new ForbiddenError("Task not found");
  await assertClientInScope(user, task.clientId);

  const row = await prisma.taskAttachment.findFirst({
    where: { id: attachmentId, taskId, removedAt: null },
    select: { image: true, thumb: true, mime: true },
  });
  if (!row) return null;
  if (variant === "thumb") {
    return { bytes: Buffer.from(row.thumb ?? row.image), mime: "image/jpeg" };
  }
  return { bytes: Buffer.from(row.image), mime: row.mime };
}

export async function deleteTaskAttachment(
  user: EffectiveUser,
  taskId: string,
  attachmentId: string,
): Promise<void> {
  const task = await prisma.task.findFirst({
    where: { id: taskId, workspaceId: user.workspaceId },
    select: { clientId: true },
  });
  if (!task) throw new ForbiddenError("Task not found");
  await assertClientInScope(user, task.clientId);

  const existing = await prisma.taskAttachment.findFirst({
    where: { id: attachmentId, taskId },
    select: { id: true },
  });
  if (!existing) throw new ForbiddenError("Attachment not found");
  await prisma.taskAttachment.delete({ where: { id: attachmentId } });
}
