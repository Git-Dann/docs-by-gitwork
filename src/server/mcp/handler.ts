// MCP JSON-RPC handler for the in-app Streamable HTTP route at /api/mcp.
//
// Hand-rolled (no MCP SDK dep) because:
//   • Tools-only servers need just three methods: initialize, tools/list, tools/call.
//   • Stateless POST-per-call fits Vercel serverless perfectly — no sessions,
//     no SSE, no long-lived connections.
//   • Calling server modules directly (listDerivedClients, createTask, …)
//     keeps the user's EffectiveUser in scope so per-user permissions
//     (ClientAssignment / canManageClients / canSeeAllClients) apply
//     automatically — same path the Foundry UI uses.
//
// Each tool returns {content: [{type:"text", text:...}], isError?: boolean}
// per MCP spec; we serialise structured data as JSON in the text block, which
// Claude reads natively.

import { z, ZodError } from "zod";
import {
  DocumentType,
  DocumentStatus,
  type WorkspaceClientStatus,
  type WikiMonitorType,
  type WikiPageType,
  type Prisma as PrismaTypes,
} from "@prisma/client";
import { buildGitworkPressTemplate, pressBodyOptions } from "@/server/documents/press-template";
import { pressCoverFor } from "@/lib/doc-theme";
import { MAX_PRESS_BYTES, PressBodyRefused, setPressBody } from "@/server/documents/press-body";
import { DOCUMENT_TYPES, PRESS_COVERS } from "@/types/proposal";
import { documentHref } from "@/lib/document-href";

import { stripHeavyMedia, textResult, type ToolCallResult, type ToolDef } from "@/server/mcp/tool-kit";
import { DOCUMENT_TOOLS } from "@/server/mcp/document-tools";
import { buildDispatchTools } from "@/server/mcp/dispatch-tools";
import { buildKnowledgeTools } from "@/server/mcp/knowledge-tools";
import { buildPeopleTools } from "@/server/mcp/people-tools";
import { buildBackstageTools } from "@/server/mcp/backstage-tools";
import { buildHrTools } from "@/server/mcp/hr-tools";
import { buildStudioTools } from "@/server/mcp/studio-tools";
import { buildDocsTools } from "@/server/mcp/docs-tools";
import { buildPressTools } from "@/server/mcp/press-tools";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { isAtLeast, isExternalRole } from "@/types/auth";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { seedAccountUserWhere } from "@/server/seed-accounts";
import { canReachDocument, documentScopeWhere } from "@/server/mcp/document-scope";
import {
  assertCan,
  assertInternal,
  allowedDocTypesForUser,
  canManageClients,
  canManageCode,
  canManageDocs,
  canGenerateAi,
  canManagePulse,
  canManageStarters,
  canManageSupport,
  canSeeAllClients,
  canViewClientFinancials,
  canViewDocs,
  ForbiddenError,
  UnauthorizedError,
} from "@/server/auth/effective-user";
import {
  addWikiCostItem,
  deleteWikiCostItem,
  loadWikiCosts,
  setWikiCostsEnabled,
  updateWikiCostItem,
  updateWikiCostSettings,
  type CostItemInput,
} from "@/server/wiki-costs";
import { buildCostReadout } from "@/lib/wiki-costs";
import {
  createWikiComparison,
  deleteWikiComparison,
  loadWikiComparisons,
  setWikiComparisonsEnabled,
  updateWikiComparison,
} from "@/server/wiki-comparisons";
import { setWikiTextPagesEnabled } from "@/server/wiki-text-pages";
import {
  COMPARISON_LIMITS,
  addColumns as addComparisonColumns,
  addRows as addComparisonRows,
  cellToText as comparisonCellToText,
  cellsByTitle as comparisonCellsByTitle,
  comparisonLimitError,
  findColumn as findComparisonColumn,
  findRow as findComparisonRow,
  isPublishable as isPublishableComparison,
  parseCellValue as parseComparisonCellValue,
  parseComparisonContent,
  removeColumn as removeComparisonColumn,
  setCell as setComparisonCell,
  updateColumn as updateComparisonColumn,
  type ComparisonContent,
} from "@/lib/wiki-comparisons";
import type { WikiComparison } from "@/types/wiki-comparisons";
import { setWikiBoardEnabled } from "@/server/wiki-board";
import { setWikiInsightsEnabled } from "@/server/wiki-insights";
import { setWikiEstimatesEnabled } from "@/server/wiki-estimates";
import {
  setWikiDeliveryEnabled,
  setWikiTeamEnabled,
  setWikiRoundupEnabled,
  setWikiSupportEnabled,
} from "@/server/wiki-support";
import { setWikiMeetingsEnabled } from "@/server/wiki-meetings";
import { setWikiPlatformsEnabled } from "@/server/wiki-platforms";
import { setWikiMetricsConfig } from "@/server/wiki-metrics";
import { listStarters, getStarterBySlug, recordStarterUsage } from "@/server/starters";
import { buildSkillMarkdown } from "@/server/starters-package";
import { runAgentScan, buildAgentVerdict } from "@/server/pulse-agent";
import { getFindingStates } from "@/server/pulse-findings";
import { scanFixFacts } from "@/server/pulse-fix-facts";
import { canViewPulseScan, createPulseScanRecord, getPulseScan, listPulseScans, runAnalysis } from "@/server/pulse";
import { isDatabaseError } from "@/lib/api-response";
import { after } from "next/server";
import type { CheckCategory } from "@/server/pulse-checks/categories";
import {
  listDerivedClients,
  createClientRecord,
  updateClientRecord,
  setClientStatus,
  createClientPlatform,
  createClientDesign,
  getDerivedClientDetail,
  setClientProductTeam,
} from "@/server/clients";
import { listConversations, listSupportClients } from "@/server/support";
import { createMonitor, loadWikiMonitors } from "@/server/wiki-monitors";
import { MONITOR_ENVIRONMENT_VALUES } from "@/lib/monitor-environment";
import { assertMonitorWriterFor, buildMonitorTools } from "./monitor-tools";
import { buildRequestTools } from "./request-tools";
import { buildResourceUpdateTools } from "./resource-update-tools";
import { buildWikiContentTools } from "./wiki-content-tools";
import { buildClientWorkTools } from "./client-work-tools";
import { buildIntegrationTools } from "./integration-tools";
import { buildPlanningTools } from "./planning-tools";
import { buildDeliveryKitTools } from "./delivery-kit-tools";
import { getOrCreateWiki, upsertWikiPage, deleteWikiPage, addCourseRequest, listCourseRequests, addChangelogEntry, setWikiIntakeEnabled } from "@/server/wiki";
import { setLaunchpadEnabled } from "@/server/launchpad";
import { setWikiUpdatesEnabled } from "@/server/wiki-updates";
import { setWikiDocumentsEnabled } from "@/server/wiki-documents";
import { setWikiMonitorsEnabled } from "@/server/wiki-monitors";
import { setWikiCodeHandoverEnabled } from "@/server/wiki-code";
import {
  assignedClientIds,
  listTasks,
  getTask,
  createTask,
  updateTask,
  addTaskComment,
  deleteTask,
  moveTask,
  batchUpdateTasks,
} from "@/server/tasks";
import { listFeatureBlocks, createFeatureBlock, updateFeatureBlock, deleteFeatureBlock } from "@/server/feature-blocks";
import { parseBoardColumns } from "@/lib/tasks/board-columns";
import { proposalListSelectFor, serializeProposalListItem } from "@/server/proposals";
import { listClientMeetings, meetingOpenTo, reassignMeetingClient } from "@/server/meetings";
import { assertClientAccess } from "@/server/client-assignments";
import { clientTeam } from "@/server/client-team";
import { createWithDocumentNumber, updateDocument } from "@/server/documents";
import { UNREAD_WHY } from "@/lib/pulse-unread";
import { projectViewer } from "@/server/pulse-project-access";
import { prisma } from "@/lib/prisma";
import { currentPlacementWhere, isCurrentPlacement } from "@/lib/staff";
import { createRelease, deleteRelease, listReleases, updateRelease } from "@/server/releases";
import { createProject, getClientProject, listClientProjects } from "@/server/projects";
import { PROJECT_LIMITS, PROJECT_STATUSES, PROJECT_STATUS_LABELS, percentText } from "@/lib/project-budget";
import { formatMoney } from "@/lib/money";
import { findReleaseByVersion, releaseLabel } from "@/lib/tasks/releases";
import { ensureBaseRecords } from "@/server/bootstrap";
import { mcpToolAllowed, mcpToolRefusal, mcpToolUse, mcpWorkspaceModules } from "@/server/mcp/tool-modules";
import { listedTool } from "@/server/mcp/tool-annotations";
import { assertWorkspaceUsable, isWorkspaceGateError } from "@/server/workspaces/gate";
import { workspaceHasModule } from "@/lib/workspace-modules";
import { DEFAULT_PROPOSAL_METADATA } from "@/lib/default-template";
import { resolveDocumentOwnerName } from "@/lib/document-owner";
import { loadWorkspaceBrand } from "@/server/workspace-identity";
import { LEAD_STAGES } from "@/lib/crm/lead-stage-engine";
import { forgeApplyBodySchema, forgePlanBodySchema } from "@/lib/forge-import/schemas";
import { renderForgePlanMarkdown } from "@/lib/forge-import/report";
import { applyForgeImport, planForgeImport } from "@/server/forge-import";
import { activeDevCount } from "@/lib/client-developers";
import { applySheetsToBoard, planSheetsToBoard } from "@/server/sheets-to-board";

// ── JSON-RPC envelope ──────────────────────────────────────────────────────

type JsonRpcId = string | number | null;

export type JsonRpcRequest = {
  jsonrpc: "2.0";
  id?: JsonRpcId;
  method: string;
  params?: unknown;
};

export type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: JsonRpcId; result: unknown }
  | { jsonrpc: "2.0"; id: JsonRpcId; error: { code: number; message: string; data?: unknown } };

const ERR_INVALID_REQUEST = -32600;
const ERR_METHOD_NOT_FOUND = -32601;
const ERR_INVALID_PARAMS = -32602;
const ERR_INTERNAL = -32603;

const PROTOCOL_VERSION = "2025-06-18";
// `name` is the stable machine id; `title` is the human-facing connector name Claude shows.
const SERVER_INFO = { name: "foundry", title: "Foundry by Gitwork", version: "0.2.0" };

// Server-level guidance Claude reads on connect (MCP `instructions`) — orients it to what the
// Foundry connector offers so it reaches for the right tool/prompt without prompting.
const SERVER_INSTRUCTIONS =
  "Foundry by Gitwork — Gitwork's design-and-build agency platform. Use these tools to work with " +
  "the workspace on the signed-in user's behalf (their permissions apply): list/create clients, " +
  "list/create/update tasks, list members, search Scribe meeting notes, create documents " +
  "(proposals/SOW/SLA/HANDOVER/…) and then fill in their content with update_document, add/list " +
  "a client's uptime monitors (add_monitor/list_monitors), and run " +
  "or fetch Pulse production-readiness scans. Foundry Starters " +
  "(reusable prompts/skills/kits) are exposed as MCP prompts — list them with prompts/list and " +
  "pull one in with prompts/get. Prefer resolving a client by slug; use list_members for assignee ids.";


// ── tool shapes ────────────────────────────────────────────────────────────

/**
 * The text an error may show the caller. A Prisma message names tables, columns and query
 * shapes, so it stays in the logs and the caller gets a generic line, as `fromError` does for
 * the REST routes (§430). Other messages are sentences written for the person and are kept.
 */
function safeErrorMessage(err: unknown, fallback = "Internal error."): string {
  if (isDatabaseError(err)) {
    console.error("[mcp] database error:", err);
    return "Something went wrong on our side. It has been logged.";
  }
  return err instanceof Error ? err.message : err == null ? fallback : String(err);
}

function errorResult(err: unknown): ToolCallResult {
  const message = safeErrorMessage(err);
  return {
    isError: true,
    content: [{ type: "text", text: `Error: ${message}` }],
  };
}

/** Resolve a client by id, slug, or fuzzy name against the user's visible scope. */
async function resolveClient(
  user: EffectiveUser,
  input: string,
): Promise<{ id: string; slug: string; name: string }> {
  const needle = input.trim();
  if (!needle) throw new Error("Client identifier is required.");

  // Every status, not only ACTIVE (the list's default): a tool that takes a client must be able
  // to reach an archived one or a lead, or set_client_status can never bring one back and
  // create_client's "already exists" points at a client nothing can find (Coachman, Dec 2026).
  const result = await listDerivedClients(user.workspaceId, { search: undefined, status: "ALL" });
  let clients = result.clients;
  if (!canSeeAllClients(user)) {
    const allowed = new Set(await assignedClientIds(user));
    clients = clients.filter((c) => allowed.has(c.id));
  }

  // cuid → exact id match against the visible scope. Falls through to name
  // matching if it doesn't hit (e.g. a stale id from a previous session).
  if (/^c[a-z0-9]{20,}$/i.test(needle)) {
    const byId = clients.find((c) => c.id === needle);
    if (byId) return { id: byId.id, slug: byId.slug, name: byId.name };
  }

  const slugMatch = clients.find((c) => c.slug === needle.toLowerCase());
  if (slugMatch) return { id: slugMatch.id, slug: slugMatch.slug, name: slugMatch.name };

  const exactName = clients.find((c) => c.name.toLowerCase() === needle.toLowerCase());
  if (exactName) return { id: exactName.id, slug: exactName.slug, name: exactName.name };

  const partial = clients.filter(
    (c) =>
      c.name.toLowerCase().includes(needle.toLowerCase()) ||
      c.slug.includes(needle.toLowerCase()),
  );
  if (partial.length === 1) {
    return { id: partial[0].id, slug: partial[0].slug, name: partial[0].name };
  }
  // A partial match that's one current client and some old ones means the current one.
  const activePartial = partial.filter((c) => c.status === "ACTIVE");
  if (activePartial.length === 1) {
    return { id: activePartial[0].id, slug: activePartial[0].slug, name: activePartial[0].name };
  }
  if (partial.length > 1) {
    throw new Error(
      `"${input}" matched ${partial.length} clients (${partial.map((p) => p.slug).join(", ")}). Pass an exact slug.`,
    );
  }
  throw new Error(`No client matches "${input}". Use list_clients to see what's visible.`);
}

/** Resolve a Care client (SupportClient — distinct from the Portal WorkspaceClient) by id,
 *  slug, or fuzzy name against the user's visible Care scope. */
async function resolveSupportClient(
  user: EffectiveUser,
  input: string,
): Promise<{ id: string; name: string }> {
  const needle = input.trim();
  if (!needle) throw new Error("Care client identifier is required.");
  const clients = await listSupportClients(user.workspaceId, user);
  const lower = needle.toLowerCase();

  const byId = clients.find((c) => c.id === needle);
  if (byId) return { id: byId.id, name: byId.name };
  const bySlug = clients.find((c) => c.slug === lower);
  if (bySlug) return { id: bySlug.id, name: bySlug.name };
  const exactName = clients.find((c) => c.name.toLowerCase() === lower);
  if (exactName) return { id: exactName.id, name: exactName.name };

  const partial = clients.filter(
    (c) => c.name.toLowerCase().includes(lower) || c.slug.includes(lower),
  );
  if (partial.length === 1) return { id: partial[0].id, name: partial[0].name };
  if (partial.length > 1) {
    throw new Error(
      `"${input}" matched ${partial.length} Care clients (${partial.map((p) => p.slug).join(", ")}). Pass an exact slug.`,
    );
  }
  throw new Error(`No Care client matches "${input}".`);
}

// ── tool definitions ───────────────────────────────────────────────────────

const TASK_STATUS = z.enum(["BACKLOG", "TODO", "DOING", "IN_REVIEW", "UI_DONE", "DONE"]);
const TASK_PRIORITY = z.enum(["LOW", "MEDIUM", "HIGH"]);
const TASK_LABEL = z.enum(["BACKEND", "FRONTEND", "UI_UX", "RESEARCH", "DESIGN", "SUPPORT"]);

// Zod schemas — runtime validation only. JSON Schema for tools/list is
// hand-written below to keep tooling output stable across zod versions.

const listClientsSchema = z.object({
  search: z.string().optional(),
  status: z.enum(["ACTIVE", "LEAD", "PENDING_REVIEW", "INACTIVE", "ARCHIVED", "ALL"]).optional(),
});

const WORKSPACE_CLIENT_STATUS_VALUES = [
  "ACTIVE",
  "LEAD",
  "PENDING_REVIEW",
  "INACTIVE",
  "ARCHIVED",
] as const;
// One list for every stage surface — see LEAD_STAGES in lead-stage-engine.ts.
const LEAD_STAGE_VALUES = LEAD_STAGES;
const ENGAGEMENT_TYPE_VALUES = ["FIXED_SCOPE", "PHASED", "ROLLING", "RETAINER"] as const;

// Full editable client field set — mirrors buildContactData in src/server/clients.ts so anything
// the Portal Edit-client modal can set is settable via MCP. Shared by create + update.
const clientContactShape = {
  website: z.string().optional(),
  addressLine1: z.string().optional(),
  addressLine2: z.string().optional(),
  city: z.string().optional(),
  county: z.string().optional(),
  postcode: z.string().optional(),
  country: z.string().optional(),
  notes: z.string().optional(),
  primaryContactName: z.string().optional(),
  primaryContactEmail: z.string().optional(),
  primaryContactPhone: z.string().optional(),
  invoiceEmail: z.string().optional(),
  legalCompanyName: z.string().optional(),
  companyNumber: z.string().optional(),
  vatNumber: z.string().optional(),
  googleDriveFolderUrl: z.string().optional(),
  clickupUrl: z.string().optional(),
  retainerDays: z.coerce.number().int().min(0).max(31).nullable().optional(),
  retainerDaysUsed: z.coerce.number().int().min(0).max(31).nullable().optional(),
  // Engagement shape + project/proposal end date (fixed/phased have an end; rolling/retainer ongoing).
  engagementType: z.enum(ENGAGEMENT_TYPE_VALUES).nullable().optional(),
  endDate: z.string().nullable().optional(),
  // Lead fields (client is a LEAD) + paused-client fields (INACTIVE).
  leadSource: z.string().nullable().optional(),
  leadStage: z.enum(LEAD_STAGE_VALUES).nullable().optional(),
  leadValue: z.coerce.number().int().min(0).max(100_000_000).nullable().optional(),
  leadValueCurrency: z.string().max(3).nullable().optional(),
  leadFollowUpAt: z.string().nullable().optional(),
  resumeAt: z.string().nullable().optional(),
  pauseNote: z.string().nullable().optional(),
} as const;

const createClientSchema = z.object({
  name: z.string().min(1),
  status: z.enum(WORKSPACE_CLIENT_STATUS_VALUES).optional(),
  ...clientContactShape,
});

const updateClientSchema = z.object({
  client: z.string().min(1),
  name: z.string().min(1).optional(),
  ...clientContactShape,
});

const setClientStatusSchema = z.object({
  client: z.string().min(1),
  status: z.enum(WORKSPACE_CLIENT_STATUS_VALUES),
  resumeAt: z.string().optional(),
  pauseNote: z.string().optional(),
});

const addDesignSchema = z.object({
  client: z.string().min(1),
  name: z.string().min(1),
  url: z.string().optional(),
  notes: z.string().optional(),
});

const addPlatformSchema = z.object({
  client: z.string().min(1),
  name: z.string().min(1),
  platformType: z.string().optional(),
  url: z.string().optional(),
  stagingUrl: z.string().optional(),
  repoUrl: z.string().optional(),
  notes: z.string().optional(),
  featuredInWiki: z.boolean().optional(),
});

const listPlatformsSchema = z.object({ client: z.string().min(1) });

const MONITOR_TYPE_VALUES = ["HTTP", "TCP", "HEARTBEAT"] as const;

const addMonitorSchema = z.object({
  client: z.string().min(1),
  name: z.string().min(1),
  type: z.enum(MONITOR_TYPE_VALUES),
  // A heartbeat has no address: Foundry gives it a ping URL.
  target: z.string().default(""),
  method: z.string().optional(),
  expectedStatus: z.number().int().min(100).max(599).nullable().optional(),
  keyword: z.string().max(200).nullable().optional(),
  degradedMs: z.number().int().min(1).max(120000).nullable().optional(),
  intervalMinutes: z.number().int().min(1).max(1440).optional(),
  environment: z.enum(MONITOR_ENVIRONMENT_VALUES).optional(),
  graceMinutes: z.number().int().min(1).max(1440).optional(),
}).refine((v) => v.type === "HEARTBEAT" || v.target.trim().length > 0, {
  message: "An HTTP or TCP monitor needs a target.",
  path: ["target"],
});

const listMonitorsSchema = z.object({ client: z.string().min(1) });

// ── course requests ──
const COURSE_REQUEST_STATUS_VALUES = ["NEW", "SENT", "ADDED", "REJECTED"] as const;

const createCourseRequestSchema = z.object({
  client: z.string().min(1),
  courseName: z.string().min(1).max(300),
  country: z.string().max(120).nullable().optional(),
  notes: z.string().max(4000).nullable().optional(),
  status: z.enum(COURSE_REQUEST_STATUS_VALUES).optional(),
  requestedBy: z.string().max(200).nullable().optional(),
});

