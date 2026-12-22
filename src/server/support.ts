import type {
  ConnectionHealth,
  SupportSource,
  ConversationStatus,
  ConversationPriority,
  TicketStatus,
  TicketPriority,
  DraftType,
  DraftRisk,
  SupportClient,
  Connection,
  Conversation,
  ConversationNote,
  ConversationViewCounts,
  ClientQueueSummary,
  OldestAwaitingItem,
  ReplyState,
  Message,
  Ticket,
  DraftAction,
  WorkflowRule,
  AuditLog,
  SupportReport,
  SupportReportPayload,
} from "@/types/support";
import { prisma } from "@/lib/prisma";
import { resetBatchMarker } from "@/lib/care-reset";
import { dispatchNotification } from "@/server/notifications";
import { seedAccountUserWhere, isSeedAccount } from "@/server/seed-accounts";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { canSeeAllClients, ForbiddenError } from "@/server/auth/effective-user";
import { assignedClientIds } from "@/server/tasks";
import { deriveReplyState, foldMessageActivity } from "@/server/support-reply-state";
import { resolveCustomer, derivePreview, isSelfLabel } from "@/server/support-channels/identity";
import type {
  SupportClientStatus,
  SupportSource as PrismaSupportSource,
  ConnectionHealth as PrismaConnectionHealth,
  ConnectionAuthMode,
  ConversationSentiment as PrismaConversationSentiment,
  ConversationStatus as PrismaConversationStatus,
  ConversationPriority as PrismaConversationPriority,
  SupportTicketStatus,
  SupportTicketPriority,
  DraftActionType,
  DraftActionStatus,
  DraftActionRisk,
  Prisma,
} from "@prisma/client";

// ─── Enum mappers: Prisma → frontend ─────────────────────────────────────────

function mapSource(v: PrismaSupportSource): SupportSource {
  return v.toLowerCase() as SupportSource;
}

function mapHealth(v: PrismaConnectionHealth): ConnectionHealth {
  switch (v) {
    case "CONNECTED": return "connected";
    case "NEEDS_SETUP": return "needs_setup";
    case "ERROR": return "error";
  }
}

function mapAuthMode(v: ConnectionAuthMode): Connection["authMode"] {
  switch (v) {
    case "OAUTH": return "oauth";
    case "BOT_TOKEN": return "bot_token";
    case "MANUAL": return "manual";
    case "API_KEY": return "api_key";
  }
}

function mapTicketStatus(v: SupportTicketStatus): TicketStatus {
  switch (v) {
    case "OPEN": return "open";
    case "IN_PROGRESS": return "in_progress";
    case "DEV_REVIEW": return "dev_review";
    case "AWAITING_CUSTOMER": return "awaiting_customer";
    case "RESOLVED": return "resolved";
  }
}

function mapTicketPriority(v: SupportTicketPriority): TicketPriority {
  return v.toLowerCase() as TicketPriority;
}

function mapDraftType(v: DraftActionType): DraftType {
  switch (v) {
    case "REPLY": return "reply";
    case "STRIPE_CANCEL": return "stripe_cancel";
    case "STRIPE_REFUND": return "stripe_refund";
  }
}

function mapDraftStatus(v: DraftActionStatus): DraftAction["status"] {
  switch (v) {
    case "PENDING_APPROVAL": return "pending_approval";
    case "APPROVED": return "approved";
    case "REJECTED": return "rejected";
    case "SENT": return "sent";
  }
}

function mapDraftRisk(v: DraftActionRisk): DraftRisk {
  return v.toLowerCase() as DraftRisk;
}

function mapSentiment(v: PrismaConversationSentiment): Conversation["sentiment"] {
  return v.toLowerCase() as Conversation["sentiment"];
}

function mapConversationStatus(v: PrismaConversationStatus): ConversationStatus {
  return v.toLowerCase() as ConversationStatus;
}

function mapConversationPriority(v: PrismaConversationPriority): ConversationPriority {
  return v.toLowerCase() as ConversationPriority;
}

function toDbConversationStatus(v: ConversationStatus): PrismaConversationStatus {
  return v.toUpperCase() as PrismaConversationStatus;
}

function toDbConversationPriority(v: ConversationPriority): PrismaConversationPriority {
  return v.toUpperCase() as PrismaConversationPriority;
}

function mapClientStatus(v: SupportClientStatus): SupportClient["status"] {
  return v.toLowerCase() as SupportClient["status"];
}

// ─── Enum mappers: frontend → Prisma ─────────────────────────────────────────

function toDbSource(v: SupportSource): PrismaSupportSource {
  return v.toUpperCase() as PrismaSupportSource;
}

function toDbHealth(v: ConnectionHealth): PrismaConnectionHealth {
  switch (v) {
    case "connected": return "CONNECTED";
    case "needs_setup": return "NEEDS_SETUP";
    case "error": return "ERROR";
  }
}

function toDbAuthMode(v: Connection["authMode"]): ConnectionAuthMode {
  switch (v) {
    case "oauth": return "OAUTH";
    case "bot_token": return "BOT_TOKEN";
    case "manual": return "MANUAL";
    case "api_key": return "API_KEY";
  }
}

function toDbTicketStatus(v: TicketStatus): SupportTicketStatus {
  switch (v) {
    case "open": return "OPEN";
    case "in_progress": return "IN_PROGRESS";
    case "dev_review": return "DEV_REVIEW";
    case "awaiting_customer": return "AWAITING_CUSTOMER";
    case "resolved": return "RESOLVED";
  }
}

function toDbTicketPriority(v: TicketPriority): SupportTicketPriority {
  return v.toUpperCase() as SupportTicketPriority;
}

function toDbDraftType(v: DraftType): DraftActionType {
  switch (v) {
    case "reply": return "REPLY";
    case "stripe_cancel": return "STRIPE_CANCEL";
    case "stripe_refund": return "STRIPE_REFUND";
  }
}

function toDbDraftStatus(v: DraftAction["status"]): DraftActionStatus {
  switch (v) {
    case "pending_approval": return "PENDING_APPROVAL";
    case "approved": return "APPROVED";
    case "rejected": return "REJECTED";
    case "sent": return "SENT";
  }
}

function toDbDraftRisk(v: DraftRisk): DraftActionRisk {
  return v.toUpperCase() as DraftActionRisk;
}

// ─── Serializers ─────────────────────────────────────────────────────────────

export function serializeSupportClient(row: {
  id: string;
  name: string;
  slug: string;
  status: SupportClientStatus;
  supportDaysPerMonth: number | null;
  supportDaysUsed: number | null;
  reportingRecipient: string | null;
  reportDueDay: number | null;
  workspaceClientId?: string | null;
  ingestOnly?: boolean | null;
  courseRequestOnly?: boolean | null;
  workspaceClient?: { slug: string } | null;
  _count?: { conversations?: number };
}): SupportClient {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    status: mapClientStatus(row.status),
    supportDaysPerMonth: row.supportDaysPerMonth ?? undefined,
    supportDaysUsed: row.supportDaysUsed ?? undefined,
    reportingRecipient: row.reportingRecipient ?? undefined,
    reportDueDay: row.reportDueDay ?? undefined,
    workspaceClientId: row.workspaceClientId ?? undefined,
    // The PORTAL client's slug, which is what the per-client wiki features key on. Care's own slug
    // is a different string for the same client ("big-wedge-golf" vs "wedge"), so gating on
    // `slug` above would silently never match.
    workspaceClientSlug: row.workspaceClient?.slug ?? undefined,
    ingestOnly: row.ingestOnly ?? false,
    courseRequestOnly: row.courseRequestOnly ?? false,
    unreadCount: row._count?.conversations ?? 0,
  };
}

// ─── Scraper config encryption helpers ───────────────────────────────────────

// Moved to the dependency-light `support-scraper-config` so the decrypt step can be
// unit-tested without loading this module's NextAuth/Prisma import chain — the gap that
// let the sync cron skip decryption unnoticed. Re-exported here so call sites that import
// them from `@/server/support` keep working.
import {
  SENSITIVE_SCRAPER_KEYS,
  encryptScraperConfig,
  decryptScraperConfig,
} from "@/server/support-scraper-config";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { assertImapHostsPublic } from "@/server/support-channels/imap-hosts";

export { SENSITIVE_SCRAPER_KEYS, encryptScraperConfig, decryptScraperConfig };

export function serializeConnection(row: {
  id: string;
  clientId: string;
  source: PrismaSupportSource;
  label: string;
  authMode: ConnectionAuthMode;
  health: PrismaConnectionHealth;
  secretRef: string | null;
  nextStep: string | null;
  scraperConfig: unknown;
  lastSyncedAt?: Date | null;
  ingestFrom?: Date | null;
  lastSyncStats?: unknown;
}): Connection {
  const decryptedConfig = decryptScraperConfig(row.scraperConfig as Record<string, unknown> | null);

  // ChannelToken is no longer read (§372): nothing has written one since the OAuth connector
  // went, and the table is to be dropped.
  const connectedEmail =
    typeof decryptedConfig?.impersonateEmail === "string" ? decryptedConfig.impersonateEmail : undefined;

  return {
    id: row.id,
    clientId: row.clientId,
    source: mapSource(row.source),
    label: row.label,
    authMode: mapAuthMode(row.authMode),
    health: mapHealth(row.health),
    secretRef: row.secretRef ?? undefined,
    nextStep: row.nextStep ?? undefined,
    connectedEmail,
    scraperConfig: decryptedConfig
      ? (Object.fromEntries(
          Object.entries(decryptedConfig).filter(([k]) => !SENSITIVE_SCRAPER_KEYS.includes(k)),
        ) as Connection["scraperConfig"])
      : undefined,
    lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : undefined,
    ingestFrom: row.ingestFrom ? row.ingestFrom.toISOString() : undefined,
    lastSyncStats: (row.lastSyncStats as Connection["lastSyncStats"]) ?? undefined,
  };
}

export function serializeConversation(row: {
  id: string;
  clientId: string;
  source: PrismaSupportSource;
  customerLabel: string;
  subject: string;
  preview: string | null;
  receivedAt: Date;
  unread: boolean;
  tags: string[];
  sentiment: PrismaConversationSentiment;
  status: PrismaConversationStatus;
  priority: PrismaConversationPriority;
  issueType: string | null;
  assigneeId: string | null;
  snoozeUntil: Date | null;
  firstTriagedAt: Date | null;
  closedAt: Date | null;
  externalUrl: string | null;
  // Required, NOT optional: replyState is derived from these, so a caller that narrows its
  // `select` and omits them would get a silent, confident "no_inbound" on a conversation that
  // is actually awaiting a reply. Requiring them turns that into a compile error.
  lastInboundAt: Date | null;
  lastOutboundAt: Date | null;
  lastMessageAt: Date | null;
  tickets?: Array<{ id: string }>;
  _count?: { notes?: number };
}): Conversation {
  return {
    id: row.id,
    clientId: row.clientId,
    source: mapSource(row.source),
    customerLabel: row.customerLabel,
    subject: row.subject,
    preview: row.preview ?? "",
    receivedAt: row.receivedAt.toISOString(),
    unread: row.unread,
    tags: row.tags,
    sentiment: mapSentiment(row.sentiment),
    status: mapConversationStatus(row.status),
    priority: mapConversationPriority(row.priority),
    issueType: row.issueType ?? undefined,
    assigneeId: row.assigneeId ?? undefined,
    snoozeUntil: row.snoozeUntil?.toISOString(),
    firstTriagedAt: row.firstTriagedAt?.toISOString(),
    closedAt: row.closedAt?.toISOString(),
    externalUrl: row.externalUrl ?? undefined,
    lastInboundAt: row.lastInboundAt?.toISOString(),
    lastOutboundAt: row.lastOutboundAt?.toISOString(),
    lastMessageAt: row.lastMessageAt?.toISOString(),
    // Derived here, once, so every consumer (cockpit, legacy dashboard, iOS) agrees on what
    // "replied" means instead of each re-implementing the comparison.
    replyState: deriveReplyState({ lastInboundAt: row.lastInboundAt, lastOutboundAt: row.lastOutboundAt }),
    noteCount: row._count?.notes,
    ticketId: row.tickets?.[0]?.id,
  };
}

export function serializeConversationNote(row: {
  id: string;
  conversationId: string;
  authorId: string | null;
  body: string;
  createdAt: Date;
}): ConversationNote {
  return {
    id: row.id,
    conversationId: row.conversationId,
    authorId: row.authorId,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
  };
}

export function serializeMessage(row: {
  id: string;
  conversationId: string;
  direction: string;
  authorLabel: string;
  body: string;
  createdAt: Date;
}): Message {
  return {
    id: row.id,
    conversationId: row.conversationId,
    direction: row.direction as Message["direction"],
    authorLabel: row.authorLabel,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
  };
}

