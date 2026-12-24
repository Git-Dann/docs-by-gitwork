// Tasks — Portal task tracker + daily Slack standups.
//
// These shapes are the contract for the web app (and future iOS). All dates are
// ISO-8601 strings in UTC; clients localise for display.

export type TaskStatus = "BACKLOG" | "TODO" | "DOING" | "IN_REVIEW" | "UI_DONE" | "DONE";
export type TaskPriority = "LOW" | "MEDIUM" | "HIGH";
export type TaskLabel = "BACKEND" | "FRONTEND" | "UI_UX" | "RESEARCH" | "DESIGN" | "SUPPORT";

/** Board column order. "UI_DONE" is intentionally omitted — the "UI Done"
 *  column was removed (redundant; convey UI/backend/frontend via the task title
 *  or the UI/UX label). The status stays in the union/DB enum for legacy rows,
 *  which are coalesced to In Review on read (see taskRowToDTO), so it never
 *  appears as a column or a selectable status. */
export const TASK_STATUSES: TaskStatus[] = [
  "BACKLOG",
  "TODO",
  "DOING",
  "IN_REVIEW",
  "DONE",
];

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  BACKLOG: "Backlog",
  TODO: "To Do",
  DOING: "Doing",
  IN_REVIEW: "In Review",
  UI_DONE: "UI Done",
  DONE: "Done",
};

/** Per-status task counts for a Gantt block's status-composition bar fill.
 *  Coalesces the retired UI_DONE status into In Review — the same read-side
 *  rule `taskRowToDTO` applies (server/tasks.ts) — so a legacy row never shows
 *  up under a status the board no longer has. */
export function buildTaskStatusCounts(tasks: { status: TaskStatus }[]): Record<TaskStatus, number> {
  const counts = TASK_STATUSES.reduce(
    (acc, s) => ({ ...acc, [s]: 0 }),
    {} as Record<TaskStatus, number>,
  );
  for (const t of tasks) {
    const status = t.status === "UI_DONE" ? "IN_REVIEW" : t.status;
    counts[status] += 1;
  }
  return counts;
}

export const TASK_PRIORITIES: TaskPriority[] = ["LOW", "MEDIUM", "HIGH"];

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
};

export const TASK_LABELS: TaskLabel[] = ["BACKEND", "FRONTEND", "UI_UX", "RESEARCH", "DESIGN", "SUPPORT"];

export const TASK_LABEL_LABELS: Record<TaskLabel, string> = {
  BACKEND: "Backend",
  FRONTEND: "Frontend",
  UI_UX: "UI/UX Done",
  RESEARCH: "Research",
  DESIGN: "Design",
  SUPPORT: "Support",
};

export type TaskUserRef = { id: string; name: string; avatarUrl: string | null };
export type TaskClientRef = { id: string; name: string; slug: string };

export type TaskBlockRef = { id: string; name: string };

/** The release a task ships in (ClientRelease). See src/lib/tasks/releases.ts. */
export type TaskReleaseRef = {
  id: string;
  version: string;
  name: string | null;
  /** The number shown: the changelog version when the client numbers releases that way (§162). */
  displayVersion?: string;
};

/** A client's release, as the board and timeline read it. Dates are ISO strings. */
export type ReleaseDTO = {
  id: string;
  clientId: string;
  version: string;
  name: string | null;
  startDate: string | null;
  endDate: string | null;
  orderKey: number;
  /** The release document (http(s)), shown as "Release doc ↗" on the timeline. */
  docUrl: string | null;
  /** The client's project this release belongs to (CLAUDE.md §150). */
  projectId: string | null;
  /** The changelog version this release ships as ("2.0.4"), or null (§162). */
  changelogVersion: string | null;
  /** The number shown: `changelogVersion` when the client numbers releases by it, else `version`. */
  displayVersion: string;
  taskCount: number;
  doneCount: number;
};

export type TaskScribeSourceRef = {
  kind: "ACTION_ITEM" | "MANUAL";
  meetingId: string;
  meetingTitle: string;
  meetingStartedAt: string | null;
  actionItemId: string | null;
  actionTitle: string | null;
  actionText: string | null;
};

/** A team-visible "flag for follow-up" on a task (who, when, an optional note). */
export type TaskFlagDTO = {
  at: string;
  by: TaskUserRef | null;
  note: string | null;
};