const listCourseRequestsSchema = z.object({
  client: z.string().min(1),
  search: z.string().max(300).optional(),
  status: z.enum(COURSE_REQUEST_STATUS_VALUES).optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

// ── wiki pages ──
const WIKI_PAGE_TYPE_VALUES = [
  "IA_GUIDE",
  "DEV_API_GUIDE",
  "API_DOCS",
  "ARCHITECTURE",
  "RUNBOOK",
  "DATA_MODEL",
  "APP_STORE_IOS",
  "APP_STORE_ANDROID",
  "APP_STORE_FIRESTICK",
  "SYSTEM_STATUS",
  "CUSTOM",
] as const;
// Page content is a markdown string for prose pages, or a structured object/array for the few
// structured types (e.g. API_DOCS → { endpoints: [...] }). Accept any of them.
const wikiPageContentSchema = z.union([
  z.string(),
  z.record(z.string(), z.unknown()),
  z.array(z.unknown()),
]);
const listWikiSchema = z.object({ client: z.string().min(1) });

/* ─────────────────────────────── running costs ─────────────────────────────── */

const costTierArg = z.object({
  upToUsers: z.number().int().min(1).max(100_000_000).nullable(),
  amountMonthly: z.number().finite().min(0),
  label: z.string().trim().max(60).nullable().optional(),
});

const getRunningCostsSchema = z.object({
  client: z.string().min(1),
  atUsers: z.number().int().min(0).max(100_000_000).optional(),
});

const setCostLineSchema = z.object({
  client: z.string().min(1),
  name: z.string().trim().min(1).max(120),
  vendor: z.string().trim().max(80).nullable().optional(),
  kind: z.enum(["FLAT", "PER_USER", "METERED", "STEPPED"]).optional(),
  amountMonthly: z.number().finite().min(0).nullable().optional(),
  amountAnnual: z.number().finite().min(0).nullable().optional(),
  unitLabel: z.string().trim().max(40).nullable().optional(),
  includedUnits: z.number().finite().min(0).nullable().optional(),
  unitPrice: z.number().finite().min(0).nullable().optional(),
  unitsPerUser: z.number().finite().min(0).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  included: z.boolean().optional(),
  tiers: z.array(costTierArg).max(20).optional(),
});

const deleteCostLineSchema = z.object({
  client: z.string().min(1),
  name: z.string().trim().min(1).max(120),
});

const setRunningCostsSettingsSchema = z.object({
  client: z.string().min(1),
  currency: z.string().trim().length(3).optional(),
  headlineUsers: z.number().int().min(0).max(100_000_000).optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  enabled: z.boolean().optional(),
});
const getTextPageSchema = z.object({
  client: z.string().min(1),
  page: z.string().min(1).max(200),
});
const getWikiPageSchema = z.object({
  client: z.string().min(1),
  type: z.enum(WIKI_PAGE_TYPE_VALUES),
});
const upsertWikiPageSchema = z.object({
  client: z.string().min(1),
  type: z.enum(WIKI_PAGE_TYPE_VALUES),
  title: z.string().min(1).max(200),
  content: wikiPageContentSchema.optional(),
});
const deleteWikiPageSchema = z.object({
  client: z.string().min(1),
  type: z.enum(WIKI_PAGE_TYPE_VALUES),
});

const listTasksSchema = z.object({
  client: z.string().optional(),
  status: TASK_STATUS.optional(),
  assigneeId: z.string().optional(),
  q: z.string().trim().min(1).max(200).optional(),
  includeArchived: z.boolean().optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

const getTaskSchema = z.object({ taskId: z.string().min(1) });

const commentTaskSchema = z.object({
  taskId: z.string().min(1),
  body: z.string().min(1).max(10000),
});

const createTaskSchema = z.object({
  client: z.string(),
  title: z.string().min(1).max(200),
  description: z.string().max(10000).optional(),
  acceptanceCriteria: z.string().max(10000).optional(),
  status: TASK_STATUS.optional(),
  priority: TASK_PRIORITY.optional(),
  assigneeIds: z.array(z.string()).optional(),
  dueDate: z.string().optional(),
  featureBlockId: z.string().optional(),
  release: z.string().max(80).optional(),
  itemType: z.enum(["feature", "subitem", "bug", "feedback", ""]).optional(),
  tier: z.enum(["free", "premium", "scoping", ""]).optional(),
  area: z.string().max(80).optional(),
  estimateHours: z.number().min(0).max(10000).optional(),
  productCard: z.string().max(200).optional(),
  list: z.string().max(80).optional(),
  category: z.string().max(200).optional(),
  parentTaskId: z.string().min(1).optional(),
  label: TASK_LABEL.optional(),
  project: z.string().max(200).optional(),
});

const updateTaskSchema = z.object({
  taskId: z.string(),
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(10000).optional(),
  acceptanceCriteria: z.string().max(10000).optional(),
  status: TASK_STATUS.optional(),
  priority: TASK_PRIORITY.optional(),
  assigneeIds: z.array(z.string()).optional(),
  featureBlockId: z.string().optional(),
  release: z.string().max(80).optional(),
  dueDate: z.string().optional(),
  itemType: z.enum(["feature", "subitem", "bug", "feedback", ""]).optional(),
  tier: z.enum(["free", "premium", "scoping", ""]).optional(),
  area: z.string().max(80).optional(),
  estimateHours: z.number().min(0).max(10000).optional(),
  productCard: z.string().max(200).optional(),
  list: z.string().max(80).optional(),
  flag: z.boolean().optional(),
  flagNote: z.string().max(500).optional(),
  category: z.string().max(200).optional(),
  label: z.union([TASK_LABEL, z.literal("")]).optional(),
  project: z.string().max(200).optional(),
  archived: z.boolean().optional(),
  blockedReason: z.string().max(2000).optional(),
});

/** An ISO date, or "" to clear it (update tools only). */
const ISO_DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Use an ISO date, e.g. 2026-12-01.");
const isoDayOrClear = z.union([z.literal(""), ISO_DAY]);
const taskIdSchema = z.object({ taskId: z.string().min(1) }).strict();
const listCategoriesSchema = z.object({ client: z.string() }).strict();
const createCategorySchema = z
  .object({
    client: z.string(),
    name: z.string().trim().min(1).max(160),
    description: z.string().max(2000).optional(),
    startDate: ISO_DAY.optional(),
    endDate: ISO_DAY.optional(),
    color: z.string().max(20).optional(),
  })
  .strict()
  .refine((v) => !v.startDate || !v.endDate || new Date(v.endDate) >= new Date(v.startDate), {
    message: "The end date must be on or after the start date.",
  });
const updateCategorySchema = z
  .object({
    client: z.string(),
    category: z.string().min(1).max(200),
    name: z.string().trim().min(1).max(160).optional(),
    description: z.string().max(2000).optional(),
    startDate: isoDayOrClear.optional(),
    endDate: isoDayOrClear.optional(),
    color: z.string().max(20).optional(),
  })
  .strict();
const deleteCategorySchema = z.object({ client: z.string(), category: z.string().min(1).max(200) }).strict();
const moveTaskSchema = z
  .object({
    taskId: z.string().min(1),
    status: TASK_STATUS.optional(),
    column: z.string().max(80).optional(),
    position: z.enum(["top", "bottom"]).optional(),
  })
  .strict()
  .refine((v) => v.status !== undefined || Boolean(v.column?.trim()), { message: "Pass a status, a column, or both." });
const bulkUpdateTasksSchema = z
  .object({
    taskIds: z.array(z.string().min(1)).min(1).max(200),
    status: TASK_STATUS.optional(),
    priority: TASK_PRIORITY.optional(),
    assigneeIds: z.array(z.string()).optional(),
    dueDate: isoDayOrClear.optional(),
    category: z.string().max(200).optional(),
    release: z.string().max(80).optional(),
    archived: z.boolean().optional(),
  })
  .strict();
const updateReleaseSchema = z
  .object({
    client: z.string(),
    release: z.string().min(1).max(80),
    version: z.string().trim().min(1).max(40).optional(),
    name: z.string().trim().max(120).optional(),
    startDate: isoDayOrClear.optional(),
    endDate: isoDayOrClear.optional(),
    hidden: z.boolean().optional(),
  })
  .strict();
const deleteReleaseSchema = z.object({ client: z.string(), release: z.string().min(1).max(80) }).strict();

const listReleasesSchema = z.object({ client: z.string() });
const listProjectsSchema = z.object({ client: z.string() });
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Use an ISO date, e.g. 2026-12-01.");
const createProjectSchema = z
  .object({
    client: z.string(),
    name: z.string().trim().min(1).max(PROJECT_LIMITS.name),
    startDate: isoDay,
    endDate: isoDay.optional(),
    status: z.enum(PROJECT_STATUSES).optional(),
    documentId: z.string().cuid().optional(),
    budgetAmount: z.number().finite().positive().max(PROJECT_LIMITS.budget).optional(),
    budgetCurrency: z.string().regex(/^[A-Z]{3}$/).optional(),
  })
  .strict()
  .refine((v) => !v.endDate || new Date(v.endDate) >= new Date(v.startDate), { message: "The end date must be on or after the start date." })
  .refine((v) => !(v.documentId && v.budgetAmount != null), { message: "A linked document sets the budget. Pass a document or a budget, not both." });
function releaseCreateMcpParse(args: unknown) {
  const parsed = createReleaseSchema.parse(args);
  for (const d of [parsed.startDate, parsed.endDate]) {
    if (d !== undefined && Number.isNaN(new Date(d).getTime())) throw new Error(`"${d}" isn't a date. Use ISO, e.g. 2026-12-01.`);
  }
  if (parsed.startDate && parsed.endDate && new Date(parsed.endDate) < new Date(parsed.startDate)) {
    throw new Error("The end date must be on or after the start date.");
  }
  return parsed;
}
const createReleaseSchema = z.object({
  client: z.string(),
  version: z.string().trim().min(1).max(40),
  name: z.string().trim().max(120).optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

/**
 * A release named by an MCP caller: its id, or its version ("v2.0.0", or "2.0.0" for "v2.0.0").
 * '' detaches. A version that matches no release, or more than one, is an error naming the
 * releases there are, never a guess.
 */
async function resolveReleaseRef(user: EffectiveUser, clientId: string, ref: string): Promise<string | null> {
  if (ref.trim() === "") return null;
  const releases = await listReleases(user, clientId);
  const byId = releases.find((r) => r.id === ref.trim());
  if (byId) return byId.id;
  const match = findReleaseByVersion(releases, ref);
  if (match) return match.id;
  const known = releases.map((r) => r.version).join(", ") || "none yet";
  throw new Error(`No single release matches "${ref}". This client's releases: ${known}.`);
}

/**
 * A product card named by an MCP caller (CLAUDE.md §124): its id, or its exact title on that
 * client. '' unlinks. A title that matches no card, or more than one, is an error, never a guess.
 */
async function resolveCardRef(user: EffectiveUser, clientId: string, ref: string): Promise<string | null> {
  const want = ref.trim();
  if (want === "") return null;
  const cards = await prisma.task.findMany({
    where: { workspaceId: user.workspaceId, clientId, itemType: { not: null }, OR: [{ id: want }, { title: { equals: want, mode: "insensitive" } }] },
    select: { id: true, title: true },
    take: 3,
  });
  const byId = cards.find((c) => c.id === want);
  if (byId) return byId.id;
  if (cards.length === 1) return cards[0].id;
  if (cards.length > 1) throw new Error(`More than one card on this client is called "${want}". Pass its id instead.`);
  throw new Error(`No product card on this client matches "${want}". A card is a task with an itemType (feature, sub-item, bug, feedback).`);
}

/**
 * A task category (the Timeline's CATEGORIES rows; a FeatureBlock in the schema) named by an MCP
 * caller: its id, or its name on that client, ignoring case. '' uncategorises. No match, or two
 * categories with that name, is an error naming the ones there are, never a guess.
 */
async function resolveCategoryRef(user: EffectiveUser, clientId: string, ref: string): Promise<string | null> {
  const want = ref.trim();
  if (want === "") return null;
  const blocks = await listFeatureBlocks(user, clientId);
  const byId = blocks.find((b) => b.id === want);
  if (byId) return byId.id;
  const named = blocks.filter((b) => b.name.trim().toLowerCase() === want.toLowerCase());
  if (named.length === 1) return named[0].id;
  if (named.length > 1) throw new Error(`More than one category on this client is called "${want}". Pass its id (from list_task_categories).`);
  const known = blocks.map((b) => b.name).join(", ") || "none yet";
  throw new Error(`No category on this client matches "${want}". Its categories: ${known}.`);
}

/** As resolveCategoryRef, but the category must exist (for the category tools themselves). */
async function requireCategory(user: EffectiveUser, clientId: string, ref: string): Promise<string> {
  const id = await resolveCategoryRef(user, clientId, ref);
  if (!id) throw new Error("Name the category (its name or id).");
  return id;
}

/** A project named by its id or name on the client (§150). '' takes the task out of its project. */
async function resolveProjectRef(user: EffectiveUser, clientId: string, ref: string): Promise<string | null> {
  const want = ref.trim();
  if (want === "") return null;
  const projects = await listClientProjects(user.workspaceId, clientId, { financials: false });
  const byId = projects.find((p) => p.id === want);
  if (byId) return byId.id;
  const named = projects.filter((p) => p.name.trim().toLowerCase() === want.toLowerCase());
  if (named.length === 1) return named[0].id;
  const known = projects.map((p) => p.name).join(", ") || "none yet";
  throw new Error(`No single project on this client matches "${want}". Its projects: ${known}.`);
}

/** The client a task is on, in the caller's workspace. The task functions re-check client scope. */
async function taskClientId(user: EffectiveUser, taskId: string): Promise<string> {
  const t = await prisma.task.findFirst({ where: { id: taskId, workspaceId: user.workspaceId }, select: { clientId: true } });
  if (!t) throw new Error("Task not found.");
  return t.clientId;
}

/** The JSON-schema properties for the product card fields, shared by create_task and update_task. */
const CARD_PROPERTIES = {
  itemType: {
    type: "string",
    enum: ["feature", "subitem", "bug", "feedback", ""],
    description: "Makes the task a PRODUCT CARD (what the client plans). '' clears it.",
  },
  tier: { type: "string", enum: ["free", "premium", "scoping", ""], description: "Product tier of a card." },
  area: { type: "string", description: "Product area of a card, e.g. 'GPS & Shot Tracking'." },
  estimateHours: { type: "number", description: "Estimate in hours." },
  productCard: {
    type: "string",
    description: "The product card this dev task delivers: the card's id or exact title on the same client. '' unlinks.",
  },
  list: {
    type: "string",
    description: "A named list on the client's board, e.g. 'QA review: 20 Oct 2026' (at most 80 characters). '' takes it out of its list.",
  },
} as const;

const findMeetingsSchema = z.object({
  client: z.string(),
  q: z.string().optional(),
  limit: z.number().int().min(1).max(50).optional(),
});
const clientFactsSchema = z
  .object({
    client: z.string().min(1),
    kind: z.enum(["fact", "decision"]).optional(),
    includeEarlier: z.boolean().optional(),
  })
  .strict();
const moveMeetingSchema = z.object({ meeting: z.string().min(1), client: z.string().min(1) }).strict();
const teamMemberSchema = z
  .object({ client: z.string().min(1), member: z.string().min(1), productTeam: z.boolean().optional() })
  .strict();
const endPlacementSchema = z.object({ client: z.string().min(1), developer: z.string().min(1) }).strict();

/**
 * A current workspace member by id, email or name (exact, any case), or a name fragment that
 * names exactly one. Guessing between two people would put the wrong person on a client.
 */
async function resolveMember(user: EffectiveUser, input: string): Promise<{ id: string; name: string }> {
  const needle = input.trim().toLowerCase();
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId: user.workspaceId, ...ACTIVE_MEMBER },
    select: { user: { select: { id: true, name: true, email: true } } },
  });
  const people = members.map((m) => ({ id: m.user.id, name: m.user.name ?? m.user.email ?? "", email: (m.user.email ?? "").trim().toLowerCase() }));
  const exact = people.filter((p) => p.id === input.trim() || p.email === needle || p.name.toLowerCase() === needle);
  const hits = exact.length ? exact : people.filter((p) => p.name.toLowerCase().includes(needle));
  if (hits.length === 1) return { id: hits[0].id, name: hits[0].name };
  if (hits.length > 1) throw new Error(`"${input}" matches ${hits.length} people (${hits.map((h) => h.name).join(", ")}). Use their email or full name.`);
  throw new Error(`No current member matches "${input}". See list_members.`);
}

// Every type a stored document can have, for filtering a list (Blocks documents still exist).
const DOCUMENT_TYPE = z.enum(DOCUMENT_TYPES as unknown as [string, ...string[]]);

const createDocumentSchema = z.object({
  title: z.string().min(1).max(200),
  pressCover: z.enum(PRESS_COVERS).optional(),
  client: z.string().optional(),
  content: z.string().max(400_000).optional(),
  // Only Press can be made (§341, §409). A caller still sending a Blocks type is told so plainly.
  documentType: z
    .string()
    .optional()
    .refine((t) => t === undefined || t === "PRESS", {
      message: "Only Press documents can be made now (Blocks was retired, §341). Leave documentType out, or use create_press_from_template for an invoice, quote, contract or letter.",
    }),
  productName: z.string().optional(),
});

const DOCUMENT_STATUS = z.enum([
  "DRAFT",
  "PRODUCT_SIGN_OFF",
  "TECH_SIGN_OFF",
  "IN_REVIEW",
  "APPROVED",
  "SENT",
  "ACCEPTED",
  "DECLINED",
  "ARCHIVED",
]);

const updateDocumentSchema = z.object({
  documentId: z.string().min(1),
  title: z.string().min(1).max(200).optional(),
  status: DOCUMENT_STATUS.optional(),
  summary: z.string().optional(),
  productName: z.string().optional(),
  clientName: z.string().optional(),
  client: z.string().min(1).optional(),
  labels: z.array(z.string().min(1).max(40)).max(20).optional(),
});

const listDocumentsSchema = z.object({
  client: z.string().optional(),
  documentType: DOCUMENT_TYPE.optional(),
  status: DOCUMENT_STATUS.optional(),
  search: z.string().trim().min(1).max(200).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

const getClientSchema = z.object({ client: z.string().min(1) });

const CONVERSATION_STATUS = z.enum(["new", "open", "snoozed", "closed", "ignored"]);
const listConversationsSchema = z.object({
  client: z.string().min(1),
  status: CONVERSATION_STATUS.optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

const PULSE_PLATFORMS = ["WEB_APP", "SAAS", "MARKETING_SITE", "IOS_APP", "ANDROID_APP", "CROSS_PLATFORM_MOBILE", "DESKTOP_APP", "CHROME_EXTENSION", "API_BACKEND", "CLI_TOOL", "OTHER"] as const;
const pulseScanToolSchema = z.object({
  url: z.string().url().optional(),
  githubRepo: z.string().trim().min(3).max(200).optional(),
  platform: z.enum(PULSE_PLATFORMS).optional(),
  targetMarkets: z.array(z.string().trim().min(1).max(16)).max(30).optional(),
  saveToClient: z.string().trim().min(1).max(200).optional(),
  projectName: z.string().trim().min(1).max(200).optional(),
  compareTo: z.string().trim().min(3).max(2_000).optional(),
}).refine((value) => Boolean(value.url) || Boolean(value.githubRepo), { message: "Pass url, githubRepo, or both." });
const pulseResultToolSchema = z.object({ scanId: z.string().min(1), handover: z.boolean().optional() });
const listPulseScansSchema = z.object({
  client: z.string().optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

const TASK_STATUS_VALUES = ["BACKLOG", "TODO", "DOING", "IN_REVIEW", "UI_DONE", "DONE"];
const TASK_PRIORITY_VALUES = ["LOW", "MEDIUM", "HIGH"];
const TASK_LABEL_VALUES = ["BACKEND", "FRONTEND", "UI_UX", "RESEARCH", "DESIGN", "SUPPORT"];

// JSON-schema properties for the full editable client field set — shared by the create_client and
// update_client inputSchemas so both advertise every field (kept in step with clientContactShape).
const CLIENT_FIELD_PROPERTIES: Record<string, Record<string, unknown>> = {
  website: { type: "string", description: "Public website URL." },
  addressLine1: { type: "string", description: "Address line 1." },
  addressLine2: { type: "string", description: "Address line 2." },
  city: { type: "string" },
  county: { type: "string" },
  postcode: { type: "string" },
  country: { type: "string" },
  notes: { type: "string", description: "Free-text notes about the client." },
  primaryContactName: { type: "string" },
  primaryContactEmail: { type: "string" },
  primaryContactPhone: { type: "string" },
  invoiceEmail: { type: "string", description: "Where invoices are sent (if different)." },
  legalCompanyName: { type: "string" },
  companyNumber: { type: "string", description: "Companies House number." },
  vatNumber: { type: "string" },
  googleDriveFolderUrl: { type: "string", description: "Google Drive folder URL." },
  clickupUrl: { type: "string", description: "ClickUp space/list URL." },
  retainerDays: { type: "number", description: "Monthly retainer-day allowance (0–31)." },
  retainerDaysUsed: { type: "number", description: "Retainer days used this month (0–31)." },
  engagementType: { type: "string", enum: ["FIXED_SCOPE", "PHASED", "ROLLING", "RETAINER"], description: "Engagement shape. FIXED_SCOPE/PHASED have an end date; ROLLING/RETAINER are ongoing." },
  endDate: { type: "string", description: "Project/proposal end date (ISO, e.g. 2026-08-31). Applies to fixed-scope/phased work." },
  leadSource: { type: "string", description: "Where the lead came from (LEAD clients)." },
  leadStage: { type: "string", enum: [...LEAD_STAGES], description: "Pipeline stage. Setting it by hand pins it — the CRM automation stops moving it until resumed." },
  leadValue: { type: "number", description: "Estimated deal value (LEAD clients)." },
  leadValueCurrency: { type: "string", description: "3-letter currency code, e.g. GBP." },
  leadFollowUpAt: { type: "string", description: "ISO date to follow up (LEAD clients)." },
  resumeAt: { type: "string", description: "ISO date to pick back up (INACTIVE clients)." },
  pauseNote: { type: "string", description: "Why the client is paused (INACTIVE)." },
};

// ── Comparisons (wiki comparison tables) ────────────────────────────────────
// Every write goes through the same pure helpers the in-wiki editor uses
// (src/lib/wiki-comparisons.ts), so a table Claude writes obeys the same limits and the same
// cell vocabulary as one edited by hand.

const COMPARISON_VALUE_RULES =
  "Cell values: 'yes' (also y/true/included/✓) = included; 'no' (also n/false/not included/x/✕/-) " +
  "= not included; 'partial' (also partly/limited/◐) = partly included; 'none' or '' = blank (not " +
  "stated — which is different from 'no'); anything else is stored as a short text value, at most " +
  `${COMPARISON_LIMITS.maxText} characters (e.g. '10 GB', '£9/mo').`;

const COMPARISON_TOOL_RULES =
  `A table has at most ${COMPARISON_LIMITS.maxColumns} columns and ${COMPARISON_LIMITS.maxRows} rows. ` +
  "Columns are plans, releases or products (e.g. Free / Premium / Pro, or the client vs competitors); " +
  "a column can be FEATURED (highlight: true) to mark the recommended plan or the client's own product. " +
  "Rows are features; a row with group: true is a heading band and has no cells. Row cells are an " +
  "object keyed by COLUMN TITLE. " +
  COMPARISON_VALUE_RULES;

const COMPARISON_COLUMNS_JSON = {
  type: "array",
  description:
    `Column titles, or {title, subtitle?, highlight?} objects. At most ${COMPARISON_LIMITS.maxColumns}.`,
  items: {
    anyOf: [
      { type: "string" },
      {
        type: "object",
        properties: {
          title: { type: "string" },
          subtitle: { type: "string", description: "Small line under the title, e.g. a price." },
          highlight: { type: "boolean", description: "Feature this column." },
        },
        required: ["title"],
        additionalProperties: false,
      },
    ],
  },
};

const COMPARISON_ROWS_JSON = {
  type: "array",
  description: "Rows in order: features, and group headings (group: true).",
  items: {
    type: "object",
    properties: {
      label: { type: "string", description: "Feature name, or the group heading." },
      group: { type: "boolean", description: "true = a group heading band (no cells)." },
      note: { type: "string", description: "Optional small note under the feature name." },
      cells: {
        type: "object",
        description: "Values keyed by column TITLE, e.g. {\"Free\": \"no\", \"Pro\": \"yes\"}.",
        additionalProperties: { type: ["string", "boolean", "null"] },
      },
    },
    required: ["label"],
    additionalProperties: false,
  },
};

const comparisonColumnArgSchema = z.union([
  z.string().trim().min(1).max(COMPARISON_LIMITS.maxColumnTitle),
  z.object({
    title: z.string().trim().min(1).max(COMPARISON_LIMITS.maxColumnTitle),
    subtitle: z.string().trim().max(COMPARISON_LIMITS.maxColumnSubtitle).optional(),
    highlight: z.boolean().optional(),
  }),
]);
const comparisonCellValueSchema = z.union([z.string().max(200), z.boolean(), z.null()]);
const comparisonRowArgSchema = z.object({
  label: z.string().trim().max(COMPARISON_LIMITS.maxLabel),
  group: z.boolean().optional(),
  note: z.string().trim().max(COMPARISON_LIMITS.maxNote).optional(),
  cells: z.record(z.string(), comparisonCellValueSchema).optional(),
});
const clientOnlySchema = z.object({ client: z.string().min(1) });
const comparisonRefSchema = z.object({ client: z.string().min(1), table: z.string().min(1) });
const createComparisonToolSchema = z.object({
  client: z.string().min(1),
  title: z.string().trim().min(1).max(COMPARISON_LIMITS.maxTableTitle),
  description: z.string().trim().max(COMPARISON_LIMITS.maxDescription).optional(),
  columns: z.array(comparisonColumnArgSchema).min(1).max(COMPARISON_LIMITS.maxColumns),
  rows: z.array(comparisonRowArgSchema).max(COMPARISON_LIMITS.maxRows).optional(),
});
const updateComparisonToolSchema = comparisonRefSchema.extend({
  title: z.string().trim().min(1).max(COMPARISON_LIMITS.maxTableTitle).optional(),
  description: z.string().trim().max(COMPARISON_LIMITS.maxDescription).nullable().optional(),
  columns: z.array(comparisonColumnArgSchema).max(COMPARISON_LIMITS.maxColumns).optional(),
  rows: z.array(comparisonRowArgSchema).max(COMPARISON_LIMITS.maxRows).optional(),
});
const addComparisonColumnsToolSchema = comparisonRefSchema.extend({
  columns: z.array(comparisonColumnArgSchema).min(1).max(COMPARISON_LIMITS.maxColumns),
});
const renameComparisonColumnToolSchema = comparisonRefSchema.extend({
  column: z.string().min(1),
  title: z.string().trim().min(1).max(COMPARISON_LIMITS.maxColumnTitle).optional(),
  subtitle: z.string().trim().max(COMPARISON_LIMITS.maxColumnSubtitle).optional(),
  highlight: z.boolean().optional(),
});
const removeComparisonColumnToolSchema = comparisonRefSchema.extend({ column: z.string().min(1) });
const addComparisonRowsToolSchema = comparisonRefSchema.extend({
  rows: z.array(comparisonRowArgSchema).min(1).max(COMPARISON_LIMITS.maxRows),
  after: z.string().min(1).optional(),
});
const setComparisonCellsToolSchema = comparisonRefSchema.extend({
  cells: z
    .array(z.object({ row: z.string().min(1), column: z.string().min(1), value: comparisonCellValueSchema }))
    .min(1)
    .max(2000),
});

function columnArg(c: z.infer<typeof comparisonColumnArgSchema>) {
  return typeof c === "string" ? { title: c } : c;
}

/** Rows as an agent writes them (cells by column title) → the stored shape. */
function appendComparisonRows(
  content: ComparisonContent,
  rows: z.infer<typeof comparisonRowArgSchema>[],
  at?: number,
): ComparisonContent {
  return addComparisonRows(
    content,
    rows.map((r) => ({
      kind: r.group ? ("group" as const) : ("row" as const),
      label: r.label,
      note: r.note,
      cells: r.group ? {} : comparisonCellsByTitle(content, r.cells),
    })),
    at,
  );
}

/** By id, else by exact title (case-insensitive). Ambiguity is an error, never a guess. */
async function resolveComparison(clientId: string, ref: string): Promise<WikiComparison> {
  const { comparisons } = await loadWikiComparisons(clientId);
  const byId = comparisons.find((t) => t.id === ref);
  if (byId) return byId;
  const hits = comparisons.filter((t) => t.title.trim().toLowerCase() === ref.trim().toLowerCase());
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) throw new Error(`"${ref}" matches ${hits.length} tables — pass the table id.`);
  throw new Error(
    `No comparison table "${ref}". Tables: ${comparisons.map((t) => t.title).join(", ") || "(none)"}.`,
  );
}

async function saveComparisonContent(
  clientId: string,
  table: WikiComparison,
  content: ComparisonContent,
): Promise<WikiComparison> {
  return updateWikiComparison(clientId, table.id, {
    title: table.title,
    description: table.description,
    columns: content.columns,
    rows: content.rows,
  });
}

/** What an agent reads: cells keyed by column title, in words. */
function projectComparison(table: WikiComparison) {
  const dupes = new Set(
    table.columns
      .map((c) => c.title.toLowerCase())
      .filter((t, i, all) => all.indexOf(t) !== i),
  );
  const keyOf = (c: { id: string; title: string }) =>
    dupes.has(c.title.toLowerCase()) ? `${c.title} (${c.id})` : c.title;
  return {
    id: table.id,
    title: table.title,
    description: table.description,
    columns: table.columns.map((c) => ({
      id: c.id,
      title: c.title,
      ...(c.subtitle ? { subtitle: c.subtitle } : {}),
      ...(c.highlight ? { featured: true } : {}),
    })),
    rows: table.rows.map((r) =>
      r.kind === "group"
        ? { id: r.id, group: true, label: r.label }
        : {
            id: r.id,
            label: r.label,
            ...(r.note ? { note: r.note } : {}),
            cells: Object.fromEntries(
              table.columns
                .filter((c) => r.cells[c.id])
                .map((c) => [keyOf(c), comparisonCellToText(r.cells[c.id])]),
            ),
          },
    ),
  };
}

/** The wiki sections that can be switched on and off, and the server function for each. */
const WIKI_SECTION_TOGGLES = {
  comparisons: setWikiComparisonsEnabled,
  pages: setWikiTextPagesEnabled,
  board: setWikiBoardEnabled,
  insights: setWikiInsightsEnabled,
  costs: setWikiCostsEnabled,
  estimates: setWikiEstimatesEnabled,
  delivery: setWikiDeliveryEnabled,
  team: setWikiTeamEnabled,
  support: setWikiSupportEnabled,
  roundup: setWikiRoundupEnabled,
  meetings: setWikiMeetingsEnabled,
  platforms: setWikiPlatformsEnabled,
  metrics: (clientId: string, enabled: boolean) => setWikiMetricsConfig(clientId, { enabled }),
  // §188: the rest of what "+ Add new" switches on. `requests` and `resources` are the names the
  // sidebar uses (the sections are `intake` and `documents` in the code).
  launchpad: setLaunchpadEnabled,
  requests: setWikiIntakeEnabled,
  updates: setWikiUpdatesEnabled,
  resources: setWikiDocumentsEnabled,
  monitors: setWikiMonitorsEnabled,
  "code-handover": setWikiCodeHandoverEnabled,
} as const satisfies Record<string, (clientId: string, enabled: boolean) => Promise<void>>;

const TOGGLEABLE_WIKI_SECTIONS = Object.keys(WIKI_SECTION_TOGGLES) as [
  keyof typeof WIKI_SECTION_TOGGLES,
  ...(keyof typeof WIKI_SECTION_TOGGLES)[],
];
const enableWikiSectionToolSchema = z.object({
  client: z.string().min(1),
  section: z.enum(TOGGLEABLE_WIKI_SECTIONS),
  enabled: z.boolean(),
});

const addChangelogEntryToolSchema = z.object({
  client: z.string().min(1),
  platform: z.enum(["IOS", "ANDROID", "FIRESTICK", "WEB", "ALL"]),
  version: z.string().trim().min(1).max(40),
  title: z.string().trim().min(1).max(200),
  body: z.string().max(20_000).optional(),
  releasedAt: z.string().datetime({ offset: true }).or(z.string().date()).optional(),
  status: z.enum(["PENDING", "APPROVED"]).optional(),
});

const TOOLS: ToolDef[] = [
  {
    name: "list_clients",
    description:
      "List clients visible to you. Optional `search` filters by name (substring). Current " +
      "(ACTIVE) clients only unless you pass `status` (ALL for every one, archived included). " +
      "Honors your Foundry client-scoping (developers only see clients they're assigned to).",
    inputSchema: {
      type: "object",
      properties: {
        search: { type: "string", description: "Optional case-insensitive name substring." },
        status: {
          type: "string",
          enum: ["ACTIVE", "LEAD", "PENDING_REVIEW", "INACTIVE", "ARCHIVED", "ALL"],
          description: "Which clients: ACTIVE (default), one other status, or ALL.",
        },
      },
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = listClientsSchema.parse(args);
      const result = await listDerivedClients(user.workspaceId, { search: parsed.search, status: parsed.status ?? "ACTIVE" });
      let clients = result.clients;
      if (!canSeeAllClients(user)) {
        const allowed = new Set(await assignedClientIds(user));
        clients = clients.filter((c) => allowed.has(c.id));
      }
      const projected = clients.map((c) => ({
        id: c.id,
        slug: c.slug,
        name: c.name,
        status: c.status,
        devCount: c.devCount,
      }));
      const summary = `${projected.length} client${projected.length === 1 ? "" : "s"}${
        parsed.search ? ` matching "${parsed.search}"` : ""
      }.`;
      return textResult(projected, summary);
    },
  },
  {
    name: "create_client",
    description:
      "Create a new client with any of its fields — contact, full address, legal/company, links, " +
      "retainer, and (for prospects) lead fields. Requires the 'Manage clients' permission. Only " +
      "name is required. Pass status ('LEAD' for a prospect, 'PENDING_REVIEW', etc.; default ACTIVE). " +
      "Retainer is structured — use retainerDays, don't note it in text. Add platforms with " +
      "add_platform, design links with add_design; edit anything later with update_client.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Client display name (e.g. 'Speakify')." },
        status: {
          type: "string",
          enum: [...WORKSPACE_CLIENT_STATUS_VALUES],
          description: "Lifecycle status. Default ACTIVE (current client); LEAD for a prospect.",
        },
        ...CLIENT_FIELD_PROPERTIES,
      },
      required: ["name"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "create clients");
      const input = createClientSchema.parse(args);
      const client = await createClientRecord(user.workspaceId, input);
      return textResult(
        { id: client.id, slug: client.slug, name: client.name, status: client.status },
        `Created client "${client.name}" (slug: ${client.slug}, ${client.status}).`,
      );
    },
  },
  {
    name: "update_client",
    description:
      "Update any of an existing client's fields — name, contact, full address, legal/company, " +
      "links, retainer, and lead fields. Requires the 'Manage clients' permission. Resolve the " +
      "client by slug, name, or cuid (see list_clients). Only the fields you pass are changed. " +
      "Bank details and platform credentials are NOT editable here (secrets stay UI-only); to move " +
      "a client between current/lead/pending/inactive use set_client_status; add design links with add_design.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        name: { type: "string", description: "New display name." },
        ...CLIENT_FIELD_PROPERTIES,
      },
      required: ["client"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "update clients");
      const { client, ...fields } = updateClientSchema.parse(args);
      const resolved = await resolveClient(user, client);
      const updated = await updateClientRecord(user.workspaceId, resolved.slug, fields);
      if (!updated) return textResult({ error: "Client not found." }, "Client not found.");
      return textResult(
        { id: updated.id, slug: updated.slug, name: updated.name },
        `Updated ${updated.name}.`,
      );
    },
  },
  {
    name: "add_platform",
    description:
      "Add a platform entry to a client's Platforms block (e.g. WordPress, hosting provider, repo). " +
      "Requires the 'Manage clients' permission. Resolve the client by slug, name, or cuid. Only 'name' " +
      "is required. Credentials (username/password) are intentionally NOT accepted here — add those in " +
      "the Foundry UI where they're encrypted and permission-gated. Use list_platforms to see existing entries.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        name: { type: "string", description: "Platform name (e.g. 'WordPress', 'Fasthosts')." },
        platformType: { type: "string", description: "Category, e.g. 'CMS', 'Hosting', 'Repo', 'Analytics'." },
        url: { type: "string", description: "Production URL." },
        stagingUrl: { type: "string", description: "Staging/preview URL." },
        repoUrl: { type: "string", description: "Source repository URL." },
        notes: { type: "string", description: "Access notes (no secrets — those go in the UI)." },
        featuredInWiki: {
          type: "boolean",
          description: "Surface this platform's prod + staging URLs as buttons in the client wiki header.",
        },
      },
      required: ["client", "name"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "add platforms");
      const parsed = addPlatformSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const platform = await createClientPlatform(resolved.id, {
        name: parsed.name,
        platformType: parsed.platformType,
        url: parsed.url,
        stagingUrl: parsed.stagingUrl,
        repoUrl: parsed.repoUrl,
        notes: parsed.notes,
        featuredInWiki: parsed.featuredInWiki,
      });
      return textResult(
        { id: platform.id, name: platform.name, platformType: platform.platformType, url: platform.url },
        `Added platform "${platform.name}" to ${resolved.name}.`,
      );
    },
  },
  {
    name: "list_platforms",
    description:
      "List a client's platform entries (name, type, URLs, and whether credentials are on file — " +
      "never the secrets themselves). Resolve the client by slug, name, or cuid.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
      },
      required: ["client"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = listPlatformsSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const detail = await getDerivedClientDetail(user.workspaceId, resolved.slug, user);
      if (!detail) return textResult({ error: "Client not found." }, "Client not found.");
      const platforms = detail.platforms.map((p) => ({
        id: p.id,
        name: p.name,
        platformType: p.platformType,
        url: p.url,
        stagingUrl: p.stagingUrl,
        repoUrl: p.repoUrl,
        featuredInWiki: p.featuredInWiki,
        hasCredentials: p.hasUsername || p.hasPassword || p.logins.length > 0,
      }));
      return textResult(
        { platforms },
        `${resolved.name} — ${platforms.length} platform${platforms.length === 1 ? "" : "s"}.`,
      );
    },
  },
  {
    name: "add_monitor",
    description:
      "Add an uptime monitor to a client wiki's Monitors section: HTTP (a URL), TCP (host:port), or " +
      "HEARTBEAT (a cron/job that pings a URL Foundry gives back; it goes down when the pings stop). " +
      "Set `environment` for staging/development/testing; only production shows on the client's " +
      "status board. To change or remove one later use update_monitor / delete_monitor. Requires the " +
      "'Manage clients' permission. Resolve the client by slug, name, or cuid. Runs an immediate " +
      "probe on creation so the status is populated right away — use list_monitors to see it, " +
      "or read this call's own response (it includes the fresh status).",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        name: { type: "string", description: "Monitor name (e.g. 'Course backend API')." },
        type: {
          type: "string",
          enum: [...MONITOR_TYPE_VALUES],
          description: "HTTP checks a URL; TCP checks host:port reachability; HEARTBEAT waits for a job's pings.",
        },
        target: { type: "string", description: "For HTTP: the URL to probe. For TCP: 'host:port'. Omit for HEARTBEAT." },
        method: { type: "string", description: "HTTP method (default GET)." },
        expectedStatus: {
          type: "integer",
          description: "Expected HTTP status code (e.g. 200). Any 2xx/3xx counts as up if omitted.",
        },
        keyword: { type: "string", description: "Optional substring the response body must contain to count as up." },
        degradedMs: {
          type: "integer",
          description: "Latency (ms) above which the monitor is marked DEGRADED instead of UP.",
        },
        intervalMinutes: {
          type: "integer",
          description: "How often to probe (default 5, max 1440). For HEARTBEAT: how often the job runs.",
        },
        graceMinutes: { type: "integer", description: "HEARTBEAT only: minutes a ping may be late before it's down." },
        environment: {
          type: "string",
          enum: [...MONITOR_ENVIRONMENT_VALUES],
          description:
            "Which environment this watches (default production). Only production monitors appear on the " +
            "client's status board; staging, development and testing are seen by Gitwork only.",
        },
      },
      required: ["client", "name", "type"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "add monitors");
      const parsed = addMonitorSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      await assertMonitorWriterFor(user, resolved.id); // as POST /api/clients/[slug]/wiki/monitors (§430)
      const monitor = await createMonitor(resolved.id, {
        name: parsed.name,
        type: parsed.type as WikiMonitorType,
        target: parsed.target,
        method: parsed.method,
        expectedStatus: parsed.expectedStatus,
        keyword: parsed.keyword,
        degradedMs: parsed.degradedMs,
        intervalMinutes: parsed.intervalMinutes,
        environment: parsed.environment,
        graceMinutes: parsed.type === "HEARTBEAT" ? parsed.graceMinutes : undefined,
      });
      return textResult(
        monitor,
        `Added ${monitor.environment === "production" ? "" : `${monitor.environment} `}monitor "${monitor.name}" to ${resolved.name} — status: ${monitor.status}` +
          `${monitor.latencyMs != null ? ` (${monitor.latencyMs}ms)` : ""}` +
          `${monitor.error ? ` — ${monitor.error}` : ""}.` +
          `${monitor.heartbeat?.pingUrl ? ` Have the job call ${monitor.heartbeat.pingUrl} when it finishes (add /fail when it fails).` : ""}`,
      );
    },
  },
  {
    name: "list_monitors",
    description:
      "List a client wiki's uptime monitors — environment, status, latency, uptime % (24h/7d/30d), and " +
      "recent check history. Only production monitors are shown to the client. Resolve the client by " +
      "slug, name, or cuid.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
      },
      required: ["client"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = listMonitorsSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      // Heartbeat ping URLs are credentials: the list is for monitor writers only, as the REST GET
      // decides (§430). A guest who could resolve the client used to get every ping URL.
      await assertMonitorWriterFor(user, resolved.id);
      const section = await loadWikiMonitors(resolved.id);
      return textResult(
        section,
        `${resolved.name} — ${section.monitors.length} monitor${section.monitors.length === 1 ? "" : "s"}` +
          `${section.enabled ? "" : " (section currently hidden)"}.`,
      );
    },
  },
  {
    name: "create_course_request",
    description:
      "Add a course request to a client wiki's Course Requests tracker (e.g. Big Wedge Golf — a golfer " +
      "asks for a course to be added). Requires the 'Manage clients' permission. Resolve the client by " +
      "slug, name, or cuid. De-duplicates: if a non-rejected request with the same course name already " +
      "exists it is returned unchanged rather than creating a duplicate — so it's safe to re-run. Use " +
      "list_course_requests first if you want to review what's already tracked.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        courseName: { type: "string", description: "The golf course being requested (e.g. 'Pebble Beach Golf Links')." },
        country: { type: "string", description: "Country the course is in, if known." },
        notes: { type: "string", description: "Any extra context for this request." },
        status: {
          type: "string",
          enum: [...COURSE_REQUEST_STATUS_VALUES],
          description: "Tracker status (default NEW). SENT = sent to the course provider, ADDED = live, REJECTED = declined.",
        },
        requestedBy: { type: "string", description: "Who asked for it (name/email); folded into notes." },
      },
      required: ["client", "courseName"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "add course requests");
      const parsed = createCourseRequestSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const name = parsed.courseName.trim();
      const norm = name.toLowerCase();
      // Dedup against existing non-rejected entries (there can be hundreds) so a manual
      // re-run doesn't double-log the same course.
      const existing = await listCourseRequests(resolved.id, { search: name, limit: 200 });
      const dupe = existing.requests.find(
        (r) => r.courseName.trim().toLowerCase() === norm && r.status !== "REJECTED",
      );
      if (dupe) {
        return textResult(
          dupe,
          `"${dupe.courseName}" is already tracked for ${resolved.name} (status ${dupe.status}) — left as-is, no duplicate created.`,
        );
      }
      const notes = parsed.requestedBy
        ? `${parsed.notes ? `${parsed.notes} · ` : ""}Requested by ${parsed.requestedBy}`
        : parsed.notes ?? null;
      const req = await addCourseRequest(resolved.id, {
        courseName: name,
        country: parsed.country ?? null,
        notes,
        status: parsed.status,
        source: "mcp",
      });
      return textResult(
        req,
        `Added course request "${req.courseName}"${req.country ? ` (${req.country})` : ""} to ${resolved.name} — status ${req.status}.`,
      );
    },
  },
  {
    name: "list_course_requests",
    description:
      "List a client wiki's Course Requests — newest first, with an optional course-name search and " +
      "status filter. Use before create_course_request to check what's already tracked. Resolve the " +
      "client by slug, name, or cuid.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        search: { type: "string", description: "Optional case-insensitive course-name substring." },
        status: {
          type: "string",
          enum: [...COURSE_REQUEST_STATUS_VALUES],
          description: "Optional status filter (NEW / SENT / ADDED / REJECTED).",
        },
        limit: { type: "integer", description: "Max rows to return (default 50, max 200)." },
      },
      required: ["client"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = listCourseRequestsSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const { requests, total } = await listCourseRequests(resolved.id, {
        search: parsed.search,
        status: parsed.status,
        limit: parsed.limit,
      });
      const filtered = parsed.search || parsed.status ? " matching the filter" : "";
      return textResult(
        { requests, total },
        `${resolved.name} — ${total} course request${total === 1 ? "" : "s"}${filtered} (showing ${requests.length}).`,
      );
    },
  },
  {
    name: "get_running_costs",
    description:
      "What a client's app costs to RUN, and the cost per end user. This is NOT Docs costing — " +
      "Docs prices what Gitwork charges to build something; this prices what the client pays every " +
      "month to keep it up. Returns the stored lines plus the computed readout: totals, cost per " +
      "user, the 0 → 1,000,000 growth curve, anything priced as an OPTION (costed but deliberately " +
      "not counted), and the blind spots — figures the model cannot establish and therefore does " +
      "not claim. Pass atUsers to price the whole model at a different head count without saving.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        atUsers: {
          type: "number",
          description:
            "Price at this head count instead of the saved one. 0 is valid and useful — it is " +
            "what the app costs to run before launch, when the fixed fees are paid and there is " +
            "nobody to divide them by.",
        },
      },
      required: ["client"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = getRunningCostsSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const model = await loadWikiCosts(resolved.id);
      const at = parsed.atUsers ?? model.headlineUsers;
      const readout = buildCostReadout(model.items, at);
      return textResult(
        {
          client: { id: resolved.id, slug: resolved.slug, name: resolved.name },
          enabled: model.enabled,
          currency: model.currency,
          pricedAtUsers: at,
          headlineUsers: model.headlineUsers,
          notes: model.notes,
          total: readout.headline,
          lines: readout.lines,
          options: readout.options,
          scale: readout.scale,
          blindSpots: readout.blindSpots,
          annualSaving: readout.annualSaving,
        },
        model.items.length === 0
          ? `${resolved.name} has no running costs recorded yet — add lines with set_cost_line.`
          : `${resolved.name} — ${model.currency} ${readout.headline.totalMonthly}/mo at ${at} users` +
            (readout.headline.perUserMonthly === null
              ? " (no per-user figure at zero users)"
              : `, ${readout.headline.perUserMonthly} per user`) +
            (readout.options.length ? `; ${readout.options.length} priced as options` : "") +
            (readout.headline.incomplete ? ". Figures are a MINIMUM — see blindSpots." : "."),
      );
    },
  },
  {
    name: "set_cost_line",
    description:
      "Add or update one line in a client's running-cost model, matched by `name` (case-insensitive) " +
      "so calling twice updates rather than duplicates. Four ways to price: FLAT (same every month), " +
      "PER_USER (rate x head count), METERED (base fee + usage — needs unitPrice AND unitsPerUser or " +
      "it cannot scale and the page says so), STEPPED (plan bands; supply `tiers` ascending, last may " +
      "have upToUsers null for 'and up'). " +
      "Set included:false to price something as an OPTION — fully costed at the client's user numbers " +
      "so it can be compared, but kept OUT of the total and the growth curve until they choose it. " +
      "That is how you compare, say, three AI providers. Only fields you pass are changed; passing " +
      "`tiers` replaces the whole ladder. Turns the Running costs section on if it is off, so the " +
      "line is actually visible. Requires the 'Manage clients' permission.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        name: { type: "string", description: "Service name — also the match key for updates." },
        vendor: { type: "string", description: "Who provides it (Supabase, Anthropic, …)." },
        kind: {
          type: "string",
          enum: ["FLAT", "PER_USER", "METERED", "STEPPED"],
          description: "How it is priced. Defaults to FLAT on a new line.",
        },
        amountMonthly: {
          type: "number",
          description: "FLAT: the fee. PER_USER: the fee PER USER. METERED: the base before usage.",
        },
        amountAnnual: {
          type: "number",
          description: "Annual price where it beats 12x monthly. For PER_USER this is still per user.",
        },
        unitLabel: { type: "string", description: "METERED — what is metered (GB, k tokens, SMS)." },
        includedUnits: { type: "number", description: "METERED — units included before charging." },
        unitPrice: { type: "number", description: "METERED — price per unit beyond the allowance." },
        unitsPerUser: {
          type: "number",
          description:
            "METERED — units ONE user consumes per month. Without it the line cannot scale, and " +
            "only its base fee is counted; the client's page says so rather than costing usage at zero.",
        },
        notes: {
          type: "string",
          description:
            "Shown to the client. On an option this is where the assumption goes ('40k tokens per " +
            "user') — a comparison without its assumptions is not one.",
        },
        included: {
          type: "boolean",
          description:
            "True (default) = part of the bill. False = priced as an option, kept out of the total.",
        },
        tiers: {
          type: "array",
          description: "STEPPED only. Ascending; only the last may have upToUsers null.",
          items: {
            type: "object",
            properties: {
              upToUsers: { type: ["number", "null"], description: "Cap, or null for the top band." },
              amountMonthly: { type: "number" },
              label: { type: "string" },
            },
            required: ["upToUsers", "amountMonthly"],
            additionalProperties: false,
          },
        },
      },
      required: ["client", "name"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "edit running costs");
      const parsed = setCostLineSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const model = await loadWikiCosts(resolved.id);
      const existing = model.items.find(
        (i) => i.name.trim().toLowerCase() === parsed.name.trim().toLowerCase(),
      );

      // Only what the caller passed changes. `updateWikiCostItem` REPLACES the row, so
      // an unmerged patch would silently wipe every field the caller left out.
      const merged: CostItemInput = {
        name: parsed.name,
        vendor: parsed.vendor !== undefined ? parsed.vendor : (existing?.vendor ?? null),
        kind: parsed.kind ?? existing?.kind ?? "FLAT",
        amountMonthly:
          parsed.amountMonthly !== undefined ? parsed.amountMonthly : (existing?.amountMonthly ?? null),
        amountAnnual:
          parsed.amountAnnual !== undefined ? parsed.amountAnnual : (existing?.amountAnnual ?? null),
        unitLabel: parsed.unitLabel !== undefined ? parsed.unitLabel : (existing?.unitLabel ?? null),
        includedUnits:
          parsed.includedUnits !== undefined ? parsed.includedUnits : (existing?.includedUnits ?? null),
        unitPrice: parsed.unitPrice !== undefined ? parsed.unitPrice : (existing?.unitPrice ?? null),
        unitsPerUser:
          parsed.unitsPerUser !== undefined ? parsed.unitsPerUser : (existing?.unitsPerUser ?? null),
        notes: parsed.notes !== undefined ? parsed.notes : (existing?.notes ?? null),
        included: parsed.included !== undefined ? parsed.included : (existing?.included ?? true),
        // Passing tiers replaces the ladder; omitting it keeps what is there.
        tiers:
          parsed.tiers ??
          (existing?.tiers ?? []).map((t) => ({
            upToUsers: t.upToUsers,
            amountMonthly: t.amountMonthly,
            label: t.label,
          })),
      };

      // ⚠️ A line on a section that is switched off is invisible to the client — the
      // unreachable-state defect. Writing one turns the section on.
      if (!model.enabled) await setWikiCostsEnabled(resolved.id, true);
      const next = existing
        ? await updateWikiCostItem(resolved.id, existing.id, merged)
        : await addWikiCostItem(resolved.id, merged);

      const readout = buildCostReadout(next.items, next.headlineUsers);
      const saved = next.items.find(
        (i) => i.name.trim().toLowerCase() === parsed.name.trim().toLowerCase(),
      );
      const asOption = saved?.included === false;
      return textResult(
        { item: saved, total: readout.headline, blindSpots: readout.blindSpots },
        `${existing ? "Updated" : "Added"} "${parsed.name}" on ${resolved.name}` +
          (asOption
            ? " as an OPTION — priced but not counted in the total."
            : `. Total is now ${next.currency} ${readout.headline.totalMonthly}/mo at ${next.headlineUsers} users.`),
      );
    },
  },
  {
    name: "delete_cost_line",
    description:
      "Remove one line from a client's running-cost model, matched by name (case-insensitive). " +
      "Requires the 'Manage clients' permission.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        name: { type: "string", description: "Service name, as stored." },
      },
      required: ["client", "name"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "edit running costs");
      const parsed = deleteCostLineSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const model = await loadWikiCosts(resolved.id);
      const existing = model.items.find(
        (i) => i.name.trim().toLowerCase() === parsed.name.trim().toLowerCase(),
      );
      if (!existing) {
        return textResult(
          { deleted: false, name: parsed.name },
          `${resolved.name} has no cost line called "${parsed.name}".`,
        );
      }
      const next = await deleteWikiCostItem(resolved.id, existing.id);
      const readout = buildCostReadout(next.items, next.headlineUsers);
      return textResult(
        { deleted: true, total: readout.headline },
        `Deleted "${existing.name}" from ${resolved.name}. Total is now ${next.currency} ` +
          `${readout.headline.totalMonthly}/mo at ${next.headlineUsers} users.`,
      );
    },
  },
  {
    name: "set_running_costs_settings",
    description:
      "Set the currency, the headline user count the banner is worked out at, the note shown to the " +
      "client, or switch the Running costs section on/off. headlineUsers accepts 0 — a client before " +
      "launch has no users and still pays the fixed fees, and that floor is a real figure. " +
      "Requires the 'Manage clients' permission.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        currency: { type: "string", description: "ISO 4217, e.g. GBP. One currency per model." },
        headlineUsers: { type: "number", description: "Head count the banner uses. 0 is valid." },
        notes: { type: "string", description: "Shown under the headline figures on the client's page." },
        enabled: { type: "boolean", description: "Show or hide the section on the client's wiki." },
      },
      required: ["client"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "edit running costs");
      const parsed = setRunningCostsSettingsSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      if (parsed.enabled !== undefined) await setWikiCostsEnabled(resolved.id, parsed.enabled);
      if (parsed.currency !== undefined || parsed.headlineUsers !== undefined || parsed.notes !== undefined) {
        await updateWikiCostSettings(resolved.id, {
          ...(parsed.currency !== undefined ? { currency: parsed.currency.toUpperCase() } : {}),
          ...(parsed.headlineUsers !== undefined ? { headlineUsers: parsed.headlineUsers } : {}),
          ...(parsed.notes !== undefined ? { notes: parsed.notes } : {}),
        });
      }
      const model = await loadWikiCosts(resolved.id);
      return textResult(
        { enabled: model.enabled, currency: model.currency, headlineUsers: model.headlineUsers, notes: model.notes },
        `${resolved.name} running costs — ${model.enabled ? "on" : "off"}, ${model.currency}, ` +
          `headline ${model.headlineUsers} users.`,
      );
    },
  },
  {
    name: "list_comparisons",
    description:
      "List a client's wiki comparison tables (the Comparisons section — plan tables like Free vs " +
      "Premium vs Pro, or the client's product against competitors). Returns each table's id, title, " +
      "column titles and row counts, and whether the section is switched on for the client.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
      },
      required: ["client"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = clientOnlySchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const section = await loadWikiComparisons(resolved.id);
      const tables = section.comparisons.map((t) => ({
        id: t.id,
        title: t.title,
        description: t.description,
        columns: t.columns.map((c) => c.title),
        featured: t.columns.filter((c) => c.highlight).map((c) => c.title),
        featureRows: t.rows.filter((r) => r.kind === "row").length,
        groups: t.rows.filter((r) => r.kind === "group").length,
        publishable: isPublishableComparison(t),
      }));
      return textResult(
        { client: { id: resolved.id, slug: resolved.slug, name: resolved.name }, enabled: section.enabled, tables },
        `${resolved.name} — ${tables.length} comparison table${tables.length === 1 ? "" : "s"}; ` +
          `section is ${section.enabled ? "on" : "off"}.`,
      );
    },
  },
  {
    name: "get_comparison",
    description:
      "Get one comparison table in full — columns (with ids) and every row with its cells. Cells are " +
      "keyed by COLUMN TITLE and read as 'yes', 'no', 'partial', a short text value, or are absent " +
      "when blank. Identify the table by id or exact title.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        table: { type: "string", description: "Table id or exact title (see list_comparisons)." },
      },
      required: ["client", "table"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = comparisonRefSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const table = await resolveComparison(resolved.id, parsed.table);
      return textResult(
        projectComparison(table),
        `"${table.title}" — ${table.columns.length} columns, ${table.rows.length} rows.`,
      );
    },
  },
  {
    name: "create_comparison",
    description:
      "Create a comparison table on a client's wiki. " +
      COMPARISON_TOOL_RULES +
      " Turns the Comparisons section on if it is off, so the table is visible on the client's " +
      "wiki. Requires the 'Manage clients' permission.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        title: { type: "string", description: "Table title, e.g. 'What's in each plan'." },
        description: { type: "string", description: "Optional one-line description shown under it." },
        columns: COMPARISON_COLUMNS_JSON,
        rows: COMPARISON_ROWS_JSON,
      },
      required: ["client", "title", "columns"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "edit comparisons");
      const parsed = createComparisonToolSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      let content = addComparisonColumns({ columns: [], rows: [] }, parsed.columns.map(columnArg));
      content = appendComparisonRows(content, parsed.rows ?? []);
      const section = await loadWikiComparisons(resolved.id);
      if (!section.enabled) await setWikiComparisonsEnabled(resolved.id, true);
      const table = await createWikiComparison(resolved.id, {
        title: parsed.title,
        description: parsed.description ?? null,
        columns: content.columns,
        rows: content.rows,
      });
      return textResult(
        projectComparison(table),
        `Created "${table.title}" on ${resolved.name} with ${table.columns.length} columns and ` +
          `${table.rows.length} rows${section.enabled ? "" : " (Comparisons section switched on)"}.`,
      );
    },
  },
  {
    name: "update_comparison",
    description:
      "Rename a comparison table or change its description, and/or REPLACE its columns and/or rows " +
      "wholesale. Passing `columns` replaces the column list — a column whose title matches an " +
      "existing one keeps its cells; cells under dropped columns are deleted. Passing `rows` replaces " +
      "every row. To add without replacing, use add_comparison_columns / add_comparison_rows. " +
      COMPARISON_TOOL_RULES +
      " Requires the 'Manage clients' permission.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        table: { type: "string", description: "Table id or exact title." },
        title: { type: "string", description: "New title." },
        description: { type: ["string", "null"], description: "New description; null or '' clears it." },
        columns: COMPARISON_COLUMNS_JSON,
        rows: COMPARISON_ROWS_JSON,
      },
      required: ["client", "table"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "edit comparisons");
      const parsed = updateComparisonToolSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const table = await resolveComparison(resolved.id, parsed.table);
      let content: ComparisonContent = { columns: table.columns, rows: table.rows };
      if (parsed.columns) {
        const wanted = parsed.columns.map(columnArg);
        const limit = comparisonLimitError({ columns: wanted, rows: [] });
        if (limit) throw new Error(limit);
        // Keep a column's id (and so its cells) when its title survives the replacement.
        const used = new Set<string>();
        const columns = wanted.map((w) => {
          const prev = table.columns.find(
            (c) => !used.has(c.id) && c.title.trim().toLowerCase() === w.title.trim().toLowerCase(),
          );
          if (prev) {
            used.add(prev.id);
            return {
              id: prev.id,
              title: w.title,
              ...(w.subtitle ? { subtitle: w.subtitle } : {}),
              ...(w.highlight ? { highlight: true } : {}),
            };
          }
          return addComparisonColumns({ columns: [], rows: [] }, [w]).columns[0];
        });
        content = parseComparisonContent(columns, content.rows);
      }
      if (parsed.rows) content = appendComparisonRows({ columns: content.columns, rows: [] }, parsed.rows);
      const saved = await updateWikiComparison(resolved.id, table.id, {
        title: parsed.title ?? table.title,
        description:
          parsed.description === undefined ? table.description : parsed.description || null,
        columns: content.columns,
        rows: content.rows,
      });
      return textResult(projectComparison(saved), `Updated "${saved.title}" on ${resolved.name}.`);
    },
  },
  {
    name: "add_comparison_columns",
    description:
      "Append columns to a comparison table (existing cells are untouched). At most 45 columns per " +
      "table — the call is refused, and nothing is changed, if it would go past that. Requires the " +
      "'Manage clients' permission.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        table: { type: "string", description: "Table id or exact title." },
        columns: COMPARISON_COLUMNS_JSON,
      },
      required: ["client", "table", "columns"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "edit comparisons");
      const parsed = addComparisonColumnsToolSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const table = await resolveComparison(resolved.id, parsed.table);
      const content = addComparisonColumns(table, parsed.columns.map(columnArg));
      const saved = await saveComparisonContent(resolved.id, table, content);
      return textResult(
        projectComparison(saved),
        `Added ${parsed.columns.length} column${parsed.columns.length === 1 ? "" : "s"} to "${saved.title}" ` +
          `(${saved.columns.length}/${COMPARISON_LIMITS.maxColumns}).`,
      );
    },
  },
  {
    name: "rename_comparison_column",
    description:
      "Rename one column of a comparison table, and optionally set its subtitle (e.g. a price) or " +
      "whether it is FEATURED (highlighted — e.g. 'our client' or the recommended plan). The column " +
      "is matched by id or current title. Cells are kept. Requires the 'Manage clients' permission.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        table: { type: "string", description: "Table id or exact title." },
        column: { type: "string", description: "Column id or current title." },
        title: { type: "string", description: "New title (omit to keep)." },
        subtitle: { type: "string", description: "New subtitle; '' clears it." },
        highlight: { type: "boolean", description: "Feature (highlight) this column, or not." },
      },
      required: ["client", "table", "column"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "edit comparisons");
      const parsed = renameComparisonColumnToolSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const table = await resolveComparison(resolved.id, parsed.table);
      const col = findComparisonColumn(table, parsed.column);
      const content = updateComparisonColumn(table, col.id, {
        ...(parsed.title !== undefined ? { title: parsed.title } : {}),
        ...(parsed.subtitle !== undefined ? { subtitle: parsed.subtitle } : {}),
        ...(parsed.highlight !== undefined ? { highlight: parsed.highlight } : {}),
      });
      const saved = await saveComparisonContent(resolved.id, table, content);
      const now = saved.columns.find((c) => c.id === col.id);
      return textResult(projectComparison(saved), `Column "${col.title}" is now "${now?.title ?? col.title}".`);
    },
  },
  {
    name: "remove_comparison_column",
    description:
      "Remove one column from a comparison table, with every cell under it. Matched by id or title. " +
      "Requires the 'Manage clients' permission.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        table: { type: "string", description: "Table id or exact title." },
        column: { type: "string", description: "Column id or title." },
      },
      required: ["client", "table", "column"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "edit comparisons");
      const parsed = removeComparisonColumnToolSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const table = await resolveComparison(resolved.id, parsed.table);
      const col = findComparisonColumn(table, parsed.column);
      const saved = await saveComparisonContent(resolved.id, table, removeComparisonColumn(table, col.id));
      return textResult(projectComparison(saved), `Removed the column "${col.title}" from "${saved.title}".`);
    },
  },
  {
    name: "add_comparison_rows",
    description:
      "Append feature rows and/or group headings to a comparison table, with their cells keyed by " +
      "COLUMN TITLE. Pass `after` (a row label or id) to insert after that row instead of at the end. " +
      COMPARISON_TOOL_RULES +
      " Requires the 'Manage clients' permission.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        table: { type: "string", description: "Table id or exact title." },
        rows: COMPARISON_ROWS_JSON,
        after: { type: "string", description: "Insert after this row (label or id). Default: the end." },
      },
      required: ["client", "table", "rows"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "edit comparisons");
      const parsed = addComparisonRowsToolSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const table = await resolveComparison(resolved.id, parsed.table);
      const at = parsed.after
        ? table.rows.findIndex((r) => r.id === findComparisonRow(table, parsed.after!).id) + 1
        : undefined;
      const content = appendComparisonRows(table, parsed.rows, at);
      const saved = await saveComparisonContent(resolved.id, table, content);
      return textResult(
        projectComparison(saved),
        `Added ${parsed.rows.length} row${parsed.rows.length === 1 ? "" : "s"} to "${saved.title}" ` +
          `(${saved.rows.length}/${COMPARISON_LIMITS.maxRows}).`,
      );
    },
  },
  {
    name: "set_comparison_cells",
    description:
      "Set many cells at once. Each entry names a row (label or id), a column (title or id) and a " +
      "value. " +
      COMPARISON_VALUE_RULES +
      " All entries are checked before anything is saved: one unknown row or column, or a group " +
      "heading as the row, refuses the whole batch. Requires the 'Manage clients' permission.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        table: { type: "string", description: "Table id or exact title." },
        cells: {
          type: "array",
          description: "Up to 2000 cells.",
          items: {
            type: "object",
            properties: {
              row: { type: "string", description: "Row label or id." },
              column: { type: "string", description: "Column title or id." },
              value: { type: ["string", "boolean", "null"], description: "yes / no / partial / none / short text." },
            },
            required: ["row", "column", "value"],
            additionalProperties: false,
          },
        },
      },
      required: ["client", "table", "cells"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "edit comparisons");
      const parsed = setComparisonCellsToolSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const table = await resolveComparison(resolved.id, parsed.table);
      let content: ComparisonContent = { columns: table.columns, rows: table.rows };
      for (const entry of parsed.cells) {
        const row = findComparisonRow(content, entry.row);
        const col = findComparisonColumn(content, entry.column);
        content = setComparisonCell(content, row.id, col.id, parseComparisonCellValue(entry.value));
      }
      const saved = await saveComparisonContent(resolved.id, table, content);
      return textResult(
        projectComparison(saved),
        `Set ${parsed.cells.length} cell${parsed.cells.length === 1 ? "" : "s"} in "${saved.title}".`,
      );
    },
  },
  {
    name: "delete_comparison",
    description:
      "Delete a comparison table from a client's wiki. Cannot be undone. Requires the 'Manage " +
      "clients' permission.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        table: { type: "string", description: "Table id or exact title." },
      },
      required: ["client", "table"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "edit comparisons");
      const parsed = comparisonRefSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const table = await resolveComparison(resolved.id, parsed.table);
      await deleteWikiComparison(resolved.id, table.id);
      return textResult({ deleted: true, id: table.id }, `Deleted "${table.title}" from ${resolved.name}.`);
    },
  },
  // Monitors beyond add/list — summary, edit, check, remove, incidents (src/server/mcp/monitor-tools.ts).
  ...buildMonitorTools({ resolveClient, textResult }),
  // The rest of a client's wiki, one module per area (§241): Requests; Resources and Updates;
  // Changelog, Pages, Platforms, Designs and Course requests; Estimates, Charts, Metrics and the
  // Timeline's milestones; Launchpad, Code Handover, Golf Data and the Design System.
  ...buildRequestTools({ resolveClient, textResult }),
  ...buildResourceUpdateTools({ resolveClient, textResult }),
  ...buildWikiContentTools({ resolveClient, textResult }),
  ...buildPlanningTools({ resolveClient, textResult }),
  ...buildClientWorkTools({ resolveClient, textResult }),
  ...buildIntegrationTools({ resolveClient, textResult }),
  ...buildDeliveryKitTools({ resolveClient, textResult }),
  {
    name: "enable_wiki_section",
    description:
      "Switch one of a client's optional wiki sections on or off — whether it appears on their wiki " +
      "(and on a shared client link). Sections: " +
      TOGGLEABLE_WIKI_SECTIONS.join(", ") +
      ". Turning one off keeps its content, so turning it back on restores it. The Changelog has no " +
      "switch: it appears once it has an entry (add_changelog_entry). Requires the 'Manage clients' " +
      "permission.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        section: { type: "string", enum: [...TOGGLEABLE_WIKI_SECTIONS], description: "Which section." },
        enabled: { type: "boolean", description: "true = show it, false = hide it." },
      },
      required: ["client", "section", "enabled"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "change wiki sections");
      const parsed = enableWikiSectionToolSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      await WIKI_SECTION_TOGGLES[parsed.section](resolved.id, parsed.enabled);
      return textResult(
        { section: parsed.section, enabled: parsed.enabled },
        `${resolved.name} — ${parsed.section} is now ${parsed.enabled ? "on" : "off"}.`,
      );
    },
  },
  {
    name: "add_changelog_entry",
    description:
      "Add a release note to a client's Changelog (the wiki section appears once it has one). " +
      "Platform is IOS, ANDROID, FIRESTICK, WEB or ALL. Status PENDING (the default) asks the client " +
      "to approve it and posts to their Slack, as the app does; APPROVED records it as already " +
      "signed off. Developer rank or above, for a client you can see.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        platform: { type: "string", enum: ["IOS", "ANDROID", "FIRESTICK", "WEB", "ALL"] },
        version: { type: "string", description: "e.g. 2.4.0" },
        title: { type: "string", description: "One line: what shipped." },
        body: { type: "string", description: "Markdown release notes (optional)." },
        releasedAt: { type: "string", description: "ISO date it went live (optional)." },
        status: { type: "string", enum: ["PENDING", "APPROVED"], description: "Default PENDING." },
      },
      required: ["client", "platform", "version", "title"],
    },
    handler: async (user, args) => {
      if (!isAtLeast(user.role, "DEVELOPER")) throw new ForbiddenError("You don't have permission to add to a changelog.");
      const parsed = addChangelogEntryToolSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const entry = await addChangelogEntry(resolved.id, {
        platform: parsed.platform,
        version: parsed.version,
        title: parsed.title,
        body: parsed.body,
        releasedAt: parsed.releasedAt,
        status: parsed.status,
      });
      return textResult(entry, `${resolved.name} — ${entry.version} "${entry.title}" added to the Changelog (${entry.status === "PENDING" ? "waiting for the client's approval" : "approved"}).`);
    },
  },
  {
    name: "list_wiki",
    description:
      "Overview of a client's wiki — which pages exist (type, title, last updated) and which of the " +
      "11 page types are still empty, plus counts for the other sections (changelog, monitors, " +
      "documents, requests, team), and its free-text Pages (FAQs, sources of truth; read one with " +
      "get_text_page). Use this to see what's there before upsert_wiki_page / get_wiki_page. " +
      "Resolve the client by slug, name, or cuid.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
      },
      required: ["client"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = listWikiSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const wiki = await getOrCreateWiki(resolved.id);
      const present = new Set(wiki.pages.map((p) => p.type));
      const pages = wiki.pages.map((p) => ({
        type: p.type,
        title: p.title,
        updatedAt: p.updatedAt,
        contentType: typeof p.content === "string" ? "markdown" : p.content == null ? "empty" : "structured",
        preview:
          typeof p.content === "string"
            ? p.content.slice(0, 200) + (p.content.length > 200 ? "…" : "")
            : undefined,
      }));
      const overview = {
        client: { id: resolved.id, slug: resolved.slug, name: resolved.name },
        shareEnabled: wiki.shareEnabled,
        pages,
        emptyPageTypes: WIKI_PAGE_TYPE_VALUES.filter((t) => !present.has(t)),
        // Pages (§180): free-text pages the team and the client write. A team-only page is never on
        // the client's wiki; say so, so it isn't quoted to them.
        freePages: {
          enabled: wiki.freePages.enabled,
          pages: wiki.freePages.pages.map((p) => ({
            id: p.id,
            title: p.title,
            teamOnly: p.teamOnly,
            updatedAt: p.updatedAt,
            updatedBy: p.updatedByName,
            preview: p.content.slice(0, 200) + (p.content.length > 200 ? "…" : ""),
          })),
        },
        sections: {
          changelog: wiki.changelog.length,
          courseRequests: wiki.courseRequests.length,
          intakeItems: wiki.intakeItems.length,
          monitors: wiki.monitors.monitors.length,
          documents: wiki.documents.documents.length,
          users: wiki.users.length,
          team: wiki.team.length,
        },
      };
      return textResult(
        overview,
        `${resolved.name} wiki — ${pages.length} page${pages.length === 1 ? "" : "s"}, ${
          overview.emptyPageTypes.length
        } type${overview.emptyPageTypes.length === 1 ? "" : "s"} still empty.`,
      );
    },
  },
  {
    name: "get_wiki_page",
    description:
      "Get the full content of one wiki page by type (e.g. RUNBOOK, ARCHITECTURE, API_DOCS). " +
      "Content is markdown for prose pages, or a structured object for a few types. Resolve the " +
      "client by slug, name, or cuid.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        type: {
          type: "string",
          enum: [...WIKI_PAGE_TYPE_VALUES],
          description: "Which wiki page to fetch.",
        },
      },
      required: ["client", "type"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = getWikiPageSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const wiki = await getOrCreateWiki(resolved.id);
      const page = wiki.pages.find((p) => p.type === parsed.type);
      if (!page) {
        return textResult(
          { exists: false, type: parsed.type },
          `${resolved.name} has no ${parsed.type} page yet — create one with upsert_wiki_page.`,
        );
      }
      return textResult(page, `${resolved.name} — ${parsed.type}: "${page.title}".`);
    },
  },
  {
    name: "get_text_page",
    description:
      "Read one of a client wiki's free-text Pages (FAQs, descriptions, sources of truth — written " +
      "by the team and the client) as markdown. Pass the page's id or its title (from list_wiki). " +
      "A page marked teamOnly is never shown to the client: don't quote it to them. Resolve the " +
      "client by slug, name, or cuid.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        page: { type: "string", description: "The page's id, or its title (case-insensitive)." },
      },
      required: ["client", "page"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = getTextPageSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const { listTextPages } = await import("@/server/wiki-text-pages");
      const wiki = await prisma.clientWiki.findUnique({ where: { clientId: resolved.id }, select: { id: true } });
      const pages = wiki ? await listTextPages(wiki.id, "team") : [];
      const want = parsed.page.trim().toLowerCase();
      const page = pages.find((p) => p.id === parsed.page.trim()) ?? pages.find((p) => p.title.trim().toLowerCase() === want);
      if (!page) {
        return textResult(
          { exists: false, pages: pages.map((p) => ({ id: p.id, title: p.title })) },
          `${resolved.name} has no Page "${parsed.page}".${pages.length ? ` Its pages: ${pages.map((p) => p.title).join(", ")}.` : " It has no Pages yet."}`,
        );
      }
      return textResult(
        page,
        `${resolved.name} — Page "${page.title}"${page.teamOnly ? " (team only: not on the client's wiki)" : ""}.`,
      );
    },
  },
  {
    name: "upsert_wiki_page",
    description:
      "Create or update ANY of a client wiki's 11 page types — IA_GUIDE, DEV_API_GUIDE, API_DOCS, " +
      "ARCHITECTURE, RUNBOOK, DATA_MODEL, APP_STORE_IOS, APP_STORE_ANDROID, APP_STORE_FIRESTICK, " +
      "SYSTEM_STATUS, CUSTOM. One page per type per client; calling again overwrites it (and unhides " +
      "the sidebar section). `content` is markdown for prose pages, or a structured object for a few " +
      "types (e.g. API_DOCS → { endpoints: [...] }). Requires the 'Manage clients' permission.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        type: {
          type: "string",
          enum: [...WIKI_PAGE_TYPE_VALUES],
          description: "Which wiki page to write.",
        },
        title: { type: "string", description: "Page title shown in the sidebar + header." },
        content: {
          type: ["string", "object", "array"],
          description: "Markdown string for prose pages, or a structured object/array for typed pages.",
        },
      },
      required: ["client", "type", "title"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "edit the wiki");
      const parsed = upsertWikiPageSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const page = await upsertWikiPage(resolved.id, {
        type: parsed.type as WikiPageType,
        title: parsed.title,
        content: parsed.content,
      });
      return textResult(
        { id: page.id, type: page.type, title: page.title, updatedAt: page.updatedAt },
        `Saved ${parsed.type} page "${page.title}" on ${resolved.name}.`,
      );
    },
  },
  {
    name: "delete_wiki_page",
    description:
      "Delete a client wiki page by type and hide its sidebar section until re-added. Requires the " +
      "'Manage clients' permission. Only the sidebar page types (IA_GUIDE, DEV_API_GUIDE, API_DOCS, " +
      "ARCHITECTURE, RUNBOOK, DATA_MODEL) are removable this way.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        type: {
          type: "string",
          enum: [...WIKI_PAGE_TYPE_VALUES],
          description: "Which wiki page to delete.",
        },
      },
      required: ["client", "type"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "edit the wiki");
      const parsed = deleteWikiPageSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const result = await deleteWikiPage(resolved.id, { type: parsed.type as WikiPageType });
      return textResult(
        result,
        result.deleted
          ? `Deleted ${parsed.type} page from ${resolved.name}.`
          : `No ${parsed.type} page to delete on ${resolved.name}.`,
      );
    },
  },
  {
    name: "set_client_status",
    description:
      "Move a client through its lifecycle — ACTIVE (current), LEAD (prospect), PENDING_REVIEW, " +
      "INACTIVE (paused), or ARCHIVED. This is how you convert a lead to a current client, park one, " +
      "or bring it back. Requires the 'Manage clients' permission. For INACTIVE you can pass resumeAt " +
      "(ISO date to pick back up) + pauseNote; those clear on any other transition. Set lead detail " +
      "(source/stage/value) with update_client.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        status: {
          type: "string",
          enum: [...WORKSPACE_CLIENT_STATUS_VALUES],
          description: "ACTIVE · LEAD · PENDING_REVIEW · INACTIVE · ARCHIVED.",
        },
        resumeAt: { type: "string", description: "INACTIVE only — ISO date to pick back up." },
        pauseNote: { type: "string", description: "INACTIVE only — why it's paused." },
      },
      required: ["client", "status"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "change client status");
      const parsed = setClientStatusSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const updated = await setClientStatus(
        user.workspaceId,
        resolved.slug,
        parsed.status as WorkspaceClientStatus,
        user,
        { resumeAt: parsed.resumeAt ?? null, pauseNote: parsed.pauseNote ?? null },
      );
      if (!updated) return textResult({ error: "Client not found." }, "Client not found.");
      return textResult(
        { id: updated.id, slug: updated.slug, name: updated.name, status: updated.status },
        `${updated.name} is now ${updated.status}.`,
      );
    },
  },
  {
    name: "add_design",
    description:
      "Add a design link to a client's Designs block (e.g. a Figma file, mockup, or moodboard). " +
      "Requires the 'Manage clients' permission. Resolve the client by slug, name, or cuid. Only " +
      "'name' is required; pass the Figma/design URL as `url`. This is the Designs card — distinct " +
      "from add_platform (hosting/repos/tools).",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (see list_clients)." },
        name: { type: "string", description: "Design name (e.g. 'Homepage v2', 'Brand kit')." },
        url: { type: "string", description: "Design URL (Figma, etc.)." },
        notes: { type: "string", description: "Optional notes." },
      },
      required: ["client", "name"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "add client designs");
      const parsed = addDesignSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const design = await createClientDesign(resolved.id, {
        name: parsed.name,
        url: parsed.url,
        notes: parsed.notes,
      });
      return textResult(
        { id: design.id, name: design.name, url: design.url },
        `Added design "${design.name}" to ${resolved.name}.`,
      );
    },
  },
  {
    name: "list_tasks",
    description:
      "List tasks. Filter by client (slug/name/cuid), status, assignee id ('me' works), " +
      "or a text query `q` (matches title/description). Returns active tasks by default; pass " +
      "includeArchived to include archived. Capped at `limit` (default 100) to stay lean. " +
      "Use to answer 'what's in progress?' or 'what's on Speakify's board?'.",
    inputSchema: {
      type: "object",
      properties: {
        client: {
          type: "string",
          description: "Client slug, name, or cuid. Pass to scope to one client.",
        },
        status: { type: "string", enum: TASK_STATUS_VALUES, description: "Filter by board column." },
        assigneeId: { type: "string", description: "User cuid (from list_members), or 'me'." },
        q: { type: "string", description: "Case-insensitive substring of task title / description." },
        includeArchived: { type: "boolean", description: "Include archived tasks (default false)." },
        limit: { type: "integer", description: "Max tasks to return (default 100, max 200)." },
      },
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = listTasksSchema.parse(args);
      let clientId: string | undefined;
      let clientLabel = "";
      if (parsed.client) {
        const c = await resolveClient(user, parsed.client);
        clientId = c.id;
        clientLabel = ` on ${c.name}`;
      }
      let tasks = await listTasks(user, {
        clientId,
        status: parsed.status,
        assigneeId: parsed.assigneeId,
        // Active + archived, as the description promises — not archived-only (§177).
        includeArchived: parsed.includeArchived ?? false,
        withDescriptions: Boolean(parsed.q), // only to search them
      });
      if (parsed.q) {
        const needle = parsed.q.toLowerCase();
        tasks = tasks.filter(
          (t) =>
            t.title.toLowerCase().includes(needle) ||
            (t.description ?? "").toLowerCase().includes(needle),
        ).map((t) => ({ ...t, description: null }));
      }
      const total = tasks.length;
      const cap = parsed.limit ?? 100;
      const trimmed = tasks.slice(0, cap);
      const summary = `${trimmed.length} task${trimmed.length === 1 ? "" : "s"}${clientLabel}${
        parsed.status ? ` (${parsed.status})` : ""
      }${parsed.q ? ` matching "${parsed.q}"` : ""}${
        total > cap ? ` (of ${total} — raise limit to see more)` : ""
      }.`;
      return textResult(trimmed, summary);
    },
  },
  {
    name: "create_task",
    description:
      "Create a task on a client's board. Defaults: status BACKLOG, priority MEDIUM. " +
      "Pass `client` as a slug, name, or cuid — resolved against your visible clients. " +
      "For assignees, pass cuids from list_members. `category` puts it in a Timeline category " +
      "(see list_task_categories); `parentTaskId` makes it a subtask of that task (one level deep; " +
      "it inherits the parent's assignees unless you pass some).",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid." },
        title: { type: "string", description: "Task title (1–200 chars)." },
        description: { type: "string", description: "Longer-form details (markdown)." },
        acceptanceCriteria: { type: "string", description: "What 'done' looks like." },
        status: { type: "string", enum: TASK_STATUS_VALUES },
        priority: { type: "string", enum: TASK_PRIORITY_VALUES },
        assigneeIds: {
          type: "array",
          items: { type: "string" },
          description: "User cuids from list_members.",
        },
        dueDate: { type: "string", description: "ISO date, e.g. '2026-07-01'." },
        featureBlockId: { type: "string", description: "Cuid of a category (feature block). Prefer `category`." },
        category: {
          type: "string",
          description: "The Timeline category it belongs to: the category's name or id (from list_task_categories).",
        },
        parentTaskId: { type: "string", description: "Cuid of a task on the same client: makes this a subtask of it." },
        label: { type: "string", enum: TASK_LABEL_VALUES, description: "Discipline label." },
        project: { type: "string", description: "The client's project it belongs to: name or id (from list_projects)." },
        release: {
          type: "string",
          description: "The release it ships in: a version like 'v2.0.0' (from list_releases) or a release id.",
        },
        ...CARD_PROPERTIES,
      },
      required: ["client", "title"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = createTaskSchema.parse(args);
      const c = await resolveClient(user, parsed.client);
      const created = await createTask(user, {
        clientId: c.id,
        title: parsed.title,
        description: parsed.description,
        acceptanceCriteria: parsed.acceptanceCriteria ?? null,
        status: parsed.status,
        priority: parsed.priority,
        assigneeIds: parsed.assigneeIds,
        featureBlockId:
          parsed.category !== undefined ? await resolveCategoryRef(user, c.id, parsed.category) : (parsed.featureBlockId ?? null),
        parentId: parsed.parentTaskId ?? null,
        label: parsed.label ?? null,
        projectId: parsed.project !== undefined ? await resolveProjectRef(user, c.id, parsed.project) : null,
        releaseId: parsed.release !== undefined ? await resolveReleaseRef(user, c.id, parsed.release) : null,
        dueDate: parsed.dueDate ?? null,
        itemType: parsed.itemType || null,
        tier: parsed.tier || null,
        area: parsed.area ?? null,
        estimateHours: parsed.estimateHours ?? null,
        boardList: parsed.list ?? null,
        productCardId: parsed.productCard !== undefined ? await resolveCardRef(user, c.id, parsed.productCard) : null,
      });
      return textResult(
        created,
        `Created ${parsed.parentTaskId ? "subtask" : "task"} "${created.title}" on ${c.name} (id: ${created.id}, status: ${created.status}).`,
      );
    },
  },
  {
    name: "update_task",
    description:
      "Update an existing task by id. Any subset of fields may be supplied; only what you pass changes. " +
      "assigneeIds REPLACES the assignees (pass [] to unassign everyone). '' clears: category, release, " +
      "project, label, dueDate, blockedReason, productCard. archived: true takes it off the board (reversible); " +
      "delete_task removes it for good. Honors your client-scoping.",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "Cuid of the task to update." },
        title: { type: "string" },
        description: { type: "string" },
        acceptanceCriteria: { type: "string" },
        status: { type: "string", enum: TASK_STATUS_VALUES },
        priority: { type: "string", enum: TASK_PRIORITY_VALUES },
        assigneeIds: { type: "array", items: { type: "string" } },
        featureBlockId: {
          type: "string",
          description: "Category cuid, or empty string to detach. Prefer `category`.",
        },
        category: {
          type: "string",
          description: "The Timeline category: its name or id (list_task_categories). '' uncategorises.",
        },
        label: { type: "string", enum: [...TASK_LABEL_VALUES, ""], description: "Discipline label; '' clears." },
        project: { type: "string", description: "Project name or id (list_projects); '' takes it out." },
        archived: { type: "boolean", description: "true archives (off the board, kept), false restores." },
        blockedReason: {
          type: "string",
          description: "Marks it blocked on the client, with what you need from them. '' clears the block.",
        },
        release: {
          type: "string",
          description: "A version like 'v2.0.0' or a release id; empty string takes it out of its release.",
        },
        dueDate: { type: "string", description: "ISO date; '' clears it." },
        flag: {
          type: "boolean",
          description: "true flags the task for follow-up (visible to the team), false clears the flag.",
        },
        flagNote: { type: "string", description: "Why it's flagged. Used with flag: true." },
        ...CARD_PROPERTIES,
      },
      required: ["taskId"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = updateTaskSchema.parse(args);
      const {
        taskId, featureBlockId, release, productCard, itemType, tier, list, flag, flagNote,
        category, label, project, dueDate, blockedReason, ...rest
      } = parsed;
      let releaseId: string | null | undefined;
      let productCardId: string | null | undefined;
      let categoryId: string | null | undefined = featureBlockId === "" ? null : featureBlockId;
      let projectId: string | null | undefined;
      if (release !== undefined || productCard !== undefined || category !== undefined || project !== undefined) {
        const clientId = await taskClientId(user, taskId);
        if (release !== undefined) releaseId = await resolveReleaseRef(user, clientId, release);
        if (productCard !== undefined) productCardId = await resolveCardRef(user, clientId, productCard);
        if (category !== undefined) categoryId = await resolveCategoryRef(user, clientId, category);
        if (project !== undefined) projectId = await resolveProjectRef(user, clientId, project);
      }
      const updated = await updateTask(user, taskId, {
        ...rest,
        featureBlockId: categoryId,
        projectId,
        label: label === undefined ? undefined : label || null,
        dueDate: dueDate === undefined ? undefined : dueDate || null,
        blockedReason: blockedReason === undefined ? undefined : blockedReason.trim() || null,
        releaseId,
        productCardId,
        itemType: itemType === undefined ? undefined : itemType || null,
        tier: tier === undefined ? undefined : tier || null,
        boardList: list === undefined ? undefined : list || null,
        flag: flag === undefined ? undefined : flag ? { note: flagNote ?? null } : null,
      });
      return textResult(updated, `Updated task "${updated.title}" (status: ${updated.status}).`);
    },
  },
  {
    name: "list_releases",
    description:
      "List a client's releases (version, name, dates, how many tasks and how many done), in release order. " +
      "Use the version with create_task / update_task's `release`.",
    inputSchema: {
      type: "object",
      properties: { client: { type: "string", description: "Client slug, name, or cuid." } },
      required: ["client"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = listReleasesSchema.parse(args);
      const c = await resolveClient(user, parsed.client);
      const releases = await listReleases(user, c.id);
      return textResult(
        releases,
        releases.length
          ? `${c.name} has ${releases.length} release${releases.length === 1 ? "" : "s"}: ${releases.map((r) => releaseLabel(r)).join("; ")}.`
          : `${c.name} has no releases yet.`,
      );
    },
  },
  {
    name: "create_release",
    description:
      "Add a release to a client (e.g. version 'v2.0.0', name 'Q4: Refinement Session', optional ISO start/end dates). " +
      "Tasks are then put in it with create_task / update_task's `release`.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid." },
        version: { type: "string", description: "e.g. 'v2.0.0'." },
        name: { type: "string", description: "Optional session or theme name." },
        startDate: { type: "string", description: "ISO date, optional." },
        endDate: { type: "string", description: "ISO date, optional." },
      },
      required: ["client", "version"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = releaseCreateMcpParse(args);
      const c = await resolveClient(user, parsed.client);
      const created = await createRelease(user, {
        clientId: c.id,
        version: parsed.version,
        name: parsed.name ?? null,
        startDate: parsed.startDate ?? null,
        endDate: parsed.endDate ?? null,
      });
      return textResult(created, `Added release ${releaseLabel(created)} to ${c.name}.`);
    },
  },
  {
    name: "list_projects",
    description:
      "List a client's live projects (CLAUDE.md §150): name, status, dates, work done, and the releases and categories in each. " +
      "Budget, spend so far and the verdict ('On budget', 'Burning faster than work is getting done') are included only for " +
      "Super Admins and people with 'View client financials'.",
    inputSchema: {
      type: "object",
      properties: { client: { type: "string", description: "Client slug, name, or cuid." } },
      required: ["client"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = listProjectsSchema.parse(args);
      const c = await resolveClient(user, parsed.client);
      const projects = await listClientProjects(user.workspaceId, c.id, { financials: canViewClientFinancials(user) });
      const line = (p: (typeof projects)[number]) =>
        `${p.name} (${PROJECT_STATUS_LABELS[p.status]}, ${percentText(p.progress.share)} done` +
        (p.money ? `, ${p.money.spent == null ? "spend unknown" : formatMoney(p.money.spent, p.money.currency)} of ${p.money.budget == null ? "no budget" : formatMoney(p.money.budget, p.money.currency)}: ${p.money.verdict.text}` : "") +
        ")";
      return textResult(
        projects,
        projects.length ? `${c.name} has ${projects.length} project${projects.length === 1 ? "" : "s"}: ${projects.map(line).join("; ")}.` : `${c.name} has no projects yet.`,
      );
    },
  },
  {
    name: "create_project",
    description:
      "Add a project to a client: a name, an ISO start date, optional end date and status (PLANNED, ACTIVE, ON_HOLD, DONE). " +
      "Link the accepted document it came from with `documentId` (from list_documents): a won Press quote's priced lines, or an older proposal's cost lines, become the budget; " +
      "without one, a budget can be typed (`budgetAmount` + `budgetCurrency`). Requires 'Manage clients'.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid." },
        name: { type: "string", description: "e.g. 'Members app, phase 2'." },
        startDate: { type: "string", description: "ISO date." },
        endDate: { type: "string", description: "ISO date, optional." },
        status: { type: "string", enum: [...PROJECT_STATUSES], description: "Defaults to PLANNED." },
        documentId: { type: "string", description: "An accepted or signed document on this client. It sets the budget." },
        budgetAmount: { type: "number", description: "Only without a document." },
        budgetCurrency: { type: "string", description: "Three-letter code, e.g. GBP. Defaults to GBP." },
      },
      required: ["client", "name", "startDate"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "add projects");
      const parsed = createProjectSchema.parse(args);
      const c = await resolveClient(user, parsed.client);
      const id = await createProject(user.workspaceId, c.id, user.id, {
        name: parsed.name,
        startDate: parsed.startDate,
        endDate: parsed.endDate ?? null,
        status: parsed.status,
        documentId: parsed.documentId ?? null,
        budgetAmount: parsed.documentId ? null : (parsed.budgetAmount ?? null),
        budgetCurrency: parsed.documentId || parsed.budgetAmount == null ? null : (parsed.budgetCurrency ?? "GBP"),
      });
      const project = await getClientProject(user.workspaceId, c.id, id, { financials: canViewClientFinancials(user) });
      return textResult(project, `Added project "${project.name}" to ${c.name}.`);
    },
  },
  {
    name: "forge_import_plan",
    description:
      "Dry run of importing a client's product plan from their planning tool (Big Wedge's Forge board) into their Foundry board. " +
      "Writes nothing. Returns the counts, the items waiting for a decision (with suggested matching tasks) and a readable report. " +
      "Admins only. Pass `decisions` to see how the plan changes with them.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (e.g. 'wedge')." },
        feedUrl: { type: "string", description: "Optional https feed address. Defaults to Big Wedge's." },
        decisions: {
          type: "array",
          description: "Optional review decisions: { forgeId, decision } where decision is a task id, 'create' or 'skip'.",
          items: {
            type: "object",
            properties: { forgeId: { type: "string" }, decision: { type: "string" } },
            required: ["forgeId", "decision"],
            additionalProperties: false,
          },
        },
      },
      required: ["client"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      if (!isAtLeast(user.role, "ADMIN")) throw new ForbiddenError("Only an Admin can import a client's plan.");
      const parsed = forgePlanBodySchema.extend({ client: z.string().trim().min(1) }).parse(args);
      const c = await resolveClient(user, parsed.client);
      const plan = await planForgeImport({ workspaceId: user.workspaceId, clientId: c.id, feedUrl: parsed.feedUrl, decisions: parsed.decisions });
      const review = plan.items
        .filter((i) => i.action === "review")
        .map((i) => ({ forgeId: i.forgeId, type: i.forgeType, title: i.title, stage: i.stage, reason: i.reason, candidates: i.candidates }));
      const k = plan.counts;
      return textResult(
        { counts: k, missingColumns: plan.missingColumns, review, report: renderForgePlanMarkdown(plan, { generatedAt: new Date().toISOString().slice(0, 10) }) },
        `Dry run for ${c.name}: ${k.considered} items. ${k.create} new cards, ${k.link} existing tasks become cards, ${k.devLinks} dev tasks linked, ` +
          `${k.alreadyImported} already imported, ${k.review} waiting for a decision.` +
          (plan.missingColumns.length ? ` Missing board columns: ${plan.missingColumns.join(", ")}.` : ""),
      );
    },
  },
  {
    name: "forge_import_apply",
    description:
      "Run the import a forge_import_plan dry run described, for a client. Only creates cards and releases, links dev tasks to cards " +
      "and fills empty fields; never deletes, archives or moves a task, and a re-run does only what's left. Admins only. " +
      "`approvedReviewLinks` is required (it may be empty): the decision for each item that was waiting, as { forgeId, decision } " +
      "where decision is a task id, 'create' or 'skip'. Items with no decision stay waiting and aren't imported.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (e.g. 'wedge')." },
        feedUrl: { type: "string", description: "Optional https feed address. Defaults to Big Wedge's." },
        approvedReviewLinks: {
          type: "array",
          items: {
            type: "object",
            properties: { forgeId: { type: "string" }, decision: { type: "string" } },
            required: ["forgeId", "decision"],
            additionalProperties: false,
          },
        },
      },
      required: ["client", "approvedReviewLinks"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      if (!isAtLeast(user.role, "ADMIN")) throw new ForbiddenError("Only an Admin can import a client's plan.");
      const parsed = forgeApplyBodySchema.extend({ client: z.string().trim().min(1) }).parse(args);
      const c = await resolveClient(user, parsed.client);
      const result = await applyForgeImport({
        workspaceId: user.workspaceId,
        clientId: c.id,
        actorId: user.id,
        feedUrl: parsed.feedUrl,
        approvedReviewLinks: parsed.approvedReviewLinks,
      });
      return textResult(
        result,
        `Imported into ${c.name}: ${result.created} new cards, ${result.linked} existing tasks became cards, ${result.devLinked} dev tasks linked, ` +
          `${result.releasesCreated} releases added, ${result.keyDatesCreated} key dates added, ${result.filled} cards filled in. ${result.pendingReview} still waiting for a decision.`,
      );
    },
  },
  {
    name: "sheets_to_board_plan",
    description:
      "Dry run of moving a client's old wiki Sheets onto their Board (Sheets was retired, CLAUDE.md §127). Writes nothing. " +
      "Each live row would become a product card in a list named after its sheet, carrying every cell; a row already sent " +
      "to the board links its dev task to the new card. Returns counts and every row's plan. Requires 'Manage clients'.",
    inputSchema: {
      type: "object",
      properties: { client: { type: "string", description: "Client slug, name, or cuid (e.g. 'wedge')." } },
      required: ["client"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "move a client's sheets onto the board");
      const parsed = z.object({ client: z.string().trim().min(1) }).strict().parse(args);
      const c = await resolveClient(user, parsed.client);
      const plan = await planSheetsToBoard({ workspaceId: user.workspaceId, clientId: c.id });
      const k = plan.counts;
      const rows = plan.rows.map((r) => ({
        sheet: r.sheetTitle,
        row: r.rowId,
        action: r.action,
        title: r.title,
        type: r.itemType,
        status: r.status,
        column: r.columnId,
        linksDevTask: r.linkDevTaskId,
        cells: r.cellsCarried,
        screenshots: r.uploads.length,
        note: r.note,
      }));
      return textResult(
        { counts: k, rows },
        `Dry run for ${c.name}: ${k.rows} rows in ${k.sheets} sheets. ${k.create} new cards (${k.linkDevTask} link the dev task they were sent to), ` +
          `${k.joinCard} existing cards join a list, ${k.already} already moved. ${k.cellsCarried} cells and ${k.uploads} screenshots carried.`,
      );
    },
  },
  {
    name: "sheets_to_board_apply",
    description:
      "Move a client's old wiki Sheets onto their Board, as the sheets_to_board_plan dry run described. Only creates cards, links dev " +
      "tasks that deliver no card yet and puts existing cards in a list; never deletes, moves or renames a task, and never changes the " +
      "sheets. A re-run does only what's left. Screenshots are copied onto the cards. Requires 'Manage clients'.",
    inputSchema: {
      type: "object",
      properties: { client: { type: "string", description: "Client slug, name, or cuid (e.g. 'wedge')." } },
      required: ["client"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "move a client's sheets onto the board");
      const parsed = z.object({ client: z.string().trim().min(1) }).strict().parse(args);
      const c = await resolveClient(user, parsed.client);
      const r = await applySheetsToBoard({ workspaceId: user.workspaceId, clientId: c.id, actorId: user.id });
      const { plan: _plan, ...result } = r;
      void _plan;
      return textResult(
        result,
        `Moved ${c.name}'s sheets: ${r.created} new cards, ${r.devLinked} dev tasks linked, ${r.joined} existing cards put in a list, ` +
          `${r.skipped} already moved. ${r.imagesCopied} screenshots copied` +
          (r.imagesFailed.length ? `, ${r.imagesFailed.length} couldn't be` : "") +
          (r.imagesDeferred ? `, ${r.imagesDeferred} left for the next run` : "") +
          ".",
      );
    },
  },
  {
    name: "list_members",
    description:
      "List the workspace's current members: id, name and role (Admins also get email). " +
      "Use to find assigneeIds for create_task / update_task.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    handler: async (user) => {
      // The team list is internal, as GET /api/team/members decides with assertInternal (§430).
      assertInternal(user);
      // Active members only — an archived person can't be assigned anything — and email only
      // for Admins: picking an assignee needs a name, not everyone's address.
      const members = await prisma.workspaceMember.findMany({
        where: { workspaceId: user.workspaceId, ...ACTIVE_MEMBER, user: seedAccountUserWhere() },
        select: { id: true, role: true, user: { select: { id: true, name: true, email: true } } },
        orderBy: { createdAt: "asc" },
      });
      const withEmail = isAtLeast(user.role, "ADMIN");
      const projected = members.map((m) => ({
        id: m.user.id,
        memberId: m.id,
        name: m.user.name ?? null,
        ...(withEmail ? { email: m.user.email } : {}),
        role: m.role,
      }));
      return textResult(projected, `${projected.length} workspace member${projected.length === 1 ? "" : "s"}.`);
    },
  },
  {
    name: "find_meetings",
    description:
      "Search Scribe meeting notes for a client. Returns meeting title, date, " +
      "AI summary, decisions, and action items. Use to answer 'what did we agree " +
      "with X last week?' or 'show me the kickoff call decisions for Y'. " +
      "Honors your client scoping.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid — required." },
        q: { type: "string", description: "Optional case-insensitive substring of meeting title / summary / transcript." },
        limit: { type: "integer", description: "Max meetings to return (default 20, max 50)." },
      },
      required: ["client"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = findMeetingsSchema.parse(args);
      const c = await resolveClient(user, parsed.client);
      const rows = await listClientMeetings(user.workspaceId, c.id, parsed.q);
      const cap = parsed.limit ?? 20;
      const trimmed = rows.slice(0, cap);
      const projected = trimmed.map((m) => ({
        id: m.id,
        title: m.title,
        startedAt: m.startedAt ? m.startedAt.toISOString() : null,
        endedAt: m.endedAt ? m.endedAt.toISOString() : null,
        status: m.status,
        summary: m.summary,
        decisions: m.decisions,
        actionItems: m.actionItems.map((a) => ({
          id: a.id,
          text: a.text,
          owner: a.owner,
          done: a.done,
        })),
      }));
      return textResult(
        projected,
        `${projected.length} meeting${projected.length === 1 ? "" : "s"} on ${c.name}${
          parsed.q ? ` matching "${parsed.q}"` : ""
        }${rows.length > cap ? ` (of ${rows.length} total — pass a larger limit to see more)` : ""}.`,
      );
    },
  },
  {
    name: "get_client_facts",
    description:
      "A client's fact sheet and decisions log: short dated lines pulled automatically " +
      "from its meetings and request threads, newest first, each with its source (type, id, title, " +
      "date). Use it first for 'what have we agreed with X?' or 'what did we decide about Y?', then " +
      "find_meetings for the detail. Lines a later one replaced are left out unless includeEarlier. " +
      "Lines that carry prices are left out unless you can see costs, rates or financials. " +
      "Honors your client scoping; team only, never shown to the client.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid (required)." },
        kind: { type: "string", enum: ["fact", "decision"], description: "Only facts, or only decisions." },
        includeEarlier: { type: "boolean", description: "Also list lines a later one replaced (default false)." },
      },
      required: ["client"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = clientFactsSchema.parse(args);
      if (isExternalRole(user.role)) throw new Error("Facts and decisions are for the team only.");
      const c = await resolveClient(user, parsed.client);
      const { canSeeFactPrices, listClientFacts } = await import("@/server/client-facts/read");
      const { facts, pricedHidden } = await listClientFacts(user.workspaceId, c.id, {
        canSeePrices: canSeeFactPrices(user),
        includeEarlier: parsed.includeEarlier ?? false,
      });
      const shown = parsed.kind ? facts.filter((f) => f.kind === parsed.kind) : facts;
      const projected = shown.map((f) => ({
        id: f.id,
        kind: f.kind,
        text: f.text,
        date: f.sourceDate.slice(0, 10),
        source: { type: f.sourceType, id: f.sourceId, title: f.sourceTitle },
        ...(f.supersededById ? { replacedBy: f.supersededById } : {}),
      }));
      return textResult(
        { facts: projected, pricedHidden },
        `${projected.length} line${projected.length === 1 ? "" : "s"} on ${c.name}'s fact sheet` +
          `${pricedHidden ? ` (${pricedHidden} carrying prices left out)` : ""}.`,
      );
    },
  },
  {
    name: "move_meeting",
    description:
      "File a Scribe meeting under a different client, or under none ('none'), when the automatic " +
      "pass put it in the wrong place. Pass the meeting id from find_meetings. You must be able to " +
      "see both the client it's on now and the one it's going to.",
    inputSchema: {
      type: "object",
      properties: {
        meeting: { type: "string", description: "The meeting id (from find_meetings)." },
        client: { type: "string", description: "Client slug, name or cuid to move it to, or 'none' to leave it unfiled." },
      },
      required: ["meeting", "client"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = moveMeetingSchema.parse(args);
      const meeting = await prisma.meeting.findFirst({
        where: { id: parsed.meeting, workspaceId: user.workspaceId },
        select: { id: true, title: true, clientId: true, source: true, ownerUserId: true },
      });
      if (!meeting) return textResult({ error: "Meeting not found." }, "Meeting not found.");
      // Someone else's Foundry OS recording is private to them, filed or not (§430).
      if (!meetingOpenTo(meeting, user.id)) {
        return textResult({ error: "Only the person who recorded it can move a Foundry OS recording." }, "Only the person who recorded it can move a Foundry OS recording.");
      }
      // The meeting's notes are the current client's: moving one you can't see would read it out.
      if (meeting.clientId) await assertClientAccess(user, meeting.clientId);
      else if (!canSeeAllClients(user)) throw new ForbiddenError("Only someone who sees every client can file an unfiled meeting.");
      const none = parsed.client.trim().toLowerCase() === "none";
      const target = none ? null : await resolveClient(user, parsed.client);
      const moved = await reassignMeetingClient(user.workspaceId, meeting.id, target?.id ?? null, user.id);
      if (!moved) return textResult({ error: "Meeting not found." }, "Meeting not found.");
      return textResult(
        { id: meeting.id, title: meeting.title, client: target ? { id: target.id, slug: target.slug, name: target.name } : null },
        target ? `"${meeting.title}" is now filed under ${target.name}.` : `"${meeting.title}" is no longer filed under a client.`,
      );
    },
  },
  {
    name: "add_to_client_team",
    description:
      "Put a Gitwork member on a client's team: they can then see and work on that client, and " +
      "Dispatch and the client's Slack channel count them as its team. It doesn't make them one of " +
      "the client's developers (that's a placement, which sets the dev count). Pass productTeam: " +
      "true to also show them on the client's wiki header as one of its leads. Requires the " +
      "'Manage clients' permission.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid." },
        member: { type: "string", description: "The member's name or email (see list_members)." },
        productTeam: { type: "boolean", description: "Also list them as a lead on the client's wiki header." },
      },
      required: ["client", "member"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "change a client's team");
      const parsed = teamMemberSchema.parse(args);
      const client = await resolveClient(user, parsed.client);
      const member = await resolveMember(user, parsed.member);
      await prisma.clientAssignment.upsert({
        where: { clientId_userId: { clientId: client.id, userId: member.id } },
        create: { workspaceId: user.workspaceId, clientId: client.id, userId: member.id },
        update: {},
      });
      if (parsed.productTeam) {
        const row = await prisma.workspaceClient.findFirst({ where: { id: client.id }, select: { productTeamUserIds: true } });
        const ids = row?.productTeamUserIds ?? [];
        if (!ids.includes(member.id)) await setClientProductTeam(user.workspaceId, client.slug, [...ids, member.id]);
      }
      const team = await clientTeam(user.workspaceId, client.id);
      return textResult(
        { client: client.slug, member: member.name, productTeam: Boolean(parsed.productTeam), team: team.map((t) => t.name) },
        `${member.name} is on ${client.name}'s team${parsed.productTeam ? " and its wiki header" : ""}.`,
      );
    },
  },
  {
    name: "remove_from_client_team",
    description:
      "Take a Gitwork member off a client's team (and off its wiki header's leads). It doesn't end a " +
      "developer's placement; use end_placement for that. Requires the 'Manage clients' permission.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid." },
        member: { type: "string", description: "The member's name or email (see list_members)." },
      },
      required: ["client", "member"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageClients, "change a client's team");
      const parsed = teamMemberSchema.parse(args);
      const client = await resolveClient(user, parsed.client);
      const member = await resolveMember(user, parsed.member);
      const { count } = await prisma.clientAssignment.deleteMany({ where: { clientId: client.id, userId: member.id } });
      const row = await prisma.workspaceClient.findFirst({ where: { id: client.id }, select: { productTeamUserIds: true } });
      const ids = row?.productTeamUserIds ?? [];
      const wasLead = ids.includes(member.id);
      if (wasLead) await setClientProductTeam(user.workspaceId, client.slug, ids.filter((id) => id !== member.id));
      return textResult(
        { client: client.slug, member: member.name, removed: count > 0 || wasLead },
        count > 0 || wasLead ? `${member.name} is off ${client.name}'s team.` : `${member.name} wasn't on ${client.name}'s team.`,
      );
    },
  },
  {
    name: "end_placement",
    description:
      "End a developer's placement on a client from today, so they drop off its developers and dev " +
      "count and show as unassigned in Staff. Their history on the client is kept. Requires the " +
      "'Manage Code' permission.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid." },
        developer: { type: "string", description: "The developer's name or email, as get_client lists them." },
      },
      required: ["client", "developer"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageCode, "end a developer's placement");
      const parsed = endPlacementSchema.parse(args);
      const client = await resolveClient(user, parsed.client);
      const open = await prisma.placement.findMany({
        where: { clientId: client.id, ...currentPlacementWhere(), candidate: { workspaceId: user.workspaceId } },
        select: { id: true, candidate: { select: { id: true, name: true, email: true } } },
      });
      const needle = parsed.developer.trim().toLowerCase();
      const exact = open.filter((p) => p.candidate.name.toLowerCase() === needle || (p.candidate.email ?? "").toLowerCase() === needle);
      const hits = exact.length ? exact : open.filter((p) => p.candidate.name.toLowerCase().includes(needle));
      const people = [...new Set(hits.map((p) => p.candidate.id))];
      if (people.length === 0) {
        return textResult(
          { error: "No open placement.", open: open.map((p) => p.candidate.name) },
          `No open placement on ${client.name} for "${parsed.developer}".${open.length ? ` On it now: ${open.map((p) => p.candidate.name).join(", ")}.` : ""}`,
        );
      }
      if (people.length > 1) throw new Error(`"${parsed.developer}" matches ${people.length} developers on ${client.name}. Use the full name or email.`);
      await prisma.placement.updateMany({ where: { id: { in: hits.map((p) => p.id) } }, data: { endDate: new Date() } });
      const name = hits[0].candidate.name;
      return textResult({ client: client.slug, developer: name, ended: hits.length }, `${name}'s placement on ${client.name} has ended.`);
    },
  },
  {
    name: "create_document",
    description:
      "Create a new Press (Word) document, as Docs → New document → Blank does: the house cover, running " +
      "header and footer, in the business's own name, as a DRAFT. Pass `content` (markdown) to write its body " +
      "in the same call, or use set_press_content / append_press_content afterwards. For an invoice, quote, " +
      "contract, letter or delivery document, use create_press_from_template instead, which starts from the " +
      "business suite's own wording and figures. Blocks documents (the old section builder) can no longer be " +
      "made (§341); existing ones still open in Docs. Requires the 'Manage documents' permission.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Document title (1–200 chars)." },
        client: { type: "string", description: "Optional client slug, name, or cuid to attach the doc to." },
        content: {
          type: "string",
          description:
            "Optional body, in markdown: `#`/`##`/`###` headings, paragraphs, `-` bullets, `1.` lists, `| … |` " +
            "tables, `>` callouts, links, **bold** / *italic*. The cover, header and footer stay as they are.",
        },
        pressCover: {
          type: "string",
          enum: [...PRESS_COVERS],
          description:
            "Which front cover the Word file starts with. All three bleed to the page edge. `dark` (default) is " +
            "the house cover, `light` is the same on cream, and `simple` drops the standfirst for things like an " +
            "NDA or a change order.",
        },
        productName: { type: "string", description: "Optional product / project name, kept on the document record." },
        documentType: {
          type: "string",
          enum: ["PRESS"],
          description: "Always PRESS. Kept so older callers that send it still work.",
        },
      },
      required: ["title"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageDocs, "create documents");
      const parsed = createDocumentSchema.parse(args);

      let clientId: string | null = null;
      let clientName: string | undefined;
      if (parsed.client) {
        const resolved = await resolveClient(user, parsed.client);
        clientId = resolved.id;
        clientName = resolved.name;
      }

      const workspaceId = user.workspaceId;
      const { user: defaultUser } = await ensureBaseRecords();
      // Another business's document names it, not Gitwork (§271). No-op for Gitwork.
      const { identity, docTheme } = await loadWorkspaceBrand(workspaceId);
      // The number is printed in the Word file, so the file is built inside the retry, which steps
      // past a number another business already holds (see `createWithDocumentNumber`).
      const document = await createWithDocumentNumber(workspaceId, "PRESS", async (documentNumber) => {
        let bytes: Uint8Array = new Uint8Array(await buildGitworkPressTemplate({
          title: parsed.title,
          clientName,
          documentNumber,
          // The business's own cover style when the caller named none (§423). Gitwork has no theme.
          cover: pressCoverFor(parsed.pressCover, docTheme),
          identity,
          theme: docTheme,
        }));
        if (parsed.content?.trim()) {
          try {
            bytes = setPressBody(new Uint8Array(bytes), parsed.content, pressBodyOptions(identity, docTheme));
          } catch (refusal) {
            if (refusal instanceof PressBodyRefused) throw new Error(refusal.message);
            throw refusal;
          }
          if (bytes.byteLength > MAX_PRESS_BYTES) {
            throw new Error(`That document comes to ${(bytes.byteLength / 1024 / 1024).toFixed(1)}MB, over the ${MAX_PRESS_BYTES / 1024 / 1024}MB limit.`);
          }
        }

        return prisma.document.create({
          data: {
            workspaceId,
            // Ownership traces to the MCP user, so audit trails attribute correctly.
            ownerId: user.id ?? defaultUser.id,
            documentType: "PRESS",
            documentNumber,
            pressDoc: Buffer.from(bytes),
            status: "DRAFT",
            title: parsed.title,
            productName: parsed.productName,
            clientName,
            clientId,
            summary: "",
            version: "v1.0",
            metadata: {
              ...DEFAULT_PROPOSAL_METADATA,
              client: clientName ?? DEFAULT_PROPOSAL_METADATA.client,
              owner: resolveDocumentOwnerName(user, null, defaultUser.name),
            },
          },
          select: { id: true, title: true, documentNumber: true, documentType: true, status: true },
        });
      });

      return textResult(
        { ...document, editUrl: documentHref(document) },
        `Created Press document ${document.documentNumber}: "${document.title}"${clientName ? ` for ${clientName}` : ""}${
          parsed.content?.trim() ? ", with its body written" : ""
        }. Open it in Press to edit.`,
      );
    },
  },
  {
    name: "update_document",
    description:
      "Change a document's details by its documentId: title, status, summary, product name, the client name " +
      "on it, labels, or which client it belongs to (`client`). Omitted fields are left as they are. Setting " +
      "status ARCHIVED archives it, as Docs' Archive does. The words inside a Press document are written with " +
      "set_press_content (the whole body) or append_press_content (added to the end), not here. A document " +
      "out for signature, or signed, is locked. Requires the 'Manage documents' permission.",
    inputSchema: {
      type: "object",
      properties: {
        documentId: { type: "string", description: "The document's id (from list_documents or create_document)." },
        title: { type: "string", description: "New title (1–200 chars)." },
        status: {
          type: "string",
          enum: ["DRAFT", "PRODUCT_SIGN_OFF", "TECH_SIGN_OFF", "IN_REVIEW", "APPROVED", "SENT", "ACCEPTED", "DECLINED", "ARCHIVED"],
          description: "New document status. ARCHIVED archives it; any other status from ARCHIVED brings it back.",
        },
        summary: { type: "string", description: "Short summary shown in document lists." },
        productName: { type: "string", description: "Product / project name." },
        clientName: { type: "string", description: "The client name shown on the document record." },
        client: { type: "string", description: "Move it to this client (slug, name or id), or \"none\" to make it client-less." },
        labels: { type: "array", items: { type: "string" }, description: "Up to 20 short tag labels." },
      },
      required: ["documentId"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = updateDocumentSchema.parse(args);
      const { documentId, client, ...rest } = parsed;
      // Only documents for the caller's own clients (or their own client-less drafts). Reported
      // as "not found", like the type gate, so ids outside their scope reveal nothing.
      const target = await prisma.document.findUnique({
        where: { id: documentId },
        select: { id: true, workspaceId: true, clientId: true, ownerId: true, visibility: true, status: true },
      });
      if (!target || !(await canReachDocument(user, target))) {
        throw new Error("Document not found.");
      }
      let clientId: string | null | undefined;
      let movedTo: string | null = null;
      if (client !== undefined) {
        if (/^none$/i.test(client.trim())) clientId = null;
        else {
          const resolved = await resolveClient(user, client);
          clientId = resolved.id;
          movedTo = resolved.name;
        }
      }
      const proposal = await updateDocument(user, documentId, { ...rest, ...(clientId !== undefined ? { clientId } : {}) });
      // Archive as Docs' own Archive does: the status AND the date it was archived (§409).
      if (rest.status === "ARCHIVED" && target.status !== "ARCHIVED") {
        await prisma.document.update({ where: { id: documentId }, data: { archivedAt: new Date() } });
      } else if (rest.status && rest.status !== "ARCHIVED" && target.status === "ARCHIVED") {
        await prisma.document.update({ where: { id: documentId }, data: { archivedAt: null } });
      }
      return textResult(
        {
          id: proposal.id,
          title: proposal.title,
          documentNumber: proposal.documentNumber,
          documentType: proposal.documentType,
          status: proposal.status,
          editUrl: documentHref(proposal),
        },
        `Updated ${proposal.documentType} ${proposal.documentNumber}: "${proposal.title}"${movedTo ? `, now under ${movedTo}` : clientId === null ? ", now client-less" : ""}.`,
      );
    },
  },
  {
    name: "pulse_scan",
    description:
      "Run a Pulse production-readiness + security scan on a URL (website, API, or App Store / Google Play / " +
      "Chrome Web Store listing) or a GitHub repo, and return a compact verdict covering only the checks that apply " +
      "to that product: " +
      "health score, confirmed issues, live Supabase RLS check, security/TLS/accessibility grades, " +
      "compliance gaps for target markets, and `issues`: every open problem worst first, each with why it matters and " +
      "how to fix it. Ideal to validate an AI-built app before shipping: scan, fix the issues, scan again. " +
      "Synchronous (~15–30s). Requires the 'Manage Pulse' permission.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The https:// URL to scan (website, API, or a store listing link). Pass githubRepo as well to scan the live product and its code together, which settles far more checks." },
        githubRepo: { type: "string", description: "owner/repo to scan its source, on its own or together with url." },
        platform: { type: "string", enum: [...PULSE_PLATFORMS], description: "What the product is. Optional: a store link or a repo's detected shape overrides it." },
        targetMarkets: { type: "array", items: { type: "string" }, description: "Optional jurisdiction codes the product serves (e.g. EU, UK, US, US-CA)." },
        saveToClient: {
          type: "string",
          description:
            "Optional client slug, name or id. When set, the scan is ALSO saved as a full in-app scan on that client " +
            "(it then appears in the client's Pulse list, the code portfolio and the weekly email), exactly as if started " +
            "from the app. The full scan, including its AI write-up, finishes in the background over a few minutes; the " +
            "verdict returned now is the quick one. Needs permission to run AI scans.",
        },
        projectName: { type: "string", description: "Name for the saved scan (with saveToClient). Defaults to the repo or host." },
        compareTo: {
          type: "string",
          description:
            "Optional URL or owner/repo already scanned in Foundry (often the same as url). The verdict then has `comparison`: what is new, " +
            "fixed and still open since that scan. Use it after fixing issues to see that they went and nothing else broke. Takes a minute or two.",
        },
      },
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManagePulse, "run Pulse scans");
      const parsed = pulseScanToolSchema.parse(args);
      if (parsed.saveToClient) {
        // The same path as POST /api/pulse/scans: a saved scan spends AI tokens after its
        // checks, so it needs the AI gate as well, and the client must be in the caller's scope.
        assertCan(user, canGenerateAi, "run AI-powered Pulse scans");
        const client = await resolveClient(user, parsed.saveToClient);
        const inputType = parsed.url ? ("URL" as const) : ("GITHUB_REPO" as const);
        const projectName = parsed.projectName ?? (parsed.url ? new URL(parsed.url).hostname : parsed.githubRepo!);
        const { scan, aiConfig } = await createPulseScanRecord({
        workspaceId: user.workspaceId,
          projectName,
          inputType,
          inputUrl: parsed.url,
          inputGithubRepo: parsed.githubRepo,
          platform: parsed.platform,
          clientId: client.id,
          targetMarkets: parsed.targetMarkets,
          triggeredByUserId: user?.id ?? null,
          viewer: await projectViewer(user),
        });
        after(() =>
          runAnalysis(scan.id, { inputType, inputUrl: parsed.url, inputGithubRepo: parsed.githubRepo, projectName, platform: parsed.platform, clientId: client.id }, aiConfig),
        );
        return textResult(
          { scanId: scan.id, client: client.name, status: "RUNNING", note: "Saved on the client. Use pulse_scan_result with this scanId once it finishes (a few minutes)." },
          `Saved scan ${scan.id} started on ${client.name}. Check it with pulse_scan_result in a few minutes.`,
        );
      }
      // §353: a repository is read as this workspace, never with Gitwork's token for another business.
      const { withWorkspaceGithub } = await import("@/server/github-scope");
      // §368: the business's own check settings, as /api/agents/pulse-scan reads them.
      const { loadCheckPolicy } = await import("@/server/check-config");
      const checkPolicy = await loadCheckPolicy(user.workspaceId);
      const viewer = await projectViewer(user);
      const verdict = await withWorkspaceGithub(user.workspaceId, () =>
        runAgentScan({ url: parsed.url, githubRepo: parsed.githubRepo, platform: parsed.platform, targetMarkets: parsed.targetMarkets, checkPolicy,
          compare: parsed.compareTo ? { workspaceId: user.workspaceId, target: parsed.compareTo, viewer, canSee: canSeeAllClients(user) ? undefined : (id) => canViewPulseScan(user, id, () => assignedClientIds(user)) } : undefined,
        }),
      );
      return textResult(verdict, verdict.summary);
    },
  },
  {
    name: "pulse_scan_result",
    description: "Fetch the compact verdict for an existing Pulse scan by its scanId (e.g. a full in-app scan): the release decision, " +
      "score, and `issues`, every open problem worst first with why it matters and how to fix it. Use it to fix what a scan found. " +
      "With handover: true it returns the product handover instead: what the product is, what to work on, how to run it, and its pages, API, data, services and settings. Use that to learn a codebase you have not seen.",
    inputSchema: {
      type: "object",
      properties: {
        scanId: { type: "string", description: "The Pulse scan id." },
        handover: { type: "boolean", description: "Return the product handover (Markdown) instead of the verdict." },
      },
      required: ["scanId"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManagePulse, "read Pulse scans");
      const parsed = pulseResultToolSchema.parse(args);
      const scan = await getPulseScan(parsed.scanId, user.workspaceId);
      if (!scan) return textResult({ error: "Scan not found." }, "Scan not found.");
      // Scoped like GET /api/pulse/scans/[scanId] (§430): a scan for a client you aren't on,
      // that you didn't run yourself, reads as not found, so an id probe learns nothing.
      if (!canSeeAllClients(user) && !(await canViewPulseScan(user, scan.id, () => assignedClientIds(user)))) {
        return textResult({ error: "Scan not found." }, "Scan not found.");
      }
      // A scan still running has no verdict yet. It used to be mapped to FAILED, which
      // buildAgentVerdict turns into an INCONCLUSIVE gate on a score of 0 (§430).
      if (scan.status !== "COMPLETED" && scan.status !== "FAILED") {
        const note = "Still running. Call pulse_scan_result again in a minute or two.";
        return textResult({ scanId: scan.id, status: scan.status, note }, `Scan ${scan.id} is ${scan.status}: ${note}`);
      }
      const found = await getFindingStates(scan.id, await projectViewer(user));
      if (parsed.handover) {
        const { scanHandover } = await import("@/server/pulse-map/read");
        const handover = await scanHandover(scan, found, user);
        return textResult({ scanId: scan.id, handover }, `The handover for ${scan.projectName}.`);
      }
      const verdict = buildAgentVerdict({
        url: scan.inputUrl ?? scan.inputGithubRepo ?? scan.projectName,
        status: scan.status,
        healthScore: scan.healthScore,
        techStack: scan.techStack ?? [],
        checks: scan.checks.map((c) => ({
          ...c,
          category: c.category as CheckCategory,
          detail: c.detail ?? undefined,
          evidence: c.evidence ?? undefined,
          confidence: c.confidence ?? undefined,
          confidenceReason: c.confidenceReason ?? undefined,
          trustBucket: c.trustBucket ?? undefined,
          severity: c.severity ?? undefined,
          evidenceStrength: c.evidenceStrength ?? undefined,
          controlId: c.controlId ?? undefined,
          detectorStatus: c.detectorStatus ?? undefined,
          detectorDetail: c.detectorDetail ?? undefined,
        })),
        targetMarkets: scan.targetMarkets ?? undefined,
        detectedMarkets: (scan.detectedMarkets ?? undefined) as undefined | import("@/server/pulse-checks/jurisdictions").JurisdictionCode[],
        // Re-derived from the stored checks rather than read off the stored
        // gate, so a scan run before the gate existed still gets a decision and
        // an old scan can never carry a decision its own checks no longer
        // support. The collectors come from the stored breakdown because they
        // are the one input that cannot be recovered from the checks alone.
        collectors: scan.scoreBreakdown?.collectors,
        platform: scan.platform,
        name: scan.projectName,
        relevance: scan.scoreBreakdown?.relevance,
        inputType: scan.inputType,
        // Without this a site-and-code scan was judged by the site's rules, and could pass here
        // while the app blocked it.
        withSource: scan.inputType === "URL" && Boolean(scan.inputGithubRepo),
        states: found.states,
        fixFacts: await scanFixFacts(scan.id, user.workspaceId, user.role),
      });
      return textResult(verdict, verdict.summary);
    },
  },
  {
    name: "whoami",
    description:
      "Return the Foundry user Claude is acting as — id, name, email, role, and key " +
      "capabilities. Zero args. Use it to resolve 'me' (e.g. for list_tasks assigneeId) and to " +
      "know what you're allowed to do before calling other tools.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    handler: async (user) => {
      const me = {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        workspaceId: user.workspaceId,
        capabilities: {
          manageClients: canManageClients(user),
          manageDocs: canManageDocs(user),
          managePulse: canManagePulse(user),
          seeAllClients: canSeeAllClients(user),
        },
      };
      return textResult(me, `You are ${user.name ?? user.email} (${user.role}).`);
    },
  },
  {
    name: "get_task",
    description:
      "Get one task in full — description, acceptance criteria, assignees, subtasks, and the " +
      "comment thread. Pass the task cuid (from list_tasks). Honors your client-scoping.",
    inputSchema: {
      type: "object",
      properties: { taskId: { type: "string", description: "Cuid of the task." } },
      required: ["taskId"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = getTaskSchema.parse(args);
      const task = await getTask(user, parsed.taskId);
      return textResult(task, `Task "${task.title}" (${task.status}) on ${task.client.name}.`);
    },
  },
  {
    name: "comment_task",
    description:
      "Add a comment / note to a task's thread (supports @mentions of workspace members). " +
      "Use to leave an update, ask a question, or record a decision on a task.",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "Cuid of the task to comment on." },
        body: { type: "string", description: "Comment text (markdown; @name to mention)." },
      },
      required: ["taskId", "body"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = commentTaskSchema.parse(args);
      const comment = await addTaskComment(user, parsed.taskId, parsed.body);
      return textResult(comment, `Added comment to task ${parsed.taskId}.`);
    },
  },
  {
    name: "delete_task",
    description:
      "Delete a task for good, with its subtasks and comments. Cannot be undone: to take a task off the " +
      "board but keep it, use update_task with archived: true instead. Tasks that delivered a deleted " +
      "product card stay, unlinked. Honors your client-scoping.",
    inputSchema: {
      type: "object",
      properties: { taskId: { type: "string", description: "Cuid of the task to delete." } },
      required: ["taskId"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = taskIdSchema.parse(args);
      const task = await getTask(user, parsed.taskId);
      await deleteTask(user, parsed.taskId);
      return textResult({ deleted: parsed.taskId }, `Deleted task "${task.title}" from ${task.client.name}.`);
    },
  },
  {
    name: "move_task",
    description:
      "Move a task on its client's board: to a status, to one of the client's own board columns (by name; " +
      "the column decides the status), or both, and to the top or bottom of it (default top). " +
      "update_task's status changes the status only; use this to put it in a named column.",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "Cuid of the task." },
        status: { type: "string", enum: TASK_STATUS_VALUES, description: "The status to move it to." },
        column: {
          type: "string",
          description: "One of the client's own board columns, by name or id (e.g. 'QA'). '' puts it in the status's own column.",
        },
        position: { type: "string", enum: ["top", "bottom"], description: "Where in the column (default top)." },
      },
      required: ["taskId"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = moveTaskSchema.parse(args);
      const clientId = await taskClientId(user, parsed.taskId);
      const client = await prisma.workspaceClient.findFirst({
        where: { id: clientId, workspaceId: user.workspaceId },
        select: { taskBoardColumns: true },
      });
      const columns = parseBoardColumns(client?.taskBoardColumns);
      let status = parsed.status;
      let boardColumnId: string | null = null;
      const want = parsed.column?.trim();
      if (want) {
        const col = columns.find((c) => c.id === want || c.name.trim().toLowerCase() === want.toLowerCase());
        if (!col) {
          const known = columns.map((c) => `${c.name} (${c.stage})`).join(", ") || "none: this board uses the status columns only";
          throw new Error(`This board has no column "${want}". Its columns: ${known}.`);
        }
        if (status && status !== col.stage) {
          throw new Error(`"${col.name}" is a ${col.stage} column, so a task in it is ${col.stage}, not ${status}.`);
        }
        status = col.stage;
        boardColumnId = col.id;
      }
      if (!status) throw new Error("Pass a status, a column, or both.");
      const edge = await prisma.task.aggregate({
        where: { workspaceId: user.workspaceId, clientId, status, archivedAt: null, parentId: null, id: { not: parsed.taskId } },
        _min: { orderKey: true },
        _max: { orderKey: true },
      });
      const orderKey =
        parsed.position === "bottom" ? (edge._max.orderKey ?? 0) + 1 : (edge._min.orderKey ?? 1) - 1;
      const moved = await moveTask(user, parsed.taskId, { status, orderKey, boardColumnId });
      const where = boardColumnId ? columns.find((c) => c.id === boardColumnId)!.name : status;
      return textResult(moved, `Moved "${moved.title}" to the ${parsed.position ?? "top"} of ${where}.`);
    },
  },
  {
    name: "bulk_update_tasks",
    description:
      "Apply the same change to many tasks at once (up to 200): status, priority, assignees (replaces them), " +
      "due date ('' clears), category, release, or archive. A category or release must belong to the one " +
      "client every task is on. Honors your client-scoping: any task outside it fails the whole call.",
    inputSchema: {
      type: "object",
      properties: {
        taskIds: { type: "array", items: { type: "string" }, description: "Task cuids (from list_tasks)." },
        status: { type: "string", enum: TASK_STATUS_VALUES },
        priority: { type: "string", enum: TASK_PRIORITY_VALUES },
        assigneeIds: { type: "array", items: { type: "string" }, description: "User cuids; [] unassigns." },
        dueDate: { type: "string", description: "ISO date; '' clears it." },
        category: { type: "string", description: "Category name or id; '' uncategorises." },
        release: { type: "string", description: "Release version or id; '' takes them out of their release." },
        archived: { type: "boolean", description: "true archives, false restores." },
      },
      required: ["taskIds"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = bulkUpdateTasksSchema.parse(args);
      const { taskIds, category, release, dueDate, ...rest } = parsed;
      let featureBlockId: string | null | undefined;
      let releaseId: string | null | undefined;
      if (category !== undefined || release !== undefined) {
        const rows = await prisma.task.findMany({
          where: { id: { in: taskIds }, workspaceId: user.workspaceId },
          select: { clientId: true },
        });
        const clients = new Set(rows.map((r) => r.clientId));
        if (clients.size !== 1) throw new Error("A category or release belongs to one client, and these tasks aren't all on the same one.");
        const [clientId] = [...clients];
        if (category !== undefined) featureBlockId = await resolveCategoryRef(user, clientId, category);
        if (release !== undefined) releaseId = await resolveReleaseRef(user, clientId, release);
      }
      const patch = {
        ...rest,
        ...(featureBlockId !== undefined ? { featureBlockId } : {}),
        ...(releaseId !== undefined ? { releaseId } : {}),
        ...(dueDate !== undefined ? { dueDate: dueDate || null } : {}),
      };
      if (Object.keys(patch).length === 0) throw new Error("Pass at least one change to make.");
      const { updated } = await batchUpdateTasks(user, taskIds, patch);
      return textResult({ updated }, `Updated ${updated} of ${taskIds.length} task${taskIds.length === 1 ? "" : "s"}.`);
    },
  },
  {
    name: "list_task_categories",
    description:
      "List a client's task categories: the rows of their Timeline (e.g. 'Build', 'ChatEngine'). Each has " +
      "optional start/end dates (both set = a bar on the Timeline), a colour, and its task count and progress.",
    inputSchema: {
      type: "object",
      properties: { client: { type: "string", description: "Client slug, name, or cuid." } },
      required: ["client"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = listCategoriesSchema.parse(args);
      const c = await resolveClient(user, parsed.client);
      const blocks = await listFeatureBlocks(user, c.id);
      return textResult(blocks, `${blocks.length} categor${blocks.length === 1 ? "y" : "ies"} on ${c.name}.`);
    },
  },
  {
    name: "create_task_category",
    description:
      "Add a task category (a Timeline row) to a client, added last. Give it start and end dates to draw it " +
      "as a bar; without both it groups tasks on the board only. Put tasks in it with create_task / update_task's `category`.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid." },
        name: { type: "string", description: "e.g. 'Build' (up to 160 characters)." },
        description: { type: "string" },
        startDate: { type: "string", description: "ISO date, optional." },
        endDate: { type: "string", description: "ISO date, optional; on or after the start." },
        color: { type: "string", description: "Bar colour key from the Timeline's palette, optional." },
      },
      required: ["client", "name"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = createCategorySchema.parse(args);
      const c = await resolveClient(user, parsed.client);
      const created = await createFeatureBlock(user, {
        clientId: c.id,
        name: parsed.name,
        description: parsed.description,
        startDate: parsed.startDate ?? null,
        endDate: parsed.endDate ?? null,
        color: parsed.color,
      });
      return textResult(created, `Added category "${created.name}" to ${c.name} (id: ${created.id}).`);
    },
  },
  {
    name: "update_task_category",
    description:
      "Rename a task category or change its description, dates or colour. Name the category by its name or id. " +
      "'' clears a date, the description or the colour. Only what you pass changes.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid." },
        category: { type: "string", description: "The category's current name or id." },
        name: { type: "string", description: "New name." },
        description: { type: "string", description: "'' clears it." },
        startDate: { type: "string", description: "ISO date; '' clears it." },
        endDate: { type: "string", description: "ISO date; '' clears it." },
        color: { type: "string", description: "'' clears it." },
      },
      required: ["client", "category"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = updateCategorySchema.parse(args);
      const c = await resolveClient(user, parsed.client);
      const id = await requireCategory(user, c.id, parsed.category);
      const current = (await listFeatureBlocks(user, c.id)).find((b) => b.id === id)!;
      const start = parsed.startDate === undefined ? current.startDate : parsed.startDate || null;
      const end = parsed.endDate === undefined ? current.endDate : parsed.endDate || null;
      if (start && end && new Date(end) < new Date(start)) throw new Error("The end date must be on or after the start date.");
      const updated = await updateFeatureBlock(user, id, {
        name: parsed.name,
        description: parsed.description === undefined ? undefined : parsed.description || null,
        startDate: parsed.startDate === undefined ? undefined : parsed.startDate || null,
        endDate: parsed.endDate === undefined ? undefined : parsed.endDate || null,
        color: parsed.color === undefined ? undefined : parsed.color || null,
      });
      return textResult(updated, `Updated category "${updated.name}" on ${c.name}.`);
    },
  },
  {
    name: "delete_task_category",
    description:
      "Delete a task category from a client. Its tasks are kept, uncategorised. Cannot be undone.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid." },
        category: { type: "string", description: "The category's name or id." },
      },
      required: ["client", "category"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = deleteCategorySchema.parse(args);
      const c = await resolveClient(user, parsed.client);
      const id = await requireCategory(user, c.id, parsed.category);
      const block = (await listFeatureBlocks(user, c.id)).find((b) => b.id === id)!;
      await deleteFeatureBlock(user, id);
      return textResult(
        { deleted: id, tasksKept: block.taskCount },
        `Deleted category "${block.name}" from ${c.name}; its ${block.taskCount} task${block.taskCount === 1 ? " is" : "s are"} kept, uncategorised.`,
      );
    },
  },
  {
    name: "update_release",
    description:
      "Change a client's release: its version, name, start/end dates ('' clears one), or hide it from the " +
      "Board Timeline (hidden: true; its cards stay on the Board). Name the release by version ('v2.0.0') or id.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid." },
        release: { type: "string", description: "Its version (e.g. 'v2.0.0') or id, from list_releases." },
        version: { type: "string", description: "New version." },
        name: { type: "string", description: "Session or theme name; '' clears it." },
        startDate: { type: "string", description: "ISO date; '' clears it." },
        endDate: { type: "string", description: "ISO date; '' clears it." },
        hidden: { type: "boolean", description: "true hides it from the Board Timeline, false shows it again." },
      },
      required: ["client", "release"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = updateReleaseSchema.parse(args);
      const c = await resolveClient(user, parsed.client);
      const id = await resolveReleaseRef(user, c.id, parsed.release);
      if (!id) throw new Error("Name the release (its version or id).");
      const current = (await listReleases(user, c.id)).find((r) => r.id === id)!;
      const start = parsed.startDate === undefined ? current.startDate : parsed.startDate || null;
      const end = parsed.endDate === undefined ? current.endDate : parsed.endDate || null;
      if (start && end && new Date(end) < new Date(start)) throw new Error("The end date must be on or after the start date.");
      const updated = await updateRelease(user, id, {
        version: parsed.version,
        name: parsed.name === undefined ? undefined : parsed.name || null,
        startDate: parsed.startDate === undefined ? undefined : parsed.startDate || null,
        endDate: parsed.endDate === undefined ? undefined : parsed.endDate || null,
        timelineHidden: parsed.hidden,
      });
      return textResult(updated, `Updated release ${releaseLabel(updated)} on ${c.name}.`);
    },
  },
  {
    name: "delete_release",
    description:
      "Delete a client's release. Its tasks are kept, out of any release. Cannot be undone; to take it off " +
      "the Timeline but keep it, use update_release with hidden: true.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid." },
        release: { type: "string", description: "Its version (e.g. 'v2.0.0') or id." },
      },
      required: ["client", "release"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = deleteReleaseSchema.parse(args);
      const c = await resolveClient(user, parsed.client);
      const id = await resolveReleaseRef(user, c.id, parsed.release);
      if (!id) throw new Error("Name the release (its version or id).");
      const release = (await listReleases(user, c.id)).find((r) => r.id === id)!;
      await deleteRelease(user, id);
      return textResult({ deleted: id }, `Deleted release ${releaseLabel(release)} from ${c.name}; its tasks are kept.`);
    },
  },
  {
    name: "list_documents",
    description:
      "List documents: Press (Word) documents, decks, and older Blocks documents. Filter by client, " +
      "documentType (PRESS for Word documents), status, or a text `search` (title / client / product). Only " +
      "shows document types your role may see. Capped at `limit` (default 50). Use create_document or " +
      "create_press_from_template to make one, and read_press_text to read a Press document's words.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid to scope to." },
        documentType: {
          type: "string",
          enum: [...DOCUMENT_TYPES],
          description: "PRESS for Word documents, DECK for decks; the rest are older Blocks types.",
        },
        status: {
          type: "string",
          enum: ["DRAFT", "PRODUCT_SIGN_OFF", "TECH_SIGN_OFF", "IN_REVIEW", "APPROVED", "SENT", "ACCEPTED", "DECLINED", "ARCHIVED"],
        },
        search: { type: "string", description: "Case-insensitive substring of title / client / product name." },
        limit: { type: "integer", description: "Max documents to return (default 50, max 100)." },
      },
      additionalProperties: false,
    },
    handler: async (user, args) => {
      // Docs itself, as GET /api/proposals checks before listing anything (§430).
      assertCan(user, canViewDocs, "view documents");
      const parsed = listDocumentsSchema.parse(args);
      const allowed = allowedDocTypesForUser(user);
      const allowedSet = new Set<string>(allowed);
      // Intersect the requested type with what the role may see — never leak admin doc types.
      let documentType: PrismaTypes.DocumentWhereInput["documentType"] = { in: allowed };
      if (parsed.documentType) {
        documentType = allowedSet.has(parsed.documentType)
          ? (parsed.documentType as DocumentType)
          : { in: [] as DocumentType[] };
      }
      let clientId: string | undefined;
      let clientLabel = "";
      if (parsed.client) {
        const c = await resolveClient(user, parsed.client);
        clientId = c.id;
        clientLabel = ` for ${c.name}`;
      }
      const where: PrismaTypes.DocumentWhereInput = {
        AND: [await documentScopeWhere(user)],
        documentType,
        ...(parsed.status ? { status: parsed.status as DocumentStatus } : {}),
        ...(clientId ? { clientId } : {}),
        ...(parsed.search
          ? {
              OR: [
                { title: { contains: parsed.search, mode: "insensitive" } },
                { clientName: { contains: parsed.search, mode: "insensitive" } },
                { productName: { contains: parsed.search, mode: "insensitive" } },
              ],
            }
          : {}),
      };
      const cap = parsed.limit ?? 50;
      const rows = await prisma.document.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        take: cap + 1,
        select: proposalListSelectFor(user.id),
      });
      const hasMore = rows.length > cap;
      const docs = rows.slice(0, cap).map((d) => serializeProposalListItem(d, user.id));
      const summary = `${docs.length} document${docs.length === 1 ? "" : "s"}${clientLabel}${
        parsed.documentType ? ` (${parsed.documentType})` : ""
      }${hasMore ? " (more available — raise limit)" : ""}.`;
      return textResult(docs, summary);
    },
  },
  {
    name: "list_pulse_scans",
    description:
      "List recent Pulse scans (id, project, url/repo, health score, status, date). Optionally " +
      "scope to a client. Pass a returned scanId to pulse_scan_result for the full verdict. " +
      "Requires the 'Manage Pulse' permission.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Client slug, name, or cuid to scope to." },
        limit: { type: "integer", description: "Max scans to return (default 50, max 100)." },
      },
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManagePulse, "read Pulse scans");
      const parsed = listPulseScansSchema.parse(args);
      let clientId: string | undefined;
      let clientLabel = "";
      if (parsed.client) {
        const c = await resolveClient(user, parsed.client);
        clientId = c.id;
        clientLabel = ` for ${c.name}`;
      }
      // Scoped like GET /api/pulse/scans (§430): without every client, only your clients' scans
      // and the ones you ran yourself. Naming a client didn't widen this before; omitting one did.
      const clientIds = canSeeAllClients(user) ? null : await assignedClientIds(user);
      const scans = await listPulseScans(user.workspaceId, {
        clientId,
        clientIds,
        triggeredByUserId: clientIds ? user.id : null,
      });
      const cap = parsed.limit ?? 50;
      const trimmed = scans.slice(0, cap).map((s) => ({
        id: s.id,
        projectName: s.projectName,
        clientName: s.clientName,
        target: s.inputUrl ?? s.inputGithubRepo,
        status: s.status,
        healthScore: s.healthScore,
        ...(s.unread ? { note: UNREAD_WHY[s.unread] } : {}),
        createdAt: s.createdAt,
      }));
      const summary = `${trimmed.length} Pulse scan${trimmed.length === 1 ? "" : "s"}${clientLabel}${
        scans.length > cap ? ` (of ${scans.length} — raise limit)` : ""
      }. Pass a scanId to pulse_scan_result for the full verdict.`;
      return textResult(trimmed, summary);
    },
  },
  {
    name: "get_client",
    description:
      "Get one client's profile — primary contact, website, notes, active developers, who's on its team, useful " +
      "links (Drive / ClickUp / repos), and counts (proposals, Pulse scans). Financials (monthly " +
      "cost, working days, retainer) are included only if you can view client financials. Never " +
      "returns bank details or platform credentials. Honors your client-scoping.",
    inputSchema: {
      type: "object",
      properties: { client: { type: "string", description: "Client slug, name, or cuid." } },
      required: ["client"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      const parsed = getClientSchema.parse(args);
      const resolved = await resolveClient(user, parsed.client);
      const detail = await getDerivedClientDetail(user.workspaceId, resolved.slug, user, {
        includeFinancials: canViewClientFinancials(user),
      });
      if (!detail) return textResult({ error: "Client not found." }, "Client not found.");
      const c = detail.client;
      // Same rule as Portal: Off Bench (pro bono) devs aren't on the client's team.
      const activeDevs = detail.placements
        .filter((p) => isCurrentPlacement(p.endDate) && p.countsAsDev !== false)
        .map((p) => ({ name: p.candidateName, project: p.projectName }));
      const devCount = activeDevCount(detail.placements);
      // Explicit allow-list — never spread the raw record (it carries bank + platform creds).
      const safe: Record<string, unknown> = {
        id: c.id,
        slug: c.slug,
        name: c.name,
        status: c.status,
        website: c.website,
        notes: c.notes,
        primaryContact: {
          name: c.primaryContactName,
          email: c.primaryContactEmail,
          phone: c.primaryContactPhone,
        },
        devCount,
        activeDevs,
        // Who's on the client (team access plus open placements), names only: emails stay with
        // list_members' Admin rule.
        team: (await clientTeam(user.workspaceId, c.id)).map((t) => t.name),
        links: {
          googleDrive: c.googleDriveFolderUrl,
          repos: c.repoUrls,
        },
        counts: { proposals: detail.proposals.length, pulseScans: detail.pulseScans.length },
        latestPulseScore: c.pulseHealthScore ?? null,
        careConnected: Boolean(detail.supportClient),
      };
      if (canViewClientFinancials(user)) {
        safe.financials = {
          monthlyCost: c.monthlyCost ?? null,
          workingDays: c.workingDays ?? null,
          retainerDays: c.retainerDays ?? null,
          retainerDaysUsed: c.retainerDaysUsed ?? null,
        };
      }
      return textResult(safe, `${c.name} — ${activeDevs.length} active dev${activeDevs.length === 1 ? "" : "s"}, ${detail.proposals.length} doc${detail.proposals.length === 1 ? "" : "s"}.`);
    },
  },
  {
    name: "list_conversations",
    description:
      "List a Care client's support conversations (subject, customer, source, status, priority, " +
      "sentiment). Filter by status. Newest first, capped at `limit` (default 50). Requires the " +
      "'Manage Care' permission. `client` is the Care client — resolve by name/slug.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", description: "Care client name, slug, or id." },
        status: {
          type: "string",
          enum: ["new", "open", "snoozed", "closed", "ignored"],
          description: "Filter by triage status.",
        },
        limit: { type: "integer", description: "Max conversations (default 50, max 100)." },
      },
      required: ["client"],
      additionalProperties: false,
    },
    handler: async (user, args) => {
      assertCan(user, canManageSupport, "read Care conversations");
      const parsed = listConversationsSchema.parse(args);
      const c = await resolveSupportClient(user, parsed.client);
      const { conversations, nextCursor } = await listConversations(c.id, {
        status: parsed.status,
        limit: parsed.limit ?? 50,
      });
      const projected = conversations.map((conv) => ({
        id: conv.id,
        subject: conv.subject,
        customer: conv.customerLabel,
        source: conv.source,
        status: conv.status,
        priority: conv.priority,
        sentiment: conv.sentiment,
        unread: conv.unread,
        issueType: conv.issueType ?? null,
        receivedAt: conv.receivedAt,
        preview: conv.preview,
      }));
      const summary = `${projected.length} conversation${projected.length === 1 ? "" : "s"} on ${c.name}${
        parsed.status ? ` (${parsed.status})` : ""
      }${nextCursor ? " (more available — raise limit)" : ""}.`;
      return textResult(projected, summary);
    },
  },
  // Reading, sharing, exporting and signature state for a document (§211). Declared in their own
  // module because this file is already ~4,000 lines, and spread here so they are ordinary tools
  // with no special handling anywhere else.
  ...DOCUMENT_TOOLS,
  // Press beyond writing a body, and Dispatch (§345): own modules, the app's own gates.
  ...buildPressTools({ resolveClient, textResult }),
  ...buildDispatchTools({ resolveClient, textResult }),
  // One search over what Foundry knows, the one Dispatch uses (§375).
  ...buildKnowledgeTools({ resolveClient, textResult }),
  // Leave, the team calendar and HR's employee records (§405), the Backstage and Staff gates.
  ...buildPeopleTools({ textResult }),
  ...buildBackstageTools({ textResult, resolveClient }),
  ...buildHrTools({ textResult }),
  ...buildStudioTools({ textResult, resolveClient }),
  ...buildDocsTools({ textResult, resolveClient }),
];

