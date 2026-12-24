/**
 * wiki.ts — Client Knowledge Wiki server module
 *
 * Handles the per-client wiki: documentation pages, app-store listing pages,
 * changelog entries, and course requests. Public read is token-gated (same pattern as
 * design-system `shareToken`).
 */

import { ensureReleaseForChangelogEntry } from "@/server/release-changelog-sync";
import { releaseLabel, releaseProgress, releaseSpan, releaseStatusCounts, safeReleaseDocUrl, sortReleases } from "@/lib/tasks/releases";
import { publicTeamAvatarUrl } from "@/lib/wiki-team-avatar";
import { pickProfileRecord, wikiTeamProfileOf, type WikiTeamProfile } from "@/lib/wiki-team-profile";
import { readTeamChart, teamMemberKey } from "@/lib/wiki-team-chart";
import { randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { currentPlacementWhere } from "@/lib/staff";
import { loadClientStandups } from "@/server/wiki-standups";
import type { StandupFeed } from "@/lib/wiki-standups";
import { bytesForPrisma } from "@/lib/prisma-bytes";
import { dispatchNotification } from "@/server/notifications";
import { assertAssigneesInWorkspace } from "@/server/tasks";
import type {
  WikiPageType,
  WikiPlatform,
  WikiEntryStatus,
  CourseRequestStatus,
  WikiIntakeItemStatus,
  WikiIntakeItemType,
  WikiIntakeCommentAuthorKind,
  TaskPriority,
} from "@prisma/client";
import type { DesignTokens } from "@/types/design-tokens";
import { buildTaskStatusCounts, type TaskLabel, type TaskStatus } from "@/types/tasks";
import { deriveRequestStage, type RequestStage } from "@/lib/wiki-request-stage";
import { commentPermissions, type CommentViewer } from "@/lib/wiki-comment-permissions";
import {
  resolveIntakeCategories,
  typeForCategory,
  usesDefaultCategories,
  validateIntakeCategories,
  type IntakeCategory,
} from "@/lib/wiki-intake-categories";
import { loadWikiMonitors, type WikiMonitorsSection } from "./wiki-monitors";
import { clientVisibleIncidents, clientVisibleMonitors } from "@/lib/monitor-environment";
import { publicIncident } from "@/lib/monitor-incidents";
import { assertWithinIntakeQuota } from "./wiki-intake-limit";
import { deliverIntakeWebhook } from "./wiki-intake-webhook";
import {
  notifyClientSlackChangelogApproved,
  notifyClientSlackChangelogPending,
  notifyClientSlackNewRequests,
} from "./wiki-slack-notify";
import { loadWikiDocuments, type WikiDocumentsSection } from "./wiki-documents";
import { liteCodeHandover, loadWikiCodeHandover, type WikiCodeHandoverSection } from "./wiki-code";
import { loadWikiInsights, type WikiInsightsSection } from "./wiki-insights";
import { loadWikiCosts } from "./wiki-costs";
import { EMPTY_ESTIMATES, loadWikiEstimates } from "./wiki-estimates";
import { EMPTY_COMPARISONS, loadWikiComparisons } from "./wiki-comparisons";
import { EMPTY_TEXT_PAGES, loadWikiTextPages } from "./wiki-text-pages";
import { EMPTY_BOARD, forPublicBoard, loadTimelineCards, loadWikiBoard, loadWikiBoardSkeleton, scopeBoardToSection } from "./wiki-board";
import { liteBoard } from "@/lib/wiki-board-summary";
import { isPublishable as isPublishableComparison } from "@/lib/wiki-comparisons";
import { clientVisibleSections } from "@/lib/wiki-client-visibility";
import { scopeWikiForClient } from "@/lib/wiki-client-scope";
import { readDefaultLayout, scopeDefaultLayout, STANDUPS_CARD, type DashboardLayout } from "@/lib/wiki-dashboard-layout";
import { EMPTY_METRICS, forPublicMetrics, loadWikiMetrics, type WikiMetricsSection } from "./wiki-metrics";
import { EMPTY_MEETINGS, loadWikiMeetings, type WikiMeetingsSection } from "./wiki-meetings";
import { loadWikiPlatforms } from "./wiki-platforms";
import { EMPTY_PLATFORMS, type WikiPlatformsSection } from "@/lib/wiki-platforms";
import { forPublicDrive, loadWikiDrive } from "./wiki-drive";
import { EMPTY_DRIVE, type WikiDriveSection } from "@/lib/client-drive";
import type { WikiEstimatesSection } from "@/types/wiki-estimates";
import type { WikiComparisonsSection } from "@/types/wiki-comparisons";
import type { WikiTextPagesSection } from "@/types/wiki-text-pages";
import type { WikiBoardCard, WikiBoardSection, WikiTimelineRelease } from "@/types/wiki-board";
import type { CostModel } from "@/types/wiki-costs";
import { loadWikiSupport, type WikiSupportSection } from "./wiki-support";
import { getLaunchpadByWikiId } from "./launchpad";
import type { LaunchpadDTO } from "@/types/launchpad";
import { blockSpan } from "@/lib/gantt-span";
import { parseFeedStatus, type CourseFeedStatus } from "@/lib/wedge-course-feed-status";
import type { StoredMention } from "@/lib/wiki-mentions";
import { deleteStoredUpload, placeUpload, readStoredUpload } from "./blob-storage";

// ─── DTOs ─────────────────────────────────────────────────────────────────────

export interface WikiPageRecord {
  id: string;
  type: WikiPageType;
  title: string;
  content: unknown;
  sortOrder: number;
  updatedAt: string;
}

export interface ChangelogEntryRecord {
  id: string;
  platform: string; // WikiPlatform
  version: string;
  title: string;
  body: string | null;
  releasedAt: string | null;
  createdAt: string;
  /** "PENDING" | "APPROVED" */
  status: string;
  /** When it was approved, and the name of whoever approved it (client or teammate). */
  approvedAt: string | null;
  approvedByName: string | null;
}

export { countCourseRequests, type CourseRequestCounts } from "@/lib/course-request-counts";
import { countCourseRequests, type CourseRequestCounts } from "@/lib/course-request-counts";
import { EMPTY_UPDATES_SUMMARY, type WikiUpdatesSummary } from "@/lib/wiki-updates";
import { loadWikiUpdatesSummary } from "@/server/wiki-updates";
import { placementAvatarUrl } from "@/lib/client-developers";
import { isGitworkWorkspace } from "@/server/workspaces/home";

export interface CourseRequestRecord {
  id: string;
  courseName: string;
  country: string | null;
  /** "NEW" | "SENT" | "ADDED" | "REJECTED" */
  status: string;
  notes: string | null;
  sourceConversationId: string | null;
  /** ISO timestamp when status was last set to SENT; null for pre-existing rows. */
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A blocked task surfaced to the client in the Requests section. Client-safe: the ask,
 *  the block age, and the client's own reply — never assignees or internal task fields. */
export interface WikiBlockerRecord {
  taskId: string;
  title: string;
  /** The dev's "what we need from you" ask. */
  blockedReason: string;
  blockedAt: string | null;
  /** Optional feature-block/category name for context. */
  category: string | null;
  /** The client's reply + when (null until they respond). */
  blockedResponse: string | null;
  blockedResponseAt: string | null;
}

export interface WikiIntakeItemRecord {
  id: string;
  type: WikiIntakeItemType;
  title: string;
  description: string | null;
  priority: TaskPriority;
  status: WikiIntakeItemStatus;
  requestedBy: string | null;
  externalRef: string | null;
  /** The dev-facing label (Backend/Frontend/UI-UX/Research/Design) — the same
   *  taxonomy Task.label uses, carried onto the task a request is promoted to. */
  label: TaskLabel | null;
  /** Which of the client's own categories was picked (null → none/default). */
  categoryId: string | null;
  /** The category's label when raised — fallback if it's since been deleted. */
  categoryLabel: string | null;
  /** Deep link back to the item in the client's own tracker (API-supplied). */
  externalUrl: string | null;
  /** Screenshot/attachment links supplied by the API (http(s) only). */
  attachmentUrls: string[];
  source: string | null;
  taskId: string | null;
  /** The Plan release this request is for (§239), or null. Shown on the Timeline under it. */
  /** The release it's for (§239), shown on the Timeline under it. */
  releaseId?: string | null;
  /**
   * The linked task's live board column, or null when none could be established —
   * either nothing has been promoted yet, or `taskId` points at a task that has since
   * been deleted (it is a loose id with no FK, so that dangles).
   *
   * Populated only on the list path, which batch-reads the tasks. A single-item
   * response after a create/update/promote leaves it null and the client's query
   * invalidation refetches the list a moment later — so the worst case is one render
   * of a slightly conservative stage, never an invented one.
   */
  taskStatus: TaskStatus | null;
  /**
   * Where this request has actually got to, in the client's language. DERIVED from
   * `status` + `taskStatus` on every read and never stored — see
   * src/lib/wiki-request-stage.ts for why a stored copy would go stale silently.
   */
  stage: RequestStage;
  /** True when an image is attached — bytes are served via a separate route. */
  hasImage: boolean;
  imageFilename: string | null;
  /** Free-text device/OS context supplied with the report (both optional). */
  device: string | null;
  osVersion: string | null;
  createdAt: string;
  updatedAt: string;
  /** Reply thread — either side (Gitwork team or the client) can add to it. */
  comments: WikiIntakeCommentRecord[];
}

export interface WikiIntakeCommentRecord {
  id: string;
  authorKind: "TEAM" | "CLIENT";
  authorName: string;
  body: string;
  /** People @mentioned in this reply — see src/lib/wiki-mentions.ts. */
  mentions: StoredMention[];
  createdAt: string;
  /** When the author last edited it, or null. */
  editedAt: string | null;
  /** Soft-deleted: body, mentions and image are blanked server-side — render "Reply deleted". */
  deleted: boolean;
  /** A screenshot is attached — bytes are served by the comment image route. */
  hasImage: boolean;
  imageFilename: string | null;
  /** Whether the CURRENT viewer may edit / delete this reply. Always false as built;
   *  set per request by `applyCommentViewer` (src/lib/wiki-comment-permissions.ts). */
  canEdit: boolean;
  canDelete: boolean;
}

/** A stored `mentions` Json value, read defensively: an older reply has none, and a
 *  malformed one must not take the thread down with it. */
function parseStoredMentions(raw: unknown): StoredMention[] {
  if (!Array.isArray(raw)) return [];
  const out: StoredMention[] = [];
  for (const m of raw) {
    if (!m || typeof m !== "object") continue;
    const { id, name, kind } = m as Record<string, unknown>;
    if (typeof id !== "string" || typeof name !== "string") continue;
    out.push({ id, name, kind: kind === "TEAM" ? "TEAM" : "CLIENT" });
  }
  return out;
}

/** A feature block rendered as a Gantt bar on the wiki Timeline page. */
/**
 * Where a row on the timeline came from.
 *
 * `null` means this client's own work — the overwhelmingly common case, and the
 * one that must stay visually unmarked so a wiki with no links looks exactly as
 * it always did. Anything borrowed from a linked client carries its name, because
 * a merged timeline that does not say whose work is whose is worse than two.
 */
export interface WikiSource {
  clientId: string;
  name: string;
}

export interface WikiTimelineBlock {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  color: string | null;
  progress: number;
  /**
   * ⚠️ `completedAt` / `startedAt` are REQUIRED, not optional-with-a-default.
   * RoundUp's "what we did last week" is derived from them, and §47.3 records what a
   * defaulting serializer over a narrowed `select` does: it turns a missing column into
   * a plausible value. Required means a caller that narrows the query is a compile
   * error rather than a page quietly reporting that nothing shipped.
   *
   * Still deliberately coarse for a client: title, done, and when — never assignee,
   * priority or the finer internal statuses.
   */
  tasks: WikiTimelineTask[];
  statusCounts: Record<TaskStatus, number>;
  /** True when the dates are estimated from task due dates rather than set on the block. */
  estimated: boolean;
  /** Releases only: the release document (the client's own doc, so client-safe). */
  docUrl?: string | null;
}

/** The client-safe grain: what, whether, and when. Never who or how urgent. */
export interface WikiTimelineTask {
  /** The task's id, so the Timeline can open its card (`WikiTimeline.cards`, §439). */
  id?: string;
  title: string;
  done: boolean;
  completedAt: string | null;
  startedAt: string | null;
}

export interface WikiTimelineMilestone {
  id: string;
  name: string;
  date: string;
  color: string | null;
}

/**
 * A linked client's delivery work, kept SEPARATE from this client's own.
 *
 * ⚠️ It is not loaded through `loadWikiTimeline`, and that is the whole point.
 * That loader drops any block it cannot give a span to — no dates on the block
 * and no due dates on its tasks — because it feeds a Gantt, and a bar with no
 * dates cannot be drawn. YG intelligence is exactly that shape: four blocks, 66
 * tasks, not one date between them. Merged into the Gantt it rendered as
 * nothing at all, which read as "the link is broken".
 *
 * A table needs no dates, so this keeps every block and the grouping with it.
 */
export interface WikiLinkedWork {
  source: WikiSource;
  /**
   * Gantt-shaped, with NULLABLE dates — which is the whole point. The chart draws
   * a rail row for every block and a bar only where there are dates, so a
   * workstream that is tracked but not scheduled appears as work with no date yet
   * rather than vanishing.
   */
  blocks: {
    id: string;
    name: string;
    color: string | null;
    startDate: string | null;
    endDate: string | null;
    /** Dates estimated from task due dates (blockSpan). False when set on the block,
     *  or when there are no dates at all. */
    estimated: boolean;
    progress: number;
    tasks: { title: string; done: boolean }[];
    statusCounts: Record<TaskStatus, number>;
  }[];
  /** Tasks belonging to no block at all. */
  looseTasks: { total: number; done: number };
  total: number;
  done: number;
}

export interface WikiTimeline {
  blocks: WikiTimelineBlock[];
  /**
   * The same work grouped by the release it ships in (ClientRelease), in release order,
   * with the same client-safe fields as `blocks`. Absent or empty when the client has no
   * releases, and the timeline then offers no Releases view.
   */
  releases?: WikiTimelineBlock[];
  /** Other clients' work, shown under this client's own. Empty unless linked. */
  linked?: WikiLinkedWork[];
  milestones: WikiTimelineMilestone[];
  /**
   * Live work that is NOT on the timeline above, and therefore was invisible to the
   * client until this field existed.
   *
   * ⚠️ Two ways a task falls out of `blocks`, and both were real on GAIA Bloom:
   *   1. it belongs to no feature block at all (6 of her tasks, including BOTH the
   *      ones actually in progress);
   *   2. its block has no resolvable dates, and the loader drops such blocks whole.
   *
   * The consequence was a client portal reporting 98% complete (46 of 47 block tasks)
   * while six items — two of them active — were counted nowhere. Every consumer that
   * reports "how much is done" must include these, which is why they are a named field
   * rather than folded into `blocks`: a synthetic block would have appeared as a phase
   * on the Gantt and in the Venn, which it is not.
   */
  unassigned: WikiTimelineTask[];
  /**
   * The client's copy of each task's card on `blocks` and `releases`, by task id (§439), for the
   * card the Gantt opens on a task: who's on it, its status, its acceptance criteria. Built by
   * `loadTimelineCards`, the same copy the client's Board gets, so a dev task carries no
   * description. Absent for linked clients' work.
   */
  cards?: Record<string, WikiBoardCard>;
  /** The releases those cards name, so a card can say when its release runs. */
  cardReleases?: WikiTimelineRelease[];
}

/** A team member (an active dev, or a product lead), for the dashboard hero stack and the Team page. */
export interface WikiTeamMember {
  name: string;
  initials: string;
  avatarUrl: string | null;
  /** Short tagline (≤25 chars) shown under the name on avatar hover. */
  bio: string | null;
  /** The top of their public profile, for the Team page (§356); see src/lib/wiki-team-profile.ts.
   *  Optional so fixtures and older readers without it still type. */
  profile?: WikiTeamProfile;
  /** Stable id on the Team chart: "u:<userId>" for a login, else "c:<staffRecordId>". A lead who is
   *  also placed has one key, so the chart shows them once. */
  key?: string;
  /** Their Staff manager's key, the chart's default line when this client sets none (§356). */
  managerKey?: string | null;
}

/** Production + staging links surfaced in the wiki header (from the featured platform). */
export interface WikiHeaderLinks {
  platformName: string;
  productionUrl: string | null;
  stagingUrl: string | null;
}

/** The client's design system, surfaced inside the wiki when it exists. */
export interface WikiDesignSystem {
  tokens: DesignTokens;
  logoUrl: string | null;
  showFoundryBranding: boolean;
  guidelinesEnabled: boolean;
}

export interface WikiDTO {
  id: string;
  clientId: string;
  clientName: string;
  clientSlug: string;
  /**
   * The client is in Gitwork's own workspace, so Gitwork-only sections (Big Wedge's course
   * requests and golf console) may show for it (§270). Optional for fixtures: missing reads as
   * true, and the server always sets it.
   */
  gitworkSections?: boolean;
  /** The client's website (from the Portal record), shown in the dashboard hero. */
  website: string | null;
  /** Primary contact pulled from the Portal record (null when none set). */
  contact: { name: string | null; email: string | null; phone: string | null } | null;
  shareToken: string | null;
  shareEnabled: boolean;
  /** Active changelog platforms. Defaults to ["IOS","ANDROID","WEB"] when unset. */
  platforms: string[];
  /** Per-page public share tokens, keyed by section (ia / dev-guide / api-docs / changelog etc.). */
  pageShares: Record<string, string>;
  /** Private sidebar sections the operator manually removed. */
  hiddenSections: string[];
  pages: WikiPageRecord[];
  changelog: ChangelogEntryRecord[];
  courseRequests: CourseRequestRecord[];
  /** How many course requests are in each status. Always filled, including when the list is
   *  left out (`getWikiBySlug(..., { courseRequests: false })`): Wedge has 5,000+ requests,
   *  which made every wiki page a 2 MB download, so the app loads the list on its own. */
  courseRequestCounts: CourseRequestCounts;
  /** The scheduled Big Wedge course-request feed's state (src/server/wedge-course-feed.ts).
   *  Null when it has never run — and ALWAYS null on a public read: it is our plumbing,
   *  not the client's business, and its errors name our own configuration. */
  courseFeed: CourseFeedStatus | null;
  /** The team's default dashboard arrangement for this client (Decision E); null = the code's.
   *  On the client's copy it names only cards the client has (`forPublic`). */
  dashboardLayout: DashboardLayout | null;
  /**
   * The sections a CLIENT can see, in the order their rail shows them.
   *
   * ⚠️ Present only on the client's copy (`forPublic`); the team's copy leaves it
   * undefined, because staff see a different and wider set (`availableSections` in
   * `wiki-workspace.tsx`). A reader must not treat an absent list as "no sections".
   *
   * It exists so a second reader of this wiki — the iOS app — stops reimplementing
   * `clientVisibleSections` and drifting from it. It had: a different order, and two
   * predicates that disagreed.
   */
  visibleSections?: string[];
  intakeItems: WikiIntakeItemRecord[];
  /** Whether the Requests (client intake) section is enabled for this wiki. */
  intakeEnabled: boolean;
  /** The categories a client picks from when raising a request. Resolved —
   *  always populated, falling back to the built-in four when this client has
   *  no custom list, so consumers never re-implement that fallback. */
  intakeCategories: IntakeCategory[];
  /** True when the above is the built-in list rather than a configured one. */
  intakeCategoriesAreDefault: boolean;
  /** Tasks the devs flagged blocked-on-client — surfaced in the Requests section as an
   *  "Action needed" list. Client-safe subset (no assignees/internal notes). */
  blockers: WikiBlockerRecord[];
  /** Project delivery timeline (feature blocks + milestones) — same source as /timeline/[token]. */
  timeline: WikiTimeline;
  /** The client's design system tokens, when one exists (null otherwise). */
  designSystem: WikiDesignSystem | null;
  /** Uptime monitors section — whether it's enabled + the monitors with stats. */
  monitors: WikiMonitorsSection;
  /** Code Handover section — versioned source per hardware module. */
  codeHandover: WikiCodeHandoverSection;
  /** Active delivery team (devs) on the project — for the dashboard hero stack. */
  team: WikiTeamMember[];
  /** Gitwork product/account leads (workspace members) — a second hero stack. */
  productTeam: WikiTeamMember[];
  /** Prod/staging links for the wiki header, from the client's featured platform (null when none). */
  headerLinks: WikiHeaderLinks | null;
  /** Documents section — whether it's enabled + the doc list (links/files/Foundry). */
  documents: WikiDocumentsSection;
  /**
   * Launchpad — the tracked list of everything we need FROM the client to start and
   * ship, plus the fillable legal drafts. Null when the wiki has no row for it at
   * all; otherwise carries its own `enabled` + `assigned` flags, because "switched
   * off" and "on but not set up yet" need different copy on the page.
   */
  launchpad: LaunchpadDTO | null;
  /** Hand-authored charts and diagrams — see src/server/wiki-insights.ts. */
  insights: WikiInsightsSection;
  /**
   * What the app costs to RUN, and the cost per end user. Distinct from Docs costing,
   * which is what Gitwork charges. Client-facing, so the totals carry their own blind
   * spots — see src/lib/wiki-costs.ts.
   */
  costs: CostModel;
  /**
   * How long the work takes with 1, 2, 3… developers. Stores effort, never dates — every
   * finish date is derived at render by src/lib/wiki-estimates.ts.
   */
  estimates: WikiEstimatesSection;
  /**
   * Comparison tables — Free vs Premium vs Pro, the client against competitors. Columns and
   * rows are parsed defensively on read (src/lib/wiki-comparisons.ts). The client's copy
   * carries only publishable tables, and none at all while the section is off.
   */
  comparisons: WikiComparisonsSection;
  /**
   * Pages (§180): free-text pages — FAQs, sources of truth, descriptions — that the team and the
   * client both write. Named `freePages` because `pages` is already the six doc pages above. The
   * client's copy never carries a team-only page.
   */
  freePages: WikiTextPagesSection;
  /**
   * Retired (CLAUDE.md §127): Sheets is no longer a section — its rows became Board cards.
   * Always empty. Kept on the wire so an app build that still decodes the field doesn't fail.
   */
  sheets: RetiredSheetsSection;
  /**
   * Board — the client's product cards on the team's task board, grouped by release
   * (src/server/wiki-board.ts). The client can move, add and sign off cards. Only loaded while
   * the section is on; the client's copy is cut by `forPublicBoard`.
   */
  board: WikiBoardSection;
  /**
   * Whether the Delivery section is on. There is no `delivery` DTO: the page derives
   * everything from `timeline` and `blockers`, which are already here — so a loader
   * would only be a second copy of data this object already carries.
   */
  deliveryEnabled: boolean;
  /** Team — the product leads and developers as profile cards (§356). Reads `team` and
   *  `productTeam`, which are already here, so this flag is its only state. */
  teamEnabled: boolean;
  /** The Team chart's lines for this client, child key → parent key ("" = top of the tree).
   *  Overrides `managerKey`; see src/lib/wiki-team-chart.ts. */
  teamChart: Record<string, string>;
  /** RoundUp — the weekly summary. Pure derivation; this flag is its only state. */
  roundupEnabled: boolean;
  /**
   * Updates — published weekly reports and the week-by-week record (src/server/wiki-updates.ts).
   * Only a summary rides here; the page loads its own data (§140).
   */
  updates: WikiUpdatesSummary;
  /** The client's own Care figures — see src/server/wiki-support.ts. */
  support: WikiSupportSection;
  /** The client's own product numbers — see src/server/wiki-metrics.ts. */
  metrics: WikiMetricsSection;
  /** Meetings someone chose to share — see src/server/wiki-meetings.ts. */
  meetings: WikiMeetingsSection;
  /** The client's platforms as links, with renewal dates — see src/server/wiki-platforms.ts. */
  clientPlatforms: WikiPlatformsSection;
  /** The files in the client's linked Google Drive folder — see src/server/wiki-drive.ts. */
  drive: WikiDriveSection;
  /**
   * Whether the Invoices page is switched on (§390). Only the switch: the list, the folder and
   * who reads it load through the invoices routes, behind their own gate (Admins and HR), and never ride in here.
   * Always false in the client's copy; the share page works out per viewer whether to show it.
   */
  invoicesEnabled: boolean;
  /**
   * Pushed AM/PM developer standups for this client — today, plus the days
   * in the last two weeks that had one. See src/server/wiki-standups.ts. Only
   * devs who actually pushed appear.
   */
  standups: StandupFeed;
  /**
   * Client login accounts for the public link (email + name; password never
   * exposed). Populated only for the internal editor — the public payload omits
   * these so client emails never leave the server.
   */
  users: WikiUserSummary[];
  updatedAt: string;
}

/** A client wiki login account, safe for the client (no password hash). */
export interface WikiUserSummary {
  id: string;
  email: string;
  name: string | null;
  createdAt: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function serializePage(p: {
  id: string;
  type: WikiPageType;
  title: string;
  content: unknown;
  sortOrder: number;
  updatedAt: Date;
}): WikiPageRecord {
  return {
    id: p.id,
    type: p.type,
    title: p.title,
    content: p.content,
    sortOrder: p.sortOrder,
    updatedAt: p.updatedAt.toISOString(),
  };
}

function serializeEntry(e: {
  id: string;
  platform: WikiPlatform;
  version: string;
  title: string;
  body: string | null;
  releasedAt: Date | null;
  createdAt: Date;
  status: WikiEntryStatus;
  approvedAt?: Date | null;
  approvedByName?: string | null;
}): ChangelogEntryRecord {
  return {
    id: e.id,
    platform: e.platform,
    version: e.version,
    title: e.title,
    body: e.body,
    releasedAt: e.releasedAt ? e.releasedAt.toISOString() : null,
    createdAt: e.createdAt.toISOString(),
    status: e.status,
    approvedAt: e.status === "APPROVED" && e.approvedAt ? e.approvedAt.toISOString() : null,
    approvedByName: e.status === "APPROVED" ? e.approvedByName ?? null : null,
  };
}

function serializeCourseRequest(r: {
  id: string;
  courseName: string;
  country: string | null;
  status: CourseRequestStatus;
  notes: string | null;
  sourceConversationId: string | null;
  sentAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): CourseRequestRecord {
  return {
    id: r.id,
    courseName: r.courseName,
    country: r.country,
    status: r.status,
    notes: r.notes,
    sourceConversationId: r.sourceConversationId,
    sentAt: r.sentAt ? r.sentAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

/**
 * @param taskStatuses  linked task id → board column, from `loadLinkedTaskStatuses`.
 *   Omitted on the single-item paths (create/update/promote/comment), where the client
 *   refetches the list immediately afterwards. A missing entry is treated as "could not
 *   establish", which `deriveRequestStage` renders conservatively — never as progress
 *   that may not exist.
 */
function serializeWikiIntakeItem(item: {
  id: string;
  type: WikiIntakeItemType;
  title: string;
  description: string | null;
  priority: TaskPriority;
  status: WikiIntakeItemStatus;
  requestedBy: string | null;
  externalRef: string | null;
  label?: TaskLabel | null;
  categoryId?: string | null;
  categoryLabel?: string | null;
  externalUrl?: string | null;
  attachmentUrls?: unknown;
  source: string | null;
  taskId: string | null;
  releaseId?: string | null;
  mime?: string | null;
  filename?: string | null;
  device?: string | null;
  osVersion?: string | null;
  createdAt: Date;
  updatedAt: Date;
  comments?: SerializableComment[];
}, taskStatuses?: ReadonlyMap<string, TaskStatus>): WikiIntakeItemRecord {
  const taskStatus = item.taskId ? (taskStatuses?.get(item.taskId) ?? null) : null;
  return {
    id: item.id,
    type: item.type,
    title: item.title,
    description: item.description,
    priority: item.priority,
    status: item.status,
    requestedBy: item.requestedBy,
    externalRef: item.externalRef,
    label: item.label ?? null,
    categoryId: item.categoryId ?? null,
    categoryLabel: item.categoryLabel ?? null,
    externalUrl: item.externalUrl ?? null,
    // Json column — guard the shape rather than trusting it.
    attachmentUrls: Array.isArray(item.attachmentUrls) ? (item.attachmentUrls as string[]) : [],
    source: item.source,
    taskId: item.taskId,
    releaseId: item.releaseId ?? null,
    taskStatus,
    stage: deriveRequestStage(item.status, taskStatus),
    hasImage: Boolean(item.mime),
    imageFilename: item.filename ?? null,
    device: item.device ?? null,
    osVersion: item.osVersion ?? null,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
    comments: (item.comments ?? []).map((c) => serializeWikiIntakeComment(c)),
  };
}

/** The retired Sheets section, as it still appears on the wire (CLAUDE.md §127). */
export interface RetiredSheetsSection {
  enabled: false;
  sheets: never[];
}
const RETIRED_SHEETS: RetiredSheetsSection = { enabled: false, sheets: [] };

/**
 * Read the board column of every task a request has been promoted to, in one query.
 *
 * This is the whole of the "the client's sheet follows the dev board" mechanism: there is
 * no write path, no sync job and nothing to forget — a developer drags a card and the next
 * read of the wiki reports it. `Task.id` is the primary key so the `in` lookup is an index
 * scan; `ClientWikiIntakeItem.taskId` carries its own index for the same reason.
 *
 * A `taskId` whose task has been deleted simply has no entry in the returned map, which is
 * what `deriveRequestStage` reads as "could not establish" rather than as a claim.
 */
async function loadLinkedTaskStatuses(
  taskIds: readonly (string | null)[],
): Promise<Map<string, TaskStatus>> {
  const ids = [...new Set(taskIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Map();
  const rows = await prisma.task.findMany({
    where: { id: { in: ids } },
    select: { id: true, status: true },
  });
  return new Map(rows.map((row) => [row.id, row.status]));
}

const DEFAULT_PLATFORMS = ["IOS", "ANDROID", "WEB"];

/**
 * Load the client's delivery timeline (feature blocks + milestones) for the wiki
 * Timeline page. Mirrors `getPublicTimeline` in client-timeline.ts so the wiki and
 * the standalone /timeline/[token] share show the same client-facing roadmap:
 * block names + task titles + progress only — no assignees/notes/internal status.
 */
/** Two-letter initials from a name, for avatar fallbacks. */
function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** The Staff-record fields the Team page's profile card reads; see src/lib/wiki-team-profile.ts. */
const PROFILE_SELECT = {
  jobTitle: true,
  location: true,
  bio: true,
  archivedAt: true,
  profilePublic: true,
  profileHeadline: true,
  profileSummary: true,
  profileCard: true,
  managerId: true,
} as const satisfies Prisma.CandidateSelect;

/**
 * Who each person's Staff manager is, as a Team-chart key (§356): "u:<userId>" for someone with a
 * login, else "c:<recordId>". The chart only joins two people who are both on this client's team,
 * so a manager who isn't on it is simply no line.
 */
async function managerKeysFor(managerIds: readonly (string | null)[]): Promise<Map<string, string>> {
  const ids = [...new Set(managerIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Map();
  const rows = await prisma.candidate.findMany({
    where: { id: { in: ids } },
    select: { id: true, member: { select: { userId: true } } },
  });
  return new Map(rows.map((r) => [r.id, teamMemberKey(r.member?.userId ?? null, r.id)]));
}

/**
 * The client's delivery team: distinct Staff records with a current placement, for
 * the dashboard hero stack and the Team page.
 *
 * Off Bench (pro bono) people are included (§388). They are on the project and the person who
 * placed them expects to see them here, as Portal's developers card lists them (§204); they only
 * stay out of Portal's billable dev COUNT (`activeDevPlacementWhere`), which this is not.
 */
async function loadWikiTeam(clientId: string): Promise<WikiTeamMember[]> {
  const placements = await prisma.placement.findMany({
    where: { clientId, ...currentPlacementWhere() },
    orderBy: { startDate: "asc" },
    select: {
      candidate: {
        select: {
          id: true,
          name: true,
          avatarUrl: true,
          wikiBio: true,
          ...PROFILE_SELECT,
          // Their own account photo comes first, as on Portal's Developers card (§192): a
          // developer who set a photo on their account but not on their Staff record showed
          // as initials here and as a photo there.
          member: { select: { userId: true, user: { select: { avatarUrl: true } } } },
        },
      },
    },
  });
  const managers = await managerKeysFor(placements.map((p) => p.candidate?.managerId ?? null));
  const seen = new Set<string>();
  const team: WikiTeamMember[] = [];
  for (const p of placements) {
    const c = p.candidate;
    if (!c || seen.has(c.id)) continue;
    seen.add(c.id);
    team.push({
      name: c.name,
      initials: initialsOf(c.name),
      avatarUrl: placementAvatarUrl(c.member?.user.avatarUrl ?? null, c.avatarUrl),
      bio: c.wikiBio ?? null,
      key: teamMemberKey(c.member?.userId ?? null, c.id),
      managerKey: (c.managerId && managers.get(c.managerId)) || null,
      profile: wikiTeamProfileOf(c),
    });
  }
  return team;
}

/**
 * The client's product team (Gitwork account leads) — workspace members chosen
 * per-client via `WorkspaceClient.productTeamUserIds`. Resolved to users and
 * returned in the stored order. These are Users (not Candidates), so no wikiBio.
 */
async function loadWikiProductTeam(clientId: string): Promise<WikiTeamMember[]> {
  const client = await prisma.workspaceClient.findUnique({
    where: { id: clientId },
    select: { productTeamUserIds: true },
  });
  const ids = client?.productTeamUserIds ?? [];
  if (ids.length === 0) return [];
  const users = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, email: true, avatarUrl: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));
  // Their Staff record, for the Team page's profile card (§356). Leads are Users; the profile
  // lives on the Staff record their membership is linked to.
  const records = await prisma.candidate.findMany({
    where: { member: { userId: { in: ids } } },
    select: { id: true, ...PROFILE_SELECT, member: { select: { userId: true } } },
  });
  const managers = await managerKeysFor(records.map((r) => r.managerId));
  const recordsByUser = new Map<string, (typeof records)[number][]>();
  for (const r of records) {
    const uid = r.member?.userId;
    if (uid) recordsByUser.set(uid, [...(recordsByUser.get(uid) ?? []), r]);
  }
  // Preserve the stored display order; skip any ids that no longer resolve.
  return ids.flatMap((id) => {
    const u = byId.get(id);
    if (!u) return [];
    const displayName = u.name?.trim() || u.email;
    const record = pickProfileRecord(recordsByUser.get(id) ?? []);
    return [
      {
        name: displayName,
        initials: initialsOf(displayName),
        avatarUrl: u.avatarUrl,
        bio: null,
        key: teamMemberKey(id, null),
        managerKey: (record?.managerId && managers.get(record.managerId)) || null,
        profile: wikiTeamProfileOf(record),
      },
    ];
  });
}

/**
 * The client's featured platform's prod/staging URLs, for the wiki header
 * buttons. Uses the first platform flagged `featuredInWiki` that has at least
 * one URL; returns null when none is featured (or the featured one has no URLs).
 */
async function loadWikiHeaderLinks(clientId: string): Promise<WikiHeaderLinks | null> {
  const platform = await prisma.clientPlatform.findFirst({
    where: { clientId, featuredInWiki: true, OR: [{ url: { not: null } }, { stagingUrl: { not: null } }] },
    orderBy: { createdAt: "asc" },
    select: { name: true, url: true, stagingUrl: true },
  });
  if (!platform) return null;
  return { platformName: platform.name, productionUrl: platform.url, stagingUrl: platform.stagingUrl };
}

async function loadWikiBlockers(clientId: string): Promise<WikiBlockerRecord[]> {
  const rows = await prisma.task.findMany({
    // A finished task keeps its reason, but the client has nothing left to answer.
    where: { clientId, blockedReason: { not: null }, archivedAt: null, status: { not: "DONE" } },
    orderBy: { blockedAt: "asc" },
    select: {
      id: true,
      title: true,
      blockedReason: true,
      blockedAt: true,
      blockedResponse: true,
      blockedResponseAt: true,
      featureBlock: { select: { name: true } },
    },
  });
  return rows.map((r) => ({
    taskId: r.id,
    title: r.title,
    blockedReason: r.blockedReason ?? "",
    blockedAt: r.blockedAt ? r.blockedAt.toISOString() : null,
    category: r.featureBlock?.name ?? null,
    blockedResponse: r.blockedResponse,
    blockedResponseAt: r.blockedResponseAt ? r.blockedResponseAt.toISOString() : null,
  }));
}

/**
 * A linked client's work, for the table under this client's timeline.
 *
 * ⚠️ Deliberately NOT `loadWikiTimeline`. That one exists to feed a Gantt, so it
 * drops every block it cannot date — and an undated block is the normal case for
 * a workstream that is tracked but not scheduled. Running the linked client
 * through it produced an empty section and looked like a broken link.
 */
async function loadLinkedWork(
  source: WikiSource,
): Promise<WikiLinkedWork> {
  const [blocks, loose] = await Promise.all([
    prisma.featureBlock.findMany({
      where: { clientId: source.clientId },
      orderBy: [{ orderKey: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        color: true,
        startDate: true,
        endDate: true,
        // Same filter as every other progress figure in the app: top-level, live.
        // Without it subtasks and archived work inflate the counts (§ the wiki's
        // own task-count fix).
        tasks: {
          where: { parentId: null, archivedAt: null },
          select: { title: true, status: true, dueDate: true },
          orderBy: { orderKey: "asc" },
        },
      },
    }),
    prisma.task.findMany({
      where: {
        clientId: source.clientId,
        parentId: null,
        archivedAt: null,
        featureBlockId: null,
      },
      select: { status: true },
    }),
  ]);

  const mapped = blocks.map((b) => {
    const done = b.tasks.filter((t) => t.status === "DONE").length;
    const counts = { BACKLOG: 0, TODO: 0, DOING: 0, IN_REVIEW: 0, UI_DONE: 0, DONE: 0 } as Record<
      TaskStatus,
      number
    >;
    for (const t of b.tasks) counts[t.status as TaskStatus] += 1;
    // Same rule as this client's own timeline: no dates on the block → estimate from its
    // tasks' due dates. A block with neither still gets its row, with no bar.
    const span = blockSpan(b, b.tasks.map((t) => t.dueDate));
    return {
      id: b.id,
      name: b.name,
      color: b.color,
      startDate: span?.startDate ?? null,
      endDate: span?.endDate ?? null,
      estimated: span?.estimated ?? false,
      progress: b.tasks.length === 0 ? 0 : Math.round((done / b.tasks.length) * 100),
      tasks: b.tasks.map((t) => ({ title: t.title, done: t.status === "DONE" })),
      statusCounts: counts,
    };
  });

  const looseTasks = {
    total: loose.length,
    done: loose.filter((t) => t.status === "DONE").length,
  };

  return {
    source,
    blocks: mapped,
    looseTasks,
    // The client's whole board, blocks and loose work together — a total that
    // counted only blocked work would understate a client like this one.
    total: mapped.reduce((n, b) => n + b.tasks.length, 0) + looseTasks.total,
    done: mapped.reduce((n, b) => n + b.tasks.filter((t) => t.done).length, 0) + looseTasks.done,
  };
}

async function loadWikiTimelineWithLinks(
  clientId: string,
  links: { linkedClientId: string; name: string }[],
): Promise<WikiTimeline> {
  const own = await loadWikiTimeline(clientId);
  if (links.length === 0) return own;
  const linked = await Promise.all(
    links.map((l) => loadLinkedWork({ clientId: l.linkedClientId, name: l.name })),
  );
  // ⚠️ A separate field, never merged into `blocks`. Everything that reports "how
  // much of THIS client is done" reads `blocks` + `unassigned`, and folding
  // another client's board into those would silently rewrite this client's
  // progress figure on the dashboard, the Delivery page and RoundUp.
  return { ...own, linked };
}

async function loadWikiTimeline(clientId: string): Promise<WikiTimeline> {
  // Independent queries — run together instead of one round-trip after the other.
  const [blocks, milestones, allTasks] = await Promise.all([
    prisma.featureBlock.findMany({
      where: { clientId },
      orderBy: [{ orderKey: "asc" }, { startDate: "asc" }],
      include: {
        // Top-level, active tasks only — matching the internal Gantt/board (see
        // getWorkspaceTaskCounts and client-tasks-workspace.tsx). Without this
        // filter, subtasks and archived tasks were also counted here, so the
        // wiki's task counts (though not its done/total percentage, since both
        // move together) badly overstated the real board's numbers.
        tasks: {
          where: { parentId: null, archivedAt: null },
          select: {
            // `id` so the unassigned set can be worked out by subtraction below.
            id: true,
            title: true,
            status: true,
            dueDate: true,
            // RoundUp needs "when", not just "whether" — see WikiTimelineBlock.tasks.
            completedAt: true,
            startedAt: true,
          },
          orderBy: { orderKey: "asc" },
        },
      },
    }),
    prisma.milestone.findMany({
      where: { clientId },
      orderBy: { date: "asc" },
      select: { id: true, name: true, date: true, color: true },
    }),
    // Every live top-level task. What is NOT on the timeline is worked out below by
    // subtraction, so a task cannot go missing through a second filter drifting out of
    // step with the block query's.
    prisma.task.findMany({
      where: { clientId, parentId: null, archivedAt: null },
      select: { id: true, title: true, status: true, completedAt: true, startedAt: true },
      orderBy: { orderKey: "asc" },
    }),
  ]);
  const releaseRows = await prisma.clientRelease.findMany({
    where: { clientId },
    include: {
      // Shown by changelog version when the client asks (§162).
      client: { select: { releasesUseChangelog: true } },
      tasks: {
        where: { parentId: null, archivedAt: null },
        select: { id: true, title: true, status: true, dueDate: true, completedAt: true, startedAt: true },
        orderBy: { orderKey: "asc" },
      },
    },
  });

  const timelineBlocks: WikiTimelineBlock[] = blocks
    .map((b): WikiTimelineBlock | null => {
      // A span from the block's own dates, or estimated from its tasks' due dates
      // (blockSpan — the one rule every Gantt uses).
      const span = blockSpan(b, b.tasks.map((t) => t.dueDate));
      if (!span) return null;
      const taskCount = b.tasks.length;
      const doneCount = b.tasks.filter((t) => t.status === "DONE").length;
      return {
        id: b.id,
        name: b.name,
        startDate: span.startDate,
        endDate: span.endDate,
        estimated: span.estimated,
        color: b.color,
        progress: taskCount === 0 ? 0 : Math.round((doneCount / taskCount) * 100),
        tasks: b.tasks.map((t) => ({
          id: t.id,
          title: t.title,
          done: t.status === "DONE",
          completedAt: t.completedAt?.toISOString() ?? null,
          startedAt: t.startedAt?.toISOString() ?? null,
        })),
        statusCounts: buildTaskStatusCounts(b.tasks),
      };
    })
    .filter((b): b is WikiTimelineBlock => b !== null);

  // ⚠️ By SUBTRACTION, not by a mirrored `featureBlockId: null` filter. A block is
  // dropped from the timeline when it has no resolvable dates, so "has a block" and
  // "is on the timeline" are different sets — and it is the second that decides whether
  // the client can see the task.
  const onTimeline = new Set(
    blocks.flatMap((b) =>
      timelineBlocks.some((tb) => tb.id === b.id) ? b.tasks.map((t) => t.id) : [],
    ),
  );
  const unassigned: WikiTimelineTask[] = allTasks
    .filter((t) => !onTimeline.has(t.id))
    .map((t) => ({
      title: t.title,
      done: t.status === "DONE",
      completedAt: t.completedAt?.toISOString() ?? null,
      startedAt: t.startedAt?.toISOString() ?? null,
    }));

  const releases: WikiTimelineBlock[] = sortReleases(releaseRows)
    .map((r): WikiTimelineBlock | null => {
      const span = releaseSpan(r, r.tasks);
      if (!span) return null;
      return {
        id: r.id,
        name: releaseLabel(r),
        startDate: span.startDate,
        endDate: span.endDate,
        estimated: span.estimated,
        color: null,
        progress: releaseProgress(r.tasks),
        tasks: r.tasks.map((t) => ({
          id: t.id,
          title: t.title,
          done: t.status === "DONE",
          completedAt: t.completedAt?.toISOString() ?? null,
          startedAt: t.startedAt?.toISOString() ?? null,
        })),
        statusCounts: releaseStatusCounts(r.tasks),
        docUrl: safeReleaseDocUrl(r.docUrl),
      };
    })
    .filter((b): b is WikiTimelineBlock => b !== null);

  // Each listed task's card, for the Gantt to open (§439). A failure costs the cards, not the
  // timeline: the rows stay, they just don't open.
  const listed = [...timelineBlocks, ...releases].flatMap((b) => b.tasks.flatMap((t) => (t.id ? [t.id] : [])));
  const cardData = await loadTimelineCards(clientId, listed).catch((err) => {
    console.error("[wiki] timeline cards failed", err);
    return null;
  });

  return {
    blocks: timelineBlocks,
    releases,
    unassigned,
    ...(cardData ? { cards: cardData.cards, cardReleases: cardData.releases } : {}),
    milestones: milestones.map((m) => ({
      id: m.id,
      name: m.name,
      date: m.date.toISOString(),
      color: m.color,
    })),
  };
}

/**
 * Load the client's design system for the wiki. The whole-wiki share is the gate
 * (the public page only resolves when shareEnabled), so the DS is included here
 * regardless of its own /brand/ share — "share entire wiki" means the DS too.
 */
async function loadWikiDesignSystem(clientId: string): Promise<WikiDesignSystem | null> {
  const row = await prisma.clientDesignSystem.findUnique({
    where: { clientId },
    include: { client: { select: { logoUrl: true } } },
  });
  if (!row || !row.tokens) return null;
  return {
    tokens: row.tokens as unknown as DesignTokens,
    logoUrl: row.client.logoUrl ?? null,
    showFoundryBranding: row.showFoundryBranding,
    guidelinesEnabled: row.guidelinesEnabled,
  };
}

/**
 * Run one wiki section loader, falling back to its empty state if it throws.
 *
 * Deliberately NOT swallowed silently: the error is logged with the section's name, so a
 * section that has quietly stopped loading is findable in the container logs rather than
 * only visible as an absence on the page.
 */
async function settle<T>(section: string, load: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await load();
  } catch (err) {
    console.error(`[wiki] section "${section}" failed to load; rendering it empty.`, err);
    return fallback;
  }
}

async function buildDTO(
  wiki: {
  id: string;
  clientId: string;
  shareToken: string | null;
  shareEnabled: boolean;
  /**
   * Other clients whose delivery work is merged into this wiki's timeline.
   *
   * ⚠️ Optional so every existing caller of `buildDTO` compiles unchanged — but a
   * caller that omits it gets a wiki with NO linked work rather than an error, so
   * `WIKI_INCLUDE` is the one place that must carry it. A second include that
   * forgets is the §47.3 defect: a narrowed select turning missing data into a
   * plausible answer.
   */
  linkedClients?: {
    linkedClientId: string;
    label: string | null;
    linkedClient: { id: string; name: string };
  }[];
  intakeEnabled?: boolean;
  launchpadEnabled?: boolean;
  insightsEnabled?: boolean;
  deliveryEnabled?: boolean;
  teamEnabled?: boolean;
  teamChart?: unknown;
  roundupEnabled?: boolean;
  invoicesEnabled?: boolean;
  updatesEnabled?: boolean;
  intakeCategories?: unknown;
  platforms: unknown;
  pageShares?: unknown;
  hiddenSections?: unknown;
  updatedAt: Date;
  client: {
    name: string;
    slug: string;
    workspaceId?: string;
    website?: string | null;
    primaryContactName?: string | null;
    primaryContactEmail?: string | null;
    primaryContactPhone?: string | null;
  };
  wikiUsers?: Array<{ id: string; email: string; name: string | null; createdAt: Date }>;
  pages: Array<{
    id: string;
    type: WikiPageType;
    title: string;
    content: unknown;
    sortOrder: number;
    updatedAt: Date;
  }>;
  changelog: Array<{
    id: string;
    platform: WikiPlatform;
    version: string;
    title: string;
    body: string | null;
    releasedAt: Date | null;
    createdAt: Date;
    status: WikiEntryStatus;
  }>;
  courseFeedStatus?: unknown;
  dashboardLayout?: unknown;
  courseRequests?: Array<{
    id: string;
    courseName: string;
    country: string | null;
    status: CourseRequestStatus;
    notes: string | null;
    sourceConversationId: string | null;
    sentAt?: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }>;
  intakeItems?: Array<{
    id: string;
    type: WikiIntakeItemType;
    title: string;
    description: string | null;
    priority: TaskPriority;
    status: WikiIntakeItemStatus;
    requestedBy: string | null;
    externalRef: string | null;
    // These five were in the model and in the DTO but were NOT in the loader's `select`,
    // so every request on the Requests page rendered with no dev label, no category (it
    // silently fell back to the underlying type) and no link back to the client's own
    // tracker — the one reason the intake API stores `externalUrl` at all.
    label?: TaskLabel | null;
    categoryId?: string | null;
    categoryLabel?: string | null;
    externalUrl?: string | null;
    attachmentUrls?: unknown;
    source: string | null;
    taskId: string | null;
    createdAt: Date;
    updatedAt: Date;
  }>;
  },
  /**
   * `board: false` is the light copy withLiteParts sends: the Board is loaded as a skeleton that
   * `liteBoard` summarises exactly as it would the full Board (§435). Only pass it where the DTO
   * then goes through withLiteParts with the same option.
   */
  opts?: { includeUsers?: boolean; code?: boolean; board?: boolean },
): Promise<WikiDTO> {
  // These 13 loaders are independent — run them together instead of one round-trip
  // after another (this ran on every wiki page load with zero caching).
  //
  // ⚠️ `settle` rather than a bare `Promise.all`, and this is not belt-and-braces: an
  // `orderBy` on a column that does not exist made `loadWikiInsights` reject, and because
  // `Promise.all` rejects as a whole that 500'd EVERY client's wiki — not the Insights
  // section, the entire page, including clients who had never enabled it. One optional
  // section must not be able to take down the rest. Same shape as §35.1, where one failed
  // GraphQL call silently discarded a whole repo scan.
  //
  // A failure is logged with the section's name, and that section falls back to its empty
  // state — so it reads as "nothing here" rather than as a broken wiki, and the error is
  // in the container logs rather than swallowed.
  const [
    blockers,
    timeline,
    designSystem,
    monitors,
    codeHandover,
    team,
    productTeam,
    headerLinks,
    documents,
    launchpad,
    taskStatuses,
    insights,
    costs,
    estimates,
    comparisons,
    freePages,
    board,
    support,
    standups,
    metrics,
    meetings,
    clientPlatforms,
    drive,
    updates,
  ] = await Promise.all([
    settle("blockers", () => loadWikiBlockers(wiki.clientId), []),
    settle(
      "timeline",
      () =>
        loadWikiTimelineWithLinks(
          wiki.clientId,
          // `label` overrides the client's own name where somebody set one; the
          // name is the right answer almost always.
          (wiki.linkedClients ?? []).map((l) => ({
            linkedClientId: l.linkedClientId,
            name: l.label?.trim() || l.linkedClient.name,
          })),
        ),
      { blocks: [], milestones: [], unassigned: [] },
    ),
    settle("designSystem", () => loadWikiDesignSystem(wiki.clientId), null),
    settle("monitors", () => loadWikiMonitors(wiki.clientId), { enabled: false, monitors: [], incidents: [] }),
    // `code: false` is the light copy withLiteParts sends: skip reading the file contents it would
    // blank anyway (§430). Everyone else still gets them.
    settle("codeHandover", () => loadWikiCodeHandover(wiki.clientId, { content: opts?.code !== false }), {
      enabled: false,
      modules: [],
    }),
    settle("team", () => loadWikiTeam(wiki.clientId), []),
    settle("productTeam", () => loadWikiProductTeam(wiki.clientId), []),
    settle("headerLinks", () => loadWikiHeaderLinks(wiki.clientId), {
      platformName: wiki.client.name,
      productionUrl: null,
      stagingUrl: null,
    }),
    settle("documents", () => loadWikiDocuments(wiki.clientId), { enabled: false, documents: [] }),
    settle("launchpad", () => getLaunchpadByWikiId(wiki.id), null),
    settle(
      "taskStatuses",
      () => loadLinkedTaskStatuses((wiki.intakeItems ?? []).map((item) => item.taskId)),
      new Map<string, TaskStatus>(),
    ),
    settle("insights", () => loadWikiInsights(wiki.clientId), { enabled: false, boards: [] }),
    settle("costs", () => loadWikiCosts(wiki.clientId), {
      enabled: false,
      currency: "GBP",
      headlineUsers: 1000,
      items: [],
      notes: null,
      updatedAt: null,
    }),
    settle("estimates", () => loadWikiEstimates(wiki.clientId), EMPTY_ESTIMATES),
    settle("comparisons", () => loadWikiComparisons(wiki.clientId), EMPTY_COMPARISONS),
    settle("freePages", () => loadWikiTextPages(wiki.clientId), EMPTY_TEXT_PAGES),
    settle("board", () => (opts?.board === false ? loadWikiBoardSkeleton(wiki.clientId) : loadWikiBoard(wiki.clientId)), EMPTY_BOARD),
    settle("support", () => loadWikiSupport(wiki.clientId), {
      enabled: false,
      linked: false,
      current: null,
      previous: null,
      daysAllowance: null,
      daysUsed: null,
    }),
    // Pushed AM/PM standups, today and the last two weeks. In the DTO rather
    // than its own endpoint because it is indexed queries against our own database — no Slack, no
    // external call — so it costs the page nothing and both audiences get the
    // same answer. `settle` keeps a failure here from taking the wiki down.
    settle("standups", () => loadClientStandups(wiki.clientId), {
      today: { workDate: new Date().toISOString(), devs: [] },
      history: [],
    }),
    // Stored snapshots only — never a call to the client's API on a page load.
    settle("metrics", () => loadWikiMetrics(wiki.clientId), EMPTY_METRICS),
    settle("meetings", () => loadWikiMeetings(wiki.clientId), EMPTY_MEETINGS),
    settle("platforms", () => loadWikiPlatforms(wiki.clientId), EMPTY_PLATFORMS),
    settle("drive", () => loadWikiDrive(wiki.clientId), EMPTY_DRIVE),
    settle("updates", () => loadWikiUpdatesSummary(wiki.id, wiki.updatesEnabled ?? false), EMPTY_UPDATES_SUMMARY),
  ]);
  return {
    id: wiki.id,
    clientId: wiki.clientId,
    clientName: wiki.client.name,
    clientSlug: wiki.client.slug,
    gitworkSections: await isGitworkWorkspace(wiki.client.workspaceId),
    website: wiki.client.website ?? null,
    contact:
      wiki.client.primaryContactName ||
      wiki.client.primaryContactEmail ||
      wiki.client.primaryContactPhone
        ? {
            name: wiki.client.primaryContactName ?? null,
            email: wiki.client.primaryContactEmail ?? null,
            phone: wiki.client.primaryContactPhone ?? null,
          }
        : null,
    shareToken: wiki.shareToken,
    shareEnabled: wiki.shareEnabled,
    platforms: Array.isArray(wiki.platforms) ? (wiki.platforms as string[]) : DEFAULT_PLATFORMS,
    pageShares:
      wiki.pageShares && typeof wiki.pageShares === "object"
        ? (wiki.pageShares as Record<string, string>)
        : {},
    hiddenSections: Array.isArray(wiki.hiddenSections)
      ? wiki.hiddenSections.filter((section): section is string => typeof section === "string")
      : [],
    pages: wiki.pages.sort((a, b) => a.sortOrder - b.sortOrder).map(serializePage),
    changelog: wiki.changelog
      .sort((a, b) => {
        // Sort newest first: by releasedAt desc, then createdAt desc
        const ta = (a.releasedAt ?? a.createdAt).getTime();
        const tb = (b.releasedAt ?? b.createdAt).getTime();
        return tb - ta;
      })
      .map(serializeEntry),
    courseRequests: (wiki.courseRequests ?? [])
      .slice()
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map(serializeCourseRequest),
    courseRequestCounts: countCourseRequests(wiki.courseRequests ?? []),
    courseFeed: parseFeedStatus(wiki.courseFeedStatus),
    dashboardLayout: readDefaultLayout(wiki.dashboardLayout),
    intakeItems: (wiki.intakeItems ?? [])
      .slice()
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((item) => serializeWikiIntakeItem(item, taskStatuses)),
    intakeEnabled: wiki.intakeEnabled ?? true,
    intakeCategories: resolveIntakeCategories(wiki.intakeCategories),
    intakeCategoriesAreDefault: usesDefaultCategories(wiki.intakeCategories),
    blockers,
    timeline,
    designSystem,
    monitors,
    codeHandover,
    team,
    productTeam,
    headerLinks,
    documents,
    launchpad,
    insights,
    costs,
    estimates,
    comparisons,
    freePages,
    sheets: RETIRED_SHEETS,
    board,
    deliveryEnabled: wiki.deliveryEnabled ?? false,
    teamEnabled: wiki.teamEnabled ?? false,
    teamChart: readTeamChart(wiki.teamChart),
    roundupEnabled: wiki.roundupEnabled ?? false,
    updates,
    support,
    standups,
    metrics,
    meetings,
    clientPlatforms,
    drive,
    invoicesEnabled: wiki.invoicesEnabled ?? false,
    users: opts?.includeUsers
      ? (wiki.wikiUsers ?? [])
          .slice()
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
          .map((u) => ({
            id: u.id,
            email: u.email,
            name: u.name,
            createdAt: u.createdAt.toISOString(),
          }))
      : [],
    updatedAt: wiki.updatedAt.toISOString(),
  };
}

/** ⚠️ `satisfies`, not `as const`. Extracting a Prisma args object into a named
 *  const DISABLES the excess-property check that would otherwise catch a field
 *  that does not exist — `as const` does NOT restore it (a bogus key compiles
 *  clean). This is the mechanism that 500'd every client's wiki in Sept 2026.
 *  See CLAUDE.md §50. */
const WIKI_INCLUDE = {
  linkedClients: {
    orderBy: [{ orderKey: "asc" }, { createdAt: "asc" }],
    include: { linkedClient: { select: { id: true, name: true } } },
  },
  client: {
    select: {
      name: true,
      slug: true,
      workspaceId: true,
      website: true,
      primaryContactName: true,
      primaryContactEmail: true,
      primaryContactPhone: true,
    },
  },
  pages: true,
  changelog: true,
  courseRequests: true,
  // Explicit select (not `true`) — excludes `image`/`thumb` so the workspace
  // load doesn't ship every request's screenshot bytes; `mime` alone tells the
  // UI whether one exists (served separately via the image byte-stream route).
  intakeItems: {
    select: {
      id: true,
      type: true,
      title: true,
      description: true,
      priority: true,
      status: true,
      requestedBy: true,
      externalRef: true,
      // ⚠️ These five were missing, and their absence was invisible because
      // `serializeWikiIntakeItem` defaults each one to null rather than failing. Result:
      // the Requests page showed every item's category as its underlying TYPE, never
      // showed a dev label, and dropped the deep link back into the client's own tracker.
      label: true,
      categoryId: true,
      categoryLabel: true,
      externalUrl: true,
      attachmentUrls: true,
      source: true,
      taskId: true,
      releaseId: true,
      mime: true,
      filename: true,
      device: true,
      osVersion: true,
      createdAt: true,
      updatedAt: true,
      comments: {
        // No `image`/`thumb` — same reason as the item's own image above.
        select: {
          id: true,
          authorKind: true,
          authorName: true,
          body: true,
          mentions: true,
          createdAt: true,
          editedAt: true,
          deletedAt: true,
          mime: true,
          filename: true,
        },
        orderBy: { createdAt: "asc" },
      },
    },
  },
  wikiUsers: { select: { id: true, email: true, name: true, createdAt: true } },
  // platforms is a scalar Json field — included automatically via `include` on
  // the parent model, not via a relation. Listed here as a reminder.
} as const satisfies Prisma.ClientWikiInclude;

const PAGE_TYPE_TO_SECTION: Partial<Record<WikiPageType, string>> = {
  IA_GUIDE: "ia",
  DEV_API_GUIDE: "dev-guide",
  API_DOCS: "api-docs",
  ARCHITECTURE: "architecture",
  RUNBOOK: "runbook",
  DATA_MODEL: "data-model",
};

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Fetch or auto-create the wiki for a client (by clientId, not slug).
 * Authenticated — no token check.
 */
export async function getOrCreateWiki(clientId: string, opts: WikiLoadOptions = {}): Promise<WikiDTO> {
  const dto = await loadWiki(clientId, opts);
  // The Board's cards and the code's file contents load on their own: send the light copies.
  return withLiteParts(dto, opts);
}

/** Course request counts for a wiki without loading the requests (one groupBy). */
async function courseRequestCountsFor(wikiId: string): Promise<CourseRequestCounts> {
  const grouped = await prisma.clientCourseRequest.groupBy({ by: ["status"], where: { wikiId }, _count: { _all: true } });
  const counts = countCourseRequests([]);
  for (const g of grouped) {
    if (g.status in counts) counts[g.status as Exclude<keyof CourseRequestCounts, "total">] = g._count._all;
    counts.total += g._count._all;
  }
  return counts;
}

/** What a caller can leave out of the wiki: each is loaded on its own by its section (§140). */
export interface WikiLoadOptions {
  courseRequests?: boolean;
  board?: boolean;
  /** False: Code Handover without file contents (`liteCodeHandover`); the section loads them. */
  code?: boolean;
}

function withLiteParts(dto: WikiDTO, opts: WikiLoadOptions): WikiDTO {
  return {
    ...dto,
    board: opts.board === false ? liteBoard(dto.board) : dto.board,
    codeHandover: opts.code === false ? liteCodeHandover(dto.codeHandover) : dto.codeHandover,
  };
}

async function loadWiki(clientId: string, opts: WikiLoadOptions): Promise<WikiDTO> {
  if (opts.courseRequests === false) {
    const lite = await prisma.clientWiki.findUnique({
      where: { clientId },
      include: { ...WIKI_INCLUDE, courseRequests: false },
    });
    if (lite) {
      const [dto, counts] = await Promise.all([
        buildDTO(lite, { includeUsers: true, code: opts.code, board: opts.board }),
        courseRequestCountsFor(lite.id),
      ]);
      return { ...dto, courseRequestCounts: counts };
    }
  }
  const existing = await prisma.clientWiki.findUnique({
    where: { clientId },
    include: WIKI_INCLUDE,
  });
  if (existing) return buildDTO(existing, { includeUsers: true, code: opts.code, board: opts.board });

  const wiki = await prisma.clientWiki.create({
    data: { clientId },
    include: WIKI_INCLUDE,
  });
  return buildDTO(wiki, { includeUsers: true, code: opts.code, board: opts.board });
}

/** Fetch by slug — resolves clientId via the client record. */
export async function getWikiBySlug(
  slug: string,
  workspaceId: string,
  opts: WikiLoadOptions = {},
): Promise<WikiDTO | null> {
  const client = await prisma.workspaceClient.findUnique({
    where: { workspaceId_slug: { workspaceId, slug } },
    select: { id: true },
  });
  if (!client) return null;
  return getOrCreateWiki(client.id, opts);
}

/** Every course request on a client's wiki, newest first: the Course Requests section's list. */
export async function listAllCourseRequests(clientId: string): Promise<CourseRequestRecord[]> {
  const rows = await prisma.clientCourseRequest.findMany({
    where: { wiki: { clientId } },
    orderBy: { createdAt: "desc" },
  });
  return rows.map(serializeCourseRequest);
}

/** Upsert a wiki page (one per type per wiki). Auto-creates the wiki if absent. */
export async function upsertWikiPage(
  clientId: string,
  input: { type: WikiPageType; title: string; content?: unknown },
): Promise<WikiPageRecord> {
  // Ensure wiki exists
  const wiki = await prisma.clientWiki.upsert({
    where: { clientId },
    create: { clientId },
    update: {},
    select: { id: true, hiddenSections: true },
  });
  const section = PAGE_TYPE_TO_SECTION[input.type];
  const hiddenSections = Array.isArray(wiki.hiddenSections)
    ? wiki.hiddenSections.filter((item): item is string => typeof item === "string")
    : [];

  const page = await prisma.clientWikiPage.upsert({
    where: { wikiId_type: { wikiId: wiki.id, type: input.type } },
    create: {
      wikiId: wiki.id,
      type: input.type,
      title: input.title,
      content: input.content as Prisma.InputJsonValue | undefined,
    },
    update: {
      title: input.title,
      content: input.content as Prisma.InputJsonValue | undefined,
    },
  });

  if (section && hiddenSections.includes(section)) {
    await prisma.clientWiki.update({
      where: { id: wiki.id },
      data: { hiddenSections: hiddenSections.filter((item) => item !== section) },
    });
  }

  return serializePage(page);
}

/** Delete a markdown wiki page and hide its sidebar entry until it is re-added. */
export async function deleteWikiPage(
  clientId: string,
  input: { type: WikiPageType },
): Promise<{ deleted: boolean; hiddenSections: string[] }> {
  const section = PAGE_TYPE_TO_SECTION[input.type];
  if (!section) throw new Error(`Page type "${input.type}" cannot be deleted from the wiki sidebar.`);

  const wiki = await prisma.clientWiki.upsert({
    where: { clientId },
    create: { clientId },
    update: {},
    select: { id: true, hiddenSections: true, pageShares: true },
  });

  const deleted = await prisma.clientWikiPage.deleteMany({
    where: { wikiId: wiki.id, type: input.type },
  });
  const hiddenSections = Array.isArray(wiki.hiddenSections)
    ? wiki.hiddenSections.filter((item): item is string => typeof item === "string")
    : [];
  if (!hiddenSections.includes(section)) hiddenSections.push(section);

  const pageShares =
    wiki.pageShares && typeof wiki.pageShares === "object"
      ? { ...(wiki.pageShares as Record<string, string>) }
      : {};
  delete pageShares[section];

  await prisma.clientWiki.update({
    where: { id: wiki.id },
    data: {
      hiddenSections,
      pageShares,
      pageShareTokens: Object.values(pageShares),
    },
  });

  return { deleted: deleted.count > 0, hiddenSections };
}

/** Add a changelog entry. Auto-creates the wiki if absent. */
export async function addChangelogEntry(
  clientId: string,
  input: {
    platform: WikiPlatform;
    version: string;
    title: string;
    body?: string;
    releasedAt?: string;
    status?: WikiEntryStatus;
  },
): Promise<ChangelogEntryRecord> {
  const wiki = await prisma.clientWiki.upsert({
    where: { clientId },
    create: { clientId },
    update: {},
    select: { id: true },
  });

  const entry = await prisma.clientChangelogEntry.create({
    data: {
      wikiId: wiki.id,
      platform: input.platform,
      version: input.version,
      title: input.title,
      body: input.body ?? null,
      releasedAt: input.releasedAt ? new Date(input.releasedAt) : null,
      status: input.status ?? "PENDING",
      // Added already approved: stamp when, as approving it later would (markApprovedOnce),
      // so the client's Changelog doesn't show an approved release with no approval date.
      approvedAt: input.status === "APPROVED" ? new Date() : null,
    },
  });

  if (entry.status === "PENDING") {
    notifyClientSlackChangelogPending(entry);
  }
  // A new version on the Changelog is a release on the Plan (§214).
  await ensureReleaseForChangelogEntry(wiki.id, entry);
  return serializeEntry(entry);
}

/**
 * Atomically flip an entry to APPROVED and report whether THIS call is the
 * one that actually made the change. A plain "read status, then write" is
 * racy: two concurrent PATCHes (a double-click, a retry) can both read
 * PENDING before either write commits, so both would conclude "I approved
 * this" and both would ping Slack. `updateMany` with the guard in the WHERE
 * clause is atomic at the database level — only one concurrent caller's
 * update can match a row still not-APPROVED, so only one gets count > 0.
 */
async function markApprovedOnce(entryId: string, byName: string | null = null): Promise<boolean> {
  const result = await prisma.clientChangelogEntry.updateMany({
    where: { id: entryId, status: { not: "APPROVED" } },
    data: { status: "APPROVED", approvedAt: new Date(), approvedByName: byName },
  });
  return result.count > 0;
}

/** Back to PENDING forgets who approved it: an old approval must not read as current. */
const UNAPPROVED = { approvedAt: null, approvedByName: null } as const;

/** Update the status of a single changelog entry. `byName` is who approved it, when approving. */
export async function updateChangelogEntryStatus(
  entryId: string,
  status: WikiEntryStatus,
  byName: string | null = null,
): Promise<ChangelogEntryRecord> {
  const approvedNow = status === "APPROVED" && (await markApprovedOnce(entryId, byName));
  const entry = await prisma.clientChangelogEntry.update({
    where: { id: entryId },
    data: status === "PENDING" ? { status, ...UNAPPROVED } : { status },
  });
  if (approvedNow) {
    notifyClientSlackChangelogApproved({ ...entry, approvedBy: byName });
  }
  return serializeEntry(entry);
}

/**
 * Approve releases from the client's own wiki page (POST /api/wiki/[token]/changelog/approve).
 * Only entries of THIS wiki, and only ones still pending: a client can approve, never un-approve,
 * and an id from another client's wiki matches nothing. Returns how many were approved.
 */
export async function approveChangelogEntries(wikiId: string, ids: string[], byName: string): Promise<number> {
  const pending = await prisma.clientChangelogEntry.findMany({
    where: { wikiId, id: { in: ids }, status: { not: "APPROVED" } },
    select: { id: true },
  });
  let approved = 0;
  for (const { id } of pending) {
    if (!(await markApprovedOnce(id, byName))) continue;
    approved += 1;
    const entry = await prisma.clientChangelogEntry.findUnique({ where: { id } });
    if (entry) notifyClientSlackChangelogApproved({ ...entry, approvedBy: byName });
  }
  return approved;
}

/** The wiki a changelog entry belongs to, for scoping a write to the client in the URL. */
export async function changelogEntryWikiId(entryId: string): Promise<string | null> {
  const row = await prisma.clientChangelogEntry.findUnique({ where: { id: entryId }, select: { wikiId: true } });
  return row?.wikiId ?? null;
}

/** Update an existing changelog entry's editable fields (by id). */
export async function updateChangelogEntry(
  entryId: string,
  input: {
    version?: string;
    title?: string;
    body?: string | null;
    releasedAt?: string | null;
    status?: WikiEntryStatus;
  },
  byName: string | null = null,
): Promise<ChangelogEntryRecord> {
  const approvedNow = input.status === "APPROVED" && (await markApprovedOnce(entryId, byName));
  const entry = await prisma.clientChangelogEntry.update({
    where: { id: entryId },
    data: {
      ...(input.version !== undefined ? { version: input.version } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.body !== undefined ? { body: input.body } : {}),
      ...(input.releasedAt !== undefined
        ? { releasedAt: input.releasedAt ? new Date(input.releasedAt) : null }
        : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.status === "PENDING" ? UNAPPROVED : {}),
    },
  });
  if (approvedNow) {
    notifyClientSlackChangelogApproved({ ...entry, approvedBy: byName });
  }
  // Renumbered: the new version is a release on the Plan too (§214).
  if (input.version !== undefined) await ensureReleaseForChangelogEntry(entry.wikiId, entry);
  return serializeEntry(entry);
}

/** Delete a changelog entry (by id). */
export async function deleteChangelogEntry(entryId: string): Promise<void> {
  await prisma.clientChangelogEntry.delete({ where: { id: entryId } });
}

// ─── Course requests (Wedge) ────────────────────────────────────────────────

/** Add a course request. Auto-creates the wiki if absent. */
export async function addCourseRequest(
  clientId: string,
  input: {
    courseName: string;
    country?: string | null;
    notes?: string | null;
    status?: CourseRequestStatus;
    sourceConversationId?: string | null;
    source?: string | null;
    externalRef?: string | null;
  },
): Promise<CourseRequestRecord> {
  const wiki = await prisma.clientWiki.upsert({
    where: { clientId },
    create: { clientId },
    update: {},
    select: { id: true },
  });

  const req = await prisma.clientCourseRequest.create({
    data: {
      wikiId: wiki.id,
      courseName: input.courseName,
      country: input.country ?? null,
      notes: input.notes ?? null,
      status: input.status ?? "NEW",
      sourceConversationId: input.sourceConversationId ?? null,
      source: input.source ?? null,
      externalRef: input.externalRef ?? null,
    },
  });
  return serializeCourseRequest(req);
}

/**
 * List a client's course requests, newest first. Supports a courseName substring
 * search + status filter — used by the MCP `list_course_requests` tool so a manual
 * "add this course" pass can check for an existing entry before creating a duplicate.
 */
export async function listCourseRequests(
  clientId: string,
  opts: { search?: string; status?: CourseRequestStatus; limit?: number } = {},
): Promise<{ requests: CourseRequestRecord[]; total: number }> {
  const wiki = await prisma.clientWiki.findUnique({
    where: { clientId },
    select: { id: true },
  });
  if (!wiki) return { requests: [], total: 0 };
  const where = {
    wikiId: wiki.id,
    ...(opts.status ? { status: opts.status } : {}),
    ...(opts.search ? { courseName: { contains: opts.search, mode: "insensitive" as const } } : {}),
  };
  const total = await prisma.clientCourseRequest.count({ where });
  const rows = await prisma.clientCourseRequest.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(opts.limit ?? 50, 1), 200),
  });
  return { requests: rows.map(serializeCourseRequest), total };
}

/** Update a course request's editable fields (by id). */
export async function updateCourseRequest(
  requestId: string,
  input: {
    courseName?: string;
    country?: string | null;
    notes?: string | null;
    status?: CourseRequestStatus;
  },
): Promise<CourseRequestRecord> {
  // Saving a request that's already sent keeps the day it was sent.
  const newlySent =
    input.status === "SENT" &&
    (await prisma.clientCourseRequest.findUnique({ where: { id: requestId }, select: { status: true } }))?.status !== "SENT";
  const req = await prisma.clientCourseRequest.update({
    where: { id: requestId },
    data: {
      ...(input.courseName !== undefined ? { courseName: input.courseName } : {}),
      ...(input.country !== undefined ? { country: input.country } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      // Record when a request is first marked as sent to the course provider.
      ...(newlySent ? { sentAt: new Date() } : {}),
    },
  });
  return serializeCourseRequest(req);
}

/**
 * Set many requests' status in one write ("Copy & mark sent" on a whole batch). Scoped to the
 * client's own wiki: ids from another client are ignored. Returns how many changed. One already
 * sent keeps the day it was sent.
 */
export async function setCourseRequestsStatus(clientId: string, ids: string[], status: CourseRequestStatus): Promise<number> {
  if (!ids.length) return 0;
  const res = await prisma.clientCourseRequest.updateMany({
    where: { id: { in: ids }, wiki: { clientId }, ...(status === "SENT" ? { status: { not: "SENT" as const } } : {}) },
    data: { status, ...(status === "SENT" ? { sentAt: new Date() } : {}) },
  });
  return res.count;
}

/** Delete many requests in one write, scoped to the client's own wiki. */
export async function deleteCourseRequests(clientId: string, ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  const res = await prisma.clientCourseRequest.deleteMany({ where: { id: { in: ids }, wiki: { clientId } } });
  return res.count;
}

/** Delete a course request (by id). */
export async function deleteCourseRequest(requestId: string): Promise<void> {
  await prisma.clientCourseRequest.delete({ where: { id: requestId } });
}

// ── Inbound course-request API (store-and-forward intake) ────────────────────

/** Current ingest-token state for a client's wiki (token shown so it can be copied). */
export async function getCourseIngest(clientId: string): Promise<{ token: string | null }> {
  const wiki = await prisma.clientWiki.findUnique({
    where: { clientId },
    select: { courseIngestToken: true },
  });
  return { token: wiki?.courseIngestToken ?? null };
}

/**
 * Enable / disable / rotate the inbound course-request API token.
 * - enabled=true, no token yet (or rotate) → mint a fresh token
 * - enabled=true, token exists, no rotate → keep it
 * - enabled=false → clear it (intake off)
 */
export async function setCourseIngest(
  clientId: string,
  opts: { enabled: boolean; rotate?: boolean },
): Promise<{ token: string | null }> {
  const wiki = await prisma.clientWiki.upsert({
    where: { clientId },
    create: { clientId },
    update: {},
    select: { id: true, courseIngestToken: true },
  });

  let token: string | null = wiki.courseIngestToken;
  if (!opts.enabled) token = null;
  else if (!token || opts.rotate) token = randomBytes(24).toString("base64url");

  await prisma.clientWiki.update({
    where: { id: wiki.id },
    data: {
      courseIngestToken: token,
      // Turning the API on also switches the Requests section on. Pushes are
      // REJECTED while it's off (see ingestWikiItemsByToken), so minting a token
      // without it produced a live credential that always failed — and the error
      // said "Invalid intake token", sending everyone after the wrong thing.
      // Found by testing a second client end-to-end. Disabling leaves the section
      // alone: the team may still be using it for requests filed by hand.
      ...(opts.enabled ? { intakeEnabled: true } : {}),
    },
  });
  return { token };
}

/**
 * Why an intake token isn't working — the two failures are different problems
 * with different fixes, and the API used to report both as "Invalid intake
 * token", which points at the credential even when the credential is fine.
 */
export async function wikiIntakeTokenState(
  token: string,
): Promise<"unknown" | "intake_disabled" | "ok"> {
  if (!token) return "unknown";
  const wiki = await prisma.clientWiki.findUnique({
    where: { courseIngestToken: token },
    select: { intakeEnabled: true },
  });
  if (!wiki) return "unknown";
  return wiki.intakeEnabled ? "ok" : "intake_disabled";
}

export interface CourseIngestItem {
  courseName: string;
  country?: string | null;
  notes?: string | null;
  requestedBy?: string | null;
  externalRef?: string | null;
}

export interface CourseIngestResult {
  created: CourseRequestRecord[];
  skipped: number;
  count: number;
}

/**
 * Token-authenticated intake. Resolves the wiki by its ingest token and creates
 * a course request per item. Idempotent / de-duped:
 * - skip if an item's externalRef already exists on this wiki
 * - else skip if a non-rejected request with the same (case-insensitive) course
 *   name already exists (avoids the same course piling up)
 */
export async function ingestCourseRequestsByToken(
  token: string,
  items: CourseIngestItem[],
): Promise<CourseIngestResult | null> {
  if (!token) return null;
  const wiki = await prisma.clientWiki.findUnique({
    where: { courseIngestToken: token },
    select: {
      clientId: true,
      courseRequests: { select: { courseName: true, externalRef: true, status: true } },
    },
  });
  if (!wiki) return null;

  const seenRefs = new Set(
    wiki.courseRequests.map((r) => r.externalRef).filter((x): x is string => !!x),
  );
  // Existing non-rejected course names, normalized, for name-based dedupe.
  const seenNames = new Set(
    wiki.courseRequests
      .filter((r) => r.status !== "REJECTED")
      .map((r) => r.courseName.trim().toLowerCase())
      .filter(Boolean),
  );

  const created: CourseRequestRecord[] = [];
  let skipped = 0;
  for (const item of items) {
    const name = (item.courseName ?? "").trim();
    if (!name) {
      skipped++;
      continue;
    }
    const ref = item.externalRef?.trim() || null;
    const nameKey = name.toLowerCase();
    if ((ref && seenRefs.has(ref)) || seenNames.has(nameKey)) {
      skipped++;
      continue;
    }

    const reqBy = item.requestedBy?.trim();
    const extra = item.notes?.trim();
    const notes =
      `Via API${reqBy ? ` — requested by ${reqBy}` : ""}` + (extra ? `:\n${extra}` : "");

    created.push(
      await addCourseRequest(wiki.clientId, {
        courseName: name,
        country: item.country?.trim() || null,
        notes,
        status: "NEW",
        source: "api",
        externalRef: ref,
      }),
    );
    if (ref) seenRefs.add(ref);
    seenNames.add(nameKey);
  }

  return { created, skipped, count: created.length };
}


export interface WikiItemIngestItem {
  type?: "BUG" | "FEEDBACK" | "TASK" | "DESIGN";
  title: string;
  description?: string | null;
  priority?: "LOW" | "MEDIUM" | "HIGH";
  requestedBy?: string | null;
  externalRef?: string | null;
  /** The same dev-facing label Task.label uses — carried onto the task if promoted. */
  label?: TaskLabel | null;
  /** One of the client's own category ids. When it resolves, it decides `type`. */
  categoryId?: string | null;
  /** Deep link back to the item in the client's own tracker. */
  externalUrl?: string | null;
  /** Screenshot / attachment LINKS (http(s) only). Never fetched server-side. */
  attachmentUrls?: string[] | null;
  /** Only meaningful on an update — a new item always starts at NEW. */
  status?: "NEW" | "TRIAGED" | "PROMOTED" | "CLOSED";
  /** Free-text device (e.g. "iPhone 14 Pro") — optional context for bug reports. */
  device?: string | null;
  /** Free-text OS/version (e.g. "iOS 17.4") — optional context for bug reports. */
  osVersion?: string | null;
}

/** http(s) only, so nothing can put a javascript:/data: URL in front of the team. */
export function safeIntakeLink(url: string | null | undefined): string | null {
  const v = url?.trim();
  return v && /^https?:\/\//i.test(v) ? v : null;
}

export function safeIntakeLinks(urls: string[] | null | undefined): string[] {
  if (!urls) return [];
  return urls.map((u) => u.trim()).filter((u) => /^https?:\/\//i.test(u)).slice(0, 10);
}

export interface WikiItemIngestResult {
  client: { id: string; slug: string; name: string };
  created: WikiIntakeItemRecord[];
  skipped: number;
  count: number;
}

function wikiItemPrefix(type: "BUG" | "FEEDBACK" | "TASK" | "DESIGN"): string {
  if (type === "BUG") return "[Bug]";
  if (type === "TASK") return "[Task]";
  if (type === "DESIGN") return "[Design]";
  return "[Feedback]";
}

/**
 * Token-authenticated bug / feedback / task intake for a client wiki. The token
 * resolves to one ClientWiki, so items stay inside that client's Wiki intake
 * page until an Admin/Super Admin promotes them into Portal Tasks.
 */
/**
 * Resolve the wiki behind a token that arrived on a PUBLIC WIKI URL
 * (`/wiki/[slug]/[token]`), i.e. the client's own share link.
 *
 * ⚠️ This exists because the client-facing Requests form was authenticating
 * against the WRONG CREDENTIAL, and had been since it shipped in d1012e3d. The
 * form posts the token from the wiki URL — a `shareToken`, or a per-section
 * token out of `pageShareTokens` — but every intake helper resolved the wiki by
 * `courseIngestToken`, which is the separate secret for the inbound API and is
 * usually null. The lookup could therefore never match, so every request a
 * client tried to file came back "Invalid wiki token": the credential blamed,
 * when the credential was fine and the code was asking the wrong question.
 * Requests filed internally were unaffected, which is why it stayed hidden.
 *
 * Order mirrors `resolvePublicWiki`: whole-wiki share first, then a per-section
 * token (which must name a section in `pageShares`, as `resolvePublicWikiTarget`
 * requires). `courseIngestToken` is tried last, and reported as `via: "ingest"`
 * so a caller can refuse it: the two credentials are not interchangeable (§430).
 */
export async function lookupPublicWikiToken(token: string): Promise<PublicWikiTokenTarget | null> {
  const t = token?.trim();
  if (!t) return null;
  const whole = await prisma.clientWiki.findFirst({
    where: { shareToken: t, shareEnabled: true },
    select: { id: true },
  });
  if (whole) return { wikiId: whole.id, onlySection: null, via: "share" };
  const bySection = await prisma.clientWiki.findFirst({
    where: { pageShareTokens: { has: t } },
    select: { id: true, pageShares: true },
  });
  if (bySection) {
    const map =
      bySection.pageShares && typeof bySection.pageShares === "object"
        ? (bySection.pageShares as Record<string, string>)
        : {};
    const section = Object.keys(map).find((k) => map[k] === t) ?? null;
    return section ? { wikiId: bySection.id, onlySection: section, via: "section" } : null;
  }
  const byIngest = await prisma.clientWiki.findUnique({
    where: { courseIngestToken: t },
    select: { id: true },
  });
  return byIngest ? { wikiId: byIngest.id, onlySection: null, via: "ingest" } : null;
}

/** What a public token opens: the wiki, the one section a per-section link is for, and which credential it was. */
export interface PublicWikiTokenTarget {
  wikiId: string;
  /** Null for a whole-wiki link (and the ingest token); the section's key for a per-section link. */
  onlySection: string | null;
  via: "share" | "section" | "ingest";
}

/**
 * The wiki section Requests is (`WikiSection` "intake"). It is not in SHAREABLE_SECTIONS, so
 * today only a whole-wiki link reaches Requests; a per-section link for any other page doesn't.
 */
export const WIKI_REQUESTS_SECTION = "intake";

/**
 * The wiki id behind a public token, for one purpose (§430).
 *
 * Before §430 any per-section link opened the whole wiki here (a link shared for the Board
 * could file, edit and delete Requests), and the integrator's `courseIngestToken` opened the
 * client-facing routes too. Now:
 *  · a whole-wiki link resolves (only while `shareEnabled`);
 *  · a per-section link resolves only for its own section (`section`), or for `anySection`
 *    callers that are about the signed-in person rather than a page (device registration);
 *  · `courseIngestToken` resolves only where the intake API documents it (`allowIngest`:
 *    attaching a screenshot, docs/client-intake-api.md).
 */
export async function resolveWikiIdByPublicToken(
  token: string,
  opts: { section?: string; anySection?: boolean; allowIngest?: boolean } = {},
): Promise<string | null> {
  const found = await lookupPublicWikiToken(token);
  if (!found) return null;
  if (found.via === "ingest") return opts.allowIngest ? found.wikiId : null;
  if (found.onlySection && !opts.anySection && found.onlySection !== opts.section) return null;
  return found.wikiId;
}

/**
 * The inbound API path. Deliberately resolves ONLY `courseIngestToken`: the
 * integrator credential and the client's share link must not be
 * interchangeable, or a shared wiki URL would also authorise the full API
 * (list, patch, delete).
 */
export async function ingestWikiItemsByToken(
  token: string,
  items: WikiItemIngestItem[],
  opts: { dryRun?: boolean } = {},
): Promise<WikiItemIngestResult | null> {
  if (!token) return null;
  const found = await prisma.clientWiki.findUnique({
    where: { courseIngestToken: token },
    select: { id: true },
  });
  if (!found) return null;
  return ingestWikiItemsIntoWiki(found.id, items, opts);
}

/**
 * Shared body for every intake path — the API's ingest token, the client's own wiki
 * share link, and the staff-side spreadsheet import. Takes a resolved wiki id so the
 * CREDENTIAL question is answered by the caller and this function only does the work.
 *
 * The three differ in exactly three ways, so they are three options rather than three
 * copies of the dedupe-and-create loop:
 *
 * - **`source`** — provenance, and `wiki-intake-limit.ts` counts only `"api"` rows.
 * - **`skipQuota`** — the ceiling exists to stop a client's looping integration burying
 *   the page. A Gitwork user pasting a sheet is not that, and the quota doc is explicit
 *   that a client's misbehaving integration must never block the team filing by hand —
 *   so an import must not be refused because the client's own API is at its limit.
 * - **`notify`** — "New client request" told to the dev team, and the Slack ping to the
 *   client's channel, are both statements that THE CLIENT asked for something. Firing
 *   them when a Gitwork user imports their own backlog would be untrue.
 */
async function ingestWikiItemsIntoWiki(
  wikiId: string,
  items: WikiItemIngestItem[],
  opts: {
    dryRun?: boolean;
    source?: string;
    skipQuota?: boolean;
    notify?: boolean;
  } = {},
): Promise<WikiItemIngestResult | null> {
  const source = opts.source ?? "api";
  const notify = opts.notify ?? true;
  const wiki = await prisma.clientWiki.findUnique({
    where: { id: wikiId },
    select: {
      id: true,
      intakeEnabled: true,
      intakeCategories: true,
      client: { select: { id: true, slug: true, name: true, workspaceId: true } },
      intakeItems: { select: { title: true, externalRef: true, status: true } },
    },
  });
  if (!wiki) return null;
  // Intake section disabled (deleted from the wiki) → the API is off too.
  if (!wiki.intakeEnabled) return null;

  const client = { id: wiki.client.id, slug: wiki.client.slug, name: wiki.client.name };
  // A dry run writes nothing, so it isn't billed against the quota — that's what
  // makes it usable for an integrator's connectivity checks and test runs.
  if (opts.dryRun) return { client, created: [], skipped: 0, count: 0 };

  // Checked BEFORE any write: the token is the only gate on a public write
  // endpoint, and without a ceiling a looping integration could bury this page.
  // Throws a 429; existing items are untouched.
  if (!opts.skipQuota) await assertWithinIntakeQuota(wiki.id);

  const seenRefs = new Set(
    wiki.intakeItems.map((item) => item.externalRef).filter((ref): ref is string => Boolean(ref)),
  );
  const seenOpenTitles = new Set(
    wiki.intakeItems
      .filter((item) => item.status !== "CLOSED")
      .map((item) => item.title.trim().toLowerCase())
      .filter(Boolean),
  );

  const categories = resolveIntakeCategories(wiki.intakeCategories);

  const created: WikiIntakeItemRecord[] = [];
  let skipped = 0;
  for (const raw of items) {
    const title = raw.title.trim();
    if (!title) {
      skipped++;
      continue;
    }
    const externalRef = raw.externalRef?.trim() || null;
    const titleKey = title.toLowerCase();
    if ((externalRef && seenRefs.has(externalRef)) || seenOpenTitles.has(titleKey)) {
      skipped++;
      continue;
    }

    const resolved = typeForCategory(categories, raw.categoryId, raw.type ?? "FEEDBACK");
    const item = await prisma.clientWikiIntakeItem.create({
      data: {
        wikiId: wiki.id,
        type: resolved.type,
        categoryId: resolved.categoryId,
        categoryLabel: resolved.categoryLabel,
        title,
        description: raw.description?.trim() || null,
        priority: raw.priority ?? "MEDIUM",
        requestedBy: raw.requestedBy?.trim() || null,
        externalRef,
        label: raw.label ?? null,
        externalUrl: safeIntakeLink(raw.externalUrl),
        attachmentUrls: safeIntakeLinks(raw.attachmentUrls),
        device: raw.device?.trim() || null,
        osVersion: raw.osVersion?.trim() || null,
        source,
      },
    });
    created.push(serializeWikiIntakeItem(item));
    if (externalRef) seenRefs.add(externalRef);
    seenOpenTitles.add(titleKey);
  }

  // Flag new client requests to the client's attributed devs (clientTeam scope
  // means only devs assigned to this client are notified). No actorId — the
  // submitter is the client, not a workspace user, so nobody is excluded.
  if (created.length > 0 && notify) {
    const reqTitle = (n: number) =>
      n === 1 ? `New client request: ${created[0].title}` : `${n} client requests to review`;
    dispatchNotification({
      event: "tasks.client_request",
      workspaceId: wiki.client.workspaceId,
      target: { kind: "clientTeam" },
      clientId: wiki.client.id,
      title: reqTitle(created.length),
      titleForCount: reqTitle,
      actionUrl: `/app/portal/${wiki.client.slug}/tasks`,
      groupKey: `tasks.client_request:${wiki.client.id}`,
      count: created.length,
    });
    // Best-effort ping to the client's own linked internal Slack channel, if
    // any — separate from the in-app/push notification above, which goes to
    // Gitwork staff.
    void notifyClientSlackNewRequests(wiki.id, created);
  }

  return { client, created, skipped, count: created.length };
}

/**
 * Import requests from a pasted or uploaded spreadsheet. Staff-side, by client slug.
 *
 * Deliberately routed through the SAME `ingestWikiItemsIntoWiki` body the intake API
 * uses, so an imported row is deduped by exactly the rules an API-pushed one is: same
 * `externalRef` → skipped, same title as an existing OPEN request → skipped. That
 * matters more here than on the API path, because the natural way to use an import is to
 * re-paste a sheet after editing it, and a second copy of every row would be the failure.
 *
 * Returns `{ created, skipped, count }`; `skipped` is an outcome, not an error.
 */
export async function importWikiIntakeItems(
  clientId: string,
  items: WikiItemIngestItem[],
  opts: { dryRun?: boolean } = {},
): Promise<WikiItemIngestResult | null> {
  const wiki = await prisma.clientWiki.findUnique({
    where: { clientId },
    select: { id: true },
  });
  if (!wiki) return null;
  return ingestWikiItemsIntoWiki(wiki.id, items, {
    dryRun: opts.dryRun,
    source: "import",
    skipQuota: true,
    notify: false,
  });
}

/**
 * Enable/disable the Requests (client intake) section. When disabled the
 * section is hidden from the wiki and the public token-based intake API rejects
 * pushes. Upserts the wiki row so it works before any intake item exists.
 */
export async function setWikiIntakeEnabled(clientId: string, enabled: boolean): Promise<void> {
  const wiki = await prisma.clientWiki.upsert({
    where: { clientId },
    create: { clientId, intakeEnabled: enabled },
    update: { intakeEnabled: enabled },
    select: { id: true },
  });
  void wiki;
}

/**
 * A client filing one request from the Requests form on their own wiki. The
 * token here comes off the public wiki URL, so it is resolved as a SHARE token
 * (see resolveWikiIdByPublicToken) — not as the API's ingest secret, which is
 * the mismatch that made this fail with "Invalid wiki token" for every client.
 */
/**
 * Why a client's request submission was rejected, so the route can say which of
 * the two it was. "Invalid wiki token" for a switched-off Requests section is
 * what turned a one-toggle fix into a support message about a broken link.
 */
/**
 * What a client may still change on a request they raised, and what stops them.
 *
 * Editable while NEW or TRIAGED — we may have read it, but nothing downstream
 * exists yet, so a typo fix or an added detail costs nobody anything.
 *
 * Locked once PROMOTED or CLOSED, deliberately:
 *  · PROMOTED means a task exists and a dev owns it. Letting the client rewrite
 *    the text under them, or delete the request a task was created from, is how
 *    a board ends up describing work nobody agreed to.
 *  · CLOSED is a record of something already dealt with.
 * In both cases the answer is to raise a new request or ask us, not to edit
 * history — and the route says so rather than returning a bare 404.
 */
const CLIENT_MUTABLE_STATUSES: WikiIntakeItemStatus[] = ["NEW", "TRIAGED"];

export type ClientIntakeMutation =
  | { ok: true; item: WikiIntakeItemRecord }
  | { ok: false; reason: "not_found" | "locked" };

/** Shared resolution + guard for both client-side mutations. */
async function findClientMutableItem(
  token: string,
  itemId: string,
): Promise<
  | { ok: true; wikiId: string; categories: IntakeCategory[]; item: { id: string; type: WikiIntakeItemType } }
  | { ok: false; reason: "not_found" | "locked" }
> {
  const wikiId = await resolveWikiIdByPublicToken(token, { section: WIKI_REQUESTS_SECTION });
  if (!wikiId) return { ok: false, reason: "not_found" };
  const wiki = await prisma.clientWiki.findUnique({
    where: { id: wikiId },
    select: { intakeEnabled: true, intakeCategories: true },
  });
  if (!wiki?.intakeEnabled) return { ok: false, reason: "not_found" };
  // Scoped to this wiki, so a token can never reach another client's item.
  const item = await prisma.clientWikiIntakeItem.findFirst({
    where: { id: itemId, wikiId },
    select: { id: true, status: true, type: true },
  });
  if (!item) return { ok: false, reason: "not_found" };
  if (!CLIENT_MUTABLE_STATUSES.includes(item.status)) return { ok: false, reason: "locked" };
  return {
    ok: true,
    wikiId,
    categories: resolveIntakeCategories(wiki.intakeCategories),
    item: { id: item.id, type: item.type },
  };
}

/**
 * A client editing their own request from their wiki. Only the fields they filled
 * in — status, promotion and the dev label stay ours.
 *
 * No webhook: this IS the client's change, and echoing it back to the system that
 * may have sent it would loop. Same reasoning as the API's own PATCH.
 */
export async function updateWikiIntakeItemByShareToken(
  token: string,
  itemId: string,
  patch: {
    title?: string;
    description?: string | null;
    priority?: TaskPriority;
    categoryId?: string | null;
    releaseId?: string | null;
  },
): Promise<ClientIntakeMutation> {
  const found = await findClientMutableItem(token, itemId);
  if (!found.ok) return found;
  const releaseId = patch.releaseId !== undefined ? await intakeRelease(found.wikiId, patch.releaseId) : undefined;

  const resolved =
    patch.categoryId !== undefined
      ? typeForCategory(found.categories, patch.categoryId, found.item.type)
      : null;

  const row = await prisma.clientWikiIntakeItem.update({
    where: { id: found.item.id },
    data: {
      ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
      ...(patch.description !== undefined
        ? { description: patch.description?.trim() || null }
        : {}),
      ...(patch.priority ? { priority: patch.priority } : {}),
      ...(resolved
        ? {
            type: resolved.type,
            categoryId: resolved.categoryId,
            categoryLabel: resolved.categoryLabel,
          }
        : {}),
      ...(releaseId !== undefined ? { releaseId } : {}),
    },
  });
  if (releaseId !== undefined) await syncLinkedTaskRelease(row.taskId, found.wikiId, releaseId);
  return { ok: true, item: serializeWikiIntakeItem(row) };
}

/**
 * A request's release (§239): one of this client's releases, or null to clear it. Anything else
 * is a 400, so a request can't be pointed at another client's release.
 */
async function intakeRelease(wikiId: string, releaseId: string | null): Promise<string | null> {
  if (!releaseId) return null;
  const wiki = await prisma.clientWiki.findUnique({ where: { id: wikiId }, select: { clientId: true } });
  const release = wiki
    ? await prisma.clientRelease.findFirst({ where: { id: releaseId, clientId: wiki.clientId }, select: { id: true } })
    : null;
  if (!release) throw Object.assign(new Error("That release isn't on this client's plan."), { status: 400 });
  return release.id;
}

/** A promoted request and its task share a release: changing one on the request moves the task too. */
async function syncLinkedTaskRelease(taskId: string | null, wikiId: string, releaseId: string | null): Promise<void> {
  if (!taskId) return;
  const wiki = await prisma.clientWiki.findUnique({ where: { id: wikiId }, select: { clientId: true } });
  if (!wiki) return;
  await prisma.task.updateMany({ where: { id: taskId, clientId: wiki.clientId }, data: { releaseId } });
}

/** A client withdrawing their own request. Same guard as editing. */
export async function deleteWikiIntakeItemByShareToken(
  token: string,
  itemId: string,
): Promise<ClientIntakeMutation> {
  const found = await findClientMutableItem(token, itemId);
  if (!found.ok) return found;
  const keys = await intakeItemStorageKeys(found.item.id);
  const row = await prisma.clientWikiIntakeItem.delete({ where: { id: found.item.id } });
  await Promise.all(keys.map((k) => deleteStoredUpload(k)));
  return { ok: true, item: serializeWikiIntakeItem(row) };
}

export async function publicWikiIntakeState(
  token: string,
): Promise<"ok" | "unknown" | "intake_disabled"> {
  const wikiId = await resolveWikiIdByPublicToken(token, { section: WIKI_REQUESTS_SECTION });
  if (!wikiId) return "unknown";
  const wiki = await prisma.clientWiki.findUnique({
    where: { id: wikiId },
    select: { intakeEnabled: true },
  });
  return wiki?.intakeEnabled ? "ok" : "intake_disabled";
}

export async function addWikiIntakeItemByToken(
  token: string,
  item: WikiItemIngestItem,
): Promise<WikiIntakeItemRecord | null> {
  const wikiId = await resolveWikiIdByPublicToken(token, { section: WIKI_REQUESTS_SECTION });
  if (!wikiId) return null;
  const result = await ingestWikiItemsIntoWiki(wikiId, [
    { ...item, requestedBy: item.requestedBy ?? "Client wiki" },
  ]);
  return result?.created[0] ?? null;
}

/**
 * A Bug or Feedback card a client adds on their Board, logged in Requests instead (wiki
 * Decision B, CLAUDE.md §134), so a bug isn't filed twice: once as a card, once as a request.
 * The team triages it there and promotes it to a task. Null when Requests is off for this
 * client: the caller then keeps it as a Board card, so nothing a client sends is lost.
 */
export async function addRequestFromBoard(
  wikiId: string,
  item: WikiItemIngestItem,
): Promise<WikiIntakeItemRecord | null> {
  const result = await ingestWikiItemsIntoWiki(wikiId, [item]);
  return result?.created[0] ?? null;
}

/**
 * Update one intake item over the public API, addressed by OUR id or by the
 * client's own `externalRef` — an integrator shouldn't have to store our ids to
 * keep status in sync from their side.
 *
 * Always scoped to the token's own wiki, so a token can never touch another
 * client's items even if handed a valid id belonging to one. Returns null for an
 * unknown token, a disabled intake section, or an item that isn't theirs — the
 * route must not distinguish those, or a caller could probe for id existence.
 */
export async function updateWikiIntakeItemByToken(
  token: string,
  ref: string,
  patch: Partial<WikiItemIngestItem>,
): Promise<WikiIntakeItemRecord | null> {
  if (!token || !ref) return null;
  const wiki = await prisma.clientWiki.findUnique({
    where: { courseIngestToken: token },
    select: { id: true, intakeEnabled: true },
  });
  if (!wiki || !wiki.intakeEnabled) return null;

  const existing = await prisma.clientWikiIntakeItem.findFirst({
    where: { wikiId: wiki.id, OR: [{ id: ref }, { externalRef: ref }] },
    select: { id: true },
  });
  if (!existing) return null;

  const row = await prisma.clientWikiIntakeItem.update({
    where: { id: existing.id },
    data: {
      ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
      ...(patch.description !== undefined
        ? { description: patch.description?.trim() || null }
        : {}),
      ...(patch.type ? { type: patch.type } : {}),
      ...(patch.priority ? { priority: patch.priority } : {}),
      ...(patch.status ? { status: patch.status } : {}),
      ...(patch.requestedBy !== undefined
        ? { requestedBy: patch.requestedBy?.trim() || null }
        : {}),
      ...(patch.label !== undefined ? { label: patch.label ?? null } : {}),
      ...(patch.externalUrl !== undefined
        ? { externalUrl: safeIntakeLink(patch.externalUrl) }
        : {}),
      ...(patch.attachmentUrls !== undefined
        ? { attachmentUrls: safeIntakeLinks(patch.attachmentUrls) }
        : {}),
    },
  });
  return serializeWikiIntakeItem(row);
}

/**
 * List a client's own intake items, for an integrator reconciling their side.
 * Scoped to the token's wiki; null for an unknown token or a disabled section.
 */
export async function listWikiIntakeItemsByToken(
  token: string,
  opts: { status?: string | null; limit?: number } = {},
): Promise<WikiIntakeItemRecord[] | null> {
  if (!token) return null;
  const wiki = await prisma.clientWiki.findUnique({
    where: { courseIngestToken: token },
    select: { id: true, intakeEnabled: true },
  });
  if (!wiki || !wiki.intakeEnabled) return null;
  const status = opts.status?.trim().toUpperCase();
  const valid = ["NEW", "TRIAGED", "PROMOTED", "CLOSED"];
  const rows = await prisma.clientWikiIntakeItem.findMany({
    where: {
      wikiId: wiki.id,
      ...(status && valid.includes(status) ? { status: status as WikiIntakeItemStatus } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(opts.limit ?? 50, 1), 200),
  });
  // Carry the live stage here too. This is the endpoint an integrator polls to reconcile
  // their own tracker, so "has Gitwork actually shipped this yet" is precisely the
  // question being asked — and before this it could only be answered as PROMOTED forever.
  const taskStatuses = await loadLinkedTaskStatuses(rows.map((row) => row.taskId));
  return rows.map((row) => serializeWikiIntakeItem(row, taskStatuses));
}

export async function addWikiIntakeItem(
  clientId: string,
  item: WikiItemIngestItem,
): Promise<WikiIntakeItemRecord> {
  const wiki = await prisma.clientWiki.upsert({
    where: { clientId },
    create: { clientId },
    update: {},
    select: { id: true, intakeCategories: true },
  });
  // The type is DERIVED from the picked category, never taken from the caller —
  // a form that could send its own (categoryId, type) pair could file a "Design"
  // category as a BUG and split the client's wording from the board's behaviour.
  const categories = resolveIntakeCategories(wiki.intakeCategories);
  const resolved = typeForCategory(categories, item.categoryId, item.type ?? "FEEDBACK");
  const row = await prisma.clientWikiIntakeItem.create({
    data: {
      wikiId: wiki.id,
      type: resolved.type,
      categoryId: resolved.categoryId,
      categoryLabel: resolved.categoryLabel,
      title: item.title.trim(),
      description: item.description?.trim() || null,
      priority: item.priority ?? "MEDIUM",
      requestedBy: item.requestedBy?.trim() || null,
      externalRef: item.externalRef?.trim() || null,
      label: item.label ?? null,
      device: item.device?.trim() || null,
      osVersion: item.osVersion?.trim() || null,
      source: "manual",
    },
  });
  return serializeWikiIntakeItem(row);
}

/**
 * Set this client's own Requests categories. Staff-only (the routes gate it) —
 * a client picking from the list is not the same as editing it, and an unmapped
 * or duplicate category would muddy the devs' view of the board.
 * An empty list clears back to the built-in four.
 */
export async function setWikiIntakeCategories(
  clientId: string,
  input: unknown,
): Promise<IntakeCategory[]> {
  const result = validateIntakeCategories(input);
  if (!result.ok) throw new Error(result.error);
  // Prisma's Json input type doesn't accept a plain interface array; the shape
  // is guaranteed by validateIntakeCategories immediately above.
  const value = result.categories as unknown as Prisma.InputJsonValue;
  const wiki = await prisma.clientWiki.upsert({
    where: { clientId },
    create: { clientId, intakeCategories: value },
    update: { intakeCategories: value },
    select: { intakeCategories: true },
  });
  return resolveIntakeCategories(wiki.intakeCategories);
}

export async function updateWikiIntakeItem(
  id: string,
  data: Partial<WikiItemIngestItem> & { status?: WikiIntakeItemStatus; releaseId?: string | null },
): Promise<WikiIntakeItemRecord> {
  let releaseId: string | null | undefined;
  if (data.releaseId !== undefined) {
    const current = await prisma.clientWikiIntakeItem.findUnique({ where: { id }, select: { wikiId: true } });
    if (!current) throw Object.assign(new Error("Request not found"), { status: 404 });
    releaseId = await intakeRelease(current.wikiId, data.releaseId);
  }
  const row = await prisma.clientWikiIntakeItem.update({
    where: { id },
    data: {
      ...(data.type ? { type: data.type } : {}),
      ...(data.title !== undefined ? { title: data.title.trim() } : {}),
      ...(data.description !== undefined ? { description: data.description?.trim() || null } : {}),
      ...(data.priority ? { priority: data.priority } : {}),
      ...(data.status ? { status: data.status } : {}),
      ...(data.requestedBy !== undefined ? { requestedBy: data.requestedBy?.trim() || null } : {}),
      ...(data.externalRef !== undefined ? { externalRef: data.externalRef?.trim() || null } : {}),
      ...(data.label !== undefined ? { label: data.label ?? null } : {}),
      ...(releaseId !== undefined ? { releaseId } : {}),
    },
  });
  if (releaseId !== undefined) await syncLinkedTaskRelease(row.taskId, row.wikiId, releaseId);
  // Tell the client's tracker their request moved on our side. Fire-and-forget:
  // never awaited, so a dead endpoint can't slow or fail the person who just
  // clicked. Deliberately NOT fired from the client's own PATCH — echoing their
  // change straight back would be a loop.
  void deliverIntakeWebhook({
    wikiId: row.wikiId,
    event: row.status === "CLOSED" ? "request.closed" : "request.updated",
    item: row,
  });
  return serializeWikiIntakeItem(row);
}

export async function deleteWikiIntakeItem(id: string): Promise<void> {
  // Read first: after the delete there's nothing left to describe, and the
  // client needs the reference to match it on their side.
  const row = await prisma.clientWikiIntakeItem.findUnique({
    where: { id },
    select: {
      id: true, wikiId: true, externalRef: true, title: true,
      type: true, status: true, priority: true, taskId: true,
    },
  });
  const keys = await intakeItemStorageKeys(id);
  await prisma.clientWikiIntakeItem.delete({ where: { id } });
  await Promise.all(keys.map((k) => deleteStoredUpload(k)));
  if (row) {
    void deliverIntakeWebhook({ wikiId: row.wikiId, event: "request.deleted", item: row });
  }
}

/** The comment columns the serializer reads. Image bytes are never among them. */
interface SerializableComment {
  id: string;
  authorKind: WikiIntakeCommentAuthorKind;
  authorName: string;
  body: string;
  mentions?: unknown;
  createdAt: Date;
  editedAt?: Date | null;
  deletedAt?: Date | null;
  mime?: string | null;
  filename?: string | null;
}

/**
 * ⚠️ A deleted reply keeps its row (so the thread keeps its shape) but its body,
 * mentions and image are blanked HERE, on the server — never sent to a browser and
 * hidden with CSS, where anyone could read them in the network tab.
 */
export function serializeWikiIntakeComment(c: SerializableComment): WikiIntakeCommentRecord {
  const deleted = Boolean(c.deletedAt);
  return {
    id: c.id,
    authorKind: c.authorKind,
    authorName: c.authorName,
    body: deleted ? "" : c.body,
    mentions: deleted ? [] : parseStoredMentions(c.mentions),
    createdAt: c.createdAt.toISOString(),
    editedAt: !deleted && c.editedAt ? c.editedAt.toISOString() : null,
    deleted,
    hasImage: !deleted && Boolean(c.mime),
    imageFilename: deleted ? null : (c.filename ?? null),
    canEdit: false,
    canDelete: false,
  };
}

/** The columns a comment's ownership is decided on — see commentPermissions. */
const COMMENT_OWNERSHIP_SELECT = {
  id: true,
  authorKind: true,
  authorUserId: true,
  authorWikiUserId: true,
  deletedAt: true,
} as const satisfies Prisma.ClientWikiIntakeCommentSelect;

/** Every column the serializer reads, plus ownership — never the image bytes. */
const COMMENT_ROW_SELECT = {
  ...COMMENT_OWNERSHIP_SELECT,
  authorName: true,
  body: true,
  mentions: true,
  createdAt: true,
  editedAt: true,
  mime: true,
  filename: true,
} as const satisfies Prisma.ClientWikiIntakeCommentSelect;

/**
 * Mark which replies the current viewer may edit or delete. The wiki DTO is built
 * without knowing who is looking, so this runs once per request on the way out — one
 * indexed read for the comment owners, and the author ids never leave the server.
 */
export async function applyCommentViewer<T extends { intakeItems: WikiIntakeItemRecord[] }>(
  dto: T,
  viewer: CommentViewer,
): Promise<T> {
  if (!viewer) return dto;
  const ids = dto.intakeItems.flatMap((i) => (i.comments ?? []).map((c) => c.id));
  if (ids.length === 0) return dto;
  const owners = await prisma.clientWikiIntakeComment.findMany({
    where: { id: { in: ids } },
    select: COMMENT_OWNERSHIP_SELECT,
  });
  const byId = new Map(owners.map((o) => [o.id, commentPermissions(o, viewer)]));
  return {
    ...dto,
    intakeItems: dto.intakeItems.map((item) => ({
      ...item,
      comments: (item.comments ?? []).map((c) => ({ ...c, ...(byId.get(c.id) ?? { canEdit: false, canDelete: false }) })),
    })),
  };
}

/** Serialize one comment row for the viewer who just acted on it. */
function serializeForViewer(
  row: SerializableComment & { authorUserId: string | null; authorWikiUserId: string | null },
  viewer: CommentViewer,
): WikiIntakeCommentRecord {
  return { ...serializeWikiIntakeComment(row), ...commentPermissions({ ...row, deletedAt: row.deletedAt ?? null }, viewer) };
}

/** Store only `{ id, name, kind }` — the email used to find someone in Slack is
 *  never written onto a reply the client can read. */
function storableMentions(mentions: readonly StoredMention[] | undefined): Prisma.InputJsonValue | undefined {
  if (!mentions || mentions.length === 0) return undefined;
  return mentions.map(({ id, name, kind }) => ({ id, name, kind }));
}

/**
 * A Gitwork team member replies on a request. Internal — no token needed; the
 * route resolves the caller via the session and passes their identity.
 *
 * Scoped to the client in the URL: the item must belong to `slug`'s wiki. Before
 * this, any signed-in user could post onto any request by id, whatever client the
 * route named. Returns null when it doesn't, so the route can 404.
 */
export async function addWikiIntakeComment(
  client: { slug: string; workspaceId: string },
  itemId: string,
  author: { userId: string; name: string; isAdmin?: boolean },
  body: string,
  mentions?: readonly StoredMention[],
  image?: ReplyImageInput | null,
): Promise<(WikiIntakeCommentRecord & { wikiId: string }) | null> {
  const trimmed = body.trim();
  // Words, a screenshot, or both — a screenshot-only reply is a real reply.
  if (!trimmed && !image) throw new Error("Comment can't be empty.");
  const item = await prisma.clientWikiIntakeItem.findFirst({
    where: { id: itemId, wiki: { client: { slug: client.slug, workspaceId: client.workspaceId } } },
    select: { id: true, wikiId: true },
  });
  if (!item) return null;
  const imageData = await replyImageData(item.id, image);
  const comment = await prisma.clientWikiIntakeComment.create({
    data: {
      intakeItemId: item.id,
      authorKind: "TEAM",
      authorName: author.name,
      authorUserId: author.userId,
      body: trimmed,
      mentions: trimmed ? storableMentions(mentions) : undefined,
      ...imageData,
    },
    select: COMMENT_ROW_SELECT,
  });
  const viewer: CommentViewer = { kind: "team", userId: author.userId, isAdmin: Boolean(author.isAdmin) };
  return { ...serializeForViewer(comment, viewer), wikiId: item.wikiId };
}

/** The wiki a client slug owns, if it has one — for the internal mention routes. */
/** The wiki of the client with this slug in `workspaceId` (slugs are unique per workspace only). */
export async function wikiIdForClientSlug(slug: string, workspaceId: string): Promise<string | null> {
  const wiki = await prisma.clientWiki.findFirst({ where: { client: { slug, workspaceId } }, select: { id: true } });
  return wiki?.id ?? null;
}

/**
 * A reply from the public wiki page — either a signed-in client user or a
 * Gitwork user previewing the page (the route resolves which and passes the
 * already-decided authorKind/authorName; same identity precedence as
 * resolveRequestedBy on the sibling intake-items route, no typed-name field).
 * Resolved via resolveWikiIdByPublicToken — the same helper the other
 * public-page intake actions use (share token first, then a per-section
 * token) — so a comment is reachable everywhere the item itself is.
 * Deliberately NOT reused via findClientMutableItem: that helper locks once
 * an item leaves NEW, but commenting is exactly what a client does AFTER the
 * team has triaged or closed a request ("here's the fix"), so it stays open
 * regardless of status. Returns null for an invalid/disabled token or an item
 * that isn't theirs — same non-distinguishing failure as the rest of the
 * token-scoped functions, so a caller can't use the error to probe for id
 * existence.
 *
 * `authorWikiUserId` / `authorUserId` stamp WHO wrote it, so they can edit or delete
 * it later (see commentPermissions). The route passes whichever identity it verified.
 */
export async function addWikiIntakeCommentByToken(
  token: string,
  itemId: string,
  input: {
    authorKind: WikiIntakeCommentAuthorKind;
    authorName: string;
    body: string;
    mentions?: readonly StoredMention[];
    authorWikiUserId?: string | null;
    authorUserId?: string | null;
    /** A screenshot sent with the reply. With one, the text may be empty. */
    image?: ReplyImageInput | null;
  },
): Promise<WikiIntakeCommentRecord | null> {
  const authorName = input.authorName.trim();
  const body = input.body.trim();
  if (!authorName || (!body && !input.image)) return null;

  const wikiId = await resolveWikiIdByPublicToken(token, { section: WIKI_REQUESTS_SECTION });
  if (!wikiId) return null;
  const wiki = await prisma.clientWiki.findUnique({ where: { id: wikiId }, select: { intakeEnabled: true } });
  if (!wiki?.intakeEnabled) return null;

  const item = await prisma.clientWikiIntakeItem.findFirst({
    where: { id: itemId, wikiId },
    select: { id: true },
  });
  if (!item) return null;

  const imageData = await replyImageData(item.id, input.image);
  const comment = await prisma.clientWikiIntakeComment.create({
    data: {
      intakeItemId: item.id,
      authorKind: input.authorKind,
      authorName,
      body,
      mentions: body ? storableMentions(input.mentions) : undefined,
      ...imageData,
      // A client reply is owned by the wiki user who wrote it; a staff preview reply by
      // the Foundry user. Never both.
      authorWikiUserId: input.authorKind === "CLIENT" ? (input.authorWikiUserId ?? null) : null,
      authorUserId: input.authorKind === "TEAM" ? (input.authorUserId ?? null) : null,
    },
    select: COMMENT_ROW_SELECT,
  });
  const viewer: CommentViewer =
    input.authorKind === "CLIENT" && input.authorWikiUserId
      ? { kind: "client", wikiUserId: input.authorWikiUserId }
      : null;
  return serializeForViewer(comment, viewer);
}

// ─── Editing, deleting and attaching to a reply ─────────────────────────────

/** Thrown when the viewer may not touch this reply — the route maps it to 403. */
export class CommentForbiddenError extends Error {
  readonly status = 403;
  constructor(message = "You can only change your own replies.") {
    super(message);
    this.name = "CommentForbiddenError";
  }
}

/**
 * Where a comment is looked up: by client slug (internal, session-authed) or by the
 * public wiki token. Either way the comment must sit on a request in THAT wiki — a
 * comment id from another client 404s rather than being editable through this one.
 */
export type CommentScope = { slug: string; workspaceId: string } | { token: string };

/** A screenshot sent in the same request as a new reply. */
export type ReplyImageInput = { bytes: Buffer; mime: string; filename: string | null };

/** Transcode a reply's screenshot into the columns it is stored in (nothing when absent). */
/** A screenshot posted WITH a reply goes through the same storage layer as one
 *  attached afterwards — the row's columns by default, object storage with only
 *  `storageKey` when configured. The reply id doesn't exist yet, so the key is
 *  namespaced under its request. */
async function replyImageData(itemId: string, image: ReplyImageInput | null | undefined) {
  if (!image) return {};
  const transcoded = await transcodeIntakeImage(image.bytes, image.mime);
  const placed = await placeIntakeImage(`wiki-intake-comment/${itemId}`, transcoded);
  return { ...placed, mime: transcoded.mime, filename: image.filename };
}

async function findScopedComment(scope: CommentScope, itemId: string, commentId: string) {
  let wikiWhere: Prisma.ClientWikiIntakeItemWhereInput;
  if ("slug" in scope) {
    wikiWhere = { wiki: { client: { slug: scope.slug, workspaceId: scope.workspaceId } } };
  } else {
    const wikiId = await resolveWikiIdByPublicToken(scope.token, { section: WIKI_REQUESTS_SECTION });
    if (!wikiId) return null;
    wikiWhere = { wikiId, wiki: { intakeEnabled: true } };
  }
  return prisma.clientWikiIntakeComment.findFirst({
    where: { id: commentId, intakeItemId: itemId, intakeItem: wikiWhere },
    select: { ...COMMENT_ROW_SELECT, storageKey: true, intakeItem: { select: { wikiId: true } } },
  });
}

/** Edit a reply's text. Mentions are re-resolved by the route and replaced wholesale. */
export async function editWikiIntakeComment(
  scope: CommentScope,
  itemId: string,
  commentId: string,
  viewer: CommentViewer,
  body: string,
  mentions?: readonly StoredMention[],
): Promise<WikiIntakeCommentRecord | null> {
  const trimmed = body.trim();
  if (!trimmed) throw new Error("Comment can't be empty.");
  const row = await findScopedComment(scope, itemId, commentId);
  if (!row) return null;
  if (!commentPermissions(row, viewer).canEdit) throw new CommentForbiddenError();
  const updated = await prisma.clientWikiIntakeComment.update({
    where: { id: row.id },
    data: { body: trimmed, mentions: storableMentions(mentions) ?? Prisma.DbNull, editedAt: new Date() },
    select: COMMENT_ROW_SELECT,
  });
  return serializeForViewer(updated, viewer);
}

/**
 * Soft-delete a reply. The row stays so the conversation reads in order ("Reply
 * deleted" between two replies, not a reply that seems to answer nothing), but the
 * text, mentions and screenshot are cleared from the database too — deleting means
 * gone, not hidden.
 */
export async function deleteWikiIntakeComment(
  scope: CommentScope,
  itemId: string,
  commentId: string,
  viewer: CommentViewer,
): Promise<WikiIntakeCommentRecord | null> {
  const row = await findScopedComment(scope, itemId, commentId);
  if (!row) return null;
  if (!commentPermissions(row, viewer).canDelete) throw new CommentForbiddenError();
  const previousKey = row.storageKey;
  const updated = await prisma.clientWikiIntakeComment.update({
    where: { id: row.id },
    data: {
      deletedAt: new Date(),
      body: "",
      mentions: Prisma.DbNull,
      image: null,
      thumb: null,
      mime: null,
      filename: null,
      storageKey: null,
    },
    select: COMMENT_ROW_SELECT,
  });
  await deleteStoredUpload(previousKey);
  return serializeForViewer(updated, viewer);
}

/** Attach (or replace) the screenshot on a reply. Only someone who may edit the reply. */
export async function attachWikiIntakeCommentImage(
  scope: CommentScope,
  itemId: string,
  commentId: string,
  viewer: CommentViewer,
  bytes: Buffer,
  mime: string,
  filename: string | null,
): Promise<WikiIntakeCommentRecord | null> {
  const row = await findScopedComment(scope, itemId, commentId);
  if (!row) return null;
  if (!commentPermissions(row, viewer).canEdit) throw new CommentForbiddenError();
  const transcoded = await transcodeIntakeImage(bytes, mime);
  const previousKey = row.storageKey;
  const placed = await placeIntakeImage(`wiki-intake-comment/${row.id}`, transcoded);
  const updated = await prisma.clientWikiIntakeComment.update({
    where: { id: row.id },
    data: { ...placed, mime: transcoded.mime, filename },
    select: COMMENT_ROW_SELECT,
  });
  // The replaced screenshot, if it was in object storage — only now the row no longer points at it.
  if (previousKey !== placed.storageKey) await deleteStoredUpload(previousKey);
  return serializeForViewer(updated, viewer);
}

/** Serve a reply's screenshot — the full image, or its thumb. Never for a deleted reply. */
export async function getWikiIntakeCommentImageBytes(
  scope: CommentScope,
  itemId: string,
  commentId: string,
  variant: "full" | "thumb" = "full",
): Promise<{ bytes: Buffer; mime: string } | null> {
  const found = await findScopedComment(scope, itemId, commentId);
  if (!found || found.deletedAt) return null;
  const row = await prisma.clientWikiIntakeComment.findUnique({
    where: { id: found.id },
    select: INTAKE_IMAGE_SELECT,
  });
  return readIntakeImage(row, variant);
}

export async function promoteWikiIntakeItemToTask(
  itemId: string,
  userId: string,
  opts: { assigneeIds?: string[] } = {},
): Promise<{ item: WikiIntakeItemRecord; taskId: string }> {
  const item = await prisma.clientWikiIntakeItem.findUnique({
    where: { id: itemId },
    include: { wiki: { include: { client: { select: { id: true, workspaceId: true, slug: true, name: true } } } } },
  });
  if (!item) throw new Error("Wiki intake item not found");
  if (item.taskId) return { item: serializeWikiIntakeItem(item), taskId: item.taskId };

  // Every assignee must belong to this client's business (§355). The MCP tool checks its own
  // input, but the Portal route passed any user id straight into the task's assignees, so a
  // person from another business could be put on the task and sent its notification.
  await assertAssigneesInWorkspace(item.wiki.client.workspaceId, opts.assigneeIds);

  // Read a bucket-stored screenshot before the transaction, so the transaction holds no
  // network call. Task attachments stay in Postgres, so an image in object storage is fetched
  // and copied in rather than shared by key (deleting the request must not break the task).
  const [image, thumb] =
    (item.image || item.storageKey) && item.mime
      ? item.storageKey
        ? await Promise.all([
            readStoredUpload({ storageKey: item.storageKey, bytes: null }),
            readStoredUpload({ storageKey: item.storageKey, bytes: null }, "thumb"),
          ])
        : [item.image, item.thumb]
      : [null, null];

  // Two promotes at once (a double-click, the Portal and the MCP together) used to make two
  // tasks. Now the task, its screenshot and the request's link to it are one transaction, and
  // the link is only written while the request still has no task. The second caller's guarded
  // update waits for the first to commit, matches nothing, and rolls its own task back, so only
  // one task exists and a failure part-way leaves the request exactly as it was.
  const lostRace = Symbol("lost-race");
  const result = await prisma
    .$transaction(async (tx) => {
      const top = await tx.task.findFirst({
        where: { workspaceId: item.wiki.client.workspaceId, clientId: item.wiki.client.id, status: "BACKLOG" },
        orderBy: { orderKey: "desc" },
        select: { orderKey: true },
      });
      const task = await tx.task.create({
        data: {
          workspaceId: item.wiki.client.workspaceId,
          clientId: item.wiki.client.id,
          createdById: userId,
          title: `${wikiItemPrefix(item.type)} ${item.title}`,
          description: item.description,
          status: "BACKLOG",
          priority: item.priority,
          // Carry the client's chosen label straight onto the board, so a promoted
          // request arrives already categorised the way devs filter — no re-triage.
          label: item.label,
          // The request's release goes with it (§239), if it's still one of this client's.
          releaseId: item.releaseId
            ? ((await tx.clientRelease.findFirst({ where: { id: item.releaseId, clientId: item.wiki.client.id }, select: { id: true } }))?.id ?? null)
            : null,
          orderKey: (top?.orderKey ?? 0) + 1,
          metadata: {
            wikiIntake: {
              itemId: item.id,
              type: item.type,
              requestedBy: item.requestedBy,
              externalRef: item.externalRef,
              promotedAt: new Date().toISOString(),
            },
          },
          ...(opts.assigneeIds && opts.assigneeIds.length > 0
            ? { assignees: { connect: opts.assigneeIds.map((id) => ({ id })) } }
            : {}),
        },
        select: { id: true },
      });

      // Carry the request's screenshot over to the task so the dev picking it up
      // sees it immediately, instead of having to go dig it up in the wiki.
      if (image && item.mime) {
        await tx.taskAttachment.create({
          data: {
            taskId: task.id,
            uploadedById: userId,
            image: bytesForPrisma(image),
            thumb: thumb ? bytesForPrisma(thumb) : null,
            mime: item.mime,
            filename: item.filename,
          },
        });
      }

      const claimed = await tx.clientWikiIntakeItem.updateMany({
        where: { id: item.id, taskId: null },
        data: { status: "PROMOTED", taskId: task.id },
      });
      // Someone else linked a task first: throw so this transaction's task is rolled back.
      if (claimed.count === 0) throw lostRace;
      const updated = await tx.clientWikiIntakeItem.findUniqueOrThrow({ where: { id: item.id } });
      return { task, updated };
    })
    .catch((err: unknown) => {
      if (err === lostRace) return null;
      throw err;
    });
  if (!result) {
    // The other promote won: hand back its task, as an already-promoted request always has.
    const current = await prisma.clientWikiIntakeItem.findUnique({ where: { id: item.id } });
    if (!current?.taskId) throw new Error("This request is being promoted already. Try again in a moment.");
    return { item: serializeWikiIntakeItem(current), taskId: current.taskId };
  }
  const { task, updated } = result;

  // This path builds the task with raw prisma.create (not createTask), so emit the
  // assignment notification here too, to whoever it was handed to (minus the promoter).
  const promoteAssignees = (opts.assigneeIds ?? []).filter((id) => id !== userId);
  if (promoteAssignees.length > 0) {
    dispatchNotification({
      event: "tasks.assigned",
      workspaceId: item.wiki.client.workspaceId,
      actorId: userId,
      target: { kind: "users", userIds: promoteAssignees },
      clientId: item.wiki.client.id,
      title: `New task assigned to you · ${item.wiki.client.name}`,
      titleForCount: (n) =>
        (n === 1 ? "New task assigned to you" : `${n} tasks assigned to you`) +
        ` · ${item.wiki.client.name}`,
      body: `${wikiItemPrefix(item.type)} ${item.title}`,
      actionUrl: `/app/portal/${item.wiki.client.slug}/tasks`,
      groupKey: `tasks.assigned:${item.wiki.client.id}`,
      metadata: { taskIds: [task.id] },
    });
  }

  // The event a client most wants: their request became real work. Fire-and-forget.
  void deliverIntakeWebhook({
    wikiId: updated.wikiId,
    event: "request.promoted",
    item: updated,
  });

  return { item: serializeWikiIntakeItem(updated), taskId: task.id };
}

// ─── Request image (screenshot) ─────────────────────────────────────────────

const INTAKE_IMAGE_THUMB_SIZE = 320;

/** Thrown when the uploaded bytes aren't a readable image — the CALLER's problem,
 *  so routes map it to a 4xx rather than letting it surface as a 500. */
export class UnreadableImageError extends Error {
  readonly status = 400;
  constructor() {
    super("That file could not be read as an image. Re-export it as PNG or JPEG and try again.");
    this.name = "UnreadableImageError";
  }
}

async function transcodeIntakeImage(
  bytes: Buffer,
  mime: string,
): Promise<{ bytes: Buffer; thumb: Buffer; mime: string }> {
  try {
    return await transcodeIntakeImageUnsafe(bytes, mime);
  } catch (err) {
    // A truncated or mislabelled file made sharp throw, which reached the client
    // as `500 {"error":"pngload_buffer: libspng read error"}` — the wrong status
    // (it's bad input, not our fault) and an internal library string leaked to an
    // external caller. Anything genuinely ours still propagates.
    if (err instanceof Error && /vips|libspng|pngload|jpegload|heif|unsupported image/i.test(err.message)) {
      throw new UnreadableImageError();
    }
    throw err;
  }
}

async function transcodeIntakeImageUnsafe(
  bytes: Buffer,
  mime: string,
): Promise<{ bytes: Buffer; thumb: Buffer; mime: string }> {
  const sharp = (await import("sharp")).default;
  let storedBytes = bytes;
  let storedMime = mime;
  // Transcode HEIC/HEIF (common on iOS) → JPEG; browsers can't render HEIC.
  if (mime === "image/heic" || mime === "image/heif") {
    storedBytes = await sharp(bytes).rotate().jpeg({ quality: 85 }).toBuffer();
    storedMime = "image/jpeg";
  }
  const thumb = await sharp(storedBytes)
    .rotate()
    .resize(INTAKE_IMAGE_THUMB_SIZE, INTAKE_IMAGE_THUMB_SIZE, { fit: "inside" })
    .jpeg({ quality: 80 })
    .toBuffer();
  return { bytes: storedBytes, thumb, mime: storedMime };
}

/**
 * Where a transcoded screenshot's bytes go: the row's image/thumb columns (the
 * default `postgres` driver) or object storage with only `storageKey` on the row.
 * The result spreads straight into the row update.
 */
async function placeIntakeImage(
  namespace: string,
  transcoded: { bytes: Buffer; thumb: Buffer; mime: string },
): Promise<{ image: Uint8Array<ArrayBuffer> | null; thumb: Uint8Array<ArrayBuffer> | null; storageKey: string | null }> {
  const placed = await placeUpload(namespace, {
    bytes: transcoded.bytes,
    thumb: transcoded.thumb,
    contentType: transcoded.mime,
  });
  return {
    image: placed.bytes ? bytesForPrisma(placed.bytes) : null,
    thumb: placed.thumb ? bytesForPrisma(placed.thumb) : null,
    storageKey: placed.storageKey,
  };
}

const INTAKE_IMAGE_SELECT = {
  image: true,
  thumb: true,
  mime: true,
  storageKey: true,
} as const satisfies Prisma.ClientWikiIntakeItemSelect & Prisma.ClientWikiIntakeCommentSelect;

/** A request's or reply's screenshot, from object storage or its columns. */
async function readIntakeImage(
  row: { image: Uint8Array | null; thumb: Uint8Array | null; mime: string | null; storageKey: string | null } | null,
  variant: "full" | "thumb",
): Promise<{ bytes: Buffer; mime: string } | null> {
  if (!row || !row.mime || (!row.image && !row.storageKey)) return null;
  const bytes = await readStoredUpload({ storageKey: row.storageKey, bytes: row.image, thumb: row.thumb }, variant);
  if (!bytes) return null;
  // A thumb is always a server-generated JPEG; with no thumb the full image is
  // served under the same label, exactly as the column reads always did.
  return variant === "thumb" ? { bytes, mime: "image/jpeg" } : { bytes, mime: row.mime };
}

/**
 * Object-storage keys held by a request and its replies — read BEFORE the request is
 * deleted, because the cascade takes the replies with it and the bucket is not part
 * of the database transaction.
 */
async function intakeItemStorageKeys(itemId: string): Promise<string[]> {
  const [item, comments] = await Promise.all([
    prisma.clientWikiIntakeItem.findUnique({ where: { id: itemId }, select: { storageKey: true } }),
    prisma.clientWikiIntakeComment.findMany({
      where: { intakeItemId: itemId, storageKey: { not: null } },
      select: { storageKey: true },
    }),
  ]);
  return [item?.storageKey, ...comments.map((c) => c.storageKey)].filter((k): k is string => !!k);
}

/** Attach (or replace) a screenshot on a request — internal, workspace-authed path. */
export async function attachWikiIntakeItemImage(
  clientId: string,
  itemId: string,
  bytes: Buffer,
  mime: string,
  filename: string | null,
): Promise<WikiIntakeItemRecord> {
  const item = await prisma.clientWikiIntakeItem.findFirst({
    where: { id: itemId, wiki: { clientId } },
    select: { id: true, storageKey: true },
  });
  if (!item) throw new Error("Wiki intake item not found");
  const transcoded = await transcodeIntakeImage(bytes, mime);
  const previousKey = item.storageKey;
  const placed = await placeIntakeImage(`wiki-intake-item/${itemId}`, transcoded);
  const row = await prisma.clientWikiIntakeItem.update({
    where: { id: itemId },
    data: { ...placed, mime: transcoded.mime, filename },
  });
  // The replaced screenshot, if it was in object storage — only now the row no longer points at it.
  if (previousKey !== placed.storageKey) await deleteStoredUpload(previousKey);
  return serializeWikiIntakeItem(row);
}

/** Attach a screenshot on a request — public, token-authed path (client-submitted requests). */
export async function attachWikiIntakeItemImageByToken(
  token: string,
  itemId: string,
  bytes: Buffer,
  mime: string,
  filename: string | null,
): Promise<WikiIntakeItemRecord | null> {
  // Same public route as the create above, so the same share-token resolution:
  // this was looking up courseIngestToken, so attaching a screenshot to a
  // request could never work from a client's wiki either.
  // The ingest token is also accepted HERE ONLY: docs/client-intake-api.md tells integrators
  // (Big Wedge among them) to upload a screenshot to this route with their intake token (§430).
  const wikiId = await resolveWikiIdByPublicToken(token, { section: WIKI_REQUESTS_SECTION, allowIngest: true });
  if (!wikiId) return null;
  const wiki = await prisma.clientWiki.findUnique({
    where: { id: wikiId },
    select: { id: true, intakeEnabled: true },
  });
  if (!wiki || !wiki.intakeEnabled) return null;
  const item = await prisma.clientWikiIntakeItem.findFirst({
    where: { id: itemId, wikiId: wiki.id },
    select: { id: true, storageKey: true },
  });
  if (!item) return null;
  const transcoded = await transcodeIntakeImage(bytes, mime);
  const previousKey = item.storageKey;
  const placed = await placeIntakeImage(`wiki-intake-item/${itemId}`, transcoded);
  const row = await prisma.clientWikiIntakeItem.update({
    where: { id: itemId },
    data: { ...placed, mime: transcoded.mime, filename },
  });
  // The replaced screenshot, if it was in object storage — only now the row no longer points at it.
  if (previousKey !== placed.storageKey) await deleteStoredUpload(previousKey);
  return serializeWikiIntakeItem(row);
}

/** Serve a request's screenshot — the full image, or its thumb when `variant === "thumb"`. */
export async function getWikiIntakeItemImageBytes(
  clientId: string,
  itemId: string,
  variant: "full" | "thumb" = "full",
): Promise<{ bytes: Buffer; mime: string } | null> {
  const row = await prisma.clientWikiIntakeItem.findFirst({
    where: { id: itemId, wiki: { clientId } },
    select: INTAKE_IMAGE_SELECT,
  });
  return readIntakeImage(row, variant);
}

/** Serve a request's screenshot — public, token-authed path. */
export async function getWikiIntakeItemImageBytesByToken(
  token: string,
  itemId: string,
  variant: "full" | "thumb" = "full",
): Promise<{ bytes: Buffer; mime: string } | null> {
  // Share-token resolution, as above — otherwise an image attached to a client
  // request renders as a broken thumbnail on their own wiki.
  const wikiId = await resolveWikiIdByPublicToken(token, { section: WIKI_REQUESTS_SECTION });
  if (!wikiId) return null;
  const row = await prisma.clientWikiIntakeItem.findFirst({
    where: { id: itemId, wikiId, wiki: { intakeEnabled: true } },
    select: INTAKE_IMAGE_SELECT,
  });
  return readIntakeImage(row, variant);
}

/** Toggle public sharing. Mints a share token on first enable. */
export async function setWikiShare(
  clientId: string,
  enabled: boolean,
): Promise<{ shareToken: string | null; shareEnabled: boolean }> {
  // Ensure wiki row exists
  const existing = await prisma.clientWiki.findUnique({
    where: { clientId },
    select: { id: true, shareToken: true },
  });

  const id = existing?.id;
  const needsToken = enabled && !existing?.shareToken;
  const token = needsToken ? randomBytes(18).toString("base64url") : existing?.shareToken ?? null;

  if (id) {
    const updated = await prisma.clientWiki.update({
      where: { id },
      data: {
        shareEnabled: enabled,
        ...(needsToken ? { shareToken: token } : {}),
        // Disabling the whole-wiki share is the master kill-switch: also revoke
        // every per-page share so the wiki goes fully private (Dan, June 2026).
        ...(enabled ? {} : { pageShares: {}, pageShareTokens: [] }),
      },
      select: { shareToken: true, shareEnabled: true },
    });
    // Master kill-switch also takes the design-system's own /brand/ share private
    // (the DS share lives on a sibling model, also keyed by clientId). Token kept
    // so re-enabling reuses the same URL.
    if (!enabled) {
      await prisma.clientDesignSystem.updateMany({
        where: { clientId },
        data: { shareEnabled: false },
      });
    }
    return { shareToken: updated.shareToken, shareEnabled: updated.shareEnabled };
  }

  // Create and enable in one go
  const created = await prisma.clientWiki.create({
    data: {
      clientId,
      shareEnabled: enabled,
      shareToken: enabled ? randomBytes(18).toString("base64url") : null,
    },
    select: { shareToken: true, shareEnabled: true },
  });
  return { shareToken: created.shareToken, shareEnabled: created.shareEnabled };
}

// ─── Client wiki users (public-link login accounts) ─────────────────────────────

/** Thrown when a user op targets an email already present on the wiki. */
export class WikiUserEmailTakenError extends Error {
  status = 409;
  constructor() {
    super("A user with that email already exists for this wiki.");
    this.name = "WikiUserEmailTakenError";
  }
}

function serializeWikiUser(u: {
  id: string;
  email: string;
  name: string | null;
  createdAt: Date;
}): WikiUserSummary {
  return { id: u.id, email: u.email, name: u.name, createdAt: u.createdAt.toISOString() };
}

/** Ensure the wiki row exists for a client and return its id. */
async function ensureWikiId(clientId: string): Promise<string> {
  const wiki = await prisma.clientWiki.upsert({
    where: { clientId },
    create: { clientId },
    update: {},
    select: { id: true },
  });
  return wiki.id;
}

export async function listWikiUsers(clientId: string): Promise<WikiUserSummary[]> {
  const wikiId = await ensureWikiId(clientId);
  const users = await prisma.clientWikiUser.findMany({
    where: { wikiId },
    orderBy: { createdAt: "asc" },
    select: { id: true, email: true, name: true, createdAt: true },
  });
  return users.map(serializeWikiUser);
}

export async function createWikiUser(
  clientId: string,
  input: { email: string; password: string; name?: string },
): Promise<WikiUserSummary> {
  const wikiId = await ensureWikiId(clientId);
  const passwordHash = await bcrypt.hash(input.password, 12);
  try {
    const user = await prisma.clientWikiUser.create({
      data: {
        wikiId,
        email: input.email.trim().toLowerCase(),
        name: input.name?.trim() || null,
        passwordHash,
      },
      select: { id: true, email: true, name: true, createdAt: true },
    });
    return serializeWikiUser(user);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new WikiUserEmailTakenError();
    }
    throw err;
  }
}

export async function updateWikiUser(
  clientId: string,
  userId: string,
  input: { email?: string; password?: string; name?: string },
): Promise<WikiUserSummary | null> {
  const wikiId = await ensureWikiId(clientId);
  // Scope the update to this wiki so one client can't touch another's users.
  const existing = await prisma.clientWikiUser.findFirst({
    where: { id: userId, wikiId },
    select: { id: true },
  });
  if (!existing) return null;

  const data: Prisma.ClientWikiUserUpdateInput = {};
  if (input.email !== undefined) data.email = input.email.trim().toLowerCase();
  if (input.name !== undefined) data.name = input.name.trim() || null;
  if (input.password !== undefined && input.password.length > 0) {
    data.passwordHash = await bcrypt.hash(input.password, 12);
  }

  try {
    const user = await prisma.clientWikiUser.update({
      where: { id: userId },
      data,
      select: { id: true, email: true, name: true, createdAt: true },
    });
    return serializeWikiUser(user);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new WikiUserEmailTakenError();
    }
    throw err;
  }
}

export async function deleteWikiUser(clientId: string, userId: string): Promise<boolean> {
  const wikiId = await ensureWikiId(clientId);
  const result = await prisma.clientWikiUser.deleteMany({ where: { id: userId, wikiId } });
  return result.count > 0;
}

/** Sections that can be individually shared (Design System has its own share). */
export const SHAREABLE_SECTIONS = [
  "timeline",
  "monitors",
  "documents",
  // Shareable so a client can be sent JUST their Launchpad — often to a finance or
  // legal contact who has no business seeing the rest of the wiki. Reads are
  // token-only; writes still require the wiki-access cookie (see launchpad-access.ts),
  // so a link recipient can see what is being asked of them but cannot answer it.
  "launchpad",
  "insights",
  "costs",
  "estimates",
  "comparisons",
  "pages",
  "board",
  "roundup",
  "delivery",
  "team",
  "updates",
  "support",
  "metrics",
  "meetings",
  "platforms",
  "code-handover",
  "design-system",
  "ia",
  "dev-guide",
  "api-docs",
  "architecture",
  "runbook",
  "data-model",
  "changelog",
  "course-requests",
] as const;

/**
 * Toggle a per-page (per-section) public share. Mints a token for the section
 * on first enable; removes it on disable. Returns the section→token map.
 */
export async function setWikiSectionShare(
  clientId: string,
  section: string,
  enabled: boolean,
): Promise<Record<string, string>> {
  if (!SHAREABLE_SECTIONS.includes(section as (typeof SHAREABLE_SECTIONS)[number])) {
    throw new Error(`Section "${section}" is not shareable`);
  }
  const wiki = await prisma.clientWiki.upsert({
    where: { clientId },
    create: { clientId },
    update: {},
    select: { id: true, pageShares: true },
  });

  const map: Record<string, string> =
    wiki.pageShares && typeof wiki.pageShares === "object"
      ? { ...(wiki.pageShares as Record<string, string>) }
      : {};

  if (enabled) {
    if (!map[section]) map[section] = randomBytes(18).toString("base64url");
  } else {
    delete map[section];
  }

  await prisma.clientWiki.update({
    where: { id: wiki.id },
    data: { pageShares: map, pageShareTokens: Object.values(map) },
  });
  return map;
}

/**
 * Public read — requires `shareEnabled: true` and a valid whole-wiki token.
 * Returns null if the token is invalid or sharing is off.
 */
export async function getPublicWiki(token: string): Promise<WikiDTO | null> {
  const wiki = await prisma.clientWiki.findFirst({
    where: { shareToken: token, shareEnabled: true },
    include: WIKI_INCLUDE,
  });
  if (!wiki) return null;
  return forPublic(await buildDTO(wiki), null);
}

/**
 * Strip what only Gitwork should see from a DTO that is about to leave on a share token, and
 * everything the link doesn't show: `onlySection` is a one-page link's page.
 */
function forPublic(dto: WikiDTO, onlySection: string | null): WikiDTO {
  // Hidden metrics and the metrics endpoint/token state are Gitwork's settings, not the
  // client's data — removed here, not merely flagged, so they never reach the browser.
  const trimmed: WikiDTO = {
    ...dto,
    courseFeed: null,
    metrics: forPublicMetrics(dto.metrics),
    // A table drafted while the section is off, or one with no columns or features yet,
    // is Gitwork's work in progress — it does not leave the server.
    comparisons: dto.comparisons.enabled
      ? { enabled: true, comparisons: dto.comparisons.comparisons.filter(isPublishableComparison) }
      : { enabled: false, comparisons: [] },
    // A team-only page is ours; nothing leaves while the section is off (§180).
    freePages: dto.freePages.enabled
      ? { enabled: true, pages: dto.freePages.pages.filter((p) => !p.teamOnly) }
      : { enabled: false, pages: [] },
    sheets: RETIRED_SHEETS,
    // The board is built from an allow-list of client-safe fields; nothing leaves while it's off.
    board: forPublicBoard(dto.board),
    // Whose Google account reads the folder for the client is ours, not theirs.
    drive: forPublicDrive(dto.drive),
    // Invoices are per viewer, not per wiki: the share page decides for the person looking
    // (`shareViewerSeesInvoices`), so the copy every client user gets never says either way.
    invoicesEnabled: false,
    // Only PRODUCTION monitors, and their incidents, leave: a staging box being redeployed is
    // not the client's outage (src/lib/monitor-environment.ts). Removed here, not flagged.
    // A heartbeat's ping URL is its credential — anyone holding it can mark the job healthy.
    // Header names say how a client's API is protected; internal incident notes and who on our
    // team picked an incident up are ours.
    monitors: {
      ...dto.monitors,
      monitors: clientVisibleMonitors(dto.monitors.monitors).map((m) => {
        const base = { ...m, headerNames: [], hasBody: false };
        return m.heartbeat ? { ...base, target: "", heartbeat: { ...m.heartbeat, pingUrl: null } } : base;
      }),
      incidents: clientVisibleIncidents(dto.monitors.incidents ?? [], dto.monitors.monitors).map(publicIncident),
    },
  };

  // ⚠️ Computed on the TRIMMED copy, never on `dto`. The predicates read the very
  // arrays this function filters — `metrics.metrics.length`,
  // `comparisons.comparisons` — so computing it first would list a
  // section whose content has since been removed from the client's copy, which is
  // exactly the blank page the predicates exist to prevent.
  //
  // Sending the list at all is what stops a second reader of this wiki inventing its
  // own answer. The iOS app mirrored `clientVisibleSections` by hand and had already
  // drifted: a different order, and two predicates that disagreed (`metrics` without
  // its `source` check, `estimates` without `isPlannable`). One list, from the one
  // function, and a client sees the same sections in the same order wherever they look.
  const visibleSections = onlySection ? [onlySection] : clientVisibleSections(trimmed);
  return {
    ...scopeWikiForClient(trimmed, onlySection),
    visibleSections,
    // The team's default arrangement, naming only cards the client has: a hidden or retired
    // section must not leak its name through the layout.
    dashboardLayout: scopeDefaultLayout(trimmed.dashboardLayout, [STANDUPS_CARD, ...visibleSections]),
  };
}

/** Save (or clear, with null) the team's default dashboard arrangement for a client. */
export async function setWikiDashboardLayout(clientId: string, layout: DashboardLayout | null): Promise<void> {
  await prisma.clientWiki.upsert({
    where: { clientId },
    create: { clientId, dashboardLayout: layout ? (layout as unknown as Prisma.InputJsonValue) : Prisma.DbNull },
    update: { dashboardLayout: layout ? (layout as unknown as Prisma.InputJsonValue) : Prisma.DbNull },
  });
}

/**
 * Resolve any public wiki token — whole-wiki or a single shared section.
 * Returns the wiki DTO plus `onlySection` (null = whole wiki).
 */
export async function resolvePublicWiki(
  token: string,
  opts: WikiLoadOptions = {},
): Promise<{ wiki: WikiDTO; onlySection: string | null } | null> {
  // The share page leaves out the course requests and the Board's cards, which load on their
  // own (§140); other callers (the iOS app's token reads) still get everything.
  const include = opts.courseRequests === false ? { ...WIKI_INCLUDE, courseRequests: false as const } : WIKI_INCLUDE;
  const finish = async (row: { id: string }, dto: WikiDTO): Promise<WikiDTO> => {
    const counts = opts.courseRequests === false ? await courseRequestCountsFor(row.id) : dto.courseRequestCounts;
    return withLiteParts({ ...dto, courseRequestCounts: counts }, opts);
  };
  // Whole-wiki share takes precedence.
  const whole = await prisma.clientWiki.findFirst({
    where: { shareToken: token, shareEnabled: true },
    include,
  });
  // `code` only stops the file contents being read, and `board` only loads the Board as a skeleton,
  // when withLiteParts would blank or summarise them anyway (§430, §435).
  const dtoOpts = { code: opts.code, board: opts.board };
  if (whole) return { wiki: await finish(whole, withPublicAvatars(forPublic(await buildDTO(whole, dtoOpts), null), token)), onlySection: null };

  // Otherwise look for a per-section token.
  const bySection = await prisma.clientWiki.findFirst({
    where: { pageShareTokens: { has: token } },
    include,
  });
  if (!bySection) return null;
  const map =
    bySection.pageShares && typeof bySection.pageShares === "object"
      ? (bySection.pageShares as Record<string, string>)
      : {};
  const section = Object.keys(map).find((k) => map[k] === token) ?? null;
  if (!section) return null;
  return {
    wiki: await finish(bySection, scopeBoardToSection(withPublicAvatars(forPublic(await buildDTO(bySection, dtoOpts), section), token), section)),
    onlySection: section,
  };
}

/** Just enough to title a share page: the client's name and which section the link is for. */
export async function resolvePublicWikiMeta(
  token: string,
): Promise<{ clientName: string; onlySection: string | null; workspaceId: string } | null> {
  const whole = await prisma.clientWiki.findFirst({
    where: { shareToken: token, shareEnabled: true },
    select: { client: { select: { name: true, workspaceId: true } } },
  });
  if (whole) return { clientName: whole.client.name, onlySection: null, workspaceId: whole.client.workspaceId };
  const bySection = await prisma.clientWiki.findFirst({
    where: { pageShareTokens: { has: token } },
    select: { pageShares: true, client: { select: { name: true, workspaceId: true } } },
  });
  if (!bySection) return null;
  const map = bySection.pageShares && typeof bySection.pageShares === "object" ? (bySection.pageShares as Record<string, string>) : {};
  const section = Object.keys(map).find((k) => map[k] === token) ?? null;
  return section
    ? { clientName: bySection.client.name, onlySection: section, workspaceId: bySection.client.workspaceId }
    : null;
}

/** What a token route needs to know about the wiki a public token opens, and nothing else. */
export interface PublicWikiTarget {
  wikiId: string;
  clientId: string;
  clientSlug: string;
  clientName: string;
  /** Null for a whole-wiki link; the section's key for a per-section link. */
  onlySection: string | null;
}

/**
 * The same token rules as `resolvePublicWiki`, without building the wiki (§430).
 *
 * The launchpad, changelog-approval, blocker-reply and link-preview routes only need the
 * wiki's id, its client and which section the link is for, but they called
 * `resolvePublicWiki`, which loads the whole WIKI_INCLUDE and runs every section loader
 * on each request. The checks are word for word the ones `resolvePublicWiki` makes: a
 * whole-wiki token needs `shareEnabled`, and takes precedence; otherwise the token must
 * be in `pageShareTokens` AND name a section in `pageShares`, or there is no wiki.
 */
export async function resolvePublicWikiTarget(token: string): Promise<PublicWikiTarget | null> {
  const select = {
    id: true,
    clientId: true,
    pageShares: true,
    client: { select: { name: true, slug: true } },
  } as const satisfies Prisma.ClientWikiSelect;
  const target = (
    row: { id: string; clientId: string; client: { name: string; slug: string } },
    onlySection: string | null,
  ): PublicWikiTarget => ({
    wikiId: row.id,
    clientId: row.clientId,
    clientSlug: row.client.slug,
    clientName: row.client.name,
    onlySection,
  });
  const whole = await prisma.clientWiki.findFirst({ where: { shareToken: token, shareEnabled: true }, select });
  if (whole) return target(whole, null);
  const bySection = await prisma.clientWiki.findFirst({ where: { pageShareTokens: { has: token } }, select });
  if (!bySection) return null;
  const map =
    bySection.pageShares && typeof bySection.pageShares === "object"
      ? (bySection.pageShares as Record<string, string>)
      : {};
  const section = Object.keys(map).find((k) => map[k] === token) ?? null;
  return section ? target(bySection, section) : null;
}

/**
 * A client's current blockers, exactly as the wiki DTO carries them (`blockers`), for a
 * token route that only needs those (§430). A failure reads as none, as `settle` makes it.
 */
export async function loadPublicWikiBlockers(clientId: string): Promise<WikiBlockerRecord[]> {
  return settle("blockers", () => loadWikiBlockers(clientId), []);
}

/**
 * Point uploaded team photos at the wiki-scoped avatar route. The signed-in route
 * 401s for a client, which showed every uploaded photo as a broken image on the share
 * link (src/lib/wiki-team-avatar.ts). Team lists are the only avatars in the DTO.
 */
function withPublicAvatars(dto: WikiDTO, token: string): WikiDTO {
  const fix = (m: WikiTeamMember): WikiTeamMember => ({ ...m, avatarUrl: publicTeamAvatarUrl(token, m.avatarUrl) });
  return { ...dto, team: dto.team.map(fix), productTeam: dto.productTeam.map(fix) };
}

/**
 * Update the set of enabled changelog platforms for a client's wiki.
 * Auto-creates the wiki row if it doesn't exist.
 */
export async function updateWikiPlatforms(
  clientId: string,
  platforms: string[],
): Promise<WikiDTO> {
  const wiki = await prisma.clientWiki.upsert({
    where: { clientId },
    create: { clientId, platforms },
    update: { platforms },
    include: WIKI_INCLUDE,
  });
  return buildDTO(wiki);
}