export function serializeTicket(row: {
  id: string;
  clientId: string;
  title: string;
  customerLabel: string;
  status: SupportTicketStatus;
  priority: SupportTicketPriority;
  source: PrismaSupportSource;
  nextAction: string | null;
  issueType: string | null;
  updatedAt: Date;
  assignedTo: string | null;
  resolvedAt?: Date | null;
  firstReplyAt?: Date | null;
  csatScore?: number | null;
}): Ticket {
  return {
    id: row.id,
    clientId: row.clientId,
    title: row.title,
    customerLabel: row.customerLabel,
    status: mapTicketStatus(row.status),
    priority: mapTicketPriority(row.priority),
    source: mapSource(row.source),
    nextAction: row.nextAction ?? "",
    issueType: row.issueType ?? "",
    updatedAt: row.updatedAt.toISOString(),
    assignedTo: row.assignedTo ?? "",
    resolvedAt: row.resolvedAt?.toISOString(),
    firstReplyAt: row.firstReplyAt?.toISOString(),
    csatScore: row.csatScore ?? null,
  };
}

export function serializeDraftAction(row: {
  id: string;
  clientId: string;
  ticketId: string | null;
  type: DraftActionType;
  title: string;
  body: string;
  status: DraftActionStatus;
  risk: DraftActionRisk;
}): DraftAction {
  return {
    id: row.id,
    clientId: row.clientId,
    ticketId: row.ticketId ?? "",
    type: mapDraftType(row.type),
    title: row.title,
    body: row.body,
    status: mapDraftStatus(row.status),
    risk: mapDraftRisk(row.risk),
  };
}

export function serializeWorkflowRule(row: {
  id: string;
  clientId: string;
  name: string;
  triggerText: string;
  actionsText: string;
  requiresApproval: boolean;
}): WorkflowRule {
  return {
    id: row.id,
    clientId: row.clientId,
    name: row.name,
    when: row.triggerText,
    then: row.actionsText,
    requiresApproval: row.requiresApproval,
  };
}

export function serializeAuditLog(row: {
  id: string;
  clientId: string;
  actorId: string | null;
  action: string;
  target: string | null;
  metadata?: unknown;
  createdAt: Date;
}): AuditLog {
  const meta = (row.metadata ?? null) as { reason?: unknown } | null;
  return {
    id: row.id,
    clientId: row.clientId,
    actor: row.actorId ?? "System",
    action: row.action,
    reason: typeof meta?.reason === "string" ? meta.reason : null,
    target: row.target ?? "",
    createdAt: row.createdAt.toISOString(),
  };
}

// ─── Workspace helper ─────────────────────────────────────────────────────────

async function supportClientScopeWhere(user: EffectiveUser): Promise<Prisma.SupportClientWhereInput> {
  if (canSeeAllClients(user)) return { workspaceId: user.workspaceId };
  const clientIds = await assignedClientIds(user);
  return {
    workspaceId: user.workspaceId,
    workspaceClientId: { in: clientIds.length ? clientIds : ["__none__"] },
  };
}

async function assertSupportClientInScope(user: EffectiveUser, supportClientId: string): Promise<void> {
  const row = await prisma.supportClient.findFirst({
    where: { id: supportClientId, ...(await supportClientScopeWhere(user)) },
    select: { id: true },
  });
  if (!row) throw new ForbiddenError("Care client not found or outside your assigned clients");
}

// ─── SupportClient CRUD ───────────────────────────────────────────────────────

/**
 * Care clients we answer for, as a Prisma filter. The mirror of `isSupportDesk` in
 * `src/lib/care-mode.ts` — keep the two in step.
 *
 * ⚠️ Both flags, not just `ingestOnly`: Wedge is `courseRequestOnly` today and nothing sets the
 * new flag on it until someone does. Leaving the second clause out would put its 249 course-request
 * conversations straight back into the awaiting total, which is the whole thing this removes.
 */
export const SUPPORT_DESK_CLIENT = { ingestOnly: false, courseRequestOnly: false } as const;

export async function listSupportClients(
  workspaceId: string,
  user?: EffectiveUser,
): Promise<SupportClient[]> {
  const rows = await prisma.supportClient.findMany({
    where: user ? { ...(await supportClientScopeWhere(user)), workspaceId } : { workspaceId },
    orderBy: { name: "asc" },
    include: {
      _count: { select: { conversations: { where: { unread: true } } } },
      workspaceClient: { select: { slug: true } },
    },
  });
  return rows.map(serializeSupportClient);
}

// ─── Dashboard aggregation ───────────────────────────────────────────────────
// Single round-trip replacement for fanning out listClients → listTickets per
// client → listConversations per client. Used by the iOS dashboard.

/**
 * Who is waiting on US — the one Care number that is a call to action.
 *
 * ⚠️ `total` counts conversations where the customer spoke last and nobody has
 * replied (§42's reply state), NOT open conversations. A thread we answered is
 * open and is nobody's queue. `oldestAt` is when the longest-waiting customer
 * wrote, so a reader can age it themselves rather than trusting a duration we
 * computed at an unknown moment.
 */
export type SupportAwaitingSummary = {
  total: number;
  /** null = nobody is waiting. Never a zero-length string. */
  oldestAt: string | null;
  /** Clients with someone waiting, worst first. Only clients that have one. */
  clients: Array<{
    /** The CARE client's id. */
    clientId: string;
    /**
     * The PORTAL client this Care client is linked to, when it is linked.
     *
     * ⚠️ Load-bearing for anything that joins Care to another module. The same
     * client is `wedge` in Portal and "Big Wedge Golf" in Care (§42.15), so a
     * name match silently finds almost nothing — and silently is the problem,
     * because the result looks like "no one is waiting" rather than an error.
     */
    workspaceClientId: string | null;
    name: string;
    slug: string;
    awaiting: number;
    oldestAt: string | null;
  }>;
};

export type SupportDashboardSummary = {
  clientCount: number;
  openTicketCount: number;
  /** Added Nov 2026 for the iOS dashboard — see `SupportAwaitingSummary`. */
  awaiting: SupportAwaitingSummary;
  recentConversations: Array<
    Conversation & { client: SupportClient }
  >;
};

/**
 * Turn the per-client queue map into the phone's "who is waiting" block.
 *
 * ⚠️ Only clients that actually have someone waiting are named. A client at
 * zero is not news, and a list that includes them makes the one that matters
 * harder to find. Ordered worst first: most waiting, then longest waiting.
 */
async function buildAwaitingSummary(
  workspaceId: string,
  queues: Record<string, ClientQueueSummary>,
): Promise<SupportAwaitingSummary> {
  const withWaiting = Object.entries(queues).filter(([, q]) => q.awaiting > 0);
  // ⚠️ `total` counts every waiting conversation, including any whose client
  // the lookup below cannot name. It can therefore exceed the sum of
  // `clients[].awaiting`, and that is deliberate: the headline is "how many
  // people are waiting", and dropping one because we could not label it would
  // understate the queue. `clients` is the actionable subset, not the total.
  const total = withWaiting.reduce((n, [, q]) => n + q.awaiting, 0);
  if (withWaiting.length === 0) return { total: 0, oldestAt: null, clients: [] };

  const rows = await prisma.supportClient.findMany({
    where: { workspaceId, id: { in: withWaiting.map(([id]) => id) } },
    select: { id: true, name: true, slug: true, workspaceClientId: true },
  });
  const named = new Map(rows.map((r) => [r.id, r]));

  const clients = withWaiting
    .flatMap(([clientId, q]) => {
      const row = named.get(clientId);
      // A queue whose client we could not name is dropped rather than shown as
      // "Unknown" — it is deleted or out of scope, and either way unactionable.
      return row
        ? [{
            clientId,
            workspaceClientId: row.workspaceClientId,
            name: row.name,
            slug: row.slug,
            awaiting: q.awaiting,
            oldestAt: q.oldestAwaitingAt,
          }]
        : [];
    })
    .sort((a, b) => b.awaiting - a.awaiting || (a.oldestAt ?? "").localeCompare(b.oldestAt ?? ""));

  const oldest = clients
    .map((c) => c.oldestAt)
    .filter((d): d is string => !!d)
    .sort()[0] ?? null;

  return { total, oldestAt: oldest, clients };
}

export async function getSupportDashboardSummary(
  workspaceId: string,
  options?: {
    recentConversationLimit?: number;
  },
): Promise<SupportDashboardSummary> {
  const limit = options?.recentConversationLimit ?? 8;

  // Every figure here is about the support desk, so ingest-only clients are out of all of them
  // — a client whose mail we only harvest is not a client anyone is failing to answer.
  const deskClients = { workspaceId, ...SUPPORT_DESK_CLIENT };

  const [clientCount, openTicketCount, queues, conversationRows] = await Promise.all([
    prisma.supportClient.count({ where: deskClients }),
    // "Open" now means conversations needing a human (NEW or OPEN) — the conversation
    // is the unit of triage. Field name kept for back-compat with the HQ widget/iOS.
    prisma.supportConversation.count({
      where: { status: { in: ["NEW", "OPEN"] }, client: deskClients },
    }),
    // Per-client awaiting-reply counts. Already indexed groupBys (§42.6) —
    // the same read the web's Care home and HQ widget use, so the phone and
    // the browser can never report different queues.
    getClientQueueSummaries(workspaceId),
    prisma.supportConversation.findMany({
      where: { client: deskClients },
      orderBy: { receivedAt: "desc" },
      take: limit,
      include: {
        // Narrowed to exactly what serializeSupportClient reads — this pulled
        // the entire SupportClient row (incl. encrypted scraperConfig) per
        // conversation before.
        client: {
          select: {
            id: true,
            name: true,
            slug: true,
            status: true,
            supportDaysPerMonth: true,
            supportDaysUsed: true,
            reportingRecipient: true,
            reportDueDay: true,
            workspaceClientId: true,
            ingestOnly: true,
            courseRequestOnly: true,
          },
        },
        tickets: { select: { id: true }, take: 1 },
      },
    }),
  ]);

  return {
    clientCount,
    openTicketCount,
    awaiting: await buildAwaitingSummary(workspaceId, queues),
    recentConversations: conversationRows.map((row) => ({
      ...serializeConversation(row),
      client: serializeSupportClient(row.client),
    })),
  };
}

export async function getSupportClient(clientId: string, user?: EffectiveUser): Promise<SupportClient> {
  if (user) await assertSupportClientInScope(user, clientId);
  const row = await prisma.supportClient.findUniqueOrThrow({
    where: { id: clientId },
  });
  return serializeSupportClient(row);
}

export async function createSupportClient(workspaceId: string, data: {
  name: string;
  slug: string;
  status?: SupportClient["status"];
  supportDaysPerMonth?: number;
  supportDaysUsed?: number;
  reportingRecipient?: string;
  reportDueDay?: number;
  workspaceClientId?: string;
}): Promise<SupportClient> {
  const row = await prisma.supportClient.create({
    data: {
      workspaceId,
      name: data.name,
      slug: data.slug,
      status: data.status ? (data.status.toUpperCase() as SupportClientStatus) : "ACTIVE",
      supportDaysPerMonth: data.supportDaysPerMonth ?? null,
      supportDaysUsed: data.supportDaysUsed ?? null,
      reportingRecipient: data.reportingRecipient ?? null,
      reportDueDay: data.reportDueDay ?? null,
      workspaceClientId: data.workspaceClientId ?? null,
    },
  });
  return serializeSupportClient(row);
}

export async function updateSupportClient(
  clientId: string,
  data: Partial<{
    name: string;
    slug: string;
    status: SupportClient["status"];
    supportDaysPerMonth: number;
    supportDaysUsed: number;
    reportingRecipient: string;
    reportDueDay: number;
    workspaceClientId: string | null;
    ingestOnly: boolean;
    courseRequestOnly: boolean;
  }>,
): Promise<SupportClient> {
  const row = await prisma.supportClient.update({
    where: { id: clientId },
    data: {
      ...(data.ingestOnly !== undefined ? { ingestOnly: data.ingestOnly } : {}),
      ...(data.courseRequestOnly !== undefined ? { courseRequestOnly: data.courseRequestOnly } : {}),
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.slug !== undefined ? { slug: data.slug } : {}),
      ...(data.status !== undefined
        ? { status: data.status.toUpperCase() as SupportClientStatus }
        : {}),
      ...(data.supportDaysPerMonth !== undefined
        ? { supportDaysPerMonth: data.supportDaysPerMonth }
        : {}),
      ...(data.supportDaysUsed !== undefined
        ? { supportDaysUsed: data.supportDaysUsed }
        : {}),
      ...(data.reportingRecipient !== undefined
        ? { reportingRecipient: data.reportingRecipient }
        : {}),
      ...(data.reportDueDay !== undefined ? { reportDueDay: data.reportDueDay } : {}),
      ...("workspaceClientId" in data
        ? { workspaceClientId: data.workspaceClientId ?? null }
        : {}),
    },
  });
  return serializeSupportClient(row);
}