const TOOL_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

// ── dispatcher ─────────────────────────────────────────────────────────────

/**
 * Process a single JSON-RPC request. Notifications (no `id`) return null so
 * the HTTP route can answer with 202/empty per MCP spec.
 */
export async function dispatch(
  user: EffectiveUser,
  body: unknown,
): Promise<JsonRpcResponse | null> {
  if (!isJsonRpcRequest(body)) {
    return rpcError(null, ERR_INVALID_REQUEST, "Invalid JSON-RPC request.");
  }
  const id = body.id ?? null;
  const isNotification = body.id === undefined;

  try {
    switch (body.method) {
      case "initialize":
        return rpcResult(id, {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: SERVER_INFO,
          instructions: SERVER_INSTRUCTIONS,
        });
      case "notifications/initialized":
      case "notifications/cancelled":
        // Spec says these are notifications — no response.
        return null;
      case "tools/list": {
        // Only the tools for modules this workspace has (§270); Gitwork is unrestricted.
        const modules = await mcpWorkspaceModules(user.workspaceId);
        return rpcResult(id, {
          // Each with a title and its hints (read-only, destructive, idempotent, open world), which
          // the clients and the connector directories read (src/server/mcp/tool-annotations.ts).
          tools: TOOLS.filter((t) => mcpToolAllowed(t.name, modules)).map(listedTool),
        });
      }
      case "tools/call":
        return await handleToolCall(user, id, body.params);
      case "prompts/list":
        // Starters are a module too: a workspace without it lists none (§270).
        if (!workspaceHasModule("starters", await mcpWorkspaceModules(user.workspaceId))) {
          return rpcResult(id, { prompts: [] });
        }
        return rpcResult(id, { prompts: await listStarterPrompts(user) });
      case "prompts/get":
        return await handlePromptGet(user, id, body.params);
      case "ping":
        return rpcResult(id, {});
      default:
        if (isNotification) return null;
        return rpcError(id, ERR_METHOD_NOT_FOUND, `Method not found: ${body.method}`);
    }
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof ForbiddenError) {
      const status = (err as { status?: number }).status ?? 403;
      return rpcError(id, status === 401 ? -32001 : -32002, err.message);
    }
    return rpcError(
      id,
      ERR_INTERNAL,
      err instanceof Error ? safeErrorMessage(err) : "Internal error.",
    );
  }
}