export type TaskDTO = {
  id: string;
  workspaceId: string;
  client: TaskClientRef;
  assignees: TaskUserRef[];
  createdBy: TaskUserRef | null;
  featureBlock: TaskBlockRef | null;
  /** The release this task ships in, if any. */
  release: TaskReleaseRef | null;
  parentId: string | null;
  title: string;
  description: string | null;
  acceptanceCriteria: string | null;
  status: TaskStatus;
  /** The client's own board column, if any — see src/lib/tasks/board-columns.ts. */
  boardColumnId: string | null;
  priority: TaskPriority;
  /** Optional ticket-type tag (Backend/Frontend/UI-UX/Research/Design). */
  label: TaskLabel | null;
  orderKey: number;
  dueDate: string | null;
  startedAt: string | null;
  completedAt: string | null;
  /** Set when soft-archived (hidden from active views). Null = active. */
  archivedAt: string | null;
  /** Blocked flag — set = blocked waiting on the client; the text is the ask shown in the
   *  wiki Requests page. Null = not blocked. Orthogonal to `status`. */
  blockedReason: string | null;
  blockedAt: string | null;
  /** The client's reply from the public wiki (null until they respond). */
  blockedResponse: string | null;
  blockedResponseAt: string | null;
  /** Flagged for follow-up, or null. Optional so older DTO builders needn't send it. */
  flag?: TaskFlagDTO | null;
  commentCount: number;
  subtaskCount: number;
  subtaskDoneCount: number;
  attachmentCount: number;
  metadata: Record<string, unknown> | null;
  scribeSource: TaskScribeSourceRef | null;
  /** Product card fields (src/lib/tasks/product-cards.ts). A task with an itemType is a card. */
  itemType: string | null;
  tier: string | null;
  area: string | null;
  estimateHours: number | null;
  /** The item's id in an outside planning tool (e.g. "forge:247"). */
  externalRef: string | null;
  /** The named list this card is in on the client's board (e.g. "QA review: 20 Oct 2026") —
   *  what replaced Sheets (CLAUDE.md §127). Optional so older DTO builders needn't send it. */
  boardList?: string | null;
  /** The client's project this task belongs to directly (CLAUDE.md §150). Optional for older builders. */
  projectId?: string | null;
  /** The card this dev task delivers, if linked. */
  productCard: TaskCardRef | null;
  /** On a card: progress of its linked dev tasks. Null on a dev task, or a card with none linked. */
  cardProgress: { linked: number; done: number; doing: number } | null;
  /** The client's sign-off from their wiki Board, derived from their latest Approved / Changes
   *  needed (src/lib/wiki-board.ts). Null when they haven't signed it off either way. */
  clientSignOff: "approved" | "go_ahead" | "changes_requested" | null;
  createdAt: string;
  updatedAt: string;
};

/** The product card a dev task delivers. */
export type TaskCardRef = { id: string; title: string; itemType: string | null };

export type TaskCommentDTO = {
  id: string;
  taskId: string;
  author: TaskUserRef | null;
  body: string;
  /** User ids @mentioned in the note body (`@[Name](id)` tokens). */
  mentions: string[];
  createdAt: string;
  /** Written in the client's own tool, and by whom there (§483). Then `author` is null. */
  from: { tool: string; author: string } | null;
  /** Ours, and also sent to their tool. Null for a note that's only here, as nearly all are. */
  sent: { tool: string; state: "sending" | "sent" | "failed"; error: string | null } | null;
};

export type TaskAttachmentDTO = {
  id: string;
  taskId: string;
  uploadedBy: TaskUserRef | null;
  mime: string;
  filename: string | null;
  createdAt: string;
};

export type TaskDetailDTO = TaskDTO & {
  comments: TaskCommentDTO[];
  subtasks: TaskDTO[];
  attachments: TaskAttachmentDTO[];
};

/** Per-dev/day standup record. `id` is null before the first push of the day. */
export type DailyUpdateDTO = {
  id: string | null;
  workDate: string; // ISO date (UTC midnight)
  amPushedAt: string | null;
  pmPushedAt: string | null;
  weekPlan: string | null;
  note: string | null;
  /** Only set on a push response: how many client channels the update actually
   *  posted to. 0 means there was nothing to post (no matching tasks/channels),
   *  so the UI can say so honestly instead of a blanket "Pushed to Slack". */
  posted?: number;
  /** Only set on a push response: per-channel post failures (e.g. "external channel:
   *  not_in_channel"), so the UI can warn that a channel didn't receive the update. */
  slackFailures?: string[];
};