export async function deleteSupportClient(clientId: string): Promise<void> {
  await prisma.supportClient.delete({ where: { id: clientId } });
}

// ─── Conversations ────────────────────────────────────────────────────────────

/**
 * The reply-state rule, expressed as a query.
 *
 * ⚠️ This is the SAME rule as `deriveReplyState()` and the two must agree exactly, or a
 * conversation can be listed in the Awaiting queue and then render a "Replied" chip. In
 * particular `awaiting` uses `lte` (not `lt`) so an exact timestamp tie lands in the awaiting
 * queue, matching the pure function's deliberate fail-toward-being-seen choice.
 *
 * A null `lastOutboundAt` needs its own branch: SQL comparisons against NULL yield NULL, not
 * true, so a never-answered conversation would be silently dropped from its own queue.
 */
function replyStateWhere(state: ReplyState): Prisma.SupportConversationWhereInput {
  const inbound = prisma.supportConversation.fields.lastInboundAt;
  switch (state) {
    case "awaiting_reply":
      return {
        lastInboundAt: { not: null },
        OR: [{ lastOutboundAt: null }, { lastOutboundAt: { lte: inbound } }],
      };
    case "replied":
      return { lastInboundAt: { not: null }, lastOutboundAt: { gt: inbound } };
    case "no_inbound":
      return { lastInboundAt: null };
  }
}

/**
 * Oldest customer message still believed unanswered for a client, or null when nothing is waiting.
 *
 * Used by the IMAP adapter to decide how far back to read the Sent folder. Reading Sent answers one
 * question — "were these threads actually replied to?" — so the window need only reach the oldest
 * thread we still think is unanswered.
 *
 * Deliberately built on `replyStateWhere("awaiting_reply")` rather than repeating the predicate:
 * if the sync window and the queue ever disagreed about what "awaiting" means, the sync would scan
 * the wrong period and the queue would stay wrong with no visible error.
 *
 * Rides @@index([clientId, lastInboundAt]).
 */
export async function oldestUnansweredInboundAt(clientId: string): Promise<Date | null> {
  const row = await prisma.supportConversation.aggregate({
    where: {
      clientId,
      status: { in: ["NEW", "OPEN"] },
      ...replyStateWhere("awaiting_reply"),
    },
    _min: { lastInboundAt: true },
  });
  return row._min.lastInboundAt ?? null;
}

/**
 * The longest-waiting conversations across every support-desk client, worst first.
 *
 * Care home could tell you WHICH client was being let down and then left you to go and find the
 * conversation yourself. This is the thing a desk is actually for: the next five people to
 * answer, one click each, before you have picked a client at all. §42.10 put the same list on
 * the cockpit's empty pane, where it was only ever seen by someone who had already chosen a
 * client and then not opened anything.
 *
 * One indexed query, ordered on `lastInboundAt` — the customer's last message, which is what
 * "waiting" means. `id` breaks ties so paging is stable and two runs agree.
 */