async function handleToolCall(
  user: EffectiveUser,
  id: JsonRpcId,
  params: unknown,
): Promise<JsonRpcResponse> {
  const callParams = params as { name?: string; arguments?: unknown } | null | undefined;
  const name = callParams?.name;
  if (!name || typeof name !== "string") {
    return rpcError(id, ERR_INVALID_PARAMS, "Missing tool name.");
  }
  const tool = TOOL_BY_NAME.get(name);
  if (!tool) {
    return rpcError(id, ERR_METHOD_NOT_FOUND, `Unknown tool: ${name}`);
  }
  // A tool for a module the workspace doesn't have is refused, the way the middleware refuses
  // the module's pages (§270). Gitwork is unrestricted.
  if (!mcpToolAllowed(name, await mcpWorkspaceModules(user.workspaceId))) {
    return rpcResult(id, { isError: true, content: [{ type: "text", text: mcpToolRefusal(name) }] });
  }
  // The workspace gate, per call (§368): a suspended business gets nothing, and a read-only one
  // (a lapsed trial, an unpaid bill) keeps its reads but not its writes, as in the browser.
  try {
    await assertWorkspaceUsable(user.workspaceId, { use: mcpToolUse(name) });
  } catch (err) {
    if (isWorkspaceGateError(err)) return rpcResult(id, { isError: true, content: [{ type: "text", text: err.message }] });
    throw err;
  }
  try {
    const args = callParams?.arguments ?? {};
    const result = await tool.handler(user, args);
    return rpcResult(id, result);
  } catch (err) {
    if (err instanceof ZodError) {
      return rpcResult(id, {
        isError: true,
        content: [
          {
            type: "text",
            text: `Invalid arguments: ${err.issues
              .map((i) => `${i.path.join(".")}: ${i.message}`)
              .join("; ")}`,
          },
        ],
      });
    }
    if (err instanceof UnauthorizedError || err instanceof ForbiddenError) {
      // Surface as a tool-level error (isError) so Claude can read it,
      // rather than a protocol-level error that aborts the whole call.
      return rpcResult(id, errorResult(err));
    }
    return rpcResult(id, errorResult(err));
  }
}