/** The dev's "My Day" standup surface. */
export type MyDayDTO = {
  date: string; // workDate ISO
  isMonday: boolean;
  update: DailyUpdateDTO;
  /** Prefilled "This week" suggestion (tasks due this ISO week) — editable before pushing. */
  suggestedWeekPlan: string;
  /** Assignee's in-progress work (DOING + IN_REVIEW) — the Slack "Doing" section. */
  doing: TaskDTO[];
  /** Tasks the dev completed today — the Slack "Done" section. */
  done: TaskDTO[];
  /** Assignee's not-yet-started work (TODO + BACKLOG) — for picking today's focus. */
  /** What a standup sent now would carry: the day's work with subtasks, which the lists above
   *  leave out. The preview shows this. */
  posting?: { doing: TaskDTO[]; done: TaskDTO[] };
  upcoming: TaskDTO[];
  /**
   * Planned (in a category), open tasks NOBODY is assigned to, on this developer's
   * clients — ranked, capped at 30. What they should pick up before creating new work.
   */
  fromPlan: TaskDTO[];
  /** How many such tasks exist in total (the list is capped). */
  fromPlanTotal: number;
};

/** One dev's row in the DevOps roll-up roster. */
export type RollupDevStatus = {
  user: TaskUserRef;
  amPushedAt: string | null;
  pmPushedAt: string | null;
  doingCount: number;
  doneCount: number;
};

export type RollupRosterDTO = {
  date: string;
  /** True when every active dev has pushed their PM update — gates Publish. */
  allPushed: boolean;
  devs: RollupDevStatus[];
};

// ─── Slack push (per-client "Push to Slack" composer + DevOps broadcast) ──────

/** How much of each task to render in a project-update Slack card. */
export type TaskCardDetail = "TITLES" | "TITLES_AND_DESCRIPTIONS";

/** Which status groups a project update may include. Mirrors the standup
 *  `partition()`: DOING = DOING|IN_REVIEW, DONE = completed *today* (see
 *  `isTaskDoneToday`), UPCOMING = TODO|BACKLOG. */
export const PROJECT_UPDATE_STATUS_GROUPS = ["DOING", "DONE", "UPCOMING"] as const;
export type ProjectUpdateStatusGroup = (typeof PROJECT_UPDATE_STATUS_GROUPS)[number];

/** True when a task is DONE and was completed within the current day (UTC-day
 *  boundaries, matching the standup's `isDoneOn`). The "Push to Slack" DONE group
 *  uses this so it shows only today's completions, not the whole all-time backlog.
 *  `now` is injectable for tests; defaults to the current time. */
export function isTaskDoneToday(
  task: Pick<TaskDTO, "status" | "completedAt">,
  now: Date = new Date(),
): boolean {
  if (task.status !== "DONE" || !task.completedAt) return false;
  const completed = new Date(task.completedAt).getTime();
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const end = start + 24 * 60 * 60 * 1000;
  return completed >= start && completed < end;
}

export const PROJECT_UPDATE_GROUP_LABELS: Record<ProjectUpdateStatusGroup, string> = {
  DOING: "In progress",
  DONE: "Done",
  UPCOMING: "Up next",
};

/** Per-dev saved defaults for the Tasks-page composer. Persisted on
 *  WorkspaceMember.slackPushPrefs. Category filter is an EXCLUDE-list so a newly
 *  created block is included by default rather than silently dropped; the
 *  sentinel "none" excludes tasks with no feature block. */
export type SlackPushPrefs = {
  detail: TaskCardDetail;
  statusGroups: ProjectUpdateStatusGroup[];
  excludedCategoryIds: string[];
  defaultNote: string | null;
};

export const DEFAULT_PUSH_PREFS: SlackPushPrefs = {
  detail: "TITLES",
  statusGroups: ["DOING", "DONE"],
  excludedCategoryIds: [],
  defaultNote: null,
};

/** Sentinel category id for tasks with no feature block (used in excludedCategoryIds
 *  and the composer's include-list). */
export const NO_CATEGORY_ID = "none";

export type ProjectUpdateInput = {
  clientId: string;
  /** Include-list of feature-block ids (plus NO_CATEGORY_ID). Undefined = all. */
  categoryIds?: string[];
  statusGroups?: ProjectUpdateStatusGroup[];
  detail?: TaskCardDetail;
  note?: string;
  /** Also stamp the dev's daily standup (shared green AM/PM dot). */
  markPhases?: ("AM" | "PM")[];
  /** Cross-post to the roll-up channel. */
  toRollup?: boolean;
  /** Persist the current selection as this dev's defaults. */
  saveAsDefaults?: boolean;
};

export type ProjectUpdateResult = {
  ok: boolean;
  channel: string | null;
  taskCount: number;
};

export type BroadcastInput = {
  clientIds: string[];
  message: string;
  /** Optional per-client message overrides (clientId → message). */
  perClientMessages?: Record<string, string>;
  toRollup?: boolean;
};