export async function listOldestAwaiting(
  workspaceId: string,
  limit = 6,
): Promise<OldestAwaitingItem[]> {
  const rows = await prisma.supportConversation.findMany({
    where: {
      client: { workspaceId, ...SUPPORT_DESK_CLIENT },
      status: { in: ["NEW", "OPEN"] },
      AND: [replyStateWhere("awaiting_reply")],
    },
    orderBy: [{ lastInboundAt: "asc" }, { id: "asc" }],
    take: Math.min(Math.max(limit, 1), 20),
    select: {
      id: true,
      clientId: true,
      subject: true,
      customerLabel: true,
      source: true,
      priority: true,
      lastInboundAt: true,
      client: { select: { name: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    clientId: r.clientId,
    clientName: r.client.name,
    subject: r.subject,
    customerLabel: r.customerLabel,
    source: r.source.toLowerCase() as SupportSource,
    priority: r.priority.toLowerCase() as ConversationPriority,
    // Never null in practice — `awaiting_reply` requires an inbound message — but typed honestly.
    waitingSince: r.lastInboundAt?.toISOString() ?? null,
  }));
}

export async function listConversations(
  clientId: string,
  opts: {
    limit?: number;
    cursor?: string;
    status?: ConversationStatus | ConversationStatus[];
    assigneeId?: string;
    /** Only conversations with no assignee. Mutually exclusive with assigneeId. */
    unassigned?: boolean;
    priority?: ConversationPriority;
    issueType?: string;
    source?: SupportSource;
    /** The sentiment the triage agent tagged — the legacy inbox's filter, now a server param. */
    sentiment?: Conversation["sentiment"];
    /** Filter by derived reply state — applied in SQL so a page is complete, not a sample. */
    replyState?: ReplyState;
    /** Free-text over subject / preview / customer, applied in SQL for the same reason. */
    q?: string;
    /** "oldest_inbound" = longest-waiting first, for working the awaiting queue. */
    sort?: "activity" | "oldest_inbound";
    /** When true, snoozed conversations whose snoozeUntil has passed are surfaced. */
    includeSnoozedDue?: boolean;
  } = {},
): Promise<{ conversations: Conversation[]; nextCursor: string | null }> {
  // 50, not 100. Every filter that shapes a view is applied in SQL below, so a page is 50 rows
  // OF THE THING YOU ASKED FOR and "Load more" reaches the rest — rather than 100 recent rows
  // that a client-side predicate then whittles down to an arbitrary and silently partial subset.
  const limit = Math.min(opts.limit ?? 50, 200);

  const statusList = opts.status
    ? (Array.isArray(opts.status) ? opts.status : [opts.status]).map(toDbConversationStatus)
    : undefined;

  // Composed with AND so independent filters can each contribute their own OR branch without
  // overwriting one another — replyState and includeSnoozedDue both need one.
  const and: Prisma.SupportConversationWhereInput[] = [];
  const where: Prisma.SupportConversationWhereInput = { clientId, AND: and };

  if (statusList) where.status = { in: statusList };
  if (opts.assigneeId) where.assigneeId = opts.assigneeId;
  else if (opts.unassigned) where.assigneeId = null;
  if (opts.priority) where.priority = toDbConversationPriority(opts.priority);
  if (opts.issueType) where.issueType = opts.issueType;
  if (opts.source) where.source = toDbSource(opts.source);
  if (opts.sentiment) where.sentiment = opts.sentiment.toUpperCase() as PrismaConversationSentiment;
  if (opts.replyState) and.push(replyStateWhere(opts.replyState));

  const q = opts.q?.trim();
  if (q) {
    and.push({
      OR: [
        { subject: { contains: q, mode: "insensitive" } },
        { preview: { contains: q, mode: "insensitive" } },
        { customerLabel: { contains: q, mode: "insensitive" } },
      ],
    });
  }

  if (opts.includeSnoozedDue) {
    // Surface snoozed items whose timer has elapsed alongside the requested status set.
    and.push({
      OR: [
        ...(statusList ? [{ status: { in: statusList } }] : []),
        { status: "SNOOZED" as PrismaConversationStatus, snoozeUntil: { lte: new Date() } },
      ],
    });
    delete where.status;
  }

  // Order by ACTIVITY, not by when the thread started. `receivedAt` is stamped once at creation
  // and never updated, so ordering by it stranded a months-old thread that got a reply an hour
  // ago at the bottom of the list. `nulls: "last"` covers the window before
  // backfillConversationActivity has drained a client; `id` is a deterministic tiebreaker so
  // cursor pagination can't skip or repeat a row.
  const orderBy: Prisma.SupportConversationOrderByWithRelationInput[] =
    opts.sort === "oldest_inbound"
      ? [{ lastInboundAt: { sort: "asc", nulls: "last" } }, { id: "desc" }]
      : [
          { lastMessageAt: { sort: "desc", nulls: "last" } },
          { receivedAt: "desc" },
          { id: "desc" },
        ];

  const rows = await prisma.supportConversation.findMany({
    where,
    include: {
      tickets: { select: { id: true }, take: 1 },
      _count: { select: { notes: true } },
    },
    orderBy,
    take: limit + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return {
    conversations: page.map(serializeConversation),
    nextCursor: hasMore ? page[page.length - 1].id : null,
  };
}

export async function getConversation(convId: string): Promise<Conversation> {
  const row = await prisma.supportConversation.findUniqueOrThrow({
    where: { id: convId },
    include: {
      tickets: { select: { id: true }, take: 1 },
      _count: { select: { notes: true } },
    },
  });
  return serializeConversation(row);
}

export async function createConversation(
  clientId: string,
  data: {
    source: SupportSource;
    customerLabel: string;
    subject: string;
    preview?: string;
    receivedAt?: string;
    unread?: boolean;
    tags?: string[];
    sentiment?: Conversation["sentiment"];
  },
): Promise<Conversation> {
  const row = await prisma.supportConversation.create({
    data: {
      clientId,
      source: toDbSource(data.source),
      customerLabel: data.customerLabel,
      subject: data.subject,
      preview: data.preview ?? null,
      receivedAt: data.receivedAt ? new Date(data.receivedAt) : new Date(),
      unread: data.unread ?? true,
      tags: data.tags ?? [],
      sentiment: data.sentiment
        ? (data.sentiment.toUpperCase() as PrismaConversationSentiment)
        : "NEUTRAL",
    },
    include: { tickets: { select: { id: true }, take: 1 } },
  });
  return serializeConversation(row);
}

/**
 * True counts per saved view, plus the longest-waiting customer.
 *
 * These were previously derived client-side from the fetched page, so every badge silently
 * meant "…within the first 100 rows we happened to load" — a count that under-reports exactly
 * when it matters most, on a busy client. Counting in SQL costs a handful of indexed COUNTs and
 * is the difference between a number you can act on and one you learn to ignore.
 *
 * Care home also uses this instead of pulling every conversation per client just to tally them.
 */
export async function getConversationViewCounts(
  clientId: string,
  currentUserId?: string,
): Promise<ConversationViewCounts> {
  const active: Prisma.SupportConversationWhereInput = { clientId, status: { in: ["NEW", "OPEN"] } };
  const awaiting = { ...active, AND: [replyStateWhere("awaiting_reply")] };

  const [
    awaitingCount,
    repliedCount,
    assignedMe,
    unassigned,
    urgent,
    open,
    snoozed,
    closed,
    all,
    oldest,
    sourceGroups,
  ] = await Promise.all([
    prisma.supportConversation.count({ where: awaiting }),
    prisma.supportConversation.count({ where: { ...active, AND: [replyStateWhere("replied")] } }),
    currentUserId
      ? prisma.supportConversation.count({ where: { ...active, assigneeId: currentUserId } })
      : Promise.resolve(0),
    // Unassigned counts only what is AWAITING a reply: an unowned thread that has already been
    // answered is not work sitting on nobody's desk, and counting it there inflated the badge.
    prisma.supportConversation.count({ where: { ...awaiting, assigneeId: null } }),
    prisma.supportConversation.count({ where: { ...active, priority: "URGENT" } }),
    prisma.supportConversation.count({ where: active }),
    prisma.supportConversation.count({ where: { clientId, status: "SNOOZED" } }),
    prisma.supportConversation.count({ where: { clientId, status: { in: ["CLOSED", "IGNORED"] } } }),
    prisma.supportConversation.count({ where: { clientId } }),
    prisma.supportConversation.findFirst({
      where: awaiting,
      orderBy: { lastInboundAt: { sort: "asc", nulls: "last" } },
      select: { lastInboundAt: true },
    }),
    // Which channels this client's conversations ACTUALLY came from.
    //
    // ⚠️ The cockpit used to build its channel filter from the client's live CONNECTIONS, so a
    // source whose connector has since been removed or replaced — Fellas' Gmail connector, swapped
    // for IMAP — vanished from the dropdown while its conversations stayed in the table. Those
    // rows were visible and unfilterable. Conversations outlive connectors; the filter has to be
    // built from the data, and it rides here because this endpoint is already one round trip of
    // groupBys for the tab badges.
    prisma.supportConversation.groupBy({
      by: ["source"],
      where: { clientId },
      _count: { _all: true },
    }),
  ]);

  return {
    awaiting: awaitingCount,
    replied: repliedCount,
    assignedMe,
    unassigned,
    urgent,
    open,
    snoozed,
    closed,
    all,
    oldestAwaitingAt: oldest?.lastInboundAt?.toISOString() ?? null,
    sources: sourceGroups
      .map((g) => ({ source: mapSource(g.source), count: g._count._all }))
      .sort((a, b) => b.count - a.count),
  };
}

/**
 * The same figures as getConversationViewCounts, for EVERY client in the workspace, in a fixed
 * number of queries.
 *
 * Care home rendered one `getConversationViewCounts` per client row — 10 indexed counts each, so
 * ~50 round trips for five clients and growing linearly with the client list. The page felt slow
 * and its numbers arrived in a ragged cascade, which is a large part of why it didn't feel solid.
 *
 * Five `groupBy`s answer it for all clients at once, so the cost no longer depends on how many
 * clients there are. Deliberately built on the same `replyStateWhere` predicate as the per-client
 * version — if the two disagreed, the home page and the cockpit would report different numbers for
 * the same client, which is exactly the class of thing that destroys trust in a dashboard.
 */
/**
 * Queue figures per client, for Care home, the HQ tile and the iOS dashboard.
 *
 * ⚠️ Ingest-only clients are excluded HERE rather than in each caller, because all four surfaces
 * read this one function — so the exclusion is one line and they cannot disagree. Opening such a
 * client's own queue still counts it honestly (`getConversationViewCounts` is deliberately
 * untouched); what it must not do is tell Gitwork that 249 course-request emails are customers
 * waiting on a reply.
 */
export async function getClientQueueSummaries(workspaceId: string): Promise<Record<string, ClientQueueSummary>> {
  const scope: Prisma.SupportConversationWhereInput = { client: { workspaceId, ...SUPPORT_DESK_CLIENT } };
  const active: Prisma.SupportConversationWhereInput = { ...scope, status: { in: ["NEW", "OPEN"] } };
  const awaiting: Prisma.SupportConversationWhereInput = {
    ...active,
    AND: [replyStateWhere("awaiting_reply")],
  };

  const [openRows, awaitingRows, repliedRows, unassignedRows, urgentRows, oldestRows, failingRows] = await Promise.all([
    prisma.supportConversation.groupBy({ by: ["clientId"], where: active, _count: { _all: true } }),
    prisma.supportConversation.groupBy({ by: ["clientId"], where: awaiting, _count: { _all: true } }),
    prisma.supportConversation.groupBy({
      by: ["clientId"],
      where: { ...active, AND: [replyStateWhere("replied")] },
      _count: { _all: true },
    }),
    prisma.supportConversation.groupBy({
      by: ["clientId"],
      where: { ...awaiting, assigneeId: null },
      _count: { _all: true },
    }),
    prisma.supportConversation.groupBy({
      by: ["clientId"],
      where: { ...active, priority: "URGENT" },
      _count: { _all: true },
    }),
    prisma.supportConversation.groupBy({
      by: ["clientId"],
      where: awaiting,
      _min: { lastInboundAt: true },
    }),
    // A channel that has stopped delivering reads exactly like a quiet week, so the count rides
    // with the queue figures instead of waiting on the Settings screen to be opened.
    prisma.accountConnection.groupBy({
      by: ["clientId"],
      where: { health: "ERROR", client: { workspaceId, ...SUPPORT_DESK_CLIENT } },
      _count: { _all: true },
    }),
  ]);

  const out: Record<string, ClientQueueSummary> = {};
  const ensure = (clientId: string): ClientQueueSummary =>
    (out[clientId] ??= { awaiting: 0, replied: 0, unassigned: 0, urgent: 0, open: 0, oldestAwaitingAt: null, connectorsFailing: 0 });

  for (const r of openRows) ensure(r.clientId).open = r._count._all;
  for (const r of awaitingRows) ensure(r.clientId).awaiting = r._count._all;
  for (const r of unassignedRows) ensure(r.clientId).unassigned = r._count._all;
  for (const r of urgentRows) ensure(r.clientId).urgent = r._count._all;
  for (const r of oldestRows) {
    ensure(r.clientId).oldestAwaitingAt = r._min.lastInboundAt?.toISOString() ?? null;
  }
  /*
   * ⚠️ "Replied" is COUNTED, not derived from `open - awaiting`.
   *
   * Reply state has three values, not two: `awaiting_reply`, `replied` and `no_inbound` — a
   * thread we started, or one rebuilt from the Sent folder, where no customer has written at all
   * (§42.2). Subtracting folded `no_inbound` in with replied, so Care home said a client had
   * N replied conversations while opening that client said something smaller, from the same
   * data, on the next screen. Two numbers for one thing is exactly what destroys trust in a
   * dashboard — the paragraph above this function says so about a different pair.
   *
   * It costs one more groupBy in a Promise.all that already runs five, and it uses the same
   * `replyStateWhere("replied")` the per-client counts use, so they cannot disagree.
   */
  for (const r of repliedRows) ensure(r.clientId).replied = r._count._all;
  for (const r of failingRows) ensure(r.clientId).connectorsFailing = r._count._all;

  return out;
}

export async function updateConversation(
  convId: string,
  data: Partial<{
    unread: boolean;
    tags: string[];
    sentiment: Conversation["sentiment"];
    subject: string;
    preview: string;
  }>,
): Promise<Conversation> {
  const row = await prisma.supportConversation.update({
    where: { id: convId },
    data: {
      ...(data.unread !== undefined ? { unread: data.unread } : {}),
      ...(data.tags !== undefined ? { tags: data.tags } : {}),
      ...(data.sentiment !== undefined
        ? { sentiment: data.sentiment.toUpperCase() as PrismaConversationSentiment }
        : {}),
      ...(data.subject !== undefined ? { subject: data.subject } : {}),
      ...(data.preview !== undefined ? { preview: data.preview } : {}),
    },
    include: {
      tickets: { select: { id: true }, take: 1 },
      _count: { select: { notes: true } },
    },
  });
  return serializeConversation(row);
}

// ─── Conversation triage (the conversation is the unit of triage) ─────────────
//
// Operators monitor + triage + route; they never reply in-app. These functions
// drive the status machine, stamp the lifecycle timestamps used by metrics, and
// write an audit-log entry for every change. `firstTriagedAt` is stamped the first
// time a conversation leaves NEW (the shared-inbox analogue of "first reply");
// `closedAt` is stamped on CLOSED/IGNORED.

/** ⚠️ `satisfies`, not `as const`. Extracting a Prisma args object into a named
 *  const DISABLES the excess-property check that would otherwise catch a field
 *  that does not exist — `as const` does NOT restore it (a bogus key compiles
 *  clean). This is the mechanism that 500'd every client's wiki in Sept 2026.
 *  See CLAUDE.md §50. */
const CONVERSATION_INCLUDE = {
  tickets: { select: { id: true }, take: 1 },
  _count: { select: { notes: true } },
} as const satisfies Prisma.SupportConversationInclude;

/** Compute the lifecycle-timestamp side-effects of a status transition. */
function statusTransitionData(
  current: PrismaConversationStatus | undefined,
  next: PrismaConversationStatus,
  alreadyTriaged: boolean,
): Prisma.SupportConversationUpdateInput {
  const data: Prisma.SupportConversationUpdateInput = { status: next };
  if (next !== "NEW" && !alreadyTriaged) data.firstTriagedAt = new Date();
  if (next === "CLOSED" || next === "IGNORED") data.closedAt = new Date();
  if (next === "OPEN" || next === "NEW") {
    data.closedAt = null;
    data.snoozeUntil = null;
  }
  return data;
}

export async function setConversationTriage(
  convId: string,
  data: Partial<{
    status: ConversationStatus;
    priority: ConversationPriority;
    issueType: string | null;
    assigneeId: string | null;
  }>,
  actor?: string,
): Promise<Conversation> {
  const existing = await prisma.supportConversation.findUniqueOrThrow({
    where: { id: convId },
    select: { clientId: true, status: true, firstTriagedAt: true },
  });

  const updateData: Prisma.SupportConversationUpdateInput = {};
  if (data.status !== undefined) {
    Object.assign(
      updateData,
      statusTransitionData(
        existing.status,
        toDbConversationStatus(data.status),
        existing.firstTriagedAt !== null,
      ),
    );
  }
  if (data.priority !== undefined) updateData.priority = toDbConversationPriority(data.priority);
  if (data.issueType !== undefined) updateData.issueType = data.issueType;
  if (data.assigneeId !== undefined) updateData.assigneeId = data.assigneeId;

  const row = await prisma.supportConversation.update({
    where: { id: convId },
    data: updateData,
    include: CONVERSATION_INCLUDE,
  });

  await createAuditLog(existing.clientId, {
    actor: actor ?? "user",
    action: "conversation_triaged",
    target: convId,
    metadata: data as Record<string, unknown>,
  });
  return serializeConversation(row);
}

export async function assignConversation(
  convId: string,
  assigneeId: string | null,
  actor?: string,
): Promise<Conversation> {
  return setConversationTriage(convId, { assigneeId }, actor);
}

export async function snoozeConversation(
  convId: string,
  until: string,
  actor?: string,
): Promise<Conversation> {
  const existing = await prisma.supportConversation.findUniqueOrThrow({
    where: { id: convId },
    select: { clientId: true, firstTriagedAt: true },
  });
  const row = await prisma.supportConversation.update({
    where: { id: convId },
    data: {
      status: "SNOOZED",
      snoozeUntil: new Date(until),
      ...(existing.firstTriagedAt === null ? { firstTriagedAt: new Date() } : {}),
    },
    include: CONVERSATION_INCLUDE,
  });
  await createAuditLog(existing.clientId, {
    actor: actor ?? "user",
    action: "conversation_snoozed",
    target: convId,
    metadata: { until },
  });
  return serializeConversation(row);
}

export async function closeConversation(
  convId: string,
  opts: { ignored?: boolean } = {},
  actor?: string,
): Promise<Conversation> {
  return setConversationTriage(
    convId,
    { status: opts.ignored ? "ignored" : "closed" },
    actor,
  );
}

export async function reopenConversation(
  convId: string,
  actor?: string,
): Promise<Conversation> {
  return setConversationTriage(convId, { status: "open" }, actor);
}

/**
 * How many conversations a cutoff would close. Written, so the dialog can state the number
 * before anything happens rather than after.
 */
export async function countConversationsOlderThan(clientId: string, before: Date): Promise<number> {
  return prisma.supportConversation.count({ where: resetWhere(clientId, before) });
}

/**
 * The rows one reset touches. Extracted so the preview and the write cannot select different
 * things — a dry run that disagrees with the run is worse than no dry run.
 *
 * ⚠️ `lastMessageAt`, never `receivedAt`. `receivedAt` is stamped once at creation and never
 * updated (§42.1 defect 4), so an old thread that got a reply yesterday would be closed by it.
 * And a NULL `lastMessageAt` is deliberately NOT matched: it means the activity backfill has not
 * reached that row yet, which is "we do not know how old this is", not "it is old" (§35).
 *
 * SNOOZED is never touched. A snooze is a decision someone made with a wake date on it; closing
 * it would strand the thread between two states. Already-closed rows are left alone too, so a
 * second run over a drained client is a no-op rather than a re-stamp.
 */
function resetWhere(clientId: string, before: Date): Prisma.SupportConversationWhereInput {
  return {
    clientId,
    status: { in: ["NEW", "OPEN"] },
    lastMessageAt: { not: null, lt: before },
  };
}

/**
 * Close everything on this client whose last message predates `before`.
 *
 * Nothing is deleted: the rows keep their thread, messages, notes and audit trail, and simply
 * leave every open queue. A customer who writes again lands back in the queue on the next sync.
 *
 * ⚠️ It deliberately does NOT stamp `firstTriagedAt`, which `batchUpdateConversations` does and
 * is right to for a human bulk-close. These rows were never triaged. Stamping them would tell
 * `getPerformanceMetricsForPeriod` that we first responded to an August thread in November, and
 * quietly poison the first-response figure in every report that has already been sent.
 *
 * Returns the count and the batch id, so the caller can offer a real undo and so "nothing
 * happened" stays distinguishable from "there was nothing to close" (§53.3).
 */
export async function closeConversationsOlderThan(
  clientId: string,
  before: Date,
  actor?: string,
): Promise<{ closed: number; batchId: string }> {
  const log = await createAuditLog(clientId, {
    actor: actor ?? "user",
    action: "conversations_bulk_closed",
    metadata: { before: before.toISOString() },
  });
  const marker = resetBatchMarker(log.id);

  const result = await prisma.supportConversation.updateMany({
    where: resetWhere(clientId, before),
    data: { status: "CLOSED", closedAt: new Date(), unread: false, closedReason: marker },
  });

  await createAuditLog(clientId, {
    actor: actor ?? "user",
    action: "conversations_bulk_closed_done",
    target: log.id,
    metadata: { before: before.toISOString(), closed: result.count },
  });

  return { closed: result.count, batchId: log.id };
}

/**
 * Put one reset back, and only that one.
 *
 * Scoped to the batch marker rather than to a date, so a second reset run — or a conversation a
 * person closed by hand in between — is never reopened by undoing the first.
 */
export async function undoConversationReset(
  clientId: string,
  batchId: string,
  actor?: string,
): Promise<{ reopened: number }> {
  const result = await prisma.supportConversation.updateMany({
    where: { clientId, closedReason: resetBatchMarker(batchId), status: "CLOSED" },
    data: { status: "OPEN", closedAt: null, closedReason: null },
  });
  await createAuditLog(clientId, {
    actor: actor ?? "user",
    action: "conversations_bulk_close_undone",
    target: batchId,
    metadata: { reopened: result.count },
  });
  return { reopened: result.count };
}

export async function batchUpdateConversations(
  clientId: string,
  convIds: string[],
  data: Partial<{ status: ConversationStatus; priority: ConversationPriority; assigneeId: string | null }>,
  actor?: string,
): Promise<{ updated: number }> {
  const updateData: Prisma.SupportConversationUpdateManyMutationInput = {};
  if (data.priority !== undefined) updateData.priority = toDbConversationPriority(data.priority);
  if (data.assigneeId !== undefined) updateData.assigneeId = data.assigneeId;

  if (data.status !== undefined) {
    const next = toDbConversationStatus(data.status);
    updateData.status = next;
    if (next === "CLOSED" || next === "IGNORED") updateData.closedAt = new Date();
    if (next === "OPEN" || next === "NEW") {
      updateData.closedAt = null;
      updateData.snoozeUntil = null;
    }
  }

  const result = await prisma.supportConversation.updateMany({
    where: { id: { in: convIds }, clientId },
    data: updateData,
  });

  // Stamp firstTriagedAt for any of these that were still untouched and are now leaving NEW.
  if (data.status !== undefined && data.status !== "new") {
    await prisma.supportConversation.updateMany({
      where: { id: { in: convIds }, clientId, firstTriagedAt: null },
      data: { firstTriagedAt: new Date() },
    });
  }

  await createAuditLog(clientId, {
    actor: actor ?? "user",
    action: "conversation_batch_triaged",
    metadata: { count: result.count, ...data } as Record<string, unknown>,
  });
  return { updated: result.count };
}

// ─── Conversation notes (internal, staff-only) ────────────────────────────────

export async function listConversationNotes(convId: string): Promise<ConversationNote[]> {
  const rows = await prisma.supportConversationNote.findMany({
    where: { conversationId: convId },
    orderBy: { createdAt: "asc" },
  });
  return rows.map(serializeConversationNote);
}

export async function addConversationNote(
  convId: string,
  data: { authorId?: string | null; body: string },
): Promise<ConversationNote> {
  const row = await prisma.supportConversationNote.create({
    data: {
      conversationId: convId,
      authorId: data.authorId ?? null,
      body: data.body,
    },
  });
  const conv = await prisma.supportConversation.findUnique({
    where: { id: convId },
    select: { clientId: true },
  });
  if (conv) {
    await createAuditLog(conv.clientId, {
      actor: data.authorId ?? "user",
      action: "conversation_note_added",
      target: convId,
    });
  }
  return serializeConversationNote(row);
}

// ─── Messages ────────────────────────────────────────────────────────────────

export async function listMessages(convId: string): Promise<Message[]> {
  const rows = await prisma.supportMessage.findMany({
    where: { conversationId: convId },
    orderBy: { createdAt: "asc" },
  });
  return rows.map(serializeMessage);
}

export async function createMessage(
  convId: string,
  data: {
    direction: "inbound" | "outbound";
    authorLabel: string;
    body: string;
    /**
     * The provider's id for a reply Care sent (Gmail message id, SMTP Message-ID). §430: stored
     * without one, the next sync saw the same message come back from the provider and imported
     * it a second time, because the sync dedupes on exactly this id.
     */
    externalId?: string | null;
  },
): Promise<Message> {
  const row = await prisma.supportMessage.create({
    data: {
      conversationId: convId,
      direction: data.direction,
      authorLabel: data.authorLabel,
      body: data.body,
      ...(data.externalId ? { externalId: data.externalId } : {}),
    },
  });

  // Move the conversation's reply state on the same call that sends the reply, so the row
  // flips to "Replied" immediately rather than waiting for the next connector sync.
  await recordMessageActivity(convId, [row]);

  // Stamp firstReplyAt on any linked ticket the first time an outbound message is sent.
  if (data.direction === "outbound") {
    const ticket = await prisma.supportTicket.findFirst({
      where: { conversationId: convId, firstReplyAt: null },
      select: { id: true },
    });
    if (ticket) {
      await prisma.supportTicket.update({
        where: { id: ticket.id },
        data: { firstReplyAt: row.createdAt },
      });
    }
  }

  return serializeMessage(row);
}

// ─── Reply tracking ───────────────────────────────────────────────────────────
//
// One writer for the activity stamps, shared by every ingest path (the channel core, the
// Gmail adapter, and in-app replies) so no connector can forget to maintain them and quietly
// leave its conversations reading "awaiting reply" forever.

/**
 * Fold newly-stored messages into a conversation's activity stamps.
 *
 * `unread` is set ONLY when an inbound message landed. Previously any new message re-flagged
 * the thread — including our own reply syncing back from Gmail — so the unread counters could
 * only ever grow and the badge meant nothing.
 */
export async function recordMessageActivity(
  convId: string,
  messages: Array<{ direction: string; createdAt: Date }>,
): Promise<void> {
  if (messages.length === 0) return;

  const current = await prisma.supportConversation.findUnique({
    where: { id: convId },
    select: { lastInboundAt: true, lastOutboundAt: true },
  });
  if (!current) return;

  const { sawInbound, ...stamps } = foldMessageActivity(messages, current);
  if (Object.keys(stamps).length === 0 && !sawInbound) return;

  await prisma.supportConversation.update({
    where: { id: convId },
    data: { ...stamps, ...(sawInbound ? { unread: true } : {}) },
  });
}

/** Every source whose conversations can arrive via a mailbox, and so via a forwarder. */
const MAIL_SOURCES: PrismaSupportSource[] = ["GMAIL", "IMAP"];

/**
 * Repair conversations whose customer label is the FORWARDER and whose preview is a copy of the
 * subject — the two defects that made a 226-row queue read as the same person writing the same
 * thing 226 times.
 *
 * Runs over stored messages, so it needs no mailbox round trip. Self-terminating without a schema
 * change: it only selects rows that still exhibit the defect, so a repaired client matches nothing
 * on the next pass. Bounded per run for the same reason as the activity backfill.
 *
 * ⚠️ **Three things used to stop this repairing anything, and all three are the same mistake:
 * scoping the repair to the connector that happened to write the rows.**
 *
 *  1. It required a `GMAIL` *connection* and returned early without one. A client whose Gmail
 *     connector has since been replaced by IMAP therefore had its whole Gmail history frozen
 *     broken — the connector is gone, the conversations are not.
 *  2. It only considered `source: "GMAIL"` *rows*, while the same forwarder writes through the
 *     IMAP connector today, so the live rows were out of scope as well.
 *  3. Its defect test compared the WHOLE stored label to the client name, which only matches
 *     Gmail's stripped form and never IMAP's `"Name" <addr>` form (see `parseAddressLabel`).
 *
 * The mailbox config is now a *signal*, not a gate: the client's own name identifies a forwarder on
 * its own, and it is always available.
 */
export async function repairForwardedIdentities(
  clientId: string,
  opts: { batch?: number } = {},
): Promise<{ repaired: number; remaining: number }> {
  const take = Math.min(opts.batch ?? 400, 500);

  const connections = await prisma.accountConnection.findMany({
    where: { clientId, source: { in: MAIL_SOURCES } },
    select: { id: true, scraperConfig: true },
  });

  // Every address/name this client's mailboxes speak as — anything labelled with one of these
  // is a forward, not a customer. Absent config is fine; clientName carries the test.
  const mailboxes = connections.map((c) => {
    const cfg = (decryptScraperConfig(c.scraperConfig as Record<string, unknown> | null) ?? {}) as {
      impersonateEmail?: string;
      intakeAddress?: string;
      email?: string;
    };
    return { address: cfg.impersonateEmail ?? cfg.email ?? null, name: cfg.intakeAddress ?? null };
  });

  const client = await prisma.supportClient.findUnique({ where: { id: clientId }, select: { name: true } });
  const clientName = client?.name ?? null;

  // Candidates are selected plainly and the "does this need repair?" test is done in JS.
  // ⚠️ The first version filtered with a Prisma field reference (`preview equals fields.subject`)
  // comparing a nullable column to a non-nullable one, plus a `customerLabel in selfLabels` clause
  // where selfLabels are ADDRESSES and the stored label is a DISPLAY NAME — between them the query
  // matched nothing and repaired nothing. Ordinary code cannot fail silently in that way.
  const candidates = await prisma.supportConversation.findMany({
    where: { clientId, source: { in: MAIL_SOURCES } },
    select: {
      id: true,
      subject: true,
      customerLabel: true,
      preview: true,
      messages: {
        where: { direction: "inbound" },
        orderBy: { createdAt: "asc" },
        take: 1,
        select: { body: true, authorLabel: true },
      },
    },
    orderBy: { receivedAt: "desc" },
    take,
  });
  if (candidates.length === 0) return { repaired: 0, remaining: 0 };

  const primary = mailboxes[0] ?? { address: null, name: null };
  const identityCtx = { mailboxAddress: primary.address, mailboxName: primary.name, clientName };

  // `isSelfLabel` parses the label first, so it matches BOTH stored forms — Gmail's stripped
  // `Fellas Loaded` and IMAP's `"Fellas Loaded" <noreply@fellasloaded.com>`. The previous whole-
  // string comparison only ever matched the first, which is why the live IMAP rows never repaired.
  const rows = candidates.filter(
    (r) =>
      isSelfLabel(r.customerLabel, identityCtx) ||
      (r.preview !== null && r.preview === r.subject),
  );
  if (rows.length === 0) return { repaired: 0, remaining: 0 };

  let repaired = 0;
  const CHUNK = 25;
  for (let i = 0; i < rows.length; i += CHUNK) {
    await Promise.all(
      rows.slice(i, i + CHUNK).map((row) => {
        const first = row.messages[0];
        const body = first?.body ?? "";
        // Gmail's adapter strips `<address>` before storing while IMAP keeps it, so the resolver
        // is handed whichever form exists and does the parsing itself.
        const identity = resolveCustomer(
          { fromText: first?.authorLabel ?? row.customerLabel, subject: row.subject, body },
          identityCtx,
        );
        const preview = derivePreview(body, row.subject);

        const data: Prisma.SupportConversationUpdateInput = {};
        if (identity.label && identity.label !== row.customerLabel) data.customerLabel = identity.label;
        // Only clear a preview that is literally the subject; never blank a good one.
        if (preview) data.preview = preview;
        else if (row.preview && row.preview === row.subject) data.preview = null;

        if (Object.keys(data).length === 0) return Promise.resolve(null);
        repaired++;
        return prisma.supportConversation.update({ where: { id: row.id }, data });
      }),
    );
  }

  // `remaining` distinguishes "nothing to do" from "more to come" — a bounded repair that reports
  // only a count leaves an operator unable to tell a drained client from a partially-drained one.
  const remaining = candidates.length === take ? await prisma.supportConversation.count({
    where: { clientId, source: { in: MAIL_SOURCES } },
  }) - take : 0;

  return { repaired, remaining: Math.max(0, remaining) };
}

/**
 * Populate the activity stamps on conversations that predate reply tracking.
 *
 * Bounded and self-terminating: it only looks at rows where `lastMessageAt` is null, so once a
 * client is drained the query matches nothing and the call costs one indexed lookup. That is
 * why it can run on the ordinary sync path with no one-shot route and no manual migration step.
 *
 * A conversation with no captured messages is stamped from `receivedAt` rather than skipped —
 * otherwise it would match the "needs backfill" filter on every sync, forever.
 */
export async function backfillConversationActivity(
  clientId: string,
  opts: { batch?: number } = {},
): Promise<{ updated: number }> {
  // Sized so one sync drains a typical client outright — until a client is drained its
  // conversations have no stamps, which renders as "No customer message" and an empty
  // awaiting-reply queue. That transient state looks exactly like a broken feature, so the
  // window wants to be one sync, not five.
  const take = Math.min(opts.batch ?? 500, 500);

  const stale = await prisma.supportConversation.findMany({
    where: { clientId, lastMessageAt: null },
    select: { id: true, receivedAt: true },
    take,
  });
  if (stale.length === 0) return { updated: 0 };

  const ids = stale.map((c) => c.id);
  // One grouped read for the whole batch rather than a query per conversation.
  const grouped = await prisma.supportMessage.groupBy({
    by: ["conversationId", "direction"],
    where: { conversationId: { in: ids } },
    _max: { createdAt: true },
  });

  const byConv = new Map<string, { lastInboundAt?: Date; lastOutboundAt?: Date }>();
  for (const g of grouped) {
    const at = g._max.createdAt;
    if (!at) continue;
    const entry = byConv.get(g.conversationId) ?? {};
    if (g.direction === "outbound") entry.lastOutboundAt = at;
    else entry.lastInboundAt = at;
    byConv.set(g.conversationId, entry);
  }

  // Each row needs its own values, so this cannot be one updateMany. Chunked rather than
  // sequential so 500 rows is a handful of round trips instead of 500, and rather than one
  // giant Promise.all so a large client can't open 500 connections at once.
  let updated = 0;
  const CHUNK = 25;
  for (let i = 0; i < stale.length; i += CHUNK) {
    await Promise.all(
      stale.slice(i, i + CHUNK).map((conv) => {
        const found = byConv.get(conv.id);
        // ⚠️ NO message rows at all is not the same as "no customer message". A conversation
        // exists because a connector ingested something INBOUND — an email, a review, a post —
        // and plenty of older rows carry a `preview` while their message bodies were never
        // captured (empty body, a purge, a pre-message-capture sync). Treating those as
        // no_inbound put a confident "No customer message" on threads with visible content and
        // dropped them out of the awaiting queue entirely. `receivedAt` is when that inbound
        // thing arrived, so it is the honest floor.
        //
        // Rows that DO exist are trusted as-is: an all-outbound thread (one we started, or one
        // reconstructed from the Sent folder) correctly stays no_inbound.
        const hasMessageRows = byConv.has(conv.id);
        const lastInboundAt = hasMessageRows ? (found?.lastInboundAt ?? null) : conv.receivedAt;
        const latest = [lastInboundAt, found?.lastOutboundAt]
          .filter((d): d is Date => d instanceof Date)
          .sort((a, b) => b.getTime() - a.getTime())[0];
        return prisma.supportConversation.update({
          where: { id: conv.id },
          data: {
            lastInboundAt,
            lastOutboundAt: found?.lastOutboundAt ?? null,
            // Falls back to receivedAt so a conversation with nothing at all still drains —
            // otherwise it would re-match the "needs backfill" filter on every sync forever.
            lastMessageAt: latest ?? conv.receivedAt,
          },
        });
      }),
    );
    updated += Math.min(CHUNK, stale.length - i);
  }

  return { updated };
}

// ─── Tickets ─────────────────────────────────────────────────────────────────

export async function listTickets(
  clientId: string,
  opts: { limit?: number; cursor?: string } = {},
): Promise<{ tickets: Ticket[]; nextCursor: string | null }> {
  const limit = Math.min(opts.limit ?? 100, 200);
  const rows = await prisma.supportTicket.findMany({
    where: { clientId },
    orderBy: { updatedAt: "desc" },
    take: limit + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return {
    tickets: page.map(serializeTicket),
    nextCursor: hasMore ? page[page.length - 1].id : null,
  };
}

export async function getTicket(ticketId: string): Promise<Ticket> {
  const row = await prisma.supportTicket.findUniqueOrThrow({ where: { id: ticketId } });
  return serializeTicket(row);
}

export async function createTicket(
  clientId: string,
  data: {
    title: string;
    customerLabel: string;
    status?: TicketStatus;
    priority?: TicketPriority;
    source: SupportSource;
    nextAction?: string;
    issueType?: string;
    assignedTo?: string;
    conversationId?: string;
  },
): Promise<Ticket> {
  const row = await prisma.supportTicket.create({
    data: {
      clientId,
      title: data.title,
      customerLabel: data.customerLabel,
      status: data.status ? toDbTicketStatus(data.status) : "OPEN",
      priority: data.priority ? toDbTicketPriority(data.priority) : "NORMAL",
      source: toDbSource(data.source),
      nextAction: data.nextAction ?? null,
      issueType: data.issueType ?? null,
      assignedTo: data.assignedTo ?? null,
      conversationId: data.conversationId ?? null,
    },
  });
  // Notify the Care team (support.manage) that a ticket landed.
  const ticketClient = await prisma.supportClient.findUnique({
    where: { id: clientId },
    select: { workspaceId: true },
  });
  if (ticketClient) {
    dispatchNotification({
      event: "care.ticket_created",
      workspaceId: ticketClient.workspaceId,
      target: { kind: "permission", permission: "support.manage" },
      title: `New ticket: ${data.title}`,
      titleForCount: (n) => (n === 1 ? `New ticket: ${data.title}` : `${n} new tickets`),
      actionUrl: "/app/care",
      groupKey: "care.ticket_created",
    });
  }
  return serializeTicket(row);
}

export async function updateTicket(
  ticketId: string,
  data: Partial<{
    title: string;
    customerLabel: string;
    status: TicketStatus;
    priority: TicketPriority;
    source: SupportSource;
    nextAction: string;
    issueType: string;
    assignedTo: string;
    csatScore: number | null;
  }>,
): Promise<Ticket> {
  const row = await prisma.supportTicket.update({
    where: { id: ticketId },
    data: {
      ...(data.title !== undefined ? { title: data.title } : {}),
      ...(data.customerLabel !== undefined ? { customerLabel: data.customerLabel } : {}),
      ...(data.status !== undefined ? { status: toDbTicketStatus(data.status) } : {}),
      ...(data.status === "resolved" ? { resolvedAt: new Date() } : {}),
      ...(data.priority !== undefined ? { priority: toDbTicketPriority(data.priority) } : {}),
      ...(data.source !== undefined ? { source: toDbSource(data.source) } : {}),
      ...(data.nextAction !== undefined ? { nextAction: data.nextAction } : {}),
      ...(data.issueType !== undefined ? { issueType: data.issueType } : {}),
      ...(data.assignedTo !== undefined ? { assignedTo: data.assignedTo } : {}),
      ...(data.csatScore !== undefined ? { csatScore: data.csatScore } : {}),
    },
  });
  return serializeTicket(row);
}

export async function deleteTicket(ticketId: string): Promise<void> {
  await prisma.supportTicket.delete({ where: { id: ticketId } });
}

// ─── Ticket stats for report pre-fill ────────────────────────────────────────

export async function getTicketStatsForPeriod(
  clientId: string,
  periodStart: string,
  periodEnd: string,
  connectionIds?: string[],
): Promise<{
  totalTickets: number;
  catCancellations: number;
  catAccountQueries: number;
  catRefunds: number;
  catTechIssues: number;
  catOther: number;
  prioUrgent: number;
  prioHigh: number;
  prioMedium: number;
  prioLow: number;
}> {
  const start = new Date(periodStart);
  const end = new Date(periodEnd + "T23:59:59.999Z");

  const tickets = await prisma.supportConversation.findMany({
    where: await supportReportConversationWhere(clientId, start, end, connectionIds),
    select: { issueType: true, priority: true },
  });

  const result = {
    totalTickets: tickets.length,
    catCancellations: 0,
    catAccountQueries: 0,
    catRefunds: 0,
    catTechIssues: 0,
    catOther: 0,
    prioUrgent: 0,
    prioHigh: 0,
    prioMedium: 0,
    prioLow: 0,
  };

  for (const t of tickets) {
    const it = (t.issueType ?? "").toLowerCase();
    if (it.includes("cancel") || it.includes("churn")) result.catCancellations++;
    else if (it.includes("billing") || it.includes("refund") || it.includes("payment")) result.catRefunds++;
    else if (it.includes("account") || it.includes("login") || it.includes("password")) result.catAccountQueries++;
    else if (it.includes("tech") || it.includes("bug") || it.includes("crash") || it.includes("error")) result.catTechIssues++;
    else result.catOther++;

    switch (t.priority) {
      case "URGENT": result.prioUrgent++; break;
      case "HIGH": result.prioHigh++; break;
      case "NORMAL": result.prioMedium++; break;
      case "LOW": result.prioLow++; break;
    }
  }

  return result;
}

// ─── Performance metrics ──────────────────────────────────────────────────────

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/**
 * Scope report metrics to one or more current Care connectors. Conversations ingested
 * before connector attribution was added remain visible when their source matches the
 * chosen connector, so historic reports don't appear empty after the upgrade.
 */
async function supportReportConversationWhere(
  clientId: string,
  start: Date,
  end: Date,
  connectionIds?: string[],
): Promise<Prisma.SupportConversationWhereInput> {
  const base: Prisma.SupportConversationWhereInput = {
    clientId,
    receivedAt: { gte: start, lte: end },
  };
  if (connectionIds === undefined) return base;

  const ids = [...new Set(connectionIds.filter(Boolean))];
  if (ids.length === 0) return { ...base, id: { in: [] } };

  const connections = await prisma.accountConnection.findMany({
    where: { id: { in: ids }, clientId },
    select: { id: true, source: true },
  });
  if (connections.length === 0) return { ...base, id: { in: [] } };

  return {
    ...base,
    OR: [
      { connectionId: { in: connections.map((connection) => connection.id) } },
      // Legacy rows have no connection id. Source is the best accurate matching
      // signal until their connector sync touches them and claims attribution.
      { connectionId: null, source: { in: [...new Set(connections.map((connection) => connection.source))] } },
    ],
  };
}

/**
 * Compute support-desk performance for a period from conversation lifecycle timestamps.
 * Conversations are scoped by receivedAt so the figures describe work that *arrived* in
 * the window. Times normally derive from firstTriagedAt / closedAt — i.e. "first response"
 * means **time-to-triage** (when an operator first actioned the signal). For email threads,
 * the first outbound message is a more faithful response timestamp, including historic Gmail
 * and IMAP conversations imported before the Care triage state was introduced. "Resolved" =
 * status CLOSED or IGNORED; sending an email alone never closes a conversation.
 *
 * `slaTargetHours` defaults to 4h — a sensible first-touch agency benchmark.
 */
export async function getPerformanceMetricsForPeriod(
  clientId: string,
  periodStart: string,
  periodEnd: string,
  slaTargetHours = 4,
  connectionIds?: string[],
): Promise<import("@/types/support").SupportPerformanceMetrics> {
  const start = new Date(periodStart);
  const end = new Date(periodEnd + "T23:59:59.999Z");

  const conversations = await prisma.supportConversation.findMany({
    where: await supportReportConversationWhere(clientId, start, end, connectionIds),
    select: {
      source: true,
      receivedAt: true,
      firstTriagedAt: true,
      closedAt: true,
      status: true,
      messages: {
        where: { direction: "outbound" },
        select: { createdAt: true },
        orderBy: { createdAt: "asc" },
        take: 1,
      },
    },
  });

  const frtMs: number[] = [];
  const resolutionMs: number[] = [];
  let respondedCount = 0;
  let resolvedCount = 0;
  let withinSla = 0;
  const slaTargetMs = slaTargetHours * 3600_000;

  for (const conversation of conversations) {
    const firstEmailReply =
      conversation.source === "GMAIL" || conversation.source === "IMAP"
        ? conversation.messages[0]?.createdAt
        : undefined;
    const firstTouchAt = firstEmailReply ?? conversation.firstTriagedAt;

    if (firstTouchAt) {
      const ms = firstTouchAt.getTime() - conversation.receivedAt.getTime();
      if (ms >= 0) {
        frtMs.push(ms);
        respondedCount++;
        if (ms <= slaTargetMs) withinSla++;
      }
    }
    if (conversation.closedAt || conversation.status === "CLOSED" || conversation.status === "IGNORED") {
      resolvedCount++;
      if (conversation.closedAt) {
        const ms = conversation.closedAt.getTime() - conversation.receivedAt.getTime();
        if (ms >= 0) resolutionMs.push(ms);
      }
    }
  }

  // CSAT is not collected on the monitor-only cockpit (no in-app replies/surveys).
  const avgCsat: number | null = null;

  const total = conversations.length;
  return {
    totalTickets: total,
    respondedCount,
    resolvedCount,
    openCount: total - resolvedCount,
    resolutionRate: total > 0 ? Math.round((resolvedCount / total) * 100) : 0,
    avgFirstResponseMs: mean(frtMs),
    medianFirstResponseMs: median(frtMs),
    avgResolutionMs: mean(resolutionMs),
    medianResolutionMs: median(resolutionMs),
    slaFrtCompliancePct: respondedCount > 0 ? Math.round((withinSla / respondedCount) * 100) : null,
    slaTargetHours,
    avgCsatScore: avgCsat,
  };
}

// ─── Account health score ─────────────────────────────────────────────────────

export async function getClientHealthScore(
  clientId: string,
): Promise<import("@/types/support").ClientHealthScore> {
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 3600_000);

  // Single query — tickets and conversations were the same row set fetched twice
  // with different `select`s; sentiment is just another column on the same rows.
  const tickets = await prisma.supportConversation.findMany({
    where: { clientId, receivedAt: { gte: thirtyDaysAgo } },
    select: { status: true, priority: true, firstTriagedAt: true, receivedAt: true, sentiment: true },
  });
  const conversations = tickets;

  // Factor 1: time-to-triage performance (30 pts)
  const frtMs = tickets
    .filter((t) => t.firstTriagedAt)
    .map((t) => t.firstTriagedAt!.getTime() - t.receivedAt.getTime())
    .filter((ms) => ms >= 0);
  const avgFrt = frtMs.length > 0 ? frtMs.reduce((a, b) => a + b, 0) / frtMs.length : null;
  let frtScore = 20; // neutral when no data
  let frtNote = "No replies yet";
  if (avgFrt !== null) {
    const h = avgFrt / 3_600_000;
    if (h <= 1) { frtScore = 30; frtNote = `Avg ${(h * 60).toFixed(0)}m — excellent`; }
    else if (h <= 4) { frtScore = 20; frtNote = `Avg ${h.toFixed(1)}h — good`; }
    else if (h <= 24) { frtScore = 10; frtNote = `Avg ${h.toFixed(1)}h — needs work`; }
    else { frtScore = 0; frtNote = `Avg ${(h / 24).toFixed(1)}d — very slow`; }
  }

  // Factor 2: Resolution rate (25 pts) — closed or ignored count as resolved
  const total = tickets.length;
  const resolved = tickets.filter((t) => t.status === "CLOSED" || t.status === "IGNORED").length;
  const resRate = total > 0 ? (resolved / total) * 100 : null;
  let resScore = 18; // neutral when no data
  let resNote = "No tickets yet";
  if (resRate !== null) {
    if (resRate >= 80) { resScore = 25; resNote = `${Math.round(resRate)}% resolved`; }
    else if (resRate >= 70) { resScore = 18; resNote = `${Math.round(resRate)}% resolved`; }
    else if (resRate >= 50) { resScore = 10; resNote = `${Math.round(resRate)}% resolved`; }
    else { resScore = 4; resNote = `${Math.round(resRate)}% resolved — low`; }
  }

  // Factor 3: Sentiment (25 pts)
  const sentTotal = conversations.length;
  const negCount = conversations.filter((c) => c.sentiment === "NEGATIVE").length;
  const negPct = sentTotal > 0 ? (negCount / sentTotal) * 100 : null;
  let sentScore = 18; // neutral when no data
  let sentNote = "No conversations yet";
  if (negPct !== null) {
    if (negPct <= 10) { sentScore = 25; sentNote = `${Math.round(negPct)}% negative — healthy`; }
    else if (negPct <= 20) { sentScore = 18; sentNote = `${Math.round(negPct)}% negative`; }
    else if (negPct <= 35) { sentScore = 10; sentNote = `${Math.round(negPct)}% negative — elevated`; }
    else { sentScore = 3; sentNote = `${Math.round(negPct)}% negative — critical`; }
  }

  // Factor 4: Open urgency — count of still-open urgent/high conversations (20 pts)
  const urgentOpen = tickets.filter(
    (t) => t.status !== "CLOSED" && t.status !== "IGNORED" && (t.priority === "URGENT" || t.priority === "HIGH"),
  ).length;
  let urgScore: number;
  let urgNote: string;
  if (urgentOpen === 0) { urgScore = 20; urgNote = "No urgent/high open tickets"; }
  else if (urgentOpen === 1) { urgScore = 14; urgNote = `${urgentOpen} urgent/high ticket open`; }
  else if (urgentOpen <= 3) { urgScore = 7; urgNote = `${urgentOpen} urgent/high tickets open`; }
  else { urgScore = 0; urgNote = `${urgentOpen} urgent/high tickets open`; }

  const score = frtScore + resScore + sentScore + urgScore;
  const tier: import("@/types/support").ClientHealthScore["tier"] =
    score >= 75 ? "healthy" : score >= 50 ? "watch" : "at_risk";

  return {
    score,
    tier,
    factors: [
      { label: "First response", score: frtScore, maxScore: 30, note: frtNote },
      { label: "Resolution rate", score: resScore, maxScore: 25, note: resNote },
      { label: "Sentiment", score: sentScore, maxScore: 25, note: sentNote },
      { label: "Open urgency", score: urgScore, maxScore: 20, note: urgNote },
    ],
    computedAt: now.toISOString(),
  };
}

// ─── Batch ticket update ──────────────────────────────────────────────────────

export async function batchUpdateTickets(
  clientId: string,
  ticketIds: string[],
  data: Partial<{ status: TicketStatus; priority: TicketPriority; assignedTo: string }>,
): Promise<{ updated: number }> {
  const result = await prisma.supportTicket.updateMany({
    where: { id: { in: ticketIds }, clientId },
    data: {
      ...(data.status ? { status: toDbTicketStatus(data.status), ...(data.status === "resolved" ? { resolvedAt: new Date() } : {}) } : {}),
      ...(data.priority ? { priority: toDbTicketPriority(data.priority) } : {}),
      ...(data.assignedTo !== undefined ? { assignedTo: data.assignedTo || null } : {}),
    },
  });
  return { updated: result.count };
}

// ─── Connections ──────────────────────────────────────────────────────────────

export async function listConnections(clientId: string): Promise<Connection[]> {
  const rows = await prisma.accountConnection.findMany({
    where: { clientId },
    orderBy: { createdAt: "asc" },
  });
  return rows.map(serializeConnection);
}

export async function createConnection(
  clientId: string,
  data: {
    source: SupportSource;
    label: string;
    authMode: Connection["authMode"];
    health?: ConnectionHealth;
    secretRef?: string;
    nextStep?: string;
    scraperConfig?: Connection["scraperConfig"];
    /**
     * Never read mail from before this. Defaults to NOW, which is the half of Dan's ask about
     * future clients: connecting a mailbox used to pull whatever the adapter's rolling lookback
     * reached — 30 days by default — so Fellas' queue was 324 deep on the day it was connected.
     * Pass null explicitly to read whatever the mailbox still holds.
     */
    ingestFrom?: Date | string | null;
  },
): Promise<Connection> {
  if (data.scraperConfig) {
    const owner = await prisma.supportClient.findUnique({ where: { id: clientId }, select: { workspaceId: true } });
    if (owner) await assertImapHostsPublic(data.scraperConfig as Record<string, unknown>, owner.workspaceId);
  }
  const row = await prisma.accountConnection.create({
    data: {
      clientId,
      source: toDbSource(data.source),
      label: data.label,
      authMode: toDbAuthMode(data.authMode),
      health: data.health ? toDbHealth(data.health) : "NEEDS_SETUP",
      secretRef: data.secretRef ?? null,
      nextStep: data.nextStep ?? null,
      ingestFrom:
        data.ingestFrom === null ? null : data.ingestFrom ? new Date(data.ingestFrom) : new Date(),
      scraperConfig: data.scraperConfig
        ? (encryptScraperConfig(data.scraperConfig as Record<string, unknown>) as object)
        : undefined,
    },
  });
  return serializeConnection(row);
}

export async function updateConnection(
  connId: string,
  data: Partial<{
    label: string;
    authMode: Connection["authMode"];
    health: ConnectionHealth;
    secretRef: string;
    nextStep: string;
    scraperConfig: Connection["scraperConfig"];
    /** ISO date, or null to read whatever the mailbox still holds. */
    ingestFrom: string | null;
  }>,
): Promise<Connection> {
  // scraperConfig updates MERGE into the existing (decrypted) config rather than replace it.
  // The client never receives sensitive keys (serializeConnection strips them), so a partial
  // update — e.g. just changing syncIntervalMinutes — must not wipe the stored token/JSON.
  let scraperConfigUpdate: object | undefined;
  if (data.scraperConfig !== undefined) {
    const existing = await prisma.accountConnection.findUnique({
      where: { id: connId },
      select: { scraperConfig: true, client: { select: { workspaceId: true } } },
    });
    // Only the hosts this update sets: changing the sync interval doesn't re-check the rest (§429).
    if (existing) {
      await assertImapHostsPublic(data.scraperConfig as Record<string, unknown>, existing.client.workspaceId);
    }
    const merged = {
      ...(decryptScraperConfig(existing?.scraperConfig as Record<string, unknown> | null) ?? {}),
      ...(data.scraperConfig as Record<string, unknown>),
    };
    scraperConfigUpdate = encryptScraperConfig(merged) as object;
  }

  const row = await prisma.accountConnection.update({
    where: { id: connId },
    data: {
      ...(data.label !== undefined ? { label: data.label } : {}),
      ...(data.authMode !== undefined ? { authMode: toDbAuthMode(data.authMode) } : {}),
      ...(data.health !== undefined ? { health: toDbHealth(data.health) } : {}),
      ...(data.secretRef !== undefined ? { secretRef: data.secretRef } : {}),
      ...(data.nextStep !== undefined ? { nextStep: data.nextStep } : {}),
      ...(scraperConfigUpdate !== undefined ? { scraperConfig: scraperConfigUpdate } : {}),
      ...(data.ingestFrom !== undefined
        ? { ingestFrom: data.ingestFrom ? new Date(data.ingestFrom) : null }
        : {}),
    },
  });
  return serializeConnection(row);
}

export async function deleteConnection(connId: string): Promise<void> {
  await prisma.accountConnection.delete({ where: { id: connId } });
}

// ─── Draft Actions ────────────────────────────────────────────────────────────

export async function listDraftActions(clientId: string): Promise<DraftAction[]> {
  const rows = await prisma.draftSupportAction.findMany({
    where: { clientId },
    orderBy: { createdAt: "desc" },
  });
  return rows.map(serializeDraftAction);
}

export async function createDraftAction(
  clientId: string,
  data: {
    ticketId?: string;
    type: DraftType;
    title: string;
    body: string;
    status?: DraftAction["status"];
    risk?: DraftRisk;
  },
): Promise<DraftAction> {
  const row = await prisma.draftSupportAction.create({
    data: {
      clientId,
      ticketId: data.ticketId ?? null,
      type: toDbDraftType(data.type),
      title: data.title,
      body: data.body,
      status: data.status ? toDbDraftStatus(data.status) : "PENDING_APPROVAL",
      risk: data.risk ? toDbDraftRisk(data.risk) : "LOW",
    },
  });
  return serializeDraftAction(row);
}

export async function updateDraftAction(
  draftId: string,
  data: Partial<{
    status: DraftAction["status"];
    body: string;
    title: string;
    risk: DraftRisk;
  }>,
): Promise<DraftAction> {
  const row = await prisma.draftSupportAction.update({
    where: { id: draftId },
    data: {
      ...(data.status !== undefined ? { status: toDbDraftStatus(data.status) } : {}),
      ...(data.body !== undefined ? { body: data.body } : {}),
      ...(data.title !== undefined ? { title: data.title } : {}),
      ...(data.risk !== undefined ? { risk: toDbDraftRisk(data.risk) } : {}),
    },
  });
  return serializeDraftAction(row);
}

// ─── Workflow Rules ───────────────────────────────────────────────────────────

export async function listWorkflowRules(clientId: string): Promise<WorkflowRule[]> {
  const rows = await prisma.supportWorkflowRule.findMany({
    where: { clientId },
    orderBy: { createdAt: "asc" },
  });
  return rows.map(serializeWorkflowRule);
}

export async function createWorkflowRule(
  clientId: string,
  data: {
    name: string;
    when: string;
    then: string;
    requiresApproval?: boolean;
  },
): Promise<WorkflowRule> {
  const row = await prisma.supportWorkflowRule.create({
    data: {
      clientId,
      name: data.name,
      triggerText: data.when,
      actionsText: data.then,
      requiresApproval: data.requiresApproval ?? true,
    },
  });
  return serializeWorkflowRule(row);
}

const DEFAULT_WORKFLOW_RULES: Array<{ name: string; when: string; then: string; requiresApproval: boolean }> = [
  {
    name: "Bug report → ticket",
    when: 'Message contains "bug", "broken", "crash", or "not working", or triage tags the conversation as a bug',
    then: "Create a high-priority ticket tagged `bug`. Draft a response acknowledging the issue and asking for reproduction steps.",
    requiresApproval: true,
  },
  {
    name: "Billing query",
    when: 'Message contains "invoice", "charge", "refund", "payment", or "billing", or triage tags the conversation as billing',
    then: "Create a ticket tagged `billing`. Require human approval before sending any reply.",
    requiresApproval: true,
  },
  {
    name: "Negative sentiment → escalate",
    when: "Triage agent scores the conversation sentiment as negative, or message contains words like \"frustrated\", \"angry\", \"disappointed\", or \"terrible\"",
    then: "Set priority to urgent. Flag conversation as unread. Draft an empathetic apology response for approval.",
    requiresApproval: true,
  },
  {
    name: "Feature request",
    when: 'Message contains "feature", "wish", "could you add", "would love", or "suggestion", or triage tags the conversation as feature_request',
    then: "Tag conversation `feature-request`. Draft a warm acknowledgement thanking them for the feedback. No ticket needed unless priority is high.",
    requiresApproval: false,
  },
  {
    name: "Social mention (Reddit / Discord)",
    when: "Source is reddit or discord",
    then: "Summarise the context in the ticket title. Tag `social`. Set priority to normal. Draft a friendly, community-appropriate reply.",
    requiresApproval: true,
  },
  {
    name: "Low app review (≤2 stars) → urgent ticket",
    when: "Source is app_reviews and rating tag is 1 or 2 stars",
    then: "Create an urgent ticket. Flag for immediate follow-up response.",
    requiresApproval: false,
  },
  {
    name: "No reply after 48 hours",
    when: "A ticket has been open with no outbound message for 48 hours",
    then: "Flag ticket as awaiting-customer. Draft a gentle follow-up check-in message for approval.",
    requiresApproval: true,
  },
];

export async function seedDefaultWorkflowRules(clientId: string): Promise<void> {
  await prisma.supportWorkflowRule.createMany({
    data: DEFAULT_WORKFLOW_RULES.map((r) => ({
      clientId,
      name: r.name,
      triggerText: r.when,
      actionsText: r.then,
      requiresApproval: r.requiresApproval,
    })),
    skipDuplicates: true,
  });
}

export async function updateWorkflowRule(
  ruleId: string,
  data: Partial<{
    name: string;
    when: string;
    then: string;
    requiresApproval: boolean;
  }>,
): Promise<WorkflowRule> {
  const row = await prisma.supportWorkflowRule.update({
    where: { id: ruleId },
    data: {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.when !== undefined ? { triggerText: data.when } : {}),
      ...(data.then !== undefined ? { actionsText: data.then } : {}),
      ...(data.requiresApproval !== undefined
        ? { requiresApproval: data.requiresApproval }
        : {}),
    },
  });
  return serializeWorkflowRule(row);
}

export async function deleteWorkflowRule(ruleId: string): Promise<void> {
  await prisma.supportWorkflowRule.delete({ where: { id: ruleId } });
}

// ─── Audit Logs ───────────────────────────────────────────────────────────────

export async function listAuditLogs(clientId: string): Promise<AuditLog[]> {
  const rows = await prisma.supportAuditLog.findMany({
    where: { clientId },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return rows.map(serializeAuditLog);
}

export async function createAuditLog(
  clientId: string,
  data: {
    actor?: string;
    action: string;
    target?: string;
    metadata?: Record<string, unknown>;
  },
): Promise<AuditLog> {
  const row = await prisma.supportAuditLog.create({
    data: {
      clientId,
      actorId: data.actor ?? null,
      action: data.action,
      target: data.target ?? null,
      metadata: data.metadata ? (data.metadata as import("@prisma/client").Prisma.InputJsonValue) : undefined,
    },
  });
  return serializeAuditLog(row);
}

// ─── Monthly Reports ──────────────────────────────────────────────────────────

function serializeReport(row: {
  id: string;
  clientId: string;
  period: string;
  payload: import("@prisma/client").Prisma.JsonValue;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}): SupportReport {
  return {
    id: row.id,
    clientId: row.clientId,
    period: row.period,
    payload: (row.payload ?? {}) as unknown as SupportReportPayload,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listReports(clientId: string): Promise<SupportReport[]> {
  const rows = await prisma.supportReport.findMany({
    where: { clientId },
    orderBy: { createdAt: "desc" },
  });
  return rows.map(serializeReport);
}

export async function createReport(
  clientId: string,
  data: { period: string; payload: SupportReportPayload; createdBy?: string },
): Promise<SupportReport> {
  const row = await prisma.supportReport.create({
    data: {
      clientId,
      period: data.period,
      payload: data.payload as unknown as import("@prisma/client").Prisma.InputJsonValue,
      createdBy: data.createdBy ?? null,
    },
  });
  return serializeReport(row);
}

export async function updateReport(
  reportId: string,
  data: { period?: string; payload?: SupportReportPayload },
): Promise<SupportReport> {
  const row = await prisma.supportReport.update({
    where: { id: reportId },
    data: {
      ...(data.period !== undefined ? { period: data.period } : {}),
      ...(data.payload !== undefined
        ? { payload: data.payload as unknown as import("@prisma/client").Prisma.InputJsonValue }
        : {}),
    },
  });
  return serializeReport(row);
}

export async function deleteReport(reportId: string): Promise<void> {
  await prisma.supportReport.delete({ where: { id: reportId } });
}

export async function getReport(reportId: string): Promise<SupportReport | null> {
  const row = await prisma.supportReport.findUnique({ where: { id: reportId } });
  if (!row) return null;
  return serializeReport(row);
}

// ─── Workspace Members ────────────────────────────────────────────────────────

export async function listWorkspaceMembers(
  workspaceId: string,
  clientId?: string,
): Promise<{ id: string; name: string; email: string; role: string }[]> {
  const rows = await prisma.workspaceMember.findMany({
    where: { workspaceId, user: seedAccountUserWhere(), ...ACTIVE_MEMBER },
    // Only the fields the picker reads, never avatarImage (§430).
    include: { user: { select: { id: true, name: true, email: true } } },
  });
  const all = rows
    .filter((m) => !isSeedAccount({ email: m.user.email, name: m.user.name }))
    .map((m) => ({
      id: m.user.id,
      name: m.user.name ?? m.user.email,
      email: m.user.email,
      role: m.role,
    }));

  // When a Care client is given, scope to the devs assigned to that client — via Care
  // membership (SupportClientMembership) and/or the general dev↔client link (ClientAssignment
  // on the linked WorkspaceClient). Falls back to all members when nothing is assigned yet, so
  // the picker is never empty during setup.
  if (!clientId) return all;

  const client = await prisma.supportClient.findUnique({
    where: { id: clientId },
    select: { workspaceClientId: true },
  });

  const [memberships, assignments] = await Promise.all([
    prisma.supportClientMembership.findMany({ where: { clientId }, select: { userId: true } }),
    client?.workspaceClientId
      ? prisma.clientAssignment.findMany({ where: { clientId: client.workspaceClientId }, select: { userId: true } })
      : Promise.resolve([] as { userId: string }[]),
  ]);

  const assignedIds = new Set<string>([
    ...memberships.map((m) => m.userId),
    ...assignments.map((a) => a.userId),
  ]);
  if (assignedIds.size === 0) return all;
  return all.filter((m) => assignedIds.has(m.id));
}

// ─── Workflow rule evaluation ─────────────────────────────────────────────────
//
// Simple keyword/sentiment evaluator: each rule's triggerText is parsed for
// quoted phrases and sentiment keywords. If the conversation matches, the rule
// ROUTES the conversation — sets priority/issueType and moves it out of NEW into
// OPEN (so it surfaces in "Needs action"). It never replies or creates tickets.
// `requiresApproval` rules instead leave an internal note suggesting the action,
// so a human decides. Called non-blockingly after a new conversation is ingested.

const SENTIMENT_KEYWORDS = ["negative", "upset", "angry", "frustrated", "escalate"];

function extractTriggerKeywords(triggerText: string): string[] {
  // Pull out "quoted" phrases and bare words that look like match criteria
  const quoted = [...triggerText.matchAll(/"([^"]+)"/g)].map((m) => m[1].toLowerCase());
  // Also grab any standalone notable words not in stop-list
  const words = triggerText.toLowerCase().replace(/"[^"]*"/g, "").match(/\b[a-z]{4,}\b/g) ?? [];
  const stopWords = new Set(["when", "message", "contains", "with", "that", "have", "been", "from", "this", "will", "they", "their", "there", "about", "after"]);
  const bare = words.filter((w) => !stopWords.has(w));
  return [...new Set([...quoted, ...bare])];
}

function conversationMatchesRule(
  rule: { triggerText: string },
  conv: { subject: string; preview: string | null; tags: string[]; sentiment: string; source: string },
): boolean {
  const text = `${conv.subject} ${conv.preview ?? ""}`.toLowerCase();
  const trigger = rule.triggerText.toLowerCase();
  const keywords = extractTriggerKeywords(rule.triggerText);

  // Sentiment-based rules
  if (SENTIMENT_KEYWORDS.some((k) => trigger.includes(k))) {
    if (conv.sentiment === "NEGATIVE") return true;
  }

  // Source-based rules: "source is reddit", "source is discord", "source is app_reviews"
  const sourceRuleMatch = trigger.match(/source is ([\w_]+)/);
  if (sourceRuleMatch) {
    if (conv.source.toUpperCase() === sourceRuleMatch[1].toUpperCase()) return true;
  }

  // Rating-based rules: "rating tag is 1 or 2 stars", "≤2 stars"
  if (trigger.includes("rating") && (trigger.includes("≤") || trigger.includes("1 or 2") || trigger.includes("star"))) {
    if (conv.tags.some((t) => t === "rating:1" || t === "rating:2")) return true;
  }

  // Triage tag-based rules: "triage tags the conversation as bug", "triage tags ... as billing"
  if (trigger.includes("triage tag")) {
    const issueMatch = trigger.match(/\bas\s+(?:a\s+)?([\w_]+)/);
    if (issueMatch && conv.tags.includes(issueMatch[1])) return true;
  }

  // Keyword match — any trigger keyword found in conversation text
  return keywords.some((kw) => text.includes(kw));
}

export async function evaluateWorkflowRules(
  clientId: string,
  convId: string,
): Promise<void> {
  const [conv, rules] = await Promise.all([
    prisma.supportConversation.findUnique({
      where: { id: convId },
      select: { subject: true, preview: true, tags: true, sentiment: true, source: true, priority: true, status: true, firstTriagedAt: true },
    }),
    prisma.supportWorkflowRule.findMany({ where: { clientId }, orderBy: { createdAt: "asc" } }),
  ]);
  if (!conv || rules.length === 0) return;

  const PRIORITY_ORDER: Record<string, number> = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 };

  for (const rule of rules) {
    if (!conversationMatchesRule(rule, conv)) continue;

    // Don't fire the same rule twice for the same conversation (marker tag).
    const firedTag = `rule:${rule.name}`;
    if (conv.tags.includes(firedTag)) continue;

    const rulePriority = deriveConversationPriority(rule.name, conv.sentiment);

    if (!rule.requiresApproval) {
      // Auto-route: tag it, raise priority if the rule implies more urgency, and move
      // out of NEW so it lands in "Needs action".
      const raisePriority = (PRIORITY_ORDER[rulePriority] ?? 2) < (PRIORITY_ORDER[conv.priority] ?? 2);
      await prisma.supportConversation.update({
        where: { id: convId },
        data: {
          tags: { push: [firedTag, rule.name] },
          issueType: rule.name,
          ...(raisePriority ? { priority: rulePriority } : {}),
          ...(conv.status === "NEW"
            ? { status: "OPEN", ...(conv.firstTriagedAt === null ? { firstTriagedAt: new Date() } : {}) }
            : {}),
        },
      });
      await createAuditLog(clientId, {
        actor: "agent:rules",
        action: "rule_routed",
        target: convId,
        metadata: { rule: rule.name, priority: rulePriority },
      });
    } else {
      // Suggest-only: leave an internal note for a human to action (no auto-route).
      await prisma.supportConversation.update({
        where: { id: convId },
        data: { tags: { push: firedTag } },
      });
      await addConversationNote(convId, {
        authorId: "agent:rules",
        body: `Rule "${rule.name}" matched — suggested action: ${rule.actionsText}`,
      });
    }

    // Only fire the first matching rule per sync (avoid a cascade).
    break;
  }
}

function deriveConversationPriority(ruleName: string, sentiment: string): PrismaConversationPriority {
  const name = ruleName.toLowerCase();
  if (name.includes("urgent") || name.includes("critical")) return "URGENT";
  if (name.includes("bug") || name.includes("high") || sentiment === "NEGATIVE") return "HIGH";
  return "NORMAL";
}