// ── prompts (Starters) ───────────────────────────────────────────────────────
// Starters are Super-Admin-only, so non-admins see an empty prompt list and cannot fetch one.
// Each starter's prompt body is the exact SKILL.md text served by the download route — a chat gets
// identical content whether it installs the skill or invokes the prompt.

async function listStarterPrompts(
  user: EffectiveUser,
): Promise<Array<{ name: string; title: string; description: string; arguments: [] }>> {
  if (!canManageStarters(user)) return [];
  const starters = await listStarters(user.workspaceId);
  // `name` stays the slug (handlePromptGet looks starters up by it); `title` is the human-readable
  // display name — without it, clients that render `name` directly show raw slugs like
  // "prompt-cd2-animation" instead of "Chat Digest".
  return starters.map((s) => ({ name: s.slug, title: s.name, description: s.summary, arguments: [] }));
}

async function handlePromptGet(
  user: EffectiveUser,
  id: JsonRpcId,
  params: unknown,
): Promise<JsonRpcResponse> {
  if (!canManageStarters(user)) {
    return rpcError(id, -32002, "You don't have permission to use starters.");
  }
  if (!workspaceHasModule("starters", await mcpWorkspaceModules(user.workspaceId))) {
    return rpcError(id, -32002, "This workspace doesn't have Starters.");
  }
  const name = (params as { name?: string } | null | undefined)?.name;
  if (!name || typeof name !== "string") {
    return rpcError(id, ERR_INVALID_PARAMS, "Missing prompt name.");
  }
  const starter = await getStarterBySlug(user.workspaceId, name);
  if (!starter) {
    return rpcError(id, ERR_METHOD_NOT_FOUND, `Unknown prompt: ${name}`);
  }
  await recordStarterUsage(user.workspaceId, starter.id);
  return rpcResult(id, {
    description: starter.summary,
    messages: [
      {
        role: "user",
        content: { type: "text", text: buildSkillMarkdown(starter) },
      },
    ],
  });
}

// ── envelope helpers ───────────────────────────────────────────────────────

function isJsonRpcRequest(value: unknown): value is JsonRpcRequest {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return v.jsonrpc === "2.0" && typeof v.method === "string";
}

function rpcResult(id: JsonRpcId, result: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id: JsonRpcId, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

// Surfaced for the smoke test (and any future internal caller).
export const _testing = { TOOLS, stripHeavyMedia };

/** Every MCP tool, for first-party callers that let the model pick one (Dispatch for admins, §243). */
export function mcpToolCatalog(): readonly ToolDef[] {
  return TOOLS;
}

/** One MCP tool by name, for other first-party callers (the Foundry OS assistant, §231). */
export function mcpToolByName(name: string): ToolDef | undefined {
  return TOOL_BY_NAME.get(name);
}