export type BroadcastResult = {
  ok: boolean;
  postedCount: number;
  channels: string[];
  /** Where Slack refused the post, by name. */
  failed: string[];
};

/** A recent ad-hoc Slack push, for the broadcast card's history line. */
export type SlackUpdateLogDTO = {
  id: string;
  kind: "PROJECT_UPDATE" | "BROADCAST";
  clientId: string | null;
  taskCount: number | null;
  createdAt: string;
};

/** Workspace-wide status counts (scoped to the caller's visible clients) — powers
 *  the HQ tasks widget without downloading every task row. */
export type TaskCounts = {
  counts: Record<TaskStatus, number>;
  total: number;
  /** total − DONE. */
  open: number;
};

/** Counts per status for the compact card on a client detail page. */
export type ClientTaskSummary = {
  clientId: string;
  counts: Record<TaskStatus, number>;
  total: number;
  /** Non-DONE total. */
  openTotal: number;
};

/** Dashboard "needs attention" aggregate, scoped to the caller's clients. */
export type TaskAttentionDTO = {
  /** Overdue, soonest-first, capped (full count in overdueCount). */
  overdue: TaskDTO[];
  overdueCount: number;
  /** Currently in progress (DOING / IN_REVIEW), soonest-due-first, capped. */
  doing: TaskDTO[];
  dueSoonCount: number;
  doingCount: number;
};

export type ClientAssignmentDTO = {
  clientId: string;
  clientName: string;
  clientSlug: string;
};

// ─── Feature blocks ("lists") + Gantt timeline ───────────────────────────────

/** Named accent keys for Gantt bars (resolved to colours in the component). */
export const FEATURE_BLOCK_COLORS = [
  "blue",
  "violet",
  "emerald",
  "amber",
  "rose",
  "slate",
] as const;
export type FeatureBlockColor = (typeof FEATURE_BLOCK_COLORS)[number];

export type FeatureBlockDTO = {
  id: string;
  clientId: string;
  name: string;
  description: string | null;
  /** Null until dated. A block with both dates renders as a Gantt bar. */
  startDate: string | null;
  endDate: string | null;
  orderKey: number;
  color: string | null;
  /** Total tasks in the block. */
  taskCount: number;
  /** Tasks in DONE. */
  doneCount: number;
  /** 0–100, rounded. */
  progress: number;
};

export type MilestoneDTO = {
  id: string;
  clientId: string;
  name: string;
  date: string;
  description: string | null;
  color: string | null;
};

/** Gantt zoom levels. */
export type GanttScale = "fit" | "week" | "month" | "quarter" | "half" | "year";

export const GANTT_SCALE_LABELS: Record<GanttScale, string> = {
  fit: "Fit",
  week: "Week",
  month: "Month",
  quarter: "Quarter",
  half: "6 months",
  year: "Year",
};

/** Per-client share status for the public timeline. */
export type TimelineShareDTO = {
  enabled: boolean;
  /** Null until first enabled. */
  token: string | null;
  /** Absolute public URL, or null when never shared. */
  url: string | null;
};

/** Read-only public timeline (client-facing): blocks + task names, no internals. */
export type PublicTimelineBlock = {
  id: string;
  name: string;
  description: string | null;
  startDate: string;
  endDate: string;
  /** True when the dates are estimated from task due dates (src/lib/gantt-span.ts). */
  estimated: boolean;
  color: string | null;
  progress: number;
  /** `id` opens the task's card (`PublicTimelineDTO.cards`, §439). */
  tasks: { id?: string; title: string; done: boolean }[];
  statusCounts: Record<TaskStatus, number>;
  /** Releases only: the release document. The client's own doc, so client-safe. */
  docUrl?: string | null;
};

export type PublicTimelineMilestone = {
  id: string;
  name: string;
  date: string;
  color: string | null;
};

export type PublicTimelineDTO = {
  clientName: string;
  generatedAt: string;
  /** Project completion by the one rule (`projectProgress`); null when there is nothing to count. */
  overallPercent: number | null;
  blocks: PublicTimelineBlock[];
  /** The same view grouped by release, client-safe fields only. Empty when there are none. */
  releases: PublicTimelineBlock[];
  milestones: PublicTimelineMilestone[];
  /**
   * The client's copy of each listed task's card, by id (§439): the same copy their wiki Board
   * gets (`loadTimelineCards`), so a dev task carries no description. Absent if it failed to load.
   */
  cards?: Record<string, import("@/types/wiki-board").WikiBoardCard>;
  cardReleases?: import("@/types/wiki-board").WikiTimelineRelease[];
};
