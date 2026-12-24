import type { PulseRecheck } from "@/types/pulse-recheck";
import type { SpeedWithout } from "@/types/pulse-speed-without";
import type { CostingConfigResponse, PackageCostingInput, PackageCostingResult, SavedCostingConfig } from "@/types/costing";
import type { BoardColumnDef } from "@/lib/tasks/board-columns";
import type { ReportTask } from "@/lib/standup-report";
import type { WikiLinkDTO } from "@/server/wiki-links";
import type { MonitorBoardDTO, MonitorsPageDTO } from "@/server/wiki-monitor-board";
import type {
  AuditLog,
  Connection,
  Conversation,
  ConversationViewCounts,
  ClientQueueSummary,
  OldestAwaitingItem,
  Message,
  SupportClient,
  SupportMemberLite,
  SupportReport,
  SupportReportPayload,
  WorkflowRule,
} from "@/types/support";
import type {
  ClientBankReveal,
  ClientDesignRecord,
  ClientDocumentLinkRecord,
  ClientDetailRecord,
  ClientListItem,
  ClientPlatformRecord,
  ClientPlatformReveal,
  ClientPlatformLoginSummary,
  ClientTouchpoint,
  ClientEngagementType,
  LeadStage,
  TouchpointType,
  WorkspaceClientStatus,
} from "@/types/client";
import type {
  OnboardingFormRecord,
  OnboardingFormStructure,
  OnboardingFormSummary,
} from "@/types/onboarding";
import type { PulseScanRecord, PulseScanListItem, BrowserAgentInsights, DiscoveryKit, IndustryBenchmark, PulseReviewResponse } from "@/types/pulse";
import type {
  CandidateListParams,
  CandidateListResponse,
  CandidateSignalSource,
  CodeClearCandidateDetail,
  CodeClearCandidateListItem,
  CodeClearStatsResponse,
  CodeClearNoteRecord,
  GitHubAnalysisRunRecord,
  IdentityConfidence,
  PipelineStatus,
  CodeClearTier,
} from "@/types/codeclear";
import type {
  DevSignalAnalyticsDTO,
  DevSignalAssessmentDTO,
  DevSignalChallengeDTO,
  DevSignalPipelineConfigDTO,
} from "@/types/devsignal";
import type { CalibrationReport } from "@/lib/devsignal/calibration";
import type { NoticeContent } from "@/lib/devsignal/processing-notice";
import type { NotificationTab } from "@/lib/notifications/tabs";
import type { NotificationDTO } from "@/types/notifications";
import type {
  DeskActionItemDTO,
  DeskSlackResult,
  DeskHolidays,
  BroadcastDTO,
  BroadcastDuration,
  DeskMentionsResult,
} from "@/types/desk";
import type {
  ProofCreateDocumentInput,
  ProofDocumentRecord,
  ProofDocumentUpdateInput,
  ProofHealthResponse,
} from "@/lib/proof";
import type {
  CostingSectionData,
  DocumentAccessDetails,
  DocumentType,
  DocumentVisibility,
  ProposalDocument,
  ProposalListItem,
  TemplateSummary,
} from "@/types/proposal";
import type { RoleId, RoleMatrix } from "@/types/auth";
import type { CustomRoleDef, RoleLevel, WorkspaceRole } from "@/lib/roles";
import type { HqLayout, HqPersonalLayout } from "@/lib/hq-layout";
import type {
  RateBillingPeriod,
  RateCardPeopleResponse,
  RateCardPersonRecord,
} from "@/types/rate-card";
import type {
  DesignSystemDTO,
  DesignSystemShareInfo,
  DesignSystemStatus,
  DesignTokens,
} from "@/types/design-tokens";
import type {
  AutomationOnboardingLinkRequest,
  AutomationOnboardingLinkResult,
  AutomationNudgeUpdateRequest,
  AutomationNudgeUpdateResult,
  DraftProposalRequest,
  DraftProposalResult,
  FoundryAutomationResponse,
  ProposalDraftPreview,
  ProposalDraftPreviewRequest,
  ProjectPlanPreview,
  ProjectPlanRequest,
  SeedProjectPlanResult,
} from "@/types/foundry-automation";

export interface ProposalListResponse {
  proposals: ProposalListItem[];
}

export interface ClientListResponse {
  clients: ClientListItem[];
}

export interface CodeClearRunsResponse {
  runs: GitHubAnalysisRunRecord[];
}

export async function getFoundryAutomation(): Promise<FoundryAutomationResponse> {
  return apiFetch<FoundryAutomationResponse>("/api/foundry/automation");
}

export async function draftProposalFromMeeting(input: DraftProposalRequest): Promise<{ result: DraftProposalResult }> {
  return apiFetch<{ result: DraftProposalResult }>("/api/foundry/automation/draft-proposal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function previewProposalDraft(
  input: ProposalDraftPreviewRequest,
): Promise<{ preview: ProposalDraftPreview }> {
  return apiFetch<{ preview: ProposalDraftPreview }>("/api/foundry/automation/preview-proposal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function createAutomationOnboardingLink(
  input: AutomationOnboardingLinkRequest,
): Promise<{ result: AutomationOnboardingLinkResult }> {
  return apiFetch<{ result: AutomationOnboardingLinkResult }>("/api/foundry/automation/onboarding-link", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateAutomationNudge(
  input: AutomationNudgeUpdateRequest,
): Promise<{ result: AutomationNudgeUpdateResult }> {
  return apiFetch<{ result: AutomationNudgeUpdateResult }>("/api/foundry/automation/nudge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function previewProjectPlan(input: ProjectPlanRequest): Promise<{ preview: ProjectPlanPreview }> {
  return apiFetch<{ preview: ProjectPlanPreview }>("/api/foundry/automation/preview-project-plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function seedProjectPlan(input: ProjectPlanRequest): Promise<{ result: SeedProjectPlanResult }> {
  return apiFetch<{ result: SeedProjectPlanResult }>("/api/foundry/automation/seed-project-plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

// "View as" preview: when a Super Admin is previewing as a specific teammate,
// tell the server whose data to scope this request to. Mirrors the localStorage
// keys in src/lib/view-as.ts (USER-mode preview stores the target's user id).
// The server only honours it for a real Super Admin caller (see effective-user.ts).
export function viewAsHeaders(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const role = window.localStorage.getItem("foundry_view_as_role");
    if (role !== "USER" && role !== "ADMIN_USER") return {};
    const raw = window.localStorage.getItem("foundry_view_as_user");
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { id?: unknown };
    return typeof parsed?.id === "string" && parsed.id ? { "x-view-as-user": parsed.id } : {};
  } catch {
    return {};
  }
}

/** A response's JSON body. A failed response's body may not be JSON at all: nginx answers a 502, or
 *  an upload that is too large (413), with an HTML page, and parsing that threw "Unexpected token
 *  '<'" in place of the real error. So a failed response with no readable body gives null, and the
 *  caller falls back to its "Request failed: <status>" message. A successful response must still be
 *  JSON, exactly as before. */
export async function readJsonBody(res: Response): Promise<Record<string, unknown> | null> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch (err) {
    if (res.ok) throw err;
    return null;
  }
}

export async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...options,
    headers: {
      ...viewAsHeaders(),
      ...(options?.headers as Record<string, string> | undefined),
    },
  });
  const data = await readJsonBody(res);
  if (!res.ok) {
    const message =
      typeof data?.error === "string" ? data.error : `Request failed: ${res.status}`;
    throw new Error(message);
  }
  return data as T;
}

export async function listProposals(params: {
  search?: string;
  status?: string;
  sort?: string;
  documentType?: string;
}): Promise<ProposalListResponse> {
  const query = new URLSearchParams();
  if (params.search) query.set("search", params.search);
  if (params.status) query.set("status", params.status);
  if (params.sort) query.set("sort", params.sort);
  if (params.documentType) query.set("documentType", params.documentType);
  const qs = query.toString();
  return apiFetch<ProposalListResponse>(`/api/proposals${qs ? `?${qs}` : ""}`);
}

export async function createProposal(input: {
  /** Optional only for `pressSuite`, which names the document itself. */
  title?: string;
  clientName?: string;
  clientId?: string;
  productName?: string;
  templateId?: string;
  /** Defaults to PROPOSAL server-side if omitted. */
  documentType?: DocumentType;
  /** DECK only — the starting deck's slug, stored on metadata.deckTemplate. */
  deckTemplate?: string;
  /** PRESS only — which front cover the starting .docx is built with (§213). */
  pressCover?: "light" | "dark" | "simple";
  /** A business-suite template id (§337). Admins and Super Admins only; the server checks. */
  pressSuite?: string;
  /** Priced lines for a suite quote or invoice (§340). */
  pressSuiteMoney?: { items: { description: string; quantity: number; unitPrice: number }[]; vatRate: number };
}): Promise<{ proposal: ProposalDocument }> {
  return apiFetch<{ proposal: ProposalDocument }>("/api/proposals", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function getProposal(id: string): Promise<{ proposal: ProposalDocument }> {
  return apiFetch<{ proposal: ProposalDocument }>(`/api/proposals/${id}`);
}

export async function updateProposal(
  id: string,
  input: Partial<ProposalDocument>,
): Promise<{ proposal: ProposalDocument }> {
  return apiFetch<{ proposal: ProposalDocument }>(`/api/proposals/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function duplicateProposal(id: string): Promise<{ proposal: ProposalDocument }> {
  return apiFetch<{ proposal: ProposalDocument }>(`/api/proposals/${id}/duplicate`, {
    method: "POST",
  });
}

export async function archiveProposal(
  id: string,
): Promise<{ proposal: { id: string; status: string } }> {
  return apiFetch<{ proposal: { id: string; status: string } }>(
    `/api/proposals/${id}/archive`,
    { method: "POST" },
  );
}

export async function deleteProposal(id: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/api/proposals/${id}/delete`, {
    method: "DELETE",
  });
}

/** Who inside the workspace can open a document (§279). Not the public client link. */
export async function getDocumentAccess(id: string): Promise<{ access: DocumentAccessDetails }> {
  return apiFetch<{ access: DocumentAccessDetails }>(`/api/documents/${id}/access`);
}

export async function setDocumentAccess(
  id: string,
  body: { visibility: DocumentVisibility; memberIds: string[] },
): Promise<{ access: DocumentAccessDetails }> {
  return apiFetch<{ access: DocumentAccessDetails }>(`/api/documents/${id}/access`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function setProposalFavorite(
  id: string,
  isFavorite: boolean,
): Promise<{ proposal: { id: string; isFavorite: boolean } }> {
  return apiFetch<{ proposal: { id: string; isFavorite: boolean } }>(
    `/api/proposals/${id}/favorite`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isFavorite }),
    },
  );
}

export async function fetchTemplates(): Promise<{ templates: TemplateSummary[] }> {
  return apiFetch<{ templates: TemplateSummary[] }>("/api/templates");
}

/**
 * Capture the current document's sections + metadata into a new workspace-owned template,
 * selectable in the create-document gallery. Returns the created template's id + name.
 */
export async function createTemplateFromDocument(
  documentId: string,
  body: { name: string; description?: string },
): Promise<{ template: { id: string; name: string } }> {
  return apiFetch<{ template: { id: string; name: string } }>(
    `/api/templates/from-document/${documentId}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
}

export async function saveCosting(
  id: string,
  input: {
    costLineItems: ProposalDocument["costLineItems"];
    currency?: "GBP" | "USD" | "EUR";
    discount?: number;
    taxRate?: number;
    monthlyCostSummary?: string;
    durationSummary?: string;
    totalCostLabel?: string;
    supportingNarrative?: string;
    paymentScheduleIntro?: string;
    paymentTerms?: string;
    vatNotice?: string;
    ipTransferNotice?: string;
    teamAllocations?: CostingSectionData["teamAllocations"];
    paymentSchedule?: CostingSectionData["paymentSchedule"];
    additionalNotes?: string[];
    assignmentTimelineMode?: CostingSectionData["assignmentTimelineMode"];
  },
): Promise<{ proposal: ProposalDocument }> {
  return apiFetch<{ proposal: ProposalDocument }>(`/api/proposals/${id}/costing`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function saveTimeline(
  id: string,
  input: {
    timelinePhases: ProposalDocument["timelinePhases"];
    viewMode?: "LIST" | "MILESTONE";
  },
): Promise<{ proposal: ProposalDocument }> {
  return apiFetch<{ proposal: ProposalDocument }>(`/api/proposals/${id}/timeline`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function saveEngagement(
  id: string,
  input: {
    ctas: ProposalDocument["ctas"];
    links: ProposalDocument["links"];
  },
): Promise<{ proposal: ProposalDocument }> {
  return apiFetch<{ proposal: ProposalDocument }>(`/api/proposals/${id}/engagement`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function requestExport(
  id: string,
  input: {
    format: "PRINT" | "PDF" | "SHARE_LINK";
    settings?: Record<string, unknown>;
  },
): Promise<{ export: { id: string; format: string; status: string; url: string; requestedAt: string } }> {
  return apiFetch(`/api/proposals/${id}/export`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function listRateCardPeople(params?: {
  search?: string;
  includeArchived?: boolean;
}): Promise<RateCardPeopleResponse> {
  const query = new URLSearchParams();
  if (params?.search) query.set("search", params.search);
  if (params?.includeArchived) query.set("includeArchived", "true");
  const qs = query.toString();
  return apiFetch<RateCardPeopleResponse>(`/api/rate-card/people${qs ? `?${qs}` : ""}`);
}

export async function createRateCardPerson(input: {
  name: string;
  area: string;
  sourceRate: number;
  sourceCurrencyCode: string;
  billingPeriod: RateBillingPeriod;
}): Promise<{ person: RateCardPersonRecord }> {
  return apiFetch<{ person: RateCardPersonRecord }>("/api/rate-card/people", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateRateCardPerson(
  id: string,
  input: Partial<{
    name: string;
    area: string;
    sourceRate: number;
    sourceCurrencyCode: string;
    billingPeriod: RateBillingPeriod;
  }>,
): Promise<{ person: RateCardPersonRecord }> {
  return apiFetch<{ person: RateCardPersonRecord }>(`/api/rate-card/people/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function deleteRateCardPerson(
  id: string,
): Promise<{ person: RateCardPersonRecord }> {
  return apiFetch<{ person: RateCardPersonRecord }>(`/api/rate-card/people/${id}`, {
    method: "DELETE",
  });
}

export async function listClients(params?: {
  search?: string;
  status?: WorkspaceClientStatus | "ALL";
}): Promise<ClientListResponse> {
  const query = new URLSearchParams();
  if (params?.search) query.set("search", params.search);
  if (params?.status) query.set("status", params.status);
  const qs = query.toString();
  return apiFetch<ClientListResponse>(`/api/clients${qs ? `?${qs}` : ""}`);
}

// ─── Client onboarding links + bank reveal ──────────────────────────────────

export interface OnboardingLinkRecord {
  id: string;
  accessToken: string;
  label: string | null;
  status: "IN_PROGRESS" | "SUBMITTED" | "LINKED";
  currentStep: number;
  /** Label of the furthest screen reached (e.g. "Company & billing"). */
  currentStepLabel: string;
  /** Total numbered steps in the flow (the "N" in "Step X of N"). */
  totalSteps: number;
  /** First time the public link was opened — null = never opened. */
  firstViewedAt: string | null;
  fields: Record<string, string | null>;
  bank: { onFile: boolean; currency: string | null; accountNumberLast4: string | null };
  workspaceClientId: string | null;
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
  linkedAt: string | null;
}

export async function listOnboardingLinks(): Promise<{ links: OnboardingLinkRecord[] }> {
  return apiFetch<{ links: OnboardingLinkRecord[] }>("/api/clients/onboarding-links");
}

export async function createOnboardingLink(
  input: { label?: string; formId?: string } = {},
): Promise<{ link: OnboardingLinkRecord }> {
  return apiFetch<{ link: OnboardingLinkRecord }>("/api/clients/onboarding-links", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function deleteOnboardingLink(id: string): Promise<{ deleted: boolean }> {
  return apiFetch<{ deleted: boolean }>(`/api/clients/onboarding-links/${id}`, {
    method: "DELETE",
  });
}

export async function moveOnboardingToWorkflow(
  id: string,
): Promise<{ slug: string }> {
  return apiFetch<{ slug: string }>(
    `/api/clients/onboarding-links/${id}/move-to-workflow`,
    { method: "POST" },
  );
}

// ─── Onboarding forms (templates) ───────────────────────────────────────────

export async function listOnboardingForms(
  includeArchived = false,
): Promise<{ forms: OnboardingFormSummary[] }> {
  const q = includeArchived ? "?includeArchived=true" : "";
  return apiFetch<{ forms: OnboardingFormSummary[] }>(`/api/onboarding-forms${q}`);
}

export async function getOnboardingForm(id: string): Promise<{ form: OnboardingFormRecord }> {
  return apiFetch<{ form: OnboardingFormRecord }>(`/api/onboarding-forms/${id}`);
}

export async function createOnboardingForm(input: {
  name: string;
  description?: string;
  cloneFromId?: string;
  structure?: OnboardingFormStructure;
}): Promise<{ form: OnboardingFormRecord }> {
  return apiFetch<{ form: OnboardingFormRecord }>("/api/onboarding-forms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateOnboardingForm(
  id: string,
  input: {
    name?: string;
    description?: string | null;
    structure?: OnboardingFormStructure;
    isDefault?: boolean;
    isArchived?: boolean;
  },
): Promise<{ form: OnboardingFormRecord }> {
  return apiFetch<{ form: OnboardingFormRecord }>(`/api/onboarding-forms/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function duplicateOnboardingForm(id: string): Promise<{ form: OnboardingFormRecord }> {
  return apiFetch<{ form: OnboardingFormRecord }>(`/api/onboarding-forms/${id}/duplicate`, {
    method: "POST",
  });
}

export async function deleteOnboardingForm(
  id: string,
): Promise<{ deleted: boolean; archived?: boolean }> {
  return apiFetch<{ deleted: boolean; archived?: boolean }>(`/api/onboarding-forms/${id}`, {
    method: "DELETE",
  });
}

export async function setClientStatusApi(
  slug: string,
  status: WorkspaceClientStatus,
  options?: { resumeAt?: string | null; pauseNote?: string | null },
): Promise<{ client: ClientListItem }> {
  return apiFetch<{ client: ClientListItem }>(`/api/clients/${slug}/status`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status, ...options }),
  });
}

/** Lead fields accepted by create/update for a LEAD client. */
export interface LeadInput {
  leadSource?: string | null;
  leadStage?: LeadStage | null;
  leadFollowUpAt?: string | null;
  leadValue?: number | null;
  leadValueCurrency?: string | null;
}

export async function listClientTouchpoints(slug: string): Promise<{ touchpoints: ClientTouchpoint[] }> {
  return apiFetch<{ touchpoints: ClientTouchpoint[] }>(`/api/clients/${slug}/touchpoints`);
}

export async function createClientTouchpoint(
  slug: string,
  input: { type: TouchpointType; note?: string; occurredAt?: string },
): Promise<{ touchpoint: ClientTouchpoint }> {
  return apiFetch<{ touchpoint: ClientTouchpoint }>(`/api/clients/${slug}/touchpoints`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function revealClientBankApi(
  slug: string,
): Promise<{ bank: ClientBankReveal }> {
  return apiFetch<{ bank: ClientBankReveal }>(`/api/clients/${slug}/bank`, {
    method: "POST",
  });
}

export async function createClient(
  input: {
    name: string;
    logoUrl?: string;
    /** Initial status — omit for ACTIVE; "LEAD" from the Add-lead flow. */
    status?: WorkspaceClientStatus;
    /** Phase 3 — optional Slack channel provisioning on create. Failure to
     *  provision is non-blocking (the client is created either way). */
    createInternalChannel?: boolean;
    createExternalChannel?: boolean;
    externalInviteeEmail?: string;
    customInternalName?: string;
    customExternalName?: string;
    // Optional contact + lead fields (used by "Add lead").
    primaryContactName?: string;
    primaryContactEmail?: string;
    primaryContactPhone?: string;
    website?: string;
    notes?: string;
  } & LeadInput,
): Promise<{ client: ClientListItem }> {
  return apiFetch<{ client: ClientListItem }>("/api/clients", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/**
 * Retry / belated Slack channel provisioning for an existing client. Surfaces
 * Slack's verbatim error on failure so the UI can render it inline.
 */
export async function provisionClientSlackChannels(
  slug: string,
  input: {
    createInternal?: boolean;
    createExternal?: boolean;
    externalInviteeEmail?: string;
    customInternalName?: string;
    customExternalName?: string;
  },
): Promise<{ internal: { id: string; name: string } | null; external: { id: string; name: string } | null }> {
  return apiFetch(`/api/clients/${slug}/provision-slack-channels`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function deleteClient(slug: string): Promise<{ deleted: boolean }> {
  return apiFetch<{ deleted: boolean }>(`/api/clients/${slug}`, {
    method: "DELETE",
  });
}

export async function updateClient(
  slug: string,
  input: {
    name?: string;
    logoUrl?: string;
    website?: string;
    addressLine1?: string;
    addressLine2?: string;
    city?: string;
    postcode?: string;
    country?: string;
    notes?: string;
    primaryContactName?: string;
    primaryContactEmail?: string;
    primaryContactPhone?: string;
    googleDriveFolderUrl?: string;
    clickupUrl?: string;
    slackChannelId?: string;
    slackInternalChannelId?: string;
    slackInternalChannelName?: string;
    slackExternalChannelId?: string;
    slackExternalChannelName?: string;
    retainerDays?: number | null;
    retainerDaysUsed?: number | null;
    engagementType?: ClientEngagementType | null;
    endDate?: string | null;
  } & LeadInput,
): Promise<{ client: ClientListItem }> {
  return apiFetch<{ client: ClientListItem }>(`/api/clients/${slug}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function getClientDetail(slug: string): Promise<ClientDetailRecord> {
  return apiFetch<ClientDetailRecord>(`/api/clients/${slug}`);
}

export async function updateClientProductTeam(
  slug: string,
  userIds: string[],
): Promise<{ productTeamUserIds: string[] }> {
  return apiFetch(`/api/clients/${slug}/product-team`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userIds }),
  });
}

export async function createClientPlatform(
  slug: string,
  input: {
    name: string;
    platformType?: string;
    url?: string;
    stagingUrl?: string;
    repoUrl?: string;
    username?: string;
    password?: string;
    notes?: string;
    previewImageUrl?: string;
    featuredInWiki?: boolean;
    links?: { label?: string; url: string }[];
    renewsOn?: string;
    renewalNote?: string;
  },
): Promise<{ platform: ClientPlatformRecord }> {
  return apiFetch<{ platform: ClientPlatformRecord }>(`/api/clients/${slug}/platforms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateClientPlatform(
  slug: string,
  platformId: string,
  input: {
    name?: string;
    platformType?: string;
    url?: string;
    stagingUrl?: string;
    repoUrl?: string;
    username?: string;
    password?: string;
    notes?: string;
    previewImageUrl?: string;
    featuredInWiki?: boolean;
    links?: { label?: string; url: string }[];
    renewsOn?: string;
    renewalNote?: string;
  },
): Promise<{ platform: ClientPlatformRecord }> {
  return apiFetch<{ platform: ClientPlatformRecord }>(
    `/api/clients/${slug}/platforms/${platformId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
}

export async function deleteClientPlatform(
  slug: string,
  platformId: string,
): Promise<{ deleted: boolean }> {
  return apiFetch<{ deleted: boolean }>(`/api/clients/${slug}/platforms/${platformId}`, {
    method: "DELETE",
  });
}

/** Reveal a platform's decrypted credentials (server-side decrypt, gated). */
export async function revealClientPlatformApi(
  slug: string,
  platformId: string,
): Promise<{ credentials: ClientPlatformReveal }> {
  return apiFetch<{ credentials: ClientPlatformReveal }>(
    `/api/clients/${slug}/platforms/${platformId}/reveal`,
    { method: "POST" },
  );
}

// ── Platform logins (multiple credential sets) ──────────────────────────────

export async function createPlatformLogin(
  slug: string,
  platformId: string,
  body: { label?: string; username?: string; password?: string },
): Promise<{ login: ClientPlatformLoginSummary }> {
  return apiFetch<{ login: ClientPlatformLoginSummary }>(`/api/clients/${slug}/platforms/${platformId}/logins`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function updatePlatformLogin(
  slug: string,
  platformId: string,
  loginId: string,
  body: { label?: string | null; username?: string; password?: string },
): Promise<{ login: ClientPlatformLoginSummary }> {
  return apiFetch<{ login: ClientPlatformLoginSummary }>(
    `/api/clients/${slug}/platforms/${platformId}/logins/${loginId}`,
    { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
}

export async function deletePlatformLogin(
  slug: string,
  platformId: string,
  loginId: string,
): Promise<{ deleted: boolean }> {
  return apiFetch<{ deleted: boolean }>(
    `/api/clients/${slug}/platforms/${platformId}/logins/${loginId}`,
    { method: "DELETE" },
  );
}

export async function revealPlatformLogin(
  slug: string,
  platformId: string,
  loginId: string,
): Promise<{ credentials: ClientPlatformReveal }> {
  return apiFetch<{ credentials: ClientPlatformReveal }>(
    `/api/clients/${slug}/platforms/${platformId}/logins/${loginId}/reveal`,
    { method: "POST" },
  );
}

export async function createClientDesign(
  slug: string,
  input: { name: string; url?: string; notes?: string },
): Promise<{ design: ClientDesignRecord }> {
  return apiFetch<{ design: ClientDesignRecord }>(`/api/clients/${slug}/designs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateClientDesign(
  slug: string,
  designId: string,
  input: { name?: string; url?: string; notes?: string },
): Promise<{ design: ClientDesignRecord }> {
  return apiFetch<{ design: ClientDesignRecord }>(
    `/api/clients/${slug}/designs/${designId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
}

export async function deleteClientDesign(
  slug: string,
  designId: string,
): Promise<{ deleted: boolean }> {
  return apiFetch<{ deleted: boolean }>(`/api/clients/${slug}/designs/${designId}`, {
    method: "DELETE",
  });
}

export async function createClientDocumentLink(
  slug: string,
  input: { name: string; url: string; notes?: string },
): Promise<{ link: ClientDocumentLinkRecord }> {
  return apiFetch<{ link: ClientDocumentLinkRecord }>(`/api/clients/${slug}/document-links`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateClientDocumentLink(
  slug: string,
  linkId: string,
  input: { name?: string; url?: string; notes?: string },
): Promise<{ link: ClientDocumentLinkRecord }> {
  return apiFetch<{ link: ClientDocumentLinkRecord }>(
    `/api/clients/${slug}/document-links/${linkId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
}

export async function deleteClientDocumentLink(
  slug: string,
  linkId: string,
): Promise<{ deleted: boolean }> {
  return apiFetch<{ deleted: boolean }>(`/api/clients/${slug}/document-links/${linkId}`, {
    method: "DELETE",
  });
}

export async function getCodeClearStats(): Promise<CodeClearStatsResponse> {
  return apiFetch<CodeClearStatsResponse>("/api/codeclear/stats");
}

export async function listCodeClearCandidates(
  params: Partial<CandidateListParams> = {},
): Promise<CandidateListResponse> {
  const query = new URLSearchParams();
  if (params.q) query.set("q", params.q);
  if (params.page) query.set("page", String(params.page));
  if (params.pageSize) query.set("pageSize", String(params.pageSize));
  if (params.status) query.set("status", params.status);
  if (params.tier) query.set("tier", params.tier);
  if (params.identityConfidence) query.set("identityConfidence", params.identityConfidence);
  if (params.recheckDue) query.set("recheckDue", params.recheckDue);
  if (params.stack) query.set("stack", params.stack);
  if (params.sortBy) query.set("sortBy", params.sortBy);
  if (params.sortDir) query.set("sortDir", params.sortDir);
  if (typeof params.scoreMin === "number") query.set("scoreMin", String(params.scoreMin));
  if (typeof params.scoreMax === "number") query.set("scoreMax", String(params.scoreMax));
  if (params.archived) query.set("archived", "1");
  if (params.missing) query.set("missing", "1");
  if (params.signedIn) query.set("signedIn", "1");
  const qs = query.toString();
  return apiFetch<CandidateListResponse>(`/api/codeclear/candidates${qs ? `?${qs}` : ""}`);
}

export async function createCodeClearCandidate(input: {
  name: string;
  githubHandle: string;
  email?: string | null;
  primaryStack: string;
  techStacks?: string[];
  signalSources?: CandidateSignalSource[];
  location?: string | null;
  bio?: string | null;
  wikiBio?: string | null;
  tier?: CodeClearTier;
  rateCardPersonId?: string | null;
  linkedinUrl?: string | null;
  cvUrl?: string | null;
  portfolioUrl?: string | null;
  yearsExperience?: number | null;
  hourlyRate?: number | null;
  currency?: string | null;
  timezone?: string | null;
  availability?: "AVAILABLE" | "ENGAGED" | "UNAVAILABLE" | null;
  origin?: "INTERNAL" | "EXTERNAL";
  tierManualOverride?: CodeClearTier | null;
  published?: boolean;
}): Promise<{ candidate: CodeClearCandidateListItem }> {
  return apiFetch<{ candidate: CodeClearCandidateListItem }>("/api/codeclear/candidates", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function bulkUpdateCodeClearCandidates(input:
  | {
      action: "MOVE_STAGE";
      ids: string[];
      status: PipelineStatus;
    }
  | {
      action: "FLAG_RECHECK";
      ids: string[];
      recheckDueAt?: string | Date;
    }
  | {
      action: "SET_DEV_GROUP";
      ids: string[];
      devGroup: "BENCH" | "PRO_BONO";
    }): Promise<{ candidates: CodeClearCandidateListItem[] }> {
  return apiFetch<{ candidates: CodeClearCandidateListItem[] }>("/api/codeclear/candidates", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function getCodeClearCandidate(
  id: string,
): Promise<{ candidate: CodeClearCandidateDetail }> {
  return apiFetch<{ candidate: CodeClearCandidateDetail }>(`/api/codeclear/candidates/${id}`);
}

export async function updateCodeClearCandidate(
  id: string,
  input: Partial<{
    name: string | null;
    githubHandle: string;
    email: string | null;
    primaryStack: string | null;
    techStacks: string[];
    signalSources: CandidateSignalSource[];
    location: string | null;
    bio: string | null;
    wikiBio: string | null;
    status: PipelineStatus;
    tier: CodeClearTier;
    tierManualOverride: CodeClearTier | null;
    origin: "INTERNAL" | "EXTERNAL";
    published: boolean;
    linkedinUrl: string | null;
    cvUrl: string | null;
    portfolioUrl: string | null;
    yearsExperience: number | null;
    hourlyRate: number | null;
    currency: string | null;
    timezone: string | null;
    availability: "AVAILABLE" | "ENGAGED" | "UNAVAILABLE" | null;
    rateCardPersonId: string | null;
    recheckDueAt: string | Date | null;
    requestSignalSource: CandidateSignalSource;
    scrapeSignalSource: CandidateSignalSource;
  }>,
): Promise<{ candidate: CodeClearCandidateDetail }> {
  return apiFetch<{ candidate: CodeClearCandidateDetail }>(`/api/codeclear/candidates/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function deleteCodeClearCandidate(id: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/api/codeclear/candidates/${id}`, {
    method: "DELETE",
  });
}

export async function addCodeClearCandidateNote(
  id: string,
  input: { body: string },
): Promise<{ note: CodeClearNoteRecord }> {
  return apiFetch<{ note: CodeClearNoteRecord }>(`/api/codeclear/candidates/${id}/notes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function finalizeCodeClearCandidateScore(
  id: string,
  input: Partial<{
    technicalDepth: number;
    codeQuality: number;
    aiFluency: number;
    deliveryReadiness: number;
    identityConfidence: IdentityConfidence;
    taskScore: number | null;
    taskTimeSeconds: number | null;
    taskAiReview: string | null;
  }>,
): Promise<{ candidate: CodeClearCandidateDetail }> {
  return apiFetch<{ candidate: CodeClearCandidateDetail }>(`/api/codeclear/candidates/${id}/score`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function listCodeClearGitHubRuns(id: string): Promise<CodeClearRunsResponse> {
  return apiFetch<CodeClearRunsResponse>(`/api/codeclear/candidates/${id}/github-analysis/runs`);
}

export async function runCodeClearGitHubAnalysis(
  id: string,
): Promise<{ run: GitHubAnalysisRunRecord; candidate: CodeClearCandidateDetail | null }> {
  return apiFetch<{ run: GitHubAnalysisRunRecord; candidate: CodeClearCandidateDetail | null }>(
    `/api/codeclear/candidates/${id}/github-analysis/runs`,
    {
      method: "POST",
    },
  );
}

export async function applyCodeClearGitHubRun(
  id: string,
  runId: string,
): Promise<{ candidate: CodeClearCandidateDetail; run: GitHubAnalysisRunRecord }> {
  return apiFetch<{ candidate: CodeClearCandidateDetail; run: GitHubAnalysisRunRecord }>(
    `/api/codeclear/candidates/${id}/github-analysis/runs/${runId}/apply`,
    {
      method: "POST",
    },
  );
}

export function getCodeClearScorecardUrl(id: string) {
  return `/api/codeclear/candidates/${id}/scorecard`;
}

export interface PlacementResponse {
  id: string;
  candidateId: string;
  clientId: string | null;
  clientName: string;
  projectName: string;
  startDate: string;
  endDate: string | null;
  allocationPercent: number;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function createPlacement(
  candidateId: string,
  input: {
    clientId?: string;
    clientName: string;
    projectName: string;
    startDate: string | Date;
    endDate?: string | Date | null;
    allocationPercent?: number;
    notes?: string | null;
  },
): Promise<{ placement: PlacementResponse }> {
  return apiFetch(`/api/codeclear/candidates/${candidateId}/placements`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updatePlacement(
  candidateId: string,
  placementId: string,
  input: {
    clientId?: string | null;
    clientName?: string;
    projectName?: string;
    startDate?: string | Date;
    endDate?: string | Date | null;
    allocationPercent?: number;
    notes?: string | null;
  },
): Promise<{ placement: PlacementResponse }> {
  return apiFetch(
    `/api/codeclear/candidates/${candidateId}/placements/${placementId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
}

export async function deletePlacement(
  candidateId: string,
  placementId: string,
): Promise<{ ok: boolean }> {
  return apiFetch(
    `/api/codeclear/candidates/${candidateId}/placements/${placementId}`,
    { method: "DELETE" },
  );
}

export interface PlacementValidationResponse {
  run: GitHubAnalysisRunRecord;
  analysis?: {
    commitCount: number;
    scopedCommitCount: number;
    uniqueFiles: number;
    additions: number;
    deletions: number;
    lastCommitAt: string | null;
  };
  checks?: Array<{
    category: string;
    checkKey: string;
    label: string;
    status: "PASS" | "WARN" | "FAIL" | "SKIPPED";
    detail: string | null;
    weight: number;
    sortOrder: number;
  }>;
}

/**
 * Trigger a scoped GitHub validation for a single placement. Server resolves
 * the placement's linked ClientPlatform.repoUrl and scans the dev's commits
 * within the placement's repoPaths (and optional repoBranch).
 */
export async function runPlacementValidation(
  candidateId: string,
  placementId: string,
): Promise<PlacementValidationResponse> {
  return apiFetch<PlacementValidationResponse>(
    `/api/codeclear/candidates/${candidateId}/placements/${placementId}/run-validation`,
    { method: "POST" },
  );
}

export interface ScheduleBlockResponse {
  id: string;
  candidate: {
    id: string;
    name: string;
    githubHandle: string;
    primaryStack: string;
    avatarUrl: string | null;
    tier: CodeClearTier;
    effectiveTier: CodeClearTier;
  };
  client: { id: string | null; name: string; slug: string | null };
  projectName: string;
  startDate: string;
  endDate: string | null;
  allocationPercent: number;
  notes: string | null;
}

export interface ScheduleRangeResponse {
  from: string;
  to: string;
  count: number;
  blocks: ScheduleBlockResponse[];
}

function withRangeQuery(input?: { from?: string | Date; to?: string | Date }): string {
  if (!input?.from && !input?.to) return "";
  const params = new URLSearchParams();
  if (input.from) {
    params.set(
      "from",
      input.from instanceof Date ? input.from.toISOString() : input.from,
    );
  }
  if (input.to) {
    params.set("to", input.to instanceof Date ? input.to.toISOString() : input.to);
  }
  return `?${params.toString()}`;
}

export async function getWorkspaceSchedule(input?: {
  from?: string | Date;
  to?: string | Date;
}): Promise<ScheduleRangeResponse> {
  return apiFetch<ScheduleRangeResponse>(
    `/api/codeclear/schedule${withRangeQuery(input)}`,
  );
}

export async function getClientSchedule(
  slug: string,
  input?: { from?: string | Date; to?: string | Date },
): Promise<
  ScheduleRangeResponse & {
    client: { id: string; name: string; slug: string };
  }
> {
  return apiFetch(`/api/clients/${slug}/schedule${withRangeQuery(input)}`);
}

export async function setCandidateCurrentClient(
  candidateId: string,
  clientId: string | null,
): Promise<{ clientId: string | null }> {
  return apiFetch(`/api/codeclear/candidates/${candidateId}/current-client`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientId }),
  });
}

/**
 * Multi-client assignment. Replaces the dev's set of open Portal placements
 * with exactly the ones for clientIds. Empty array = unassigned.
 */
export async function setCandidateCurrentClients(
  candidateId: string,
  clientIds: string[],
): Promise<{ clientIds: string[] }> {
  return apiFetch(`/api/codeclear/candidates/${candidateId}/current-clients`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientIds }),
  });
}

export interface TechStackOption {
  id: string;
  name: string;
  category: string | null;
  color: string | null;
}

export async function listTechStacks(): Promise<{ stacks: TechStackOption[] }> {
  return apiFetch<{ stacks: TechStackOption[] }>("/api/codeclear/tech-stacks");
}

// Demo-data cleanup helpers were here; UI for that has been retired. The backend route
// at /api/codeclear/admin/cleanup-demo still exists if we ever need to wire a one-shot
// admin tool to it again.

export interface BulkImportCandidateRow {
  name: string;
  githubHandle: string;
  primaryStack: string;
  techStacks?: string[];
  email?: string;
  linkedinUrl?: string;
  cvUrl?: string;
  portfolioUrl?: string;
  yearsExperience?: number;
  hourlyRate?: number;
  currency?: string;
  timezone?: string;
  location?: string;
  bio?: string;
}

export interface BulkImportResult {
  total: number;
  created: Array<{ id: string; name: string; githubHandle: string }>;
  skipped: Array<{ githubHandle: string; reason: string }>;
  errors: Array<{ githubHandle: string; error: string }>;
}

export async function bulkImportCandidates(input: {
  candidates: BulkImportCandidateRow[];
  origin?: "INTERNAL" | "EXTERNAL";
}): Promise<BulkImportResult> {
  return apiFetch<BulkImportResult>("/api/codeclear/admin/bulk-import-candidates", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function getProofHealth(): Promise<ProofHealthResponse> {
  return apiFetch<ProofHealthResponse>("/api/proof/health");
}

export async function listProofDocuments(
  params?: { proposalId?: string | null },
): Promise<{ documents: ProofDocumentRecord[] }> {
  const query = new URLSearchParams();
  if (params?.proposalId) query.set("proposalId", params.proposalId);
  const qs = query.toString();
  return apiFetch<{ documents: ProofDocumentRecord[] }>(
    `/api/proof/documents${qs ? `?${qs}` : ""}`,
  );
}

export async function createProofDocument(
  input: ProofCreateDocumentInput,
): Promise<{ document: ProofDocumentRecord }> {
  return apiFetch<{ document: ProofDocumentRecord }>("/api/proof/documents", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateProofDocument(
  id: string,
  input: ProofDocumentUpdateInput,
): Promise<{ document: ProofDocumentRecord }> {
  return apiFetch<{ document: ProofDocumentRecord }>(`/api/proof/documents/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function listPulseScans(params?: {
  clientId?: string;
}): Promise<{ scans: PulseScanListItem[] }> {
  const query = new URLSearchParams();
  if (params?.clientId) query.set("clientId", params.clientId);
  const qs = query.toString();
  return apiFetch<{ scans: PulseScanListItem[] }>(`/api/pulse/scans${qs ? `?${qs}` : ""}`);
}

/** Every measured repository and the ranked work across them (the code portfolio page). */
/** Every scanned project (one per target), most urgent first. */
export async function getPulseProjects(): Promise<{ projects: import("@/lib/pulse-projects").PulseProject[] }> {
  return apiFetch("/api/pulse/projects");
}

/** The serious open issues of every project, in the order to do them. */
export async function getPulseWork(): Promise<{ items: import("@/lib/pulse-work").WorkItem[] }> {
  return apiFetch("/api/pulse/work");
}

/** One project and every scan of it. */
export async function getPulseProject(slug: string): Promise<{ project: import("@/lib/pulse-projects").PulseProject; scans: PulseScanListItem[] }> {
  return apiFetch(`/api/pulse/projects/${slug}`);
}

/** What changed between two scans (`against` is the earlier one). */
export async function comparePulseScans(scanId: string, against: string): Promise<{ diff: import("@/types/pulse").PulseScanDiff | null }> {
  return apiFetch(`/api/pulse/scans/${scanId}/diff?against=${encodeURIComponent(against)}`);
}

export async function getCodePortfolio(): Promise<import("@/server/code-health/portfolio").CodePortfolio> {
  return apiFetch<import("@/server/code-health/portfolio").CodePortfolio>("/api/pulse/code-portfolio");
}

export async function getPulsePortfolio(): Promise<{ portfolio: import("@/types/pulse").PulsePortfolioEntry[] }> {
  return apiFetch<{ portfolio: import("@/types/pulse").PulsePortfolioEntry[] }>("/api/pulse/portfolio");
}

export async function createPulseScan(input: {
  projectName: string;
  inputType: "URL" | "GITHUB_REPO" | "FREE_TEXT";
  inputUrl?: string;
  inputGithubRepo?: string;
  inputDescription?: string;
  platform?: string;
  clientId?: string;
  aiProvider?: "ANTHROPIC" | "OPENAI" | "GEMINI" | "LOCAL";
  competitorUrls?: string[];
  targetMarkets?: string[];
  projectDescription?: string;
  testEmail?: string;
  testPassword?: string;
}): Promise<{ scan: PulseScanRecord }> {
  return apiFetch<{ scan: PulseScanRecord }>("/api/pulse/scans", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function getPulseScan(scanId: string): Promise<{ scan: PulseScanRecord }> {
  return apiFetch<{ scan: PulseScanRecord }>(`/api/pulse/scans/${scanId}`);
}

export interface PulseScanHistoryPoint { id: string; completedAt: string | null; healthScore: number | null }
export async function getPulseScanHistory(scanId: string): Promise<{ history: PulseScanHistoryPoint[] }> {
  return apiFetch<{ history: PulseScanHistoryPoint[] }>(`/api/pulse/scans/${scanId}/history`);
}

export async function getPulseScanDiff(scanId: string): Promise<{ diff: import("@/types/pulse").PulseScanDiff | null }> {
  return apiFetch<{ diff: import("@/types/pulse").PulseScanDiff | null }>(`/api/pulse/scans/${scanId}/diff`);
}

export interface PulseFindingsResponse {
  targetKey: string;
  clientId: string | null;
  states: import("@/lib/pulse-findings").FindingState[];
  tasks: import("@/lib/pulse-findings").FindingTask[];
}
export async function getPulseFindings(scanId: string): Promise<PulseFindingsResponse> {
  return apiFetch<PulseFindingsResponse>(`/api/pulse/scans/${scanId}/findings`);
}
/** What the ready-made fixes are written from. Null for a scan from before they were kept. */
export async function getPulseFixFacts(scanId: string): Promise<{ facts: import("@/lib/pulse-fix-kit/facts").FixFacts | null }> {
  return apiFetch<{ facts: import("@/lib/pulse-fix-kit/facts").FixFacts | null }>(`/api/pulse/scans/${scanId}/fix-facts`);
}

/** What the product behind a scan is made of, for its handover. */
/** What people have confirmed about the product behind a scan (src/lib/pulse-signoff.ts). */
export async function getPulseSignOffs(scanId: string) {
  return apiFetch<{ signOffs: import("@/lib/pulse-signoff").SignOff[] }>(`/api/pulse/scans/${scanId}/sign-offs`);
}
export async function addPulseSignOff(scanId: string, input: { question: string; answer: import("@/lib/pulse-signoff").SignOffAnswer; note: string | null }) {
  return apiFetch<{ signOffs: import("@/lib/pulse-signoff").SignOff[] }>(`/api/pulse/scans/${scanId}/sign-offs`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
}
export async function getPulseProductMap(scanId: string) {
  return apiFetch<{ map: import("@/types/pulse-map").ProductMap | null; commitsSince: number | null }>(`/api/pulse/scans/${scanId}/handover`);
}
export async function setPulseFindingDecision(
  scanId: string,
  input: { checkKey: string; alsoKeys?: string[]; decision: import("@/lib/pulse-findings").FindingDecision | null; note?: string | null; reviewInMonths?: number | null },
): Promise<PulseFindingsResponse> {
  return apiFetch<PulseFindingsResponse>(`/api/pulse/scans/${scanId}/findings`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}
export async function sendPulseFindingToBoard(scanId: string, checkKey: string): Promise<PulseFindingsResponse & { taskId: string; created: boolean }> {
  return apiFetch<PulseFindingsResponse & { taskId: string; created: boolean }>(`/api/pulse/scans/${scanId}/findings/task`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ checkKey }),
  });
}

export async function emailPulseAudit(scanId: string, input: { to: string; message?: string }): Promise<{ sent: boolean; reportUrl: string }> {
  return apiFetch<{ sent: boolean; reportUrl: string }>(`/api/pulse/scans/${scanId}/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function getPulseBenchmarks(scanId: string): Promise<{ benchmarks: IndustryBenchmark | null }> {
  return apiFetch<{ benchmarks: IndustryBenchmark | null }>(`/api/pulse/scans/${scanId}/benchmarks`);
}

export async function deletePulseScan(scanId: string): Promise<{ deleted: boolean }> {
  return apiFetch<{ deleted: boolean }>(`/api/pulse/scans/${scanId}`, {
    method: "DELETE",
  });
}

export async function renamePulseScan(scanId: string, projectName: string): Promise<{ scan: PulseScanRecord }> {
  return apiFetch<{ scan: PulseScanRecord }>(`/api/pulse/scans/${scanId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectName }),
  });
}

export async function cancelPulseScan(scanId: string): Promise<{ cancelled: boolean }> {
  return apiFetch<{ cancelled: boolean }>(`/api/pulse/scans/${scanId}/cancel`, {
    method: "POST",
  });
}

export async function retryPulseScan(scanId: string): Promise<{ scan: import("@/types/pulse").PulseScanRecord }> {
  return apiFetch<{ scan: import("@/types/pulse").PulseScanRecord }>(`/api/pulse/scans/${scanId}/retry`, {
    method: "POST",
  });
}

export async function reanalysePulseScan(
  scanId: string,
  context?: string,
): Promise<{ scan: import("@/types/pulse").PulseScanRecord }> {
  return apiFetch<{ scan: import("@/types/pulse").PulseScanRecord }>(
    `/api/pulse/scans/${scanId}/reanalyse`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ context }),
    },
  );
}

export async function generateProposalFromScan(
  scanId: string,
): Promise<{ proposalId: string }> {
  return apiFetch<{ proposalId: string }>(
    `/api/pulse/scans/${scanId}/generate-proposal`,
    { method: "POST" },
  );
}

export async function getPulseStats(): Promise<import("@/server/pulse").PulseStatsResponse> {
  return apiFetch<import("@/server/pulse").PulseStatsResponse>("/api/pulse/stats");
}

export async function sharePulseScan(scanId: string): Promise<{ shareToken: string; isShared: boolean }> {
  return apiFetch<{ shareToken: string; isShared: boolean }>(
    `/api/pulse/scans/${scanId}/share`,
    { method: "POST" },
  );
}

export async function unsharePulseScan(scanId: string): Promise<{ isShared: boolean }> {
  return apiFetch<{ isShared: boolean }>(
    `/api/pulse/scans/${scanId}/share`,
    { method: "DELETE" },
  );
}

export async function getAiSearchReport(
  range: number,
  refresh = false,
): Promise<{ report: import("@/lib/ai-search").AiSearchReport }> {
  return apiFetch(`/api/pulse/ai-search?range=${range}${refresh ? "&refresh=1" : ""}`);
}

export async function getAiAnswersReport(): Promise<{ report: import("@/lib/ai-answers").AiAnswersReport }> {
  return apiFetch("/api/pulse/ai-search/answers");
}

export async function startAiAnswersRun(): Promise<{ runId: string; alreadyRunning: boolean }> {
  return apiFetch("/api/pulse/ai-search/answers", { method: "POST" });
}

export async function saveAiAnswersConfig(input: {
  questions: string[];
  brandNames: string[];
  domains: string[];
  engines: string[];
  autoWeekly: boolean;
}): Promise<{ config: import("@/lib/ai-answers").AiAnswersConfig }> {
  return apiFetch("/api/pulse/ai-search/answers/config", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function saveAiSearchConfig(input: {
  searchConsoleSite: string;
  ga4PropertyId: string;
}): Promise<{ config: import("@/lib/ai-search").AiSearchConfig }> {
  return apiFetch("/api/pulse/ai-search/config", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function listPulseLeads(): Promise<{ leads: import("@/server/pulse-lite/leads-admin").PulseLeadView[] }> {
  return apiFetch<{ leads: import("@/server/pulse-lite/leads-admin").PulseLeadView[] }>("/api/pulse/leads");
}

export async function importPulseLead(leadId: string): Promise<{ scanId: string }> {
  return apiFetch<{ scanId: string }>(`/api/pulse/leads/${leadId}/import`, { method: "POST" });
}

export async function updatePulseLead(
  leadId: string,
  patch: { name?: string; business?: string; email?: string },
): Promise<{ updated: boolean }> {
  return apiFetch(`/api/pulse/leads/${leadId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

export async function deletePulseLead(leadId: string): Promise<{ deleted: boolean }> {
  return apiFetch(`/api/pulse/leads/${leadId}`, { method: "DELETE" });
}

export async function getPulseLeadPreview(
  leadId: string,
): Promise<import("@/server/pulse-lite/leads-admin").PulseLeadPreview> {
  return apiFetch<import("@/server/pulse-lite/leads-admin").PulseLeadPreview>(
    `/api/pulse/leads/${leadId}/preview`,
  );
}

export interface PulseEmbedConfig {
  enabled: boolean;
  /** Checks shown in full on the free tier. null = no limit. */
  freeCheckKeys: string[] | null;
  bookingUrl: string;
  turnstileSiteKey: string | null;
  turnstileConfigured: boolean;
}

export async function getPulseEmbedConfig(): Promise<PulseEmbedConfig> {
  return apiFetch<PulseEmbedConfig>("/api/workspace/pulse-embed");
}

/** Emails the caller the report a visitor gets after unlocking a scan. The email follows in a few minutes. */
export async function sendPulseSampleReport(url?: string): Promise<{ queued: boolean; to: string; targetUrl: string }> {
  return apiFetch("/api/workspace/pulse-embed/sample-report", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(url ? { url } : {}),
  });
}

export async function updatePulseEmbedConfig(patch: {
  enabled?: boolean;
  freeCheckKeys?: string[] | null;
  bookingUrl?: string;
  turnstileSiteKey?: string;
  turnstileSecretKey?: string;
}): Promise<PulseEmbedConfig> {
  return apiFetch<PulseEmbedConfig>("/api/workspace/pulse-embed", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

export async function triggerBrowserAgent(scanId: string): Promise<{ insights: BrowserAgentInsights; checksAdded: number }> {
  return apiFetch<{ insights: BrowserAgentInsights; checksAdded: number }>(
    `/api/pulse/scans/${scanId}/run-browser`,
    { method: "POST" },
  );
}

/** The AI code review on a scan, or null when nobody has run one. */
export async function getPulseReview(scanId: string): Promise<PulseReviewResponse> {
  return apiFetch<PulseReviewResponse>(`/api/pulse/scans/${scanId}/review`);
}

/** Start an AI code review. It runs in the background: poll `getPulseReview`. */
export async function startPulseReview(scanId: string): Promise<PulseReviewResponse> {
  return apiFetch<PulseReviewResponse>(`/api/pulse/scans/${scanId}/review`, { method: "POST" });
}

/** What "Check again" has found on a scan, or null when nobody has used it. */
export async function getPulseRecheck(scanId: string): Promise<{ recheck: PulseRecheck | null }> {
  return apiFetch(`/api/pulse/scans/${scanId}/recheck`);
}

/** Look at the live product again for these checks. Runs in the background: poll `getPulseRecheck`. */
export async function startPulseRecheck(scanId: string, checkKeys: string[]): Promise<{ recheck: PulseRecheck | null }> {
  return apiFetch(`/api/pulse/scans/${scanId}/recheck`, { method: "POST", body: JSON.stringify({ checkKeys }) });
}

/** What the page was like without each of its biggest third parties, or null when nobody has asked. */
export async function getPulseSpeedWithout(scanId: string): Promise<{ without: SpeedWithout | null }> {
  return apiFetch(`/api/pulse/scans/${scanId}/speed-without`);
}

/** Load the page again without them. Runs in the background: poll `getPulseSpeedWithout`. */
export async function startPulseSpeedWithout(scanId: string): Promise<{ without: SpeedWithout | null }> {
  return apiFetch(`/api/pulse/scans/${scanId}/speed-without`, { method: "POST" });
}

export async function triggerDiscoveryKit(scanId: string): Promise<{ kit: DiscoveryKit }> {
  return apiFetch<{ kit: DiscoveryKit }>(
    `/api/pulse/scans/${scanId}/run-discovery`,
    { method: "POST" },
  );
}

/** Seeds the demo scan into Demo Co (§366); `elsewhere` when the caller is in another business. */
export async function loadDemoScan(): Promise<{ scanId: string; elsewhere: boolean }> {
  return apiFetch<{ scanId: string; elsewhere: boolean }>("/api/dev/seed-demo", { method: "POST" });
}

export interface MonitorRecord {
  id: string;
  projectName: string;
  inputType: string;
  inputUrl: string | null;
  inputGithubRepo: string | null;
  webhookSecret: string;
  lastScanId: string | null;
  lastHealthScore: number | null;
  alertThreshold: number;
  isActive: boolean;
  frequency: "DAILY" | "WEEKLY" | "OFF";
  lastRunAt: string | null;
  createdAt: string;
  webhookUrl: string;
  digestEmails: string[];
  lastDigestAt: string | null;
}

export async function listMonitors(): Promise<{ monitors: MonitorRecord[] }> {
  return apiFetch<{ monitors: MonitorRecord[] }>("/api/pulse/monitors");
}

export async function createMonitor(input: {
  projectName: string;
  inputType: string;
  inputUrl?: string;
  inputGithubRepo?: string;
  clientId?: string;
  alertThreshold?: number;
  frequency?: "DAILY" | "WEEKLY" | "OFF";
}): Promise<{ monitor: MonitorRecord }> {
  return apiFetch<{ monitor: MonitorRecord }>("/api/pulse/monitors", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateMonitor(monitorId: string, input: { frequency?: "DAILY" | "WEEKLY" | "OFF"; isActive?: boolean; alertThreshold?: number; digestEmails?: string[] }): Promise<{ monitor: MonitorRecord }> {
  return apiFetch<{ monitor: MonitorRecord }>(`/api/pulse/monitors/${monitorId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function deleteMonitor(monitorId: string): Promise<{ deleted: boolean }> {
  return apiFetch<{ deleted: boolean }>(`/api/pulse/monitors/${monitorId}`, {
    method: "DELETE",
  });
}

export interface IntegrationsResponse {
  aiProvider: "ANTHROPIC" | "OPENAI" | "GEMINI" | "LOCAL";
  anthropicKeyMasked: string | null;
  anthropicKeySource: "env" | "database" | null;
  anthropicModel: string;
  openaiKeyMasked: string | null;
  openaiKeySource: "env" | "database" | null;
  openaiModel: string;
  geminiKeyMasked: string | null;
  geminiKeySource: "env" | "database" | null;
  geminiModel: string;
  localLlmUrl: string;
  localLlmModel: string;
  externalApiKeyMasked: string | null;
  externalApiKeySource: "env" | "database" | null;
  googleServiceAccountJsonSet: boolean;
  googleSubjectEmail: string | null;
  googleCalendarId: string | null;
  /** Whether the *signed-in user* has connected their personal Google. Drives Calendar/Gmail widgets. */
  googleOAuthConnected: boolean;
  /** Email the current user is connected as (null when not connected). */
  googleOAuthConnectedAs: string | null;
  /** Whether the workspace-shared sync Google account is configured (admin-managed, cron only). */
  workspaceGoogleOAuthConnected: boolean;
  slackBotTokenMasked: string | null;
  /** True once a Slack signing secret has been pasted + encrypted on the workspace. */
  slackSigningSecretSet: boolean;
  /** Slack app id, e.g. "A012ABC". Display-only, not a secret. */
  slackAppId: string | null;
  /** Slack team id, written by `auth.test` after a successful Save & verify. */
  slackTeamId: string | null;
  /** Slack team / workspace name, written by `auth.test`. Display-only. */
  slackTeamName: string | null;
  /** Bot user id, written by `auth.test`. Display-only. */
  slackBotUserId: string | null;
  /** ISO timestamp of the most recent successful Slack post — diagnostics only. */
  lastSlackPostAt: string | null;
  slackSummaryChannelId: string | null; // legacy
  slackChannels: SlackChannel[];
  channelRoutes: Record<string, string>;
  emailProvider: "RESEND" | "SMTP" | null;
  emailFromAddress: string | null;
  emailFromName: string | null;
  emailReplyTo: string | null;
  emailApiKeyMasked: string | null;
  emailSmtpHost: string | null;
  emailSmtpPort: number | null;
  emailSmtpUser: string | null;
  emailSmtpPasswordSet: boolean;
}

export interface SlackChannel {
  id: string;
  name: string;
}

export interface SlackAvailableChannel {
  id: string;
  name: string;
  isPrivate: boolean;
  isMember: boolean;
  memberCount: number;
}

export async function fetchSlackChannels(): Promise<SlackAvailableChannel[]> {
  const data = await apiFetch<{ channels: SlackAvailableChannel[] }>(
    "/api/integrations/slack/channels",
  );
  return data.channels;
}

export interface ModelOption {
  id: string;
  name: string;
}

export async function fetchProviderModels(
  provider: "ANTHROPIC" | "OPENAI" | "GEMINI" | "LOCAL",
): Promise<ModelOption[]> {
  const data = await apiFetch<{ models: ModelOption[] }>(
    `/api/settings/models?provider=${provider}`,
  );
  return data.models;
}

export async function getIntegrations(): Promise<IntegrationsResponse> {
  return apiFetch("/api/settings/integrations");
}

export async function saveIntegrations(data: {
  aiProvider?: "ANTHROPIC" | "OPENAI" | "GEMINI" | "LOCAL";
  anthropicApiKey?: string;
  anthropicModel?: string;
  openaiApiKey?: string;
  openaiModel?: string;
  geminiApiKey?: string;
  geminiModel?: string;
  localLlmUrl?: string;
  localLlmModel?: string;
  externalApiKey?: string;
  googleServiceAccountJson?: string;
  googleSubjectEmail?: string;
  googleCalendarId?: string;
  slackBotToken?: string;
  slackSigningSecret?: string;
  slackAppId?: string;
  /** Run `auth.test` against the (newly) pasted bot token; persist team / user fields on success. */
  slackVerify?: boolean;
  /** Clear every Slack credential + cached channels. */
  slackDisconnect?: boolean;
  slackSummaryChannelId?: string;
  slackChannels?: SlackChannel[];
  channelRoutes?: Record<string, string>;
  emailProvider?: "RESEND" | "SMTP" | null;
  emailApiKey?: string;
  emailFromAddress?: string;
  emailFromName?: string;
  emailReplyTo?: string;
  emailSmtpHost?: string;
  emailSmtpPort?: number;
  emailSmtpUser?: string;
  emailSmtpPassword?: string;
}): Promise<{ saved: boolean }> {
  return apiFetch("/api/settings/integrations", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

/** Sends one email through the saved outbound settings, to the caller. */
export async function sendTestEmail(): Promise<{ sent: boolean; to: string }> {
  return apiFetch("/api/settings/integrations/test-email", { method: "POST" });
}

// Keep for backwards compat
export async function saveAnthropicKey(anthropicApiKey: string): Promise<{ saved: boolean }> {
  return saveIntegrations({ anthropicApiKey });
}

// ─── Support API ──────────────────────────────────────────────────────────────

export async function listSupportClients(): Promise<{ clients: SupportClient[] }> {
  return apiFetch("/api/support/clients");
}

export async function getSupportClient(clientId: string): Promise<{ client: SupportClient }> {
  return apiFetch(`/api/support/clients/${clientId}`);
}

export async function createSupportClient(
  data: Partial<SupportClient>,
): Promise<{ client: SupportClient }> {
  return apiFetch("/api/support/clients", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function updateSupportClient(
  clientId: string,
  data: Partial<SupportClient>,
): Promise<{ client: SupportClient }> {
  return apiFetch(`/api/support/clients/${clientId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function listSupportReports(
  clientId: string,
): Promise<{ reports: SupportReport[] }> {
  return apiFetch(`/api/support/clients/${clientId}/reports`);
}

export async function createSupportReport(
  clientId: string,
  data: { period: string; payload: SupportReportPayload; createdBy?: string },
): Promise<{ report: SupportReport }> {
  return apiFetch(`/api/support/clients/${clientId}/reports`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function generateSupportReportDoc(
  clientId: string,
  data: { periodStart: string; periodEnd: string; periodLabel: string; author?: string; force?: boolean },
): Promise<{ documentId: string }> {
  return apiFetch(`/api/support/clients/${clientId}/reports/generate-doc`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function updateSupportReport(
  clientId: string,
  reportId: string,
  data: { period?: string; payload?: SupportReportPayload },
): Promise<{ report: SupportReport }> {
  return apiFetch(`/api/support/clients/${clientId}/reports/${reportId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function deleteSupportReport(
  clientId: string,
  reportId: string,
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/support/clients/${clientId}/reports/${reportId}`, {
    method: "DELETE",
  });
}

export async function getSupportReport(reportId: string): Promise<{ report: SupportReport }> {
  return apiFetch(`/api/support/reports/${reportId}`);
}

export interface ConversationListParams {
  status?: string | string[];
  assigneeId?: string;
  /** Only conversations with no assignee. */
  unassigned?: boolean;
  priority?: string;
  issueType?: string;
  source?: string;
  /** positive | neutral | negative — the triage agent's tag. */
  sentiment?: string;
  /** Derived reply state — filtered in SQL, so a page is complete rather than a sample. */
  replyState?: string;
  /** Free-text over subject / preview / customer, matched server-side across ALL rows. */
  q?: string;
  /** "oldest_inbound" = longest-waiting first, for working the awaiting queue. */
  sort?: string;
  includeSnoozedDue?: boolean;
  limit?: number;
  cursor?: string;
}

export async function listSupportConversations(
  clientId: string,
  params?: ConversationListParams,
): Promise<{ conversations: Conversation[]; nextCursor: string | null }> {
  const qs = new URLSearchParams();
  if (params?.status) qs.set("status", Array.isArray(params.status) ? params.status.join(",") : params.status);
  if (params?.assigneeId) qs.set("assigneeId", params.assigneeId);
  if (params?.priority) qs.set("priority", params.priority);
  if (params?.issueType) qs.set("issueType", params.issueType);
  if (params?.source) qs.set("source", params.source);
  if (params?.sentiment) qs.set("sentiment", params.sentiment);
  if (params?.unassigned) qs.set("unassigned", "1");
  if (params?.replyState) qs.set("replyState", params.replyState);
  if (params?.q) qs.set("q", params.q);
  if (params?.sort) qs.set("sort", params.sort);
  if (params?.includeSnoozedDue) qs.set("includeSnoozedDue", "1");
  if (params?.limit) qs.set("limit", String(params.limit));
  if (params?.cursor) qs.set("cursor", params.cursor);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch(`/api/support/clients/${clientId}/conversations${suffix}`);
}

/** One conversation — used to open a search result that isn't in the loaded page. */
export async function getSupportConversation(
  clientId: string,
  convId: string,
): Promise<{ conversation: Conversation }> {
  return apiFetch(`/api/support/clients/${clientId}/conversations/${convId}`);
}

/** True per-view totals across the whole client — not a tally of the loaded page. */
export async function getSupportConversationCounts(
  clientId: string,
): Promise<{ counts: ConversationViewCounts }> {
  return apiFetch(`/api/support/clients/${clientId}/conversations/counts`);
}

/**
 * Queue figures for every client at once, keyed by client id — one request for the whole Care home
 * list instead of one per row.
 */
/**
 * Clear a backlog. `dryRun` counts without writing; `undoBatchId` puts one run back.
 */
export async function closeConversationsOlderThan(
  clientId: string,
  body: { before?: string; presetDays?: number; dryRun?: boolean; undoBatchId?: string },
): Promise<{ count?: number; closed?: number; reopened?: number; batchId?: string; cutoff?: string }> {
  return apiFetch(`/api/support/clients/${clientId}/conversations/close-older`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function getClientQueueSummaries(): Promise<{
  summaries: Record<string, ClientQueueSummary>;
}> {
  return apiFetch("/api/support/queue-summaries");
}

/** The longest-waiting conversations across every support-desk client, worst first. */
export async function getOldestAwaiting(limit = 6): Promise<{ items: OldestAwaitingItem[] }> {
  return apiFetch(`/api/support/oldest-awaiting?limit=${limit}`);
}

// ── Conversation triage (monitor + route; never reply in-app) ──

export type TriageData = Partial<{
  status: Conversation["status"];
  priority: Conversation["priority"];
  issueType: string | null;
  assigneeId: string | null;
}>;

export async function triageConversation(
  clientId: string,
  convId: string,
  data: TriageData,
): Promise<{ conversation: Conversation }> {
  return apiFetch(`/api/support/clients/${clientId}/conversations/${convId}/triage`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}


export async function snoozeConversation(
  clientId: string,
  convId: string,
  until: string,
): Promise<{ conversation: Conversation }> {
  return apiFetch(`/api/support/clients/${clientId}/conversations/${convId}/snooze`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ until }),
  });
}

export async function closeConversation(
  clientId: string,
  convId: string,
  opts: { ignored?: boolean; reopen?: boolean } = {},
): Promise<{ conversation: Conversation }> {
  return apiFetch(`/api/support/clients/${clientId}/conversations/${convId}/close`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(opts),
  });
}

export async function batchTriageConversations(
  clientId: string,
  conversationIds: string[],
  data: Partial<{ status: string; priority: string; assigneeId: string | null }>,
): Promise<{ updated: number }> {
  return apiFetch(`/api/support/clients/${clientId}/conversations/batch`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationIds, data }),
  });
}

export async function listConversationNotes(
  clientId: string,
  convId: string,
): Promise<{ notes: import("@/types/support").ConversationNote[] }> {
  return apiFetch(`/api/support/clients/${clientId}/conversations/${convId}/notes`);
}

export async function addConversationNote(
  clientId: string,
  convId: string,
  body: string,
): Promise<{ note: import("@/types/support").ConversationNote }> {
  return apiFetch(`/api/support/clients/${clientId}/conversations/${convId}/notes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ body }),
  });
}

export async function syncSupportClient(
  clientId: string,
): Promise<{ total: number; ingested: number; filtered: number; errors: string[] }> {
  return apiFetch(`/api/support/clients/${clientId}/sync`, { method: "POST" });
}

export async function searchConversationsSemantic(
  clientId: string,
  query: string,
  limit = 10,
): Promise<{ results: Array<{ id: string; subject: string; preview: string | null; source: string; customerLabel: string; receivedAt: string; score: number }> }> {
  return apiFetch(`/api/support/clients/${clientId}/conversations/search`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, limit }),
  });
}

export async function generateReportNarrative(
  clientId: string,
  data: { periodStart?: string; periodEnd?: string; periodLabel?: string },
): Promise<{ overviewText: string; performanceText: string; summaryText: string; ticketCount: number }> {
  return apiFetch(`/api/support/clients/${clientId}/reports/generate-narrative`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function updateSupportConversation(
  clientId: string,
  convId: string,
  data: Partial<Conversation>,
): Promise<{ conversation: Conversation }> {
  return apiFetch(`/api/support/clients/${clientId}/conversations/${convId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function listSupportMessages(
  clientId: string,
  convId: string,
): Promise<{ messages: Message[] }> {
  return apiFetch(`/api/support/clients/${clientId}/conversations/${convId}/messages`);
}

export async function sendSupportMessage(
  clientId: string,
  convId: string,
  data: { direction: "inbound" | "outbound"; authorLabel: string; body: string },
): Promise<{ message: Message }> {
  return apiFetch(`/api/support/clients/${clientId}/conversations/${convId}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}





/**
 * The period's conversation mix — how many, by issue type and priority.
 *
 * ⚠️ Named for tickets until Nov 2026, and it never read one: `getTicketStatsForPeriod`
 * counts `SupportConversation` rows. The `tickets/stats` route it used to call was a
 * byte-identical copy of `conversations/stats`, which is the one that survives.
 */
export async function getCareStats(
  clientId: string,
  start: string,
  end: string,
): Promise<{ stats: {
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
} }> {
  return apiFetch(`/api/support/clients/${clientId}/conversations/stats?start=${start}&end=${end}`);
}

export async function getClientHealthScore(
  clientId: string,
): Promise<{ health: import("@/types/support").ClientHealthScore }> {
  return apiFetch(`/api/support/clients/${clientId}/health`);
}

/** First-response time, resolution rate, SLA and CSAT over a period — all from conversations. */
export async function getCarePerformance(
  clientId: string,
  start: string,
  end: string,
): Promise<{ metrics: import("@/types/support").SupportPerformanceMetrics }> {
  return apiFetch(`/api/support/clients/${clientId}/conversations/performance?start=${start}&end=${end}`);
}

export async function listSupportConnections(
  clientId: string,
): Promise<{ connections: Connection[] }> {
  return apiFetch(`/api/support/clients/${clientId}/connections`);
}

export async function createSupportConnection(
  clientId: string,
  data: {
    source: Connection["source"];
    label: string;
    authMode: Connection["authMode"];
    health?: Connection["health"];
    secretRef?: string;
    nextStep?: string;
    scraperConfig?: Connection["scraperConfig"];
    /** ISO date, or null to read whatever the mailbox still holds. Omit to default to today. */
    ingestFrom?: string | null;
  },
): Promise<{ connection: Connection }> {
  return apiFetch(`/api/support/clients/${clientId}/connections`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function updateSupportConnection(
  clientId: string,
  connId: string,
  // `ingestFrom: null` clears the floor, so the field is widened past the DTO's `string | undefined`.
  data: Partial<Omit<Connection, "ingestFrom">> & { ingestFrom?: string | null },
): Promise<{ connection: Connection }> {
  return apiFetch(`/api/support/clients/${clientId}/connections/${connId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function deleteSupportConnection(
  clientId: string,
  connId: string,
): Promise<void> {
  return apiFetch(`/api/support/clients/${clientId}/connections/${connId}`, {
    method: "DELETE",
  });
}


export async function syncSupportConnection(
  clientId: string,
  connId: string,
  options?: { resync?: boolean },
): Promise<{ created: number; skipped: number; errors: string[] }> {
  const qs = options?.resync ? "?resync=1" : "";
  return apiFetch(`/api/support/clients/${clientId}/connections/${connId}/sync${qs}`, {
    method: "POST",
  });
}

export async function generateAiDraft(
  clientId: string,
  convId: string,
): Promise<{ draft: string }> {
  return apiFetch(`/api/support/clients/${clientId}/conversations/${convId}/ai-draft`, {
    method: "POST",
  });
}



export async function listSupportWorkflowRules(
  clientId: string,
): Promise<{ rules: WorkflowRule[] }> {
  return apiFetch(`/api/support/clients/${clientId}/workflow-rules`);
}

export async function createSupportWorkflowRule(
  clientId: string,
  data: Partial<WorkflowRule>,
): Promise<{ rule: WorkflowRule }> {
  return apiFetch(`/api/support/clients/${clientId}/workflow-rules`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function updateSupportWorkflowRule(
  clientId: string,
  ruleId: string,
  data: Partial<WorkflowRule>,
): Promise<{ rule: WorkflowRule }> {
  return apiFetch(`/api/support/clients/${clientId}/workflow-rules/${ruleId}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export async function deleteSupportWorkflowRule(
  clientId: string,
  ruleId: string,
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/support/clients/${clientId}/workflow-rules/${ruleId}`, {
    method: "DELETE",
  });
}

export async function listSupportAuditLogs(clientId: string): Promise<{ logs: AuditLog[] }> {
  return apiFetch(`/api/support/clients/${clientId}/audit-logs`);
}

export async function listSupportMembers(
  clientId: string,
): Promise<{ members: SupportMemberLite[] }> {
  return apiFetch(`/api/support/clients/${clientId}/members`);
}

export async function seedSupportDefaultRules(clientId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/support/clients/${clientId}/seed-rules`, { method: "POST" });
}

// ── Team management ───────────────────────────────────────────────────────────

export interface TeamMember {
  userId: string;
  memberId: string;
  name: string | null;
  email: string;
  role: RoleId;
  /** Their business's own role, if they have one (§379). */
  customRole?: string | null;
  permissions: string[];
  createdAt?: string;
}

export async function listTeamMembers(): Promise<{ members: TeamMember[] }> {
  return apiFetch("/api/team");
}

export async function createTeamMember(data: {
  name: string;
  email: string;
  password: string;
  role: RoleId;
  permissions: string[];
}): Promise<TeamMember> {
  return apiFetch("/api/team", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function updateTeamMember(
  userId: string,
  data: { name?: string; role?: RoleId; permissions?: string[] },
): Promise<TeamMember> {
  return apiFetch(`/api/team/${userId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function deleteTeamMember(userId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/team/${userId}`, { method: "DELETE" });
}

export async function resetTeamMemberPassword(
  userId: string,
  newPassword: string,
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/team/${userId}/reset-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ newPassword }),
  });
}

// ─── Integrations (Gmail / Calendar / Meetings) ───────────────────────────────

export interface GmailMessage {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  snippet: string;
  date: string;
  unread: boolean;
}

export interface CalendarEvent {
  id: string;
  summary: string;
  start: string;
  end: string;
  attendees: string[];
  location: string | null;
  meetLink: string | null;
}

export async function getGmailMessages(
  query?: string,
): Promise<{ connected: boolean; messages: GmailMessage[] }> {
  const qs = query ? `?q=${encodeURIComponent(query)}` : "";
  return apiFetch(`/api/integrations/gmail${qs}`);
}

export async function getCalendarEvents(): Promise<{ connected: boolean; events: CalendarEvent[] }> {
  return apiFetch("/api/integrations/calendar");
}

// ─── The Desk (internal aggregator drawer) ────────────────────────────────────

export async function getDeskActionItems(): Promise<{ items: DeskActionItemDTO[] }> {
  return apiFetch("/api/desk/action-items");
}

export async function getDeskSlack(): Promise<DeskSlackResult> {
  return apiFetch("/api/desk/slack");
}

export async function getDeskMentions(): Promise<DeskMentionsResult> {
  return apiFetch("/api/desk/mentions");
}

// ─── Data lifecycle: client Drive archive + retention purge review ───────────

export interface ClientDriveArchiveStatus {
  archivedToDriveAt: string | null;
  folderUrl: string | null;
  /** Whether Drive backup is actually configured (master switch on + a connected Google
   *  account). When false the export would silently no-op, so the UI blocks it. */
  ready: boolean;
  /** Why it's not ready, when `ready` is false. */
  reason: "backup_disabled" | "no_backup_account" | null;
}

/** Read the client's Google Drive archive status. */
export async function getClientDriveArchiveStatus(slug: string): Promise<ClientDriveArchiveStatus> {
  return apiFetch<ClientDriveArchiveStatus>(`/api/clients/${slug}/archive-to-drive`);
}

/** Manually (re-)run the client's Google Drive archive — enqueues a durable, deduped job. */
export async function archiveClientToDrive(
  slug: string,
): Promise<{ jobId: string; queued: boolean; alreadyRunning: boolean }> {
  return apiFetch(`/api/clients/${slug}/archive-to-drive`, { method: "POST" });
}

export interface DeskAttention {
  purgeReview: { count: number; reclaimableBytes: number };
}

export async function getDeskAttention(): Promise<DeskAttention> {
  return apiFetch("/api/desk/attention");
}

export interface PurgeCandidateDTO {
  id: string;
  policyKey: string;
  entity: string;
  scopeId: string | null;
  rowCount: number;
  byteSize: number | null;
  periodStart: string | null;
  periodEnd: string | null;
  purgeEligibleAt: string | null;
}

export async function getPurgeCandidates(): Promise<{ candidates: PurgeCandidateDTO[] }> {
  return apiFetch("/api/retention/purge-candidates");
}

export async function approvePurge(ids: string[]): Promise<{ purged: number; errors: string[] }> {
  return apiFetch("/api/retention/purge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });
}

// ─── Desk broadcast (workspace-wide banner) ──────────────────────────────────

export async function getActiveBroadcast(): Promise<{ broadcast: BroadcastDTO | null }> {
  return apiFetch("/api/desk/broadcast");
}

export async function postBroadcast(input: {
  message: string;
  durationDays: BroadcastDuration;
}): Promise<{ broadcast: BroadcastDTO }> {
  return apiFetch("/api/desk/broadcast", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function dismissBroadcast(): Promise<{ ok: true }> {
  return apiFetch("/api/desk/broadcast", { method: "DELETE" });
}

export async function getDeskHolidays(): Promise<DeskHolidays> {
  return apiFetch("/api/desk/holidays");
}

export interface MeetingSummaryResponse {
  summary: string;
  cached: boolean;
  cachedAt?: string;
  generatedBy?: string | null;
}

export async function generateMeetingSummary(data: {
  eventId: string;
  eventTitle: string;
  eventDate: string;
  attendees: string[];
  channelIds?: string[];
  /** Bypass the workspace cache and regenerate. */
  force?: boolean;
}): Promise<MeetingSummaryResponse> {
  return apiFetch("/api/integrations/meeting-summary", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

// ─── Scribe (client meeting notes) ─────────────────────────────────────────

export type ScribeMeetingStatus =
  | "AWAITING_TRANSCRIPT"
  | "TRANSCRIBED"
  | "SUMMARISED"
  | "NO_TRANSCRIPT"
  | "ERROR";

export interface ScribeActionItem {
  id: string;
  title: string | null;
  text: string;
  owner: string | null;
  done: boolean;
  taskId: string | null;
}

export interface ScribeMeeting {
  id: string;
  clientId: string | null;
  calendarEventId: string | null;
  /** Phone recordings only: VOICE_NOTE, MEETING, INTERVIEW and so on. */
  osUpload?: { mode: string | null } | null;
  /** FOUNDRY_OS is a recording someone made on their phone and filed under this client (§449). */
  source?: "GOOGLE_MEET" | "FOUNDRY_OS";
  meetingCode: string | null;
  conferenceRecordName?: string | null;
  title: string;
  startedAt: string | null;
  endedAt: string | null;
  attendees: string[];
  status: ScribeMeetingStatus;
  summary: string | null;
  decisions: string[] | null;
  modelUsed: string | null;
  /** Why the last summary failed, in plain words; null when it hasn't. */
  summaryError?: string | null;
  /** When it was shared to the client's wiki; null/absent when it isn't (§197). */
  sharedWithClientAt?: string | null;
  createdAt: string;
  updatedAt: string;
  actionItems: ScribeActionItem[];
  // Present only on the detail endpoint.
  transcriptText?: string | null;
  /** A phone recording's words, turn by turn; null for a call. */
  transcriptData?: { speaker: string; text: string; startTime: number }[] | null;
  durationMs?: number | null;
}

/** Whether the viewer can hear a filed recording. Null for a call. */
export type FiledRecordingSound = { mine: boolean; allowed: boolean; audio: boolean; audioUntil: string | null };

export interface ScribeCandidate {
  calendarEventId: string;
  title: string;
  start: string;
  end: string;
  meetingCode: string | null;
  attendees: string[];
}

export interface ClientMeetingsResponse {
  meetings: ScribeMeeting[];
  candidates: ScribeCandidate[];
  calendarConnected: boolean;
  query?: string | null;
}

/**
 * Who reads a client's Drive folder: the team with their own Google sign-in (by client slug),
 * or the client through their share link (read with the teammate who switched it on).
 */
export type DriveTarget = { mode: "internal"; slug: string } | { mode: "public"; token: string };

export function driveBase(target: DriveTarget): string {
  return target.mode === "internal"
    ? `/api/clients/${encodeURIComponent(target.slug)}/drive`
    : `/api/wiki/${encodeURIComponent(target.token)}/drive`;
}

export async function getClientDrive(
  target: DriveTarget,
  view: import("@/lib/client-drive").ClientDriveView,
  folder?: string | null,
): Promise<import("@/lib/client-drive").ClientDriveResponse> {
  const qs = new URLSearchParams({ view });
  if (view === "folder" && folder) qs.set("folder", folder);
  return apiFetch(`${driveBase(target)}?${qs.toString()}`);
}

export async function setWikiDriveEnabled(slug: string, enabled: boolean): Promise<{ enabled: boolean }> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/wiki/drive`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

/* ── Invoices in a client's wiki (§390) ── */

/** Which side is asking: the team's wiki (by slug) or the client's link (by token). */
export type InvoicesTarget = { mode: "internal"; slug: string } | { mode: "public"; token: string };

export function invoicesBase(target: InvoicesTarget): string {
  return target.mode === "internal"
    ? `/api/clients/${encodeURIComponent(target.slug)}/wiki/invoices`
    : `/api/wiki/${encodeURIComponent(target.token)}/invoices`;
}

/** One invoice's file: `inline` for the preview, otherwise a download. */
export function invoiceFileUrl(target: InvoicesTarget, fileId: string, inline = false): string {
  return `${invoicesBase(target)}/file/${encodeURIComponent(fileId)}${inline ? "?inline=1" : ""}`;
}

export async function getWikiInvoices(
  target: InvoicesTarget,
): Promise<import("@/lib/wiki-invoices").WikiInvoicesResponse> {
  return apiFetch(invoicesBase(target));
}

export async function getWikiInvoicesSettings(
  slug: string,
): Promise<import("@/lib/wiki-invoices").WikiInvoicesSettings> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/wiki/invoices/settings`);
}

export async function setUpWikiInvoices(
  slug: string,
  folderUrl: string,
): Promise<import("@/lib/wiki-invoices").WikiInvoicesSettings> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/wiki/invoices/settings`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ folderUrl }),
  });
}

export async function setWikiInvoiceViewer(
  slug: string,
  userId: string,
  seesInvoices: boolean,
): Promise<import("@/lib/wiki-invoices").WikiInvoicesSettings> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/wiki/invoices/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, seesInvoices }),
  });
}

export async function switchOffWikiInvoices(slug: string): Promise<{ enabled: false }> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/wiki/invoices/settings`, { method: "DELETE" });
}

export async function getClientMeetings(slug: string, q?: string, all?: boolean): Promise<ClientMeetingsResponse> {
  // `all` = the manual "grab a note" picker: every recent Meet call, unfiltered by name/domain.
  const qs = all ? "?all=1" : q && q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
  return apiFetch(`/api/clients/${slug}/meetings${qs}`);
}

export async function ingestClientMeeting(
  slug: string,
  body: {
    calendarEventId: string;
    meetingCode: string;
    title: string;
    start?: string;
    end?: string;
    attendees?: string[];
  },
): Promise<{ meeting: ScribeMeeting }> {
  return apiFetch(`/api/clients/${slug}/meetings/ingest`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function getClientMeeting(slug: string, id: string): Promise<{ meeting: ScribeMeeting; recording?: FiledRecordingSound | null }> {
  return apiFetch(`/api/clients/${slug}/meetings/${id}`);
}

export async function updateMeetingActionItem(
  slug: string,
  meetingId: string,
  body: { actionItemId: string; done: boolean },
): Promise<{ meeting: ScribeMeeting }> {
  return apiFetch(`/api/clients/${slug}/meetings/${meetingId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function addMeetingDecisionApi(
  slug: string,
  meetingId: string,
  decisionText: string,
): Promise<{ meeting: ScribeMeeting }> {
  return apiFetch(`/api/clients/${slug}/meetings/${meetingId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ decisionText }),
  });
}

export async function removeMeetingDecisionApi(
  slug: string,
  meetingId: string,
  removeDecisionIndex: number,
): Promise<{ meeting: ScribeMeeting }> {
  return apiFetch(`/api/clients/${slug}/meetings/${meetingId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ removeDecisionIndex }),
  });
}

/** Link (taskId set) or unlink (taskId null) the board Task created from an action item. */
export async function linkMeetingActionItemTask(
  slug: string,
  meetingId: string,
  body: { actionItemId: string; taskId: string | null },
): Promise<{ meeting: ScribeMeeting }> {
  return apiFetch(`/api/clients/${slug}/meetings/${meetingId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}


// ─── Backstage (internal ops) ──────────────────────────────────────────────

import type {
  AbsenceDTO,
  AbsenceKind,
  AvailabilitySettings,
  BackstageMember,
  CalendarConnectionMember,
  CalendarMonth,
  CalendarTimeline,
  CoverableClient,
  CoverAssignmentDTO,
  ExpenseDTO,
  SlackChannelOption,
  LeaveAllowanceDTO,
  LeaveRequestDTO,
  StaffingAlertsResponse,
  TeamCalendarEvent,
} from "@/types/backstage";

export type BackstageScope = "me" | "team" | "all";

export function listBackstageLeave(opts: {
  scope?: BackstageScope;
  status?: string;
  limit?: number;
}): Promise<LeaveRequestDTO[]> {
  const params = new URLSearchParams();
  if (opts.scope) params.set("scope", opts.scope);
  if (opts.status) params.set("status", opts.status);
  if (opts.limit) params.set("limit", String(opts.limit));
  const qs = params.toString();
  return apiFetch(`/api/backstage/leave${qs ? `?${qs}` : ""}`);
}

export function createBackstageLeave(data: {
  type: string;
  startDate: string;
  endDate: string;
  halfDayStart?: boolean;
  halfDayEnd?: boolean;
  reason?: string;
  countsToAllowance?: boolean;
  userId?: string;
}): Promise<LeaveRequestDTO> {
  return apiFetch("/api/backstage/leave", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function cancelBackstageLeave(id: string): Promise<LeaveRequestDTO> {
  return apiFetch(`/api/backstage/leave/${id}`, { method: "DELETE" });
}

export function updateBackstageLeave(
  id: string,
  data: {
    type?: string;
    startDate?: string;
    endDate?: string;
    halfDayStart?: boolean;
    halfDayEnd?: boolean;
    reason?: string;
    countsToAllowance?: boolean;
  },
): Promise<LeaveRequestDTO> {
  return apiFetch(`/api/backstage/leave/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function approveBackstageLeave(id: string, note?: string): Promise<LeaveRequestDTO> {
  return apiFetch(`/api/backstage/leave/${id}/approve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ note: note ?? undefined }),
  });
}

export function rejectBackstageLeave(id: string, note?: string): Promise<LeaveRequestDTO> {
  return apiFetch(`/api/backstage/leave/${id}/reject`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ note: note ?? undefined }),
  });
}

export function listBackstageExpenses(opts: {
  scope?: BackstageScope;
  status?: string;
  limit?: number;
}): Promise<ExpenseDTO[]> {
  const params = new URLSearchParams();
  if (opts.scope) params.set("scope", opts.scope);
  if (opts.status) params.set("status", opts.status);
  if (opts.limit) params.set("limit", String(opts.limit));
  const qs = params.toString();
  return apiFetch(`/api/backstage/expenses${qs ? `?${qs}` : ""}`);
}

export function createBackstageExpense(data: {
  amount: number;
  currency: string;
  category: string;
  vendor?: string;
  occurredOn: string;
  notes?: string;
  userId?: string;
}): Promise<ExpenseDTO> {
  return apiFetch("/api/backstage/expenses", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function uploadBackstageReceipt(
  expenseId: string,
  file: File,
): Promise<ExpenseDTO> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`/api/backstage/expenses/${expenseId}/receipt`, {
    method: "POST",
    body: form,
  });
  const data = await readJsonBody(res);
  if (!res.ok) {
    const msg = typeof data?.error === "string" ? data.error : `Upload failed: ${res.status}`;
    throw new Error(msg);
  }
  return data as ExpenseDTO;
}

export function reviewBackstageExpense(
  id: string,
  status: "APPROVED" | "REJECTED" | "REIMBURSED",
  note?: string,
): Promise<ExpenseDTO> {
  return apiFetch(`/api/backstage/expenses/${id}/review`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status, note: note ?? undefined }),
  });
}

export function getBackstageAllowance(userId?: string): Promise<LeaveAllowanceDTO> {
  const qs = userId ? `?userId=${encodeURIComponent(userId)}` : "";
  return apiFetch(`/api/backstage/allowance${qs}`);
}

/** Days per holiday year for one person; null puts them back on the workspace default. */
export function setBackstageAllowance(userId: string, annualLeaveDays: number | null): Promise<LeaveAllowanceDTO> {
  return apiFetch(`/api/backstage/members/${encodeURIComponent(userId)}/allowance`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ annualLeaveDays }),
  });
}

export function getBackstageAlerts(windowDays?: number): Promise<StaffingAlertsResponse> {
  const qs = windowDays ? `?window=${windowDays}` : "";
  return apiFetch(`/api/backstage/alerts${qs}`);
}

export function listBackstageTeam(): Promise<BackstageMember[]> {
  return apiFetch("/api/backstage/team");
}

export async function setBackstageMemberPermission(
  userId: string,
  canApprove: boolean,
): Promise<void> {
  const res = await fetch(`/api/backstage/members/${userId}/permission`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ canApprove }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? `Request failed: ${res.status}`);
  }
}

export function getBackstageCalendar(year: number, month: number): Promise<CalendarMonth> {
  return apiFetch(`/api/backstage/calendar?year=${year}&month=${month}`);
}

export function listBackstageCalendarConnections(): Promise<{
  selfConnected: boolean;
  members: CalendarConnectionMember[];
}> {
  return apiFetch("/api/backstage/calendar/connections");
}

export function getBackstageTeamCalendarEvents(
  year: number,
  month: number,
  userIds: string[],
): Promise<{ events: TeamCalendarEvent[] }> {
  const qs = new URLSearchParams({ year: String(year), month: String(month) });
  if (userIds.length) qs.set("userIds", userIds.join(","));
  return apiFetch(`/api/backstage/calendar/team-events?${qs.toString()}`);
}

export function getBackstageCalendarTimeline(
  year: number,
  month: number,
): Promise<CalendarTimeline> {
  return apiFetch(`/api/backstage/calendar/timeline?year=${year}&month=${month}`);
}

// ─── Absences ──────────────────────────────────────────────────────────────

export function listTodayAbsences(): Promise<AbsenceDTO[]> {
  return apiFetch("/api/backstage/absences");
}

export function listMonthAbsences(year: number, month: number): Promise<AbsenceDTO[]> {
  return apiFetch(`/api/backstage/absences?year=${year}&month=${month}`);
}

export function markAbsence(input: {
  userId: string;
  kind: AbsenceKind;
  note?: string;
  date?: string;
  endDate?: string;
  channelId?: string;
  channelName?: string;
  coverUserId?: string;
  coverClientId?: string;
}): Promise<AbsenceDTO> {
  return apiFetch("/api/backstage/absences", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function deleteAbsence(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/backstage/absences/${id}`, { method: "DELETE" });
}

export function endAbsenceCover(id: string): Promise<AbsenceDTO> {
  return apiFetch(`/api/backstage/absences/${id}/end-cover`, { method: "POST" });
}

export function listCoverableClients(userId: string): Promise<CoverableClient[]> {
  return apiFetch(`/api/backstage/absences/coverable?userId=${encodeURIComponent(userId)}`);
}

export function listClientActiveCovers(clientId: string): Promise<CoverAssignmentDTO[]> {
  return apiFetch(`/api/backstage/absences/covers?clientId=${encodeURIComponent(clientId)}`);
}

export function listSlackChannels(): Promise<{ channels: SlackChannelOption[] }> {
  return apiFetch("/api/integrations/slack/channels");
}

export function getAvailabilitySettings(): Promise<AvailabilitySettings> {
  return apiFetch("/api/backstage/availability-settings");
}

export function setAvailabilityDigestChannel(
  channelId: string | null,
  channelName: string | null,
): Promise<AvailabilitySettings> {
  return apiFetch("/api/backstage/availability-settings", {
    method: "PATCH",
    body: JSON.stringify({ channelId, channelName }),
  });
}

// ─── Tasks (Portal task tracker + standups) ────────────────────────────────
import type {
  TaskDTO,
  TaskDetailDTO,
  TaskCommentDTO,
  TaskAttachmentDTO,
  TaskStatus,
  TaskPriority,
  TaskLabel,
  ClientTaskSummary,
  TaskCounts,
  TaskAttentionDTO,
  MyDayDTO,
  DailyUpdateDTO,
  RollupRosterDTO,
  ClientAssignmentDTO,
  FeatureBlockDTO,
  ReleaseDTO,
  TimelineShareDTO,
  MilestoneDTO,
  SlackPushPrefs,
  ProjectUpdateInput,
  ProjectUpdateResult,
  BroadcastInput,
  BroadcastResult,
  SlackUpdateLogDTO,
} from "@/types/tasks";

export function listTasks(opts: {
  clientId?: string;
  status?: TaskStatus;
  assigneeId?: string;
  sourceMeetingId?: string;
  archived?: boolean;
  limit?: number;
  doneWithinDays?: number | "all";
  descriptions?: boolean;
} = {}): Promise<TaskDTO[]> {
  const q = new URLSearchParams();
  if (opts.clientId) q.set("clientId", opts.clientId);
  if (opts.status) q.set("status", opts.status);
  if (opts.assigneeId) q.set("assigneeId", opts.assigneeId);
  if (opts.sourceMeetingId) q.set("sourceMeetingId", opts.sourceMeetingId);
  if (opts.archived) q.set("archived", "true");
  if (opts.limit) q.set("limit", String(opts.limit));
  if (opts.doneWithinDays !== undefined) q.set("doneWithinDays", String(opts.doneWithinDays));
  if (opts.descriptions) q.set("descriptions", "true");
  const qs = q.toString();
  return apiFetch(`/api/tasks${qs ? `?${qs}` : ""}`);
}

/** A product card's linked dev tasks (archived included) and the tasks that could be linked. */
export function getCardLinks(id: string): Promise<{ linked: TaskDTO[]; candidates: TaskDTO[] }> {
  return apiFetch(`/api/tasks/${encodeURIComponent(id)}/linked`);
}

export function getTask(id: string): Promise<TaskDetailDTO> {
  return apiFetch(`/api/tasks/${id}`);
}

export function getTaskCounts(): Promise<TaskCounts> {
  return apiFetch("/api/tasks/counts");
}

/** Product card fields on a task (src/lib/tasks/product-cards.ts). */
export interface TaskCardFieldsInput {
  itemType?: string | null;
  tier?: string | null;
  area?: string | null;
  estimateHours?: number | null;
  externalRef?: string | null;
  productCardId?: string | null;
}

export function createTask(input: TaskCardFieldsInput & {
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
}): Promise<TaskDTO> {
  return apiFetch("/api/tasks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function updateTask(
  id: string,
  input: TaskCardFieldsInput & {
    title?: string;
    description?: string | null;
    acceptanceCriteria?: string | null;
    status?: TaskStatus;
    priority?: TaskPriority;
    label?: TaskLabel | null;
    assigneeIds?: string[];
    featureBlockId?: string | null;
    releaseId?: string | null;
    projectId?: string | null;
    dueDate?: string | null;
    metadata?: Record<string, unknown> | null;
    archived?: boolean;
    blockedReason?: string | null;
    /** Flag for follow-up: `{ note? }` flags it, null clears it. */
    flag?: { note?: string | null } | null;
  },
): Promise<TaskDTO> {
  return apiFetch(`/api/tasks/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function uploadTaskAttachment(taskId: string, file: File): Promise<TaskAttachmentDTO> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`/api/tasks/${taskId}/attachments`, {
    method: "POST",
    body: form,
  });
  const data = await readJsonBody(res);
  if (!res.ok) {
    const msg = typeof data?.error === "string" ? data.error : `Upload failed: ${res.status}`;
    throw new Error(msg);
  }
  return data as TaskAttachmentDTO;
}

export function deleteTaskAttachment(taskId: string, attachmentId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/tasks/${taskId}/attachments/${attachmentId}`, { method: "DELETE" });
}

export function moveTask(
  id: string,
  input: { status: TaskStatus; orderKey: number; boardColumnId?: string | null; beforeId?: string | null },
): Promise<TaskDTO> {
  return apiFetch(`/api/tasks/${id}/move`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function deleteTask(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/tasks/${id}`, { method: "DELETE" });
}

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
  productCardId?: string | null;
}

export function batchUpdateTasks(ids: string[], patch: TaskBatchPatch): Promise<{ updated: number }> {
  return apiFetch("/api/tasks/batch", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids, patch }),
  });
}

export function batchDeleteTasks(ids: string[]): Promise<{ deleted: number }> {
  return apiFetch("/api/tasks/batch", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });
}

export interface BatchCreateTaskRow {
  title: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  metadata?: Record<string, unknown> | null;
}

export function batchCreateTasks(
  clientId: string,
  tasks: BatchCreateTaskRow[],
): Promise<{ created: number; skipped: number; tasks: TaskDTO[] }> {
  return apiFetch("/api/tasks/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientId, tasks }),
  });
}

export type TaskImportRow = {
  /** A Foundry task id; with `updateExisting` the row updates that task. */
  id?: string;
  title: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  assigneeIds?: string[];
  featureBlockId?: string | null;
  releaseId?: string | null;
  dueDate?: string | null;
};

export function importTasks(
  slug: string,
  tasks: TaskImportRow[],
  opts: { updateExisting?: boolean } = {},
): Promise<{ created: number; updated: number; skipped: number; notFound: number }> {
  return apiFetch(`/api/clients/${slug}/tasks/import`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tasks, updateExisting: opts.updateExisting }),
  });
}

export function listTaskComments(id: string): Promise<TaskCommentDTO[]> {
  return apiFetch(`/api/tasks/${id}/comments`);
}

export function addTaskComment(id: string, body: string, toClientTool = false): Promise<TaskCommentDTO> {
  return apiFetch(`/api/tasks/${id}/comments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ body, ...(toClientTool ? { toClientTool } : {}) }),
  });
}

/** Try again with a note that didn't reach the client's tool (§483). */
export function resendTaskComment(id: string, commentId: string): Promise<TaskCommentDTO | null> {
  return apiFetch(`/api/tasks/${id}/comments/${commentId}/send`, { method: "POST" });
}

export function getClientTaskSummary(clientId: string): Promise<ClientTaskSummary> {
  return apiFetch(`/api/tasks/summary?clientId=${encodeURIComponent(clientId)}`);
}

export function getTaskAttention(opts: { mine?: boolean } = {}): Promise<TaskAttentionDTO> {
  return apiFetch(`/api/tasks/attention${opts.mine ? "?mine=1" : ""}`);
}

/**
 * Push a single task as a Block Kit card to its client's linked Slack channel.
 * Used by the per-task "Push" test buttons on HQ — does NOT count as the
 * daily standup (its SlackMessageRef carries kind "TEST_PUSH").
 */
export function pushTaskToSlack(
  taskId: string,
): Promise<{ posted: boolean; channelId: string; messageTs: string }> {
  return apiFetch(`/api/tasks/${encodeURIComponent(taskId)}/push-to-slack`, {
    method: "POST",
  });
}

export function getMyDay(date?: string): Promise<MyDayDTO> {
  return apiFetch(`/api/tasks/standup${date ? `?date=${encodeURIComponent(date)}` : ""}`);
}

export function pushDailyUpdate(input: {
  phase: "AM" | "PM";
  weekPlan?: string;
  note?: string;
  /** Restrict the post to these client ids (used by the multi-client picker).
   *  Omit to post to every involved client. */
  clientIds?: string[];
}): Promise<DailyUpdateDTO> {
  return apiFetch("/api/tasks/standup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/** Retract a sent standup — deletes today's posted Slack messages for the phase
 *  and resets the pushed state. */
export function deleteStandupUpdate(phase: "AM" | "PM"): Promise<DailyUpdateDTO> {
  return apiFetch(`/api/tasks/standup?phase=${phase}`, { method: "DELETE" });
}

export function getRollupRoster(): Promise<RollupRosterDTO> {
  return apiFetch("/api/tasks/rollup");
}

export function publishRollup(
  override = false,
): Promise<{ ok: boolean; posted: boolean; channel: string | null; clientCount: number; taskCount: number }> {
  return apiFetch(`/api/tasks/rollup${override ? "?override=true" : ""}`, { method: "POST" });
}

export type DailyUpdatePhase = "AM" | "PM";

/** Compile every dev's daily update (done-today for PM, in-progress for AM),
 *  grouped by project then developer, and post it to the dedicated #updates
 *  channel. `configured` is false when no "Daily PM updates" channel route is
 *  set in Settings → Integrations. */
export function pushPmUpdates(phase: DailyUpdatePhase = "PM"): Promise<{
  ok: boolean;
  posted: boolean;
  phase: DailyUpdatePhase;
  channel: string | null;
  configured: boolean;
  devCount: number;
  taskCount: number;
}> {
  return apiFetch(`/api/tasks/pm-updates?phase=${phase}`, { method: "POST" });
}

export interface PmUpdatePreviewDev {
  /** Developer display name (rendered as `@name`). */
  name: string;
  tasks: ReportTask[];
  note?: string | null;
}

export interface PmUpdatePreviewProject {
  clientName: string;
  clientSlug: string;
  devs: PmUpdatePreviewDev[];
}

export interface PmUpdatesPreview {
  ok: boolean;
  phase: DailyUpdatePhase;
  channel: string | null;
  configured: boolean;
  devCount: number;
  taskCount: number;
  dateLabel: string;
  projects: PmUpdatePreviewProject[];
  otherDevs: Array<{ name: string; note: string | null }>;
}

/** Preview the daily updates without posting — feeds the review modal so the
 *  admin can confirm before it goes to #updates. */
export function previewPmUpdates(phase: DailyUpdatePhase = "PM"): Promise<PmUpdatesPreview> {
  return apiFetch(`/api/tasks/pm-updates?phase=${phase}`);
}

// ─── Ad-hoc Slack pushes (Tasks-page composer + DevOps broadcast) ────────────

export function getSlackPushPrefs(): Promise<SlackPushPrefs> {
  return apiFetch("/api/tasks/push-prefs");
}

export function saveSlackPushPrefs(prefs: SlackPushPrefs): Promise<SlackPushPrefs> {
  return apiFetch("/api/tasks/push-prefs", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(prefs),
  });
}

export function pushProjectUpdate(input: ProjectUpdateInput): Promise<ProjectUpdateResult> {
  return apiFetch("/api/tasks/project-update", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function broadcastUpdate(input: BroadcastInput): Promise<BroadcastResult> {
  return apiFetch("/api/tasks/broadcast", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function listRecentSlackUpdates(): Promise<SlackUpdateLogDTO[]> {
  return apiFetch("/api/tasks/broadcast");
}

export function listMemberClients(memberId: string): Promise<ClientAssignmentDTO[]> {
  return apiFetch(`/api/team/members/${memberId}/clients`);
}

export function setMemberClients(
  memberId: string,
  clientIds: string[],
): Promise<ClientAssignmentDTO[]> {
  return apiFetch(`/api/team/members/${memberId}/clients`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientIds }),
  });
}

// ─── Roles & Permissions matrix ─────────────────────────────────────────────
export function getRolePermissions(): Promise<{ matrix: RoleMatrix }> {
  return apiFetch("/api/roles/permissions");
}

export function updateRolePermissions(matrix: RoleMatrix): Promise<{ matrix: RoleMatrix }> {
  return apiFetch("/api/roles/permissions", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(matrix),
  });
}

// ─── A business's own roles (§379) ──────────────────────────────────────────
export type WorkspaceRoleRow = WorkspaceRole & { members?: number };

/** `dashboards` comes back for Admins only (§381): role key → HQ layout. */
export function getWorkspaceRoles(): Promise<{ roles: WorkspaceRoleRow[]; dashboards?: Record<string, HqLayout> }> {
  return apiFetch("/api/roles");
}

/** Set a role's HQ dashboard, or `null` for Foundry's default (§381). Super Admin. */
export function updateRoleDashboard(key: string, layout: HqLayout | null): Promise<{ layout: HqLayout | null }> {
  return apiFetch(`/api/roles/${encodeURIComponent(key)}/dashboard`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ layout }),
  });
}

/** The caller's own HQ dashboard (§382); null puts them back on their role's. */
export function updateMyDashboard(layout: HqPersonalLayout | null): Promise<{ layout: HqPersonalLayout | null }> {
  return apiFetch("/api/account/dashboard", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ layout }),
  });
}

export function createWorkspaceRole(input: {
  label: string;
  description?: string;
  level: RoleLevel;
  permissions: string[];
}): Promise<{ role: CustomRoleDef }> {
  return apiFetch("/api/roles", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function updateWorkspaceRole(
  key: string,
  input: { label?: string; description?: string; permissions?: string[]; archived?: boolean },
): Promise<unknown> {
  return apiFetch(`/api/roles/${encodeURIComponent(key)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

// ─── Settings → Features: the business's products, on or off (§379) ─────────
export interface WorkspaceFeatureRow {
  id: string;
  label: string;
  description: string;
  on: boolean;
}

export function getWorkspaceFeatures(): Promise<{ features: WorkspaceFeatureRow[] }> {
  return apiFetch("/api/settings/features");
}

export function updateWorkspaceFeatures(disabled: string[]): Promise<{ features: WorkspaceFeatureRow[] }> {
  return apiFetch("/api/settings/features", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ disabled }),
  });
}

/** Who HR looks after (§380): false = employees and directors, true = everyone. Super Admin. */
/** Who HR looks after (§380), and who counts as an employee today (§387). */
export function getHrCoverage(): Promise<{ everyone: boolean; employees?: Array<{ id: string; name: string }> }> {
  return apiFetch("/api/settings/hr-coverage");
}

export function updateHrCoverage(everyone: boolean): Promise<{ everyone: boolean }> {
  return apiFetch("/api/settings/hr-coverage", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ everyone }),
  });
}

// ─── Feature blocks ("lists") + timeline share ─────────────────────────────

export function getBoardColumns(clientId: string): Promise<BoardColumnDef[]> {
  return apiFetch(`/api/board-columns?clientId=${encodeURIComponent(clientId)}`);
}

export function saveBoardColumns(clientId: string, columns: BoardColumnDef[]): Promise<BoardColumnDef[]> {
  return apiFetch(`/api/board-columns?clientId=${encodeURIComponent(clientId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ columns }),
  });
}

export function listFeatureBlocks(clientId: string): Promise<FeatureBlockDTO[]> {
  return apiFetch(`/api/feature-blocks?clientId=${encodeURIComponent(clientId)}`);
}

export function createFeatureBlock(input: {
  clientId: string;
  name: string;
  description?: string;
  startDate?: string | null;
  endDate?: string | null;
  color?: string;
}): Promise<FeatureBlockDTO> {
  return apiFetch("/api/feature-blocks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function updateFeatureBlock(
  id: string,
  input: {
    name?: string;
    description?: string | null;
    startDate?: string | null;
    endDate?: string | null;
    color?: string | null;
    orderKey?: number;
  },
): Promise<FeatureBlockDTO> {
  return apiFetch(`/api/feature-blocks/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function deleteFeatureBlock(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/feature-blocks/${id}`, { method: "DELETE" });
}

// ─── Releases (ClientRelease) ─────────────────────────────────────────────────

export function listReleases(clientId: string): Promise<ReleaseDTO[]> {
  return apiFetch(`/api/releases?clientId=${encodeURIComponent(clientId)}`);
}

export type ReleaseInput = {
  version?: string;
  name?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  docUrl?: string | null;
  orderKey?: number;
  projectId?: string | null;
  /** Edit only: the changelog version this release ships as ("2.0.4"), §162. */
  changelogVersion?: string | null;
};

/** Whether a client's releases are shown by their changelog version (§162). */
export function getReleaseNumbering(clientId: string): Promise<{ useChangelog: boolean }> {
  return apiFetch(`/api/releases/numbering?clientId=${encodeURIComponent(clientId)}`);
}

export function setReleaseNumbering(clientId: string, useChangelog: boolean): Promise<{ useChangelog: boolean }> {
  return apiFetch("/api/releases/numbering", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientId, useChangelog }),
  });
}

export function createRelease(input: ReleaseInput & { clientId: string; version: string }): Promise<ReleaseDTO> {
  return apiFetch("/api/releases", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function updateRelease(id: string, input: ReleaseInput): Promise<ReleaseDTO> {
  return apiFetch(`/api/releases/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function deleteRelease(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/releases/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function getTimelineShare(slug: string): Promise<TimelineShareDTO> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/timeline-share`);
}

export function setTimelineShare(slug: string, enabled: boolean): Promise<TimelineShareDTO> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/timeline-share`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

// ─── Milestones ────────────────────────────────────────────────────────────

export function listMilestones(clientId: string): Promise<MilestoneDTO[]> {
  return apiFetch(`/api/milestones?clientId=${encodeURIComponent(clientId)}`);
}

export function createMilestone(input: {
  clientId: string;
  name: string;
  date: string;
  description?: string;
  color?: string;
}): Promise<MilestoneDTO> {
  return apiFetch("/api/milestones", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function updateMilestone(
  id: string,
  input: { name?: string; date?: string; description?: string | null; color?: string | null },
): Promise<MilestoneDTO> {
  return apiFetch(`/api/milestones/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function deleteMilestone(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/milestones/${id}`, { method: "DELETE" });
}

// ── Per-client design system (brand tokens) ──────────────────────────────────

export interface DesignSystemClient {
  slug: string;
  name: string;
  logoUrl: string | null;
  primary: string | null;
  /** A Drive folder is linked, so Studio can offer Save to Drive (§408). */
  driveLinked?: boolean;
}

/** Only clients that HAVE a design system — for the Studio brand picker. */
export async function listDesignSystemClients(): Promise<{ clients: DesignSystemClient[] }> {
  return apiFetch<{ clients: DesignSystemClient[] }>(`/api/design-systems`);
}

export async function getClientDesignSystem(slug: string): Promise<DesignSystemDTO> {
  return apiFetch<DesignSystemDTO>(`/api/clients/${slug}/design-system`);
}

export async function saveClientDesignSystem(
  slug: string,
  input: { tokens: DesignTokens; status?: DesignSystemStatus },
): Promise<DesignSystemDTO> {
  return apiFetch<DesignSystemDTO>(`/api/clients/${slug}/design-system`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function setClientDesignSystemShare(
  slug: string,
  enabled: boolean,
): Promise<DesignSystemShareInfo> {
  return apiFetch<DesignSystemShareInfo>(`/api/clients/${slug}/design-system/share`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

export async function setClientDesignSystemEnabled(
  slug: string,
  enabled: boolean,
): Promise<DesignSystemDTO> {
  return apiFetch<DesignSystemDTO>(`/api/clients/${slug}/design-system/enabled`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

export async function setClientDesignSystemFoundryBranding(
  slug: string,
  enabled: boolean,
): Promise<DesignSystemDTO> {
  return apiFetch<DesignSystemDTO>(`/api/clients/${slug}/design-system/foundry-branding`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

export async function setClientDesignSystemGuidelinesEnabled(
  slug: string,
  enabled: boolean,
): Promise<DesignSystemDTO> {
  return apiFetch<DesignSystemDTO>(`/api/clients/${slug}/design-system/guidelines-enabled`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

// ─── Client Wiki ──────────────────────────────────────────────────────────────

import type { WikiBoardSection } from "@/types/wiki-board";
import type { WikiDTO, WikiPageRecord, ChangelogEntryRecord, CourseRequestRecord, WikiIntakeItemRecord, WikiIntakeCommentRecord, WikiBlockerRecord, WikiUserSummary } from "@/server/wiki";
export type { WikiDTO, WikiPageRecord, ChangelogEntryRecord, CourseRequestRecord, WikiIntakeItemRecord, WikiIntakeCommentRecord, WikiBlockerRecord, WikiUserSummary };
import type { IntakeCategory } from "@/lib/wiki-intake-categories";
export type { IntakeCategory };
import type { MentionPerson } from "@/lib/wiki-mentions";
export type { MentionPerson };
export interface WikiMentionables {
  people: MentionPerson[];
  /** Whether a mention will reach the client's shared Slack channel. */
  slack: { connected: boolean; channelName: string | null };
}
import type {
  WikiCodeHandoverSection,
  WikiCodeModuleRecord,
  WikiCodeVersionRecord,
  WikiCodeVariantRecord,
  WikiCodeEventRecord,
  WikiCodeFileRecord,
  CodeFileInput,
} from "@/server/wiki-code";
export type { WikiCodeHandoverSection, WikiCodeModuleRecord, WikiCodeVersionRecord, WikiCodeVariantRecord, WikiCodeEventRecord, WikiCodeFileRecord, CodeFileInput };

// ─── Wiki code handover ─────────────────────────────────────────────────────
export async function setWikiCodeEnabledApi(slug: string, enabled: boolean): Promise<{ enabled: boolean }> {
  return apiFetch(`/api/clients/${slug}/wiki/code`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

export async function createWikiCodeModuleApi(
  slug: string,
  input: { name: string; description?: string | null },
): Promise<WikiCodeModuleRecord> {
  return apiFetch(`/api/clients/${slug}/wiki/code`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateWikiCodeModuleApi(
  slug: string,
  moduleId: string,
  input: { name?: string; description?: string | null },
): Promise<WikiCodeModuleRecord> {
  return apiFetch(`/api/clients/${slug}/wiki/code/${moduleId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function deleteWikiCodeModuleApi(slug: string, moduleId: string): Promise<{ deleted: boolean }> {
  return apiFetch(`/api/clients/${slug}/wiki/code/${moduleId}`, { method: "DELETE" });
}

export async function createWikiCodeVersionApi(
  slug: string,
  moduleId: string,
  input: { label: string; notes?: string | null; files: CodeFileInput[]; makeCurrent?: boolean; variantId?: string | null },
): Promise<WikiCodeVersionRecord> {
  return apiFetch(`/api/clients/${slug}/wiki/code/${moduleId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateWikiCodeVersionApi(
  slug: string,
  versionId: string,
  input: { label?: string; notes?: string | null; files?: CodeFileInput[]; makeCurrent?: boolean; makeMaster?: boolean },
): Promise<WikiCodeVersionRecord> {
  return apiFetch(`/api/clients/${slug}/wiki/code/versions/${versionId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function deleteWikiCodeVersionApi(slug: string, versionId: string): Promise<{ deleted: boolean }> {
  return apiFetch(`/api/clients/${slug}/wiki/code/versions/${versionId}`, { method: "DELETE" });
}

/** Lock (Gitwork only) or unlock (needs `confirm: "Unlock Code"`) a module. */
export async function setWikiCodeLockApi(slug: string, moduleId: string, input: { locked: boolean; confirm?: string }): Promise<WikiCodeModuleRecord> {
  return apiFetch(`/api/clients/${slug}/wiki/code/${moduleId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function createWikiCodeVariantApi(
  slug: string,
  moduleId: string,
  input: { name: string; notes?: string | null; baseVersionId: string },
): Promise<WikiCodeVariantRecord> {
  return apiFetch(`/api/clients/${slug}/wiki/code/${moduleId}/variants`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function deleteWikiCodeVariantApi(slug: string, moduleId: string, variantId: string): Promise<{ deleted: boolean }> {
  return apiFetch(`/api/clients/${slug}/wiki/code/${moduleId}/variants/${variantId}`, { method: "DELETE" });
}

export async function listWikiCodeEventsApi(slug: string): Promise<{ events: WikiCodeEventRecord[] }> {
  return apiFetch(`/api/clients/${slug}/wiki/code/events`);
}

export async function restoreWikiCodeVersionApi(slug: string, versionId: string, eventId: string): Promise<WikiCodeVersionRecord> {
  return apiFetch(`/api/clients/${slug}/wiki/code/versions/${versionId}/restore`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ eventId }),
  });
}


export interface WikiIntakeItemPayload {
  type?: "BUG" | "FEEDBACK" | "TASK" | "DESIGN";
  title: string;
  description?: string | null;
  priority?: "LOW" | "MEDIUM" | "HIGH";
  requestedBy?: string | null;
  externalRef?: string | null;
  /** The dev-facing label (same taxonomy as Task.label). */
  label?: "BACKEND" | "FRONTEND" | "UI_UX" | "RESEARCH" | "DESIGN" | "SUPPORT" | null;
  /** One of the client's own category ids — the server derives `type` from it. */
  categoryId?: string | null;
  /** Free-text device (e.g. "iPhone 14 Pro") — optional context for bug reports. */
  device?: string | null;
  /** Free-text OS/version (e.g. "iOS 17.4") — optional context for bug reports. */
  osVersion?: string | null;
}

/** Staff-only: replace this client's Requests categories (empty → defaults). */
export async function setWikiIntakeCategoriesApi(
  slug: string,
  categories: { id?: string; label: string; mapsTo: "BUG" | "FEEDBACK" | "TASK" | "DESIGN" }[],
): Promise<{ categories: IntakeCategory[] }> {
  return apiFetch<{ categories: IntakeCategory[] }>(
    `/api/clients/${slug}/wiki/intake-categories`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ categories }),
    },
  );
}

/** One row of a pasted/uploaded sheet, already mapped and coerced in the browser. */
export interface WikiIntakeImportRow {
  title: string;
  description?: string | null;
  priority?: "LOW" | "MEDIUM" | "HIGH";
  type?: "BUG" | "FEEDBACK" | "TASK" | "DESIGN";
  categoryId?: string | null;
  requestedBy?: string | null;
  externalRef?: string | null;
  externalUrl?: string | null;
  device?: string | null;
  osVersion?: string | null;
}

export interface WikiIntakeImportResult {
  created: number;
  /** Deduped against an existing externalRef or an open request with the same title. */
  skipped: number;
  count: number;
}

export async function importWikiIntakeItemsApi(
  slug: string,
  items: WikiIntakeImportRow[],
  opts: { dryRun?: boolean } = {},
): Promise<WikiIntakeImportResult> {
  return apiFetch<WikiIntakeImportResult>(`/api/clients/${slug}/wiki/intake-items/import`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items, dryRun: opts.dryRun }),
  });
}

export type { WikiInsightBoardRecord, WikiInsightsSection } from "@/server/wiki-insights";
import type { WikiInsightBoardRecord as WikiInsightBoardRecordT } from "@/server/wiki-insights";

/** One board plus its whole content — writes replace, they do not patch. */
export interface WikiInsightBoardInput {
  type: "BAR" | "PIE" | "VENN" | "NODE";
  title: string;
  caption?: string | null;
  valueUnit?: string | null;
  setALabel?: string | null;
  setBLabel?: string | null;
  setCLabel?: string | null;
  coreLabel?: string | null;
  points?: { label: string; value: number; color?: string | null; note?: string | null }[];
  items?: { label: string; region: string; note?: string | null }[];
  branches?: {
    label: string;
    color?: string | null;
    note?: string | null;
    link?: string | null;
    leaves?: { label: string; note?: string | null; link?: string | null }[];
  }[];
}

export type { SummaryCard } from "@/lib/client-summary";
import type { ClientSummaryBoard } from "@/server/client-summary";
export type { ClientSummaryBoard };

export async function getClientSummaryBoard(): Promise<ClientSummaryBoard> {
  return apiFetch<ClientSummaryBoard>("/api/clients/summary");
}

export async function updateClientSummary(
  clientId: string,
  patch: { note?: string | null; detail?: string | null; hidden?: boolean },
): Promise<void> {
  await apiFetch(`/api/clients/summary/${clientId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

export async function setWikiRoundupEnabledApi(slug: string, enabled: boolean): Promise<void> {
  await apiFetch(`/api/clients/${slug}/wiki/roundup`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

export async function setWikiDeliveryEnabledApi(slug: string, enabled: boolean): Promise<void> {
  await apiFetch(`/api/clients/${slug}/wiki/delivery`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

export async function setWikiTeamEnabledApi(slug: string, enabled: boolean): Promise<void> {
  await apiFetch(`/api/clients/${slug}/wiki/team`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

/** The Team chart's lines (§356): child key → parent key, "" = top. Replaces the whole chart. */
export async function setWikiTeamChartApi(slug: string, chart: Record<string, string>): Promise<void> {
  await apiFetch(`/api/clients/${slug}/wiki/team`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chart }),
  });
}

export async function setWikiSupportEnabledApi(slug: string, enabled: boolean): Promise<void> {
  await apiFetch(`/api/clients/${slug}/wiki/support`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

/* ------------------------------------------------------------- wiki: metrics, meetings, platforms */

export interface WikiMetricsPatch {
  enabled?: boolean;
  hiddenKeys?: string[];
  featuredKeys?: string[];
  apiEndpoint?: { serverUrl: string; path: string } | null;
  /** A string sets the token, "" clears it. */
  apiToken?: string;
}

export interface MetricEndpointOptionDTO {
  serverUrl: string;
  serverLabel: string;
  path: string;
  summary: string;
  auth: boolean;
}

export interface MetricsRefreshResultDTO {
  source: "care" | "api" | null;
  fetched: string[];
  failed: { period: string; error: string }[];
}

export async function updateWikiMetricsApi(slug: string, patch: WikiMetricsPatch): Promise<void> {
  await apiFetch(`/api/clients/${slug}/wiki/metrics`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

export async function getWikiMetricEndpointsApi(
  slug: string,
): Promise<{ endpoints: MetricEndpointOptionDTO[] }> {
  return apiFetch(`/api/clients/${slug}/wiki/metrics`);
}

export async function refreshWikiMetricsApi(slug: string): Promise<MetricsRefreshResultDTO> {
  return apiFetch(`/api/clients/${slug}/wiki/metrics`, { method: "POST" });
}

export interface ShareableMeetingDTO {
  id: string;
  title: string;
  startedAt: string | null;
  shared: boolean;
}

export async function getWikiShareableMeetingsApi(
  slug: string,
): Promise<{ enabled?: boolean; meetings: ShareableMeetingDTO[] }> {
  return apiFetch(`/api/clients/${slug}/wiki/meetings`);
}

export async function setWikiMeetingsEnabledApi(slug: string, enabled: boolean): Promise<void> {
  await apiFetch(`/api/clients/${slug}/wiki/meetings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

export async function setWikiMeetingSharedApi(
  slug: string,
  meetingId: string,
  shared: boolean,
): Promise<void> {
  await apiFetch(`/api/clients/${slug}/wiki/meetings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ meetingId, shared }),
  });
}

export async function setWikiPlatformsEnabledApi(slug: string, enabled: boolean): Promise<void> {
  await apiFetch(`/api/clients/${slug}/wiki/platforms`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

/* ------------------------------------------------------------- wiki: running costs */

export type { CostItem, CostModel, CostItemKind } from "@/types/wiki-costs";
import type { CostModel as CostModelT } from "@/types/wiki-costs";

/** One cost line plus its whole tier ladder — writes REPLACE, they do not patch. */
export interface WikiCostItemInput {
  name: string;
  vendor?: string | null;
  kind: "FLAT" | "PER_USER" | "METERED" | "STEPPED";
  amountMonthly?: number | null;
  amountAnnual?: number | null;
  unitLabel?: string | null;
  includedUnits?: number | null;
  unitPrice?: number | null;
  unitsPerUser?: number | null;
  notes?: string | null;
  /** False = priced as an option, kept out of the total. Absent means committed. */
  included?: boolean;
  tiers?: { upToUsers: number | null; amountMonthly: number; label?: string | null }[];
}

export interface WikiCostSettingsInput {
  currency?: string;
  headlineUsers?: number;
  notes?: string | null;
}

export async function setWikiCostsEnabledApi(slug: string, enabled: boolean): Promise<CostModelT> {
  return apiFetch(`/api/clients/${slug}/wiki/costs`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

export async function updateWikiCostSettingsApi(
  slug: string,
  input: WikiCostSettingsInput,
): Promise<CostModelT> {
  return apiFetch(`/api/clients/${slug}/wiki/costs`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function createWikiCostItemApi(
  slug: string,
  input: WikiCostItemInput,
): Promise<CostModelT> {
  return apiFetch(`/api/clients/${slug}/wiki/costs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateWikiCostItemApi(
  slug: string,
  itemId: string,
  input: WikiCostItemInput,
): Promise<CostModelT> {
  return apiFetch(`/api/clients/${slug}/wiki/costs/${itemId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function deleteWikiCostItemApi(slug: string, itemId: string): Promise<CostModelT> {
  return apiFetch(`/api/clients/${slug}/wiki/costs/${itemId}`, { method: "DELETE" });
}

/* ------------------------------------------------------------- wiki: estimates */

export type { Estimate, EstimatePhase, WikiEstimatesSection } from "@/types/wiki-estimates";
import type { WikiEstimatesSection as WikiEstimatesSectionT } from "@/types/wiki-estimates";
import type { EstimateInput } from "@/server/validators";
export type { EstimateInput };

export async function setWikiEstimatesEnabledApi(
  slug: string,
  enabled: boolean,
): Promise<WikiEstimatesSectionT> {
  return apiFetch(`/api/clients/${slug}/wiki/estimates`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

export async function createWikiEstimateApi(
  slug: string,
  input: EstimateInput,
): Promise<WikiEstimatesSectionT> {
  return apiFetch(`/api/clients/${slug}/wiki/estimates`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateWikiEstimateApi(
  slug: string,
  estimateId: string,
  input: EstimateInput,
): Promise<WikiEstimatesSectionT> {
  return apiFetch(`/api/clients/${slug}/wiki/estimates/${estimateId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function deleteWikiEstimateApi(
  slug: string,
  estimateId: string,
): Promise<WikiEstimatesSectionT> {
  return apiFetch(`/api/clients/${slug}/wiki/estimates/${estimateId}`, { method: "DELETE" });
}

/* ----------------------------------------------------------- wiki: comparisons */

export type {
  ComparisonCell,
  ComparisonColumn,
  ComparisonRow,
  WikiComparison,
  WikiComparisonsSection,
} from "@/types/wiki-comparisons";
import type {
  WikiComparison as WikiComparisonT,
  WikiComparisonsSection as WikiComparisonsSectionT,
} from "@/types/wiki-comparisons";
import type { ComparisonInput } from "@/server/validators";
export type { ComparisonInput };

export async function setWikiComparisonsEnabledApi(
  slug: string,
  enabled: boolean,
): Promise<WikiComparisonsSectionT> {
  return apiFetch(`/api/clients/${slug}/wiki/comparisons`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

export async function createWikiComparisonApi(
  slug: string,
  input: ComparisonInput,
): Promise<{ comparison: WikiComparisonT; section: WikiComparisonsSectionT }> {
  return apiFetch(`/api/clients/${slug}/wiki/comparisons`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateWikiComparisonApi(
  slug: string,
  comparisonId: string,
  input: ComparisonInput,
): Promise<WikiComparisonT> {
  return apiFetch(`/api/clients/${slug}/wiki/comparisons/${comparisonId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function deleteWikiComparisonApi(slug: string, comparisonId: string): Promise<void> {
  await apiFetch(`/api/clients/${slug}/wiki/comparisons/${comparisonId}`, { method: "DELETE" });
}

export async function reorderWikiComparisonsApi(
  slug: string,
  order: string[],
): Promise<WikiComparisonsSectionT> {
  return apiFetch(`/api/clients/${slug}/wiki/comparisons`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ order }),
  });
}

export async function setWikiInsightsEnabledApi(slug: string, enabled: boolean): Promise<void> {
  await apiFetch(`/api/clients/${slug}/wiki/insights`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

export async function createWikiInsightBoardApi(
  slug: string,
  input: WikiInsightBoardInput,
): Promise<WikiInsightBoardRecordT> {
  return apiFetch(`/api/clients/${slug}/wiki/insights`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateWikiInsightBoardApi(
  slug: string,
  boardId: string,
  input: WikiInsightBoardInput,
): Promise<WikiInsightBoardRecordT> {
  return apiFetch(`/api/clients/${slug}/wiki/insights/${boardId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function deleteWikiInsightBoardApi(slug: string, boardId: string): Promise<void> {
  await apiFetch(`/api/clients/${slug}/wiki/insights/${boardId}`, { method: "DELETE" });
}

export async function createWikiIntakeItem(
  slug: string,
  input: WikiIntakeItemPayload,
): Promise<WikiIntakeItemRecord> {
  return apiFetch<WikiIntakeItemRecord>(`/api/clients/${slug}/wiki/intake-items`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/** A client editing a request they raised — auth is their wiki share token. */
export async function updatePublicWikiIntakeItem(
  token: string,
  id: string,
  patch: {
    title?: string;
    description?: string | null;
    priority?: "LOW" | "MEDIUM" | "HIGH";
    categoryId?: string | null;
    /** The release it's for (§239), or null to clear it. */
    releaseId?: string | null;
  },
): Promise<WikiIntakeItemRecord> {
  return apiFetch<WikiIntakeItemRecord>(
    `/api/wiki/${token}/intake-items/${encodeURIComponent(id)}`,
    { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) },
  );
}

/** A client withdrawing a request they raised. */
export async function deletePublicWikiIntakeItem(
  token: string,
  id: string,
): Promise<{ deleted: boolean; id: string }> {
  return apiFetch<{ deleted: boolean; id: string }>(
    `/api/wiki/${token}/intake-items/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
}

export async function createPublicWikiIntakeItem(
  token: string,
  input: WikiIntakeItemPayload,
): Promise<WikiIntakeItemRecord> {
  return apiFetch<WikiIntakeItemRecord>(`/api/wiki/${token}/intake-items`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/** Public: client replies to a blocked-task "Action needed" item from their wiki. */
export async function respondToWikiBlocker(
  token: string,
  taskId: string,
  response: string | null,
): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/api/wiki/${token}/blockers/${taskId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ response }),
  });
}

export async function updateWikiIntakeItemApi(
  slug: string,
  id: string,
  input: Partial<WikiIntakeItemPayload> & { status?: "NEW" | "TRIAGED" | "PROMOTED" | "CLOSED"; releaseId?: string | null },
): Promise<WikiIntakeItemRecord> {
  return apiFetch<WikiIntakeItemRecord>(`/api/clients/${slug}/wiki/intake-items/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/** Gitwork team member replies on a request — attributed to the signed-in user. */
export async function addWikiIntakeComment(
  slug: string,
  itemId: string,
  body: string,
  mentionIds: string[] = [],
  image: File | null = null,
): Promise<WikiIntakeCommentRecord> {
  return postWikiReply(`/api/clients/${slug}/wiki/intake-items/${itemId}/comments`, body, mentionIds, image);
}

/** Who can be @mentioned on a client's requests (internal: the whole team). */
export async function getWikiMentionables(slug: string): Promise<WikiMentionables> {
  return apiFetch<WikiMentionables>(`/api/clients/${slug}/wiki/mentionables`);
}

/** Who can be @mentioned from the client's view: their people + the Gitwork people involved. */
export async function getPublicWikiMentionables(token: string): Promise<WikiMentionables> {
  return apiFetch<WikiMentionables>(`/api/wiki/${token}/mentionables`);
}

/** A reply on a request from the public wiki page — the signed-in wiki user
 *  or previewing Gitwork user is stamped server-side, no typed name. */
export async function addPublicWikiIntakeComment(
  token: string,
  itemId: string,
  body: string,
  mentionIds: string[] = [],
  image: File | null = null,
): Promise<WikiIntakeCommentRecord> {
  return postWikiReply(`/api/wiki/${token}/intake-items/${itemId}/comments`, body, mentionIds, image);
}

/**
 * Post a reply. With a screenshot the reply and image go up in ONE multipart request,
 * so the text may be empty (a screenshot-only reply) and a failed upload never leaves
 * an empty reply behind. Without one it is the plain JSON post.
 */
async function postWikiReply(
  url: string,
  body: string,
  mentionIds: string[],
  image: File | null,
): Promise<WikiIntakeCommentRecord> {
  if (!image) {
    return apiFetch<WikiIntakeCommentRecord>(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body, mentionIds }),
    });
  }
  const form = new FormData();
  form.append("body", body);
  form.append("mentionIds", JSON.stringify(mentionIds));
  form.append("file", image);
  // No Content-Type: the browser sets the multipart boundary itself.
  return apiFetch<WikiIntakeCommentRecord>(url, { method: "POST", body: form });
}

/** Where a reply lives: the internal wiki (by client slug) or the shared one (by token). */
export type WikiCommentScope = { slug: string } | { token: string };

function wikiCommentUrl(scope: WikiCommentScope, itemId: string, commentId: string): string {
  const base =
    "slug" in scope ? `/api/clients/${scope.slug}/wiki` : `/api/wiki/${encodeURIComponent(scope.token)}`;
  return `${base}/intake-items/${encodeURIComponent(itemId)}/comments/${encodeURIComponent(commentId)}`;
}

/** Edit your own reply. */
export async function editWikiIntakeComment(
  scope: WikiCommentScope,
  itemId: string,
  commentId: string,
  body: string,
  mentionIds: string[] = [],
): Promise<WikiIntakeCommentRecord> {
  return apiFetch<WikiIntakeCommentRecord>(wikiCommentUrl(scope, itemId, commentId), {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ body, mentionIds }),
  });
}

/** Delete a reply (soft — the thread shows "Reply deleted"). Returns the blanked record. */
export async function deleteWikiIntakeComment(
  scope: WikiCommentScope,
  itemId: string,
  commentId: string,
): Promise<WikiIntakeCommentRecord> {
  return apiFetch<WikiIntakeCommentRecord>(wikiCommentUrl(scope, itemId, commentId), { method: "DELETE" });
}

/** Attach a screenshot to your own reply. */
export function uploadWikiIntakeCommentImage(
  scope: WikiCommentScope,
  itemId: string,
  commentId: string,
  file: File,
): Promise<WikiIntakeCommentRecord> {
  return postImageFile(`${wikiCommentUrl(scope, itemId, commentId)}/image`, file);
}

/** The URL a reply's screenshot is served from (`thumb` → the small preview). */
export function wikiIntakeCommentImageSrc(
  scope: WikiCommentScope,
  itemId: string,
  commentId: string,
  opts: { thumb?: boolean } = {},
): string {
  return `${wikiCommentUrl(scope, itemId, commentId)}/image${opts.thumb ? "?thumb=1" : ""}`;
}

export async function deleteWikiIntakeItemApi(slug: string, id: string): Promise<void> {
  await apiFetch(`/api/clients/${slug}/wiki/intake-items/${id}`, { method: "DELETE" });
}

export async function promoteWikiIntakeItemApi(
  slug: string,
  id: string,
  input: { assigneeIds?: string[] } = {},
): Promise<{ item: WikiIntakeItemRecord; taskId: string }> {
  return apiFetch<{ item: WikiIntakeItemRecord; taskId: string }>(
    `/api/clients/${slug}/wiki/intake-items/${id}/promote`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
}

async function postImageFile<T>(url: string, file: File): Promise<T> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(url, { method: "POST", body: form });
  const data = await readJsonBody(res);
  if (!res.ok) {
    const msg = typeof data?.error === "string" ? data.error : `Upload failed: ${res.status}`;
    throw new Error(msg);
  }
  return data as T;
}

export function uploadWikiIntakeItemImage(
  slug: string,
  id: string,
  file: File,
): Promise<WikiIntakeItemRecord> {
  return postImageFile(`/api/clients/${slug}/wiki/intake-items/${id}/image`, file);
}

export function uploadPublicWikiIntakeItemImage(
  token: string,
  id: string,
  file: File,
): Promise<WikiIntakeItemRecord> {
  return postImageFile(`/api/wiki/${token}/intake-items/${id}/image`, file);
}

export async function getClientWiki(slug: string): Promise<WikiDTO> {
  // Course requests, the Board's cards and the code's file contents load on their own: Wedge
  // has 5,000+ requests, and PollenIQ's code was 1 MB on every wiki load.
  return apiFetch<WikiDTO>(`/api/clients/${slug}/wiki?courseRequests=0&board=0&code=0`);
}

/** Updates in the client wiki (CLAUDE.md §147): the team's side by slug, the client's by share token. */
export async function getWikiUpdates(target: { slug: string } | { token: string }): Promise<import("@/lib/wiki-updates").UpdatesView> {
  return apiFetch(
    "slug" in target
      ? `/api/clients/${encodeURIComponent(target.slug)}/wiki/updates`
      : `/api/wiki/${encodeURIComponent(target.token)}/updates`,
  );
}

export async function publishWikiUpdateApi(
  slug: string,
  input: { weekStart: string; subject: string; body: string },
): Promise<import("@/lib/wiki-updates").PublishedUpdate> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/wiki/updates`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function unpublishWikiUpdateApi(slug: string, id: string): Promise<void> {
  await apiFetch(`/api/clients/${encodeURIComponent(slug)}/wiki/updates/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function setWikiUpdatesEnabledApi(slug: string, enabled: boolean): Promise<void> {
  await apiFetch(`/api/clients/${encodeURIComponent(slug)}/wiki/updates`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

export async function getWikiBoard(slug: string): Promise<WikiBoardSection> {
  return apiFetch<WikiBoardSection>(`/api/clients/${slug}/wiki/board`);
}

export async function setWikiCourseRequestsStatus(slug: string, ids: string[], status: string): Promise<{ updated: number }> {
  return apiFetch(`/api/clients/${slug}/wiki/course-requests`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids, status }),
  });
}

export async function deleteWikiCourseRequests(slug: string, ids: string[]): Promise<{ deleted: number }> {
  return apiFetch(`/api/clients/${slug}/wiki/course-requests`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });
}

export async function getWikiCourseRequests(slug: string): Promise<CourseRequestRecord[]> {
  return apiFetch<CourseRequestRecord[]>(`/api/clients/${slug}/wiki/course-requests`);
}

export async function upsertWikiPage(
  slug: string,
  payload: { type: string; title: string; content?: unknown },
): Promise<WikiPageRecord> {
  return apiFetch<WikiPageRecord>(`/api/clients/${slug}/wiki/pages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function deleteWikiPage(
  slug: string,
  payload: { type: string },
): Promise<{ deleted: boolean; hiddenSections: string[] }> {
  return apiFetch<{ deleted: boolean; hiddenSections: string[] }>(`/api/clients/${slug}/wiki/pages`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function setWikiShareApi(
  slug: string,
  enabled: boolean,
): Promise<{ shareToken: string | null; shareEnabled: boolean }> {
  return apiFetch<{ shareToken: string | null; shareEnabled: boolean }>(
    `/api/clients/${slug}/wiki/share`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    },
  );
}

export async function setWikiSectionShareApi(
  slug: string,
  section: string,
  enabled: boolean,
): Promise<Record<string, string>> {
  return apiFetch<Record<string, string>>(`/api/clients/${slug}/wiki/share`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled, section }),
  });
}

export async function addWikiChangelogEntry(
  slug: string,
  payload: {
    platform: string;
    version: string;
    title: string;
    body?: string;
    releasedAt?: string;
  },
): Promise<ChangelogEntryRecord> {
  return apiFetch<ChangelogEntryRecord>(`/api/clients/${slug}/wiki/changelog`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function deleteWikiChangelogEntry(slug: string, id: string): Promise<void> {
  await apiFetch(`/api/clients/${slug}/wiki/changelog/${id}`, { method: "DELETE" });
}

export async function updateWikiEntryStatusApi(
  slug: string,
  id: string,
  status: string,
): Promise<ChangelogEntryRecord> {
  return apiFetch<ChangelogEntryRecord>(`/api/clients/${slug}/wiki/changelog/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });
}

export async function updateWikiChangelogEntryApi(
  slug: string,
  id: string,
  data: { version?: string; title?: string; body?: string | null; releasedAt?: string | null; status?: string },
): Promise<ChangelogEntryRecord> {
  return apiFetch<ChangelogEntryRecord>(`/api/clients/${slug}/wiki/changelog/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export async function updateWikiPlatformsApi(slug: string, platforms: string[]): Promise<WikiDTO> {
  return apiFetch<WikiDTO>(`/api/clients/${slug}/wiki`, {
    method: "PATCH",
    body: JSON.stringify({ platforms }),
  });
}

// ─── Wiki monitors (uptime) ─────────────────────────────────────────────────
import type { WikiMonitorDTO, MonitorWireInput as MonitorInput } from "@/server/wiki-monitors";
export type { WikiMonitorDTO, WikiMonitorsSection, MonitorWireInput as MonitorInput } from "@/server/wiki-monitors";

export async function createWikiMonitorApi(slug: string, input: MonitorInput): Promise<WikiMonitorDTO> {
  return apiFetch<WikiMonitorDTO>(`/api/clients/${slug}/wiki/monitors`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/** One client's monitors in full, every field the edit form needs (team only). */
export async function getWikiMonitorsApi(slug: string): Promise<import("@/server/wiki-monitors").WikiMonitorsSection> {
  return apiFetch(`/api/clients/${slug}/wiki/monitors`);
}

export async function updateWikiMonitorApi(
  slug: string,
  id: string,
  input: Partial<MonitorInput>,
): Promise<WikiMonitorDTO> {
  return apiFetch<WikiMonitorDTO>(`/api/clients/${slug}/wiki/monitors/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function deleteWikiMonitorApi(slug: string, id: string): Promise<void> {
  await apiFetch(`/api/clients/${slug}/wiki/monitors/${id}`, { method: "DELETE" });
}

export async function getWikiMonitorSuggestionsApi(
  slug: string,
): Promise<{ suggestions: { name: string; target: string }[] }> {
  return apiFetch(`/api/clients/${slug}/wiki/monitors/suggestions`);
}

/** Every client's monitors — only the agency's own wiki (slug `gitwork`) answers. */
export async function getWikiMonitorBoardApi(
  slug: string,
): Promise<MonitorBoardDTO> {
  return apiFetch(`/api/clients/${slug}/wiki/monitors/board`);
}

/** The Monitors page: every client's monitors (needs the `monitors` permission). */
export async function getMonitorsPageApi(): Promise<MonitorsPageDTO> {
  return apiFetch("/api/monitors");
}

/** Refresh on the Monitors page: run the overdue checks now (they finish in the background). */
export async function refreshMonitorsApi(): Promise<{ started: boolean; alreadyRunning: boolean }> {
  return apiFetch("/api/monitors", { method: "POST" });
}

/** Foundry's own health for the Platform popup on /app/monitors (platform admins only). */
export async function getPlatformHealthApi(): Promise<import("@/lib/platform-health").PlatformHealth> {
  return apiFetch("/api/monitors/platform");
}

export async function runWikiMonitorApi(slug: string, id: string): Promise<WikiMonitorDTO> {
  return apiFetch<WikiMonitorDTO>(`/api/clients/${slug}/wiki/monitors/${id}/run`, { method: "POST" });
}

export async function setWikiMonitorsEnabledApi(slug: string, enabled: boolean): Promise<{ enabled: boolean }> {
  return apiFetch<{ enabled: boolean }>(`/api/clients/${slug}/wiki/monitors`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

export async function setWikiIntakeEnabledApi(slug: string, enabled: boolean): Promise<{ enabled: boolean }> {
  return apiFetch<{ enabled: boolean }>(`/api/clients/${slug}/wiki/intake-items`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

// ─── Wiki documents ─────────────────────────────────────────────────────────
import type { WikiDocumentDTO } from "@/server/wiki-documents";
export type { WikiDocumentDTO, WikiDocumentsSection } from "@/server/wiki-documents";

export async function createWikiLinkDocApi(
  slug: string,
  input: { title: string; url: string },
): Promise<WikiDocumentDTO> {
  return apiFetch<WikiDocumentDTO>(`/api/clients/${slug}/wiki/documents`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function uploadWikiFileDocApi(slug: string, form: FormData): Promise<WikiDocumentDTO> {
  // No Content-Type header — the browser sets the multipart boundary.
  return apiFetch<WikiDocumentDTO>(`/api/clients/${slug}/wiki/documents`, {
    method: "POST",
    body: form,
  });
}

export async function updateWikiDocApi(
  slug: string,
  id: string,
  input: { title?: string; url?: string },
): Promise<WikiDocumentDTO> {
  return apiFetch<WikiDocumentDTO>(`/api/clients/${slug}/wiki/documents/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function deleteWikiDocApi(slug: string, id: string): Promise<void> {
  await apiFetch(`/api/clients/${slug}/wiki/documents/${id}`, { method: "DELETE" });
}

export interface LinkableWikiDocument {
  id: string;
  title: string;
  documentType: string;
  clientName: string | null;
  /** Not yet assigned to any client — adding it assigns it to this one. */
  unassigned: boolean;
}

/** The Foundry docs that can be added to a client's wiki (their own + unassigned). */
export async function getLinkableWikiDocumentsApi(
  slug: string,
): Promise<{ documents: LinkableWikiDocument[] }> {
  return apiFetch<{ documents: LinkableWikiDocument[] }>(
    `/api/clients/${slug}/wiki/documents/linkable`,
  );
}

export interface IntakeKeySummary {
  id: string;
  name: string;
  prefix: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export async function listIntakeKeysApi(slug: string): Promise<{ keys: IntakeKeySummary[] }> {
  return apiFetch<{ keys: IntakeKeySummary[] }>(`/api/clients/${slug}/wiki/intake-keys`);
}

/** The plaintext `key` comes back ONCE, here. Nothing can read it afterwards. */
export async function mintIntakeKeyApi(
  slug: string,
  name: string,
): Promise<{ key: string; summary: IntakeKeySummary }> {
  return apiFetch<{ key: string; summary: IntakeKeySummary }>(
    `/api/clients/${slug}/wiki/intake-keys`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) },
  );
}

export async function revokeIntakeKeyApi(slug: string, id: string): Promise<{ revoked: boolean }> {
  return apiFetch<{ revoked: boolean }>(
    `/api/clients/${slug}/wiki/intake-keys?id=${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
}

export interface IntakeWebhookState {
  url: string | null;
  /** True when a signing secret exists. The secret itself is only ever returned
   *  by the POST that mints it. */
  hasSecret?: boolean;
  /** Present only on the response that set a new URL. */
  secret?: string | null;
}

export async function getIntakeWebhookApi(slug: string): Promise<IntakeWebhookState> {
  return apiFetch<IntakeWebhookState>(`/api/clients/${slug}/wiki/intake-webhook`);
}

export async function setIntakeWebhookApi(
  slug: string,
  url: string | null,
): Promise<IntakeWebhookState> {
  return apiFetch<IntakeWebhookState>(`/api/clients/${slug}/wiki/intake-webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
}

/** Portal "Add to wiki" — mirror a Foundry document into the client's wiki Documents section. */
export async function addDocToWikiApi(slug: string, documentId: string): Promise<WikiDocumentDTO> {
  return apiFetch<WikiDocumentDTO>(`/api/clients/${slug}/wiki/documents/from-doc`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ documentId }),
  });
}

/** Portal "Remove from wiki" — drop the mirrored wiki entry for a Foundry document. */
export async function removeDocFromWikiApi(
  slug: string,
  documentId: string,
): Promise<{ removed: boolean }> {
  return apiFetch<{ removed: boolean }>(`/api/clients/${slug}/wiki/documents/from-doc`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ documentId }),
  });
}

export async function setWikiDocumentsEnabledApi(
  slug: string,
  enabled: boolean,
): Promise<{ enabled: boolean }> {
  return apiFetch<{ enabled: boolean }>(`/api/clients/${slug}/wiki/documents`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

export async function getPublicWikiApi(token: string): Promise<WikiDTO> {
  return apiFetch<WikiDTO>(`/api/wiki/${token}`);
}

// ─── Client wiki users (public-link login accounts) ─────────────────────────
export async function createWikiUserApi(
  slug: string,
  body: { email: string; password: string; name?: string },
): Promise<WikiUserSummary> {
  return apiFetch<WikiUserSummary>(`/api/clients/${slug}/wiki/users`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function updateWikiUserApi(
  slug: string,
  userId: string,
  body: { email?: string; password?: string; name?: string },
): Promise<WikiUserSummary> {
  return apiFetch<WikiUserSummary>(`/api/clients/${slug}/wiki/users/${userId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function deleteWikiUserApi(slug: string, userId: string): Promise<void> {
  await apiFetch(`/api/clients/${slug}/wiki/users/${userId}`, { method: "DELETE" });
}

// ─── Golf Data Console (Wedge wiki) ─────────────────────────────────────────

import type { GolfDataConsole } from "@/server/golf-data-console";
export type { GolfDataConsole } from "@/server/golf-data-console";
import type { CourseBackendData, CourseIntegrationsData, RunJobResult } from "@/server/bigwedge-course-api";
export type { CourseBackendData, CourseIntegrationsData, CourseIntegration, RunJobResult } from "@/server/bigwedge-course-api";
import type { GolfClubDTO } from "@/server/golf-clubs";
export type { GolfClubDTO } from "@/server/golf-clubs";

const gdUrl = (slug: string, sub = "", refresh = false) =>
  `/api/clients/${slug}/wiki/golf-data${sub}${refresh ? "?refresh=1" : ""}`;

export async function getGolfDataConsole(slug: string, refresh = false): Promise<GolfDataConsole> {
  return apiFetch<GolfDataConsole>(gdUrl(slug, "", refresh));
}

export async function getGolfCourseBackend(slug: string, refresh = false): Promise<CourseBackendData> {
  return apiFetch<CourseBackendData>(gdUrl(slug, "/course-backend", refresh));
}

export async function getGolfIntegrations(slug: string, refresh = false): Promise<CourseIntegrationsData> {
  return apiFetch<CourseIntegrationsData>(gdUrl(slug, "/integrations", refresh));
}

export async function runGolfJob(slug: string, job: string, batch?: number): Promise<RunJobResult> {
  return apiFetch<RunJobResult>(`/api/clients/${slug}/wiki/golf-data/run-job`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ job, ...(batch ? { batch } : {}) }),
  });
}

export async function getGolfClubsList(slug: string): Promise<{ clubs: GolfClubDTO[]; total: number }> {
  return apiFetch<{ clubs: GolfClubDTO[]; total: number }>(`/api/clients/${slug}/wiki/golf-data/clubs`);
}

import type { UserDataSnapshot } from "@/server/bigwedge-user-data";
export type { UserDataSnapshot } from "@/server/bigwedge-user-data";

export async function getGolfUserData(slug: string, refresh = false): Promise<UserDataSnapshot> {
  return apiFetch<UserDataSnapshot>(gdUrl(slug, "/user-data", refresh));
}

// ─── Course requests (Wedge wiki) ───────────────────────────────────────────

export interface CourseFeedbackCandidate {
  conversationId: string;
  username: string;
  subject: string;
  preview: string;
  receivedAt: string;
  alreadyImported: boolean;
}

export async function addWikiCourseRequest(
  slug: string,
  payload: { courseName: string; country?: string | null; notes?: string | null; status?: string },
): Promise<CourseRequestRecord> {
  return apiFetch<CourseRequestRecord>(`/api/clients/${slug}/wiki/course-requests`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function updateWikiCourseRequestApi(
  slug: string,
  id: string,
  data: { courseName?: string; country?: string | null; notes?: string | null; status?: string },
): Promise<CourseRequestRecord> {
  return apiFetch<CourseRequestRecord>(`/api/clients/${slug}/wiki/course-requests/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function deleteWikiCourseRequest(slug: string, id: string): Promise<void> {
  await apiFetch(`/api/clients/${slug}/wiki/course-requests/${id}`, { method: "DELETE" });
}

export async function listWikiCourseFeedback(
  slug: string,
): Promise<{ candidates: CourseFeedbackCandidate[] }> {
  return apiFetch<{ candidates: CourseFeedbackCandidate[] }>(
    `/api/clients/${slug}/wiki/course-requests/feedback`,
  );
}

export interface CourseImportInput {
  conversationIds?: string[];
  keywords?: string[];
  /** Run AI to pre-fill course name + country. Default true server-side. */
  aiExtract?: boolean;
  /** Skip feedback AI judges not to be a course request. */
  onlyCourseRequests?: boolean;
}

export async function importWikiCourseFeedback(
  slug: string,
  input: CourseImportInput,
): Promise<{ created: CourseRequestRecord[]; count: number; skipped: number; scanned: number; aiUsed: boolean }> {
  return apiFetch<{ created: CourseRequestRecord[]; count: number; skipped: number; scanned: number; aiUsed: boolean }>(
    `/api/clients/${slug}/wiki/course-requests/import`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
}

export async function getWikiCourseIngest(slug: string): Promise<{ token: string | null }> {
  return apiFetch<{ token: string | null }>(
    `/api/clients/${slug}/wiki/course-requests/ingest-token`,
  );
}

export interface BigWedgeSyncResult {
  baseUrl: string;
  totalFetched: number;
  actionTakenCount: number;
  toMarkCount: number;
  markedCount: number;
  sample: Array<{ courseName: string; country: string | null }>;
  dryRun: boolean;
  errors: string[];
}

export async function syncBigWedgeStatusApi(
  dryRun: boolean,
): Promise<BigWedgeSyncResult> {
  return apiFetch<BigWedgeSyncResult>("/api/dev/sync-bigwedge-status", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dryRun, clientSlug: "wedge" }),
  });
}

export async function setWikiCourseIngest(
  slug: string,
  input: { enabled: boolean; rotate?: boolean },
): Promise<{ token: string | null }> {
  return apiFetch<{ token: string | null }>(
    `/api/clients/${slug}/wiki/course-requests/ingest-token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
}

// ─── Notifications (in-app feed) ────────────────────────────────────────────

export async function listNotifications(params?: {
  limit?: number;
  unreadOnly?: boolean;
  tab?: NotificationTab;
}): Promise<NotificationDTO[]> {
  const query = new URLSearchParams();
  if (params?.limit) query.set("limit", String(params.limit));
  if (params?.unreadOnly) query.set("unreadOnly", "true");
  if (params?.tab) query.set("tab", params.tab);
  const qs = query.toString();
  return apiFetch<NotificationDTO[]>(`/api/notifications${qs ? `?${qs}` : ""}`);
}

export async function getUnreadNotificationCount(): Promise<{ unread: number; byTab?: Record<NotificationTab, number> }> {
  return apiFetch<{ unread: number; byTab?: Record<NotificationTab, number> }>("/api/notifications/unread-count");
}

export async function markNotificationsRead(
  input: { ids: string[] } | { all: true; tab?: NotificationTab },
): Promise<{ updated: number; unread: number }> {
  return apiFetch<{ updated: number; unread: number }>("/api/notifications/read", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

// ─── DevSignal (developer vetting engine) ────────────────────────────────────

const jsonPost = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export async function listDevSignalAssessments(filters: { status?: string; decision?: string } = {}) {
  const qs = new URLSearchParams();
  if (filters.status) qs.set("status", filters.status);
  if (filters.decision) qs.set("decision", filters.decision);
  const s = qs.toString();
  return apiFetch<{ items: DevSignalAssessmentDTO[] }>(`/api/devsignal/assessments${s ? `?${s}` : ""}`);
}

export async function getDevSignalAssessment(id: string) {
  return apiFetch<{ assessment: DevSignalAssessmentDTO }>(`/api/devsignal/assessments/${id}`);
}

export async function createDevSignalAssessment(input: {
  candidateId?: string;
  candidate?: { name: string; githubHandle: string; email?: string; primaryStack?: string };
  clientId?: string;
}) {
  return apiFetch<{ assessment: DevSignalAssessmentDTO }>("/api/devsignal/assessments", jsonPost(input));
}

export async function runDevSignalAssessment(id: string) {
  return apiFetch<{ assessment: DevSignalAssessmentDTO }>(`/api/devsignal/assessments/${id}/run`, jsonPost({}));
}

export async function recordDevSignalDecision(
  id: string,
  input: { decision: "APPROVED_FOR_STAGING" | "REJECTED" | "NEEDS_MORE_INFO" | "NONE"; reason?: string },
) {
  return apiFetch<{ assessment: DevSignalAssessmentDTO }>(`/api/devsignal/assessments/${id}/decision`, jsonPost(input));
}

export async function recordDevSignalInterview(
  id: string,
  input: {
    dimensions: Array<{ key: string; label: string; score: number }>;
    verdict: "PASS" | "WARN" | "FAIL" | "NEEDS_SECOND_REVIEW";
    notes?: string;
  },
) {
  return apiFetch<{ assessment: DevSignalAssessmentDTO }>(`/api/devsignal/assessments/${id}/interview`, jsonPost(input));
}

export async function promoteDevSignalToCode(id: string, input: { reason?: string } = {}) {
  return apiFetch<{ assessment: DevSignalAssessmentDTO }>(
    `/api/devsignal/assessments/${id}/promote-to-code`,
    jsonPost(input),
  );
}

export async function listDevSignalConfigs() {
  return apiFetch<{ items: DevSignalPipelineConfigDTO[] }>("/api/devsignal/pipeline-configs");
}

export async function getDevSignalAnalytics() {
  return apiFetch<{ analytics: DevSignalAnalyticsDTO }>("/api/devsignal/analytics/assessments");
}

export async function createDevSignalOutcomeLink(input: {
  assessmentId: string;
  placementId?: string;
  source?: string;
  notes?: string;
  retained?: boolean;
  tenureDays?: number;
  clientRating?: number;
  churned?: boolean;
}) {
  return apiFetch<{ link: { id: string } }>("/api/devsignal/outcome-links", jsonPost(input));
}

export async function getDevSignalCalibration() {
  return apiFetch<{ report: CalibrationReport }>("/api/devsignal/calibration");
}

export async function getDevSignalNotice() {
  return apiFetch<{ notice: { version: string; content: NoticeContent } }>("/api/devsignal/notice");
}

export async function updateDevSignalNotice(content: NoticeContent) {
  return apiFetch<{ notice: { version: string; content: NoticeContent } }>("/api/devsignal/notice", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(content),
  });
}

export async function seedDevSignalDemo() {
  return apiFetch<{ created: number; skipped: number; elsewhere: boolean }>("/api/dev/seed-devsignal-demo", { method: "POST" });
}

export async function clearDevSignalDemo() {
  return apiFetch<{ removed: number }>("/api/dev/seed-devsignal-demo", { method: "DELETE" });
}

export async function createDevSignalPipelineConfig(input: {
  name: string;
  version: string;
  isDefault?: boolean;
  enabledStages: string[];
  stageOrder: string[];
  stageWeights: Record<string, number>;
  blockingRules?: Record<string, boolean>;
}) {
  return apiFetch<{ config: DevSignalPipelineConfigDTO }>("/api/devsignal/pipeline-configs", jsonPost(input));
}

// ─── DevSignal challenge bank ────────────────────────────────────────────────

export async function listDevSignalChallenges() {
  return apiFetch<{ items: DevSignalChallengeDTO[] }>("/api/devsignal/challenges");
}

export type DevSignalChallengeInput = {
  slug: string;
  title: string;
  language: "javascript" | "typescript";
  difficulty: "junior" | "mid" | "senior" | "staff";
  roles: string[];
  stacks: string[];
  competencies: string[];
  promptMarkdown: string;
  functionName: string;
  starterCode: string;
  timeLimitSec: number;
  tests: Array<{ name: string; args: unknown[]; expected: unknown; hidden?: boolean }>;
  isActive: boolean;
};

export async function createDevSignalChallenge(input: DevSignalChallengeInput) {
  return apiFetch<{ challenge: DevSignalChallengeDTO }>("/api/devsignal/challenges", jsonPost(input));
}

export async function updateDevSignalChallenge(
  slug: string,
  input: Partial<Omit<DevSignalChallengeInput, "slug">>,
) {
  return apiFetch<{ challenge: DevSignalChallengeDTO }>(`/api/devsignal/challenges/${encodeURIComponent(slug)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateDevSignalDataRequest(
  id: string,
  status: "OPEN" | "ACKNOWLEDGED" | "RESOLVED",
) {
  return apiFetch<{ ok: boolean }>(`/api/devsignal/data-requests/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
}

// ── Costing & Quote (Super-Admin) ────────────────────────────────────────────
export function getCostingConfig() {
  return apiFetch<CostingConfigResponse>("/api/costing/config");
}

export function previewCosting(payload: PackageCostingInput) {
  return apiFetch<PackageCostingResult>("/api/costing/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function saveCostingConfig(payload: SavedCostingConfig) {
  return apiFetch<SavedCostingConfig>("/api/costing/config", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

// ─── Launchpad ────────────────────────────────────────────────────────────────
// Two families, mirroring the wiki intake split: by client SLUG for the internal
// team (session + canManageClients), and by wiki share TOKEN for the client
// themselves (wiki-access cookie). Both return the whole LaunchpadDTO on a write, so
// completeness and the item list re-render from one authoritative payload rather
// than from a locally-patched guess.

import type {
  LaunchpadDTO,
  LaunchpadItemStatus,
  LaunchpadTemplateRecord,
  LaunchpadTemplateSummary,
} from "@/types/launchpad";

export type { LaunchpadDTO, LaunchpadTemplateRecord, LaunchpadTemplateSummary };

export interface LaunchpadItemPatch {
  status?: LaunchpadItemStatus;
  link?: string | null;
  note?: string | null;
  ownedByClient?: boolean | null;
}

export interface LaunchpadDocPatch {
  answers?: Record<string, unknown>;
  body?: string | null;
}

const jsonHeaders = { "Content-Type": "application/json" };

// ── Internal (by client slug) ────────────────────────────────────────────────

export async function getClientLaunchpadApi(slug: string): Promise<{ launchpad: LaunchpadDTO | null }> {
  return apiFetch(`/api/clients/${slug}/wiki/launchpad`);
}

export async function setLaunchpadEnabledApi(
  slug: string,
  enabled: boolean,
): Promise<{ enabled: boolean; launchpad: LaunchpadDTO | null }> {
  return apiFetch(`/api/clients/${slug}/wiki/launchpad`, {
    method: "PATCH",
    headers: jsonHeaders,
    body: JSON.stringify({ enabled }),
  });
}

export async function assignLaunchpadApi(
  slug: string,
  input: { templateId?: string; enabledModules?: string[] },
): Promise<{ launchpad: LaunchpadDTO }> {
  return apiFetch(`/api/clients/${slug}/wiki/launchpad`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(input),
  });
}

export async function setLaunchpadModulesApi(
  slug: string,
  enabledModules: string[],
): Promise<{ launchpad: LaunchpadDTO }> {
  return apiFetch(`/api/clients/${slug}/wiki/launchpad/modules`, {
    method: "PATCH",
    headers: jsonHeaders,
    body: JSON.stringify({ enabledModules }),
  });
}

export async function updateLaunchpadItemApi(
  slug: string,
  itemId: string,
  patch: LaunchpadItemPatch,
): Promise<{ launchpad: LaunchpadDTO }> {
  return apiFetch(`/api/clients/${slug}/wiki/launchpad/items/${encodeURIComponent(itemId)}`, {
    method: "PATCH",
    headers: jsonHeaders,
    body: JSON.stringify(patch),
  });
}

export async function saveLaunchpadAnswersApi(
  slug: string,
  answers: Record<string, unknown>,
): Promise<{ launchpad: LaunchpadDTO }> {
  return apiFetch(`/api/clients/${slug}/wiki/launchpad/answers`, {
    method: "PATCH",
    headers: jsonHeaders,
    body: JSON.stringify({ answers }),
  });
}

export async function updateLaunchpadDocApi(
  slug: string,
  docKey: string,
  patch: LaunchpadDocPatch,
): Promise<{ launchpad: LaunchpadDTO }> {
  return apiFetch(`/api/clients/${slug}/wiki/launchpad/docs/${docKey}`, {
    method: "PATCH",
    headers: jsonHeaders,
    body: JSON.stringify(patch),
  });
}

export async function approveLaunchpadDocApi(
  slug: string,
  docKey: string,
  approved: boolean,
): Promise<{ launchpad: LaunchpadDTO }> {
  return apiFetch(`/api/clients/${slug}/wiki/launchpad/docs/${docKey}`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ approved }),
  });
}

// ── Client-facing (by wiki share token) ──────────────────────────────────────

export async function updatePublicLaunchpadItemApi(
  token: string,
  itemId: string,
  patch: LaunchpadItemPatch,
): Promise<{ launchpad: LaunchpadDTO }> {
  return apiFetch(`/api/wiki/${token}/launchpad/items/${encodeURIComponent(itemId)}`, {
    method: "PATCH",
    headers: jsonHeaders,
    body: JSON.stringify(patch),
  });
}

export async function savePublicLaunchpadAnswersApi(
  token: string,
  answers: Record<string, unknown>,
): Promise<{ launchpad: LaunchpadDTO }> {
  return apiFetch(`/api/wiki/${token}/launchpad`, {
    method: "PATCH",
    headers: jsonHeaders,
    body: JSON.stringify({ answers }),
  });
}

export async function updatePublicLaunchpadDocApi(
  token: string,
  docKey: string,
  patch: LaunchpadDocPatch,
): Promise<{ launchpad: LaunchpadDTO }> {
  return apiFetch(`/api/wiki/${token}/launchpad/docs/${docKey}`, {
    method: "PATCH",
    headers: jsonHeaders,
    body: JSON.stringify(patch),
  });
}

export async function approvePublicLaunchpadDocApi(
  token: string,
  docKey: string,
  approved: boolean,
): Promise<{ launchpad: LaunchpadDTO }> {
  return apiFetch(`/api/wiki/${token}/launchpad/docs/${docKey}`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ approved }),
  });
}

// ── Per-client requirements (internal only — no token counterpart) ───────────

export interface LaunchpadCustomItemInput {
  label: string;
  helper?: string | null;
  hint?: string | null;
  ownedByClient?: boolean | null;
}

export async function addLaunchpadCustomItemApi(
  slug: string,
  moduleId: string,
  input: LaunchpadCustomItemInput,
): Promise<{ launchpad: LaunchpadDTO }> {
  return apiFetch(`/api/clients/${slug}/wiki/launchpad/custom-items`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ moduleId, ...input }),
  });
}

export async function updateLaunchpadCustomItemApi(
  slug: string,
  itemId: string,
  patch: Partial<LaunchpadCustomItemInput>,
): Promise<{ launchpad: LaunchpadDTO }> {
  return apiFetch(
    `/api/clients/${slug}/wiki/launchpad/custom-items/${encodeURIComponent(itemId)}`,
    { method: "PATCH", headers: jsonHeaders, body: JSON.stringify(patch) },
  );
}

export async function removeLaunchpadCustomItemApi(
  slug: string,
  itemId: string,
): Promise<{ launchpad: LaunchpadDTO }> {
  return apiFetch(
    `/api/clients/${slug}/wiki/launchpad/custom-items/${encodeURIComponent(itemId)}`,
    { method: "DELETE" },
  );
}

// ── Requirement files (both audiences) ───────────────────────────────────────
// No Content-Type header on the upload: the browser sets the multipart boundary.

function launchpadFilesBase(scope: { slug: string } | { token: string }, itemId: string): string {
  const item = encodeURIComponent(itemId);
  return "slug" in scope
    ? `/api/clients/${scope.slug}/wiki/launchpad/items/${item}/files`
    : `/api/wiki/${scope.token}/launchpad/items/${item}/files`;
}

/** Where a file downloads from — used as a plain `<a href>`, served as an attachment. */
export function launchpadFileUrl(
  scope: { slug: string } | { token: string },
  itemId: string,
  fileId: string,
): string {
  return `${launchpadFilesBase(scope, itemId)}/${encodeURIComponent(fileId)}`;
}

export async function uploadLaunchpadFileApi(
  scope: { slug: string } | { token: string },
  itemId: string,
  file: File,
): Promise<{ launchpad: LaunchpadDTO }> {
  const form = new FormData();
  form.append("file", file);
  return apiFetch(launchpadFilesBase(scope, itemId), { method: "POST", body: form });
}

export async function deleteLaunchpadFileApi(
  scope: { slug: string } | { token: string },
  itemId: string,
  fileId: string,
): Promise<{ launchpad: LaunchpadDTO }> {
  return apiFetch(launchpadFileUrl(scope, itemId, fileId), { method: "DELETE" });
}

// ── Templates (Settings → Launchpad) ─────────────────────────────────────────

export async function listLaunchpadTemplatesApi(
  includeArchived = false,
): Promise<{ templates: LaunchpadTemplateSummary[] }> {
  const qs = includeArchived ? "?includeArchived=true" : "";
  return apiFetch(`/api/launchpad-templates${qs}`);
}

export async function getLaunchpadTemplateApi(
  id: string,
): Promise<{ template: LaunchpadTemplateRecord }> {
  return apiFetch(`/api/launchpad-templates/${id}`);
}

export async function createLaunchpadTemplateApi(input: {
  name: string;
  description?: string;
  cloneFromId?: string;
}): Promise<{ template: LaunchpadTemplateRecord }> {
  return apiFetch("/api/launchpad-templates", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(input),
  });
}

export async function updateLaunchpadTemplateApi(
  id: string,
  input: Record<string, unknown>,
): Promise<{ template: LaunchpadTemplateRecord }> {
  return apiFetch(`/api/launchpad-templates/${id}`, {
    method: "PATCH",
    headers: jsonHeaders,
    body: JSON.stringify(input),
  });
}

export async function duplicateLaunchpadTemplateApi(
  id: string,
): Promise<{ template: LaunchpadTemplateRecord }> {
  return apiFetch(`/api/launchpad-templates/${id}/duplicate`, { method: "POST" });
}

export async function deleteLaunchpadTemplateApi(
  id: string,
): Promise<{ deleted: boolean; archived?: boolean }> {
  return apiFetch(`/api/launchpad-templates/${id}`, { method: "DELETE" });
}

// ── Team messages ───────────────────────────────────────────────────────────

export interface TeamMessageRecipient {
  userId: string;
  name: string | null;
  email: string;
  readAt: string | null;
}

export interface TeamMessage {
  id: string;
  subject: string;
  body: string;
  createdAt: string;
  author: { id: string; name: string | null; email: string };
  recipients: TeamMessageRecipient[];
  readAt: string | null;
}

export async function listTeamMessages(
  opts: { sent?: boolean; cursor?: string; limit?: number } = {},
): Promise<{ messages: TeamMessage[]; nextCursor: string | null }> {
  const params = new URLSearchParams();
  if (opts.sent) params.set("sent", "1");
  if (opts.cursor) params.set("cursor", opts.cursor);
  if (opts.limit) params.set("limit", String(opts.limit));
  const query = params.toString();
  return apiFetch(`/api/messages${query ? `?${query}` : ""}`);
}

export async function getTeamMessage(id: string): Promise<{ message: TeamMessage }> {
  return apiFetch(`/api/messages/${id}`);
}

export async function sendTeamMessage(data: {
  subject: string;
  body: string;
  recipientIds: string[];
}): Promise<{ message: TeamMessage }> {
  return apiFetch("/api/messages", { method: "POST", body: JSON.stringify(data) });
}

export async function markTeamMessageRead(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/messages/${id}/read`, { method: "POST" });
}

export async function markTeamMessageUnread(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/messages/${id}/read`, { method: "DELETE" });
}

export async function dismissTeamMessage(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/messages/${id}/dismiss`, { method: "POST" });
}

/** Author-only. Removes it for everyone — see the note on `deleteTeamMessage`. */
export async function deleteTeamMessage(id: string): Promise<{ deleted: boolean }> {
  return apiFetch(`/api/messages/${id}`, { method: "DELETE" });
}

export async function markAllTeamMessagesRead(): Promise<{ marked: number }> {
  return apiFetch("/api/messages/read-all", { method: "POST" });
}

// ─── Wiki: linked clients ──────────────────────────────────────────────────

export function listWikiLinks(slug: string): Promise<WikiLinkDTO[]> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/wiki/links`);
}

export function addWikiLink(
  slug: string,
  input: { linkedClientId: string; label?: string | null },
): Promise<WikiLinkDTO> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/wiki/links`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function removeWikiLink(slug: string, id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/wiki/links/${id}`, { method: "DELETE" });
}

// ── CRM (lead automation, actions, conversion) ──────────────────────────────

const crmBase = (slug: string) => `/api/clients/${encodeURIComponent(slug)}/crm`;
const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export function getLeadCrm(slug: string): Promise<{ crm: import("@/types/crm").LeadCrmStatus }> {
  return apiFetch(crmBase(slug));
}

export function updateLeadCrm(
  slug: string,
  input: { enabled?: boolean; emailDomains?: string[]; ownerId?: string | null; pinned?: false },
): Promise<{ crm: import("@/types/crm").LeadCrmStatus }> {
  return apiFetch(crmBase(slug), jsonInit("PATCH", input));
}

export function syncLeadCrmApi(slug: string): Promise<{
  result: import("@/types/crm").CrmSyncResult;
  crm: import("@/types/crm").LeadCrmStatus;
}> {
  return apiFetch(`${crmBase(slug)}/sync`, { method: "POST" });
}

export function resolveCrmSuggestion(
  slug: string,
  id: string,
  action: "accept" | "dismiss",
): Promise<{ crm: import("@/types/crm").LeadCrmStatus }> {
  return apiFetch(`${crmBase(slug)}/suggestions/${encodeURIComponent(id)}`, jsonInit("POST", { action }));
}

export function createLeadActionApi(
  slug: string,
  input: { title: string; dueAt?: string | null; ownerId?: string | null },
): Promise<{ action: import("@/types/crm").LeadActionDTO }> {
  return apiFetch(`${crmBase(slug)}/actions`, jsonInit("POST", input));
}

export function updateLeadActionApi(
  slug: string,
  id: string,
  input: {
    title?: string;
    dueAt?: string | null;
    ownerId?: string | null;
    transition?: "accept" | "dismiss" | "done" | "reopen";
  },
): Promise<{ action: import("@/types/crm").LeadActionDTO }> {
  return apiFetch(`${crmBase(slug)}/actions/${encodeURIComponent(id)}`, jsonInit("PATCH", input));
}

export function deleteLeadActionApi(slug: string, id: string): Promise<{ deleted: boolean }> {
  return apiFetch(`${crmBase(slug)}/actions/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function getConvertPreview(slug: string): Promise<{ preview: import("@/types/crm").ConvertPreview }> {
  return apiFetch(`${crmBase(slug)}/convert`);
}

export function convertLeadApi(
  slug: string,
  fields: Array<"primaryContactName" | "primaryContactEmail" | "website">,
): Promise<{ result: import("@/types/crm").ConvertResult }> {
  return apiFetch(`${crmBase(slug)}/convert`, jsonInit("POST", { fields }));
}

export function setMyCrmMailboxApi(enabled: boolean): Promise<{ enabled: boolean; googleConnected: boolean }> {
  return apiFetch("/api/account/crm-mailbox", jsonInit("PATCH", { enabled }));
}

export function getMyLeadActions(): Promise<{ actions: import("@/types/crm").MyLeadAction[] }> {
  return apiFetch("/api/desk/lead-actions");
}

// ── Deleted clients (restore / permanent delete) ────────────────────────────

export interface DeletedClient {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  deletedAt: string;
}

export function listDeletedClientsApi(): Promise<{ clients: DeletedClient[] }> {
  return apiFetch("/api/clients/deleted");
}

export function restoreClientApi(slug: string): Promise<{ restored: boolean }> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/restore`, { method: "POST" });
}

export function purgeClientApi(slug: string, confirmName: string): Promise<{ purged: boolean }> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/permanent`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ confirmName }),
  });
}

// ─── Commitments (Backstage → Commitments) ───────────────────────────────────

export async function getCommitments(): Promise<import("@/types/commitments").CommitmentsResponse> {
  return apiFetch("/api/backstage/commitments");
}

export async function createCommitment(input: {
  title: string;
  dueAt?: string | null;
  notes?: string | null;
  counterpart?: string | null;
}): Promise<{ commitment: import("@/types/commitments").CommitmentDTO }> {
  return apiFetch("/api/backstage/commitments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateCommitment(
  id: string,
  input: Partial<{
    title: string;
    notes: string | null;
    dueAt: string | null;
    counterpart: string | null;
    state: import("@/lib/commitments").CommitmentState;
    snoozedUntil: string | null;
  }>,
): Promise<{
  commitment: import("@/types/commitments").CommitmentDTO;
  next: import("@/types/commitments").CommitmentDTO | null;
}> {
  return apiFetch(`/api/backstage/commitments/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/** Accept a commitment suggestion into My work (§365): the to-do is made, the suggestion closed. */
export async function acceptCommitmentToMyWork(commitmentId: string): Promise<{ item: import("@/types/my-work").MyWorkItemDTO }> {
  return apiFetch("/api/my-work/items/from-commitment", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ commitmentId }),
  });
}

export async function deleteCommitment(id: string): Promise<{ deleted: true }> {
  return apiFetch(`/api/backstage/commitments/${id}`, { method: "DELETE" });
}

export async function syncCommitments(): Promise<{ result: import("@/types/commitments").CommitmentSyncResult }> {
  return apiFetch("/api/backstage/commitments/sync", { method: "POST" });
}

export async function updateCommitmentSettings(
  input: Partial<Record<"gmailEnabled" | "slackEnabled" | "meetingsEnabled" | "calendarEnabled", boolean>>,
): Promise<{ settings: import("@/types/commitments").CommitmentSettingsDTO }> {
  return apiFetch("/api/backstage/commitments/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

// ── HQ: Needs you ───────────────────────────────────────────────────────────

export async function getNeedsYou(): Promise<import("@/lib/needs-you").NeedsYouDTO> {
  return apiFetch("/api/hq/needs-you");
}

/** Snooze, dismiss or clear one item in your own "Needs you" inbox (§151). */
export async function setNeedsYouHold(
  input:
    | { action: "snooze"; itemKey: string; fingerprint: string; until: string }
    | { action: "dismiss"; itemKey: string; fingerprint: string }
    | { action: "clear"; itemKey: string },
): Promise<{ itemKey: string; state: "snoozed" | "dismissed" | null; until: string | null }> {
  return apiFetch("/api/hq/needs-you/state", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/** A monitor incident: acknowledge it, or post an update (the Monitors board's own route). */
export async function actOnMonitorIncident(
  slug: string,
  incidentId: string,
  body:
    | { action: "acknowledge" }
    | { action: "update"; status: import("@/lib/monitor-incidents").IncidentStatus; message: string; isPublic: boolean },
): Promise<import("@/lib/monitor-incidents").IncidentDTO> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/wiki/monitors/incidents/${encodeURIComponent(incidentId)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Foreman's own dismiss / mute / clear (Settings → Foreman's route). */
export async function actOnForemanFindings(input: { findingKeys: string[]; action: "dismiss" | "mute" | "clear" }): Promise<unknown> {
  return apiFetch("/api/foreman/findings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

// ── Money (Super Admins + clients.viewFinancials) ──────────────────────────

export async function getMoney(): Promise<import("@/lib/money").MoneySummary> {
  return apiFetch("/api/money");
}

// ── Achievements (your own only) ───────────────────────────────────────────

export async function getMyAchievements(): Promise<{ achievements: import("@/lib/achievements").AchievementProgress[] }> {
  return apiFetch("/api/me/achievements");
}

// ── Client delivery timeline + weekly update (Portal) ──────────────────────────

export async function getDeliveryTimeline(
  slug: string,
  weeks = 8,
): Promise<import("@/lib/client-delivery-timeline").LoadedTimeline> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/delivery-timeline?weeks=${weeks}`);
}

export async function draftWeeklyUpdateApi(
  slug: string,
  body: { week: "this" | "last"; regenerate?: boolean },
): Promise<import("@/lib/weekly-update").WeeklyUpdateResult> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/weekly-update`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// ── Projects (CLAUDE.md §150) ──────────────────────────────────────────────────

type ProjectsResponse = {
  projects: import("@/types/projects").ProjectDTO[];
  documents: import("@/types/projects").LinkableDocument[] | null;
  canSeeMoney: boolean;
};

export type ProjectBody = {
  name?: string;
  status?: import("@/lib/project-budget").ProjectStatus;
  startDate?: string;
  endDate?: string | null;
  documentId?: string | null;
  budgetAmount?: number | null;
  budgetCurrency?: string | null;
  featureBlockIds?: string[];
};

export async function getClientProjects(slug: string, opts: { documents?: boolean } = {}): Promise<ProjectsResponse> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/projects${opts.documents ? "?documents=1" : ""}`);
}

export async function getClientProject(slug: string, id: string): Promise<{ project: import("@/types/projects").ProjectDetailDTO }> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/projects/${encodeURIComponent(id)}`);
}

export async function createClientProject(
  slug: string,
  body: ProjectBody & { name: string; startDate: string },
): Promise<{ project: import("@/types/projects").ProjectDetailDTO }> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/projects`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function updateClientProject(
  slug: string,
  id: string,
  body: ProjectBody,
): Promise<{ project: import("@/types/projects").ProjectDetailDTO }> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/projects/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function archiveClientProject(slug: string, id: string): Promise<{ ok: true }> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/projects/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function getMoneyProjects(): Promise<{ projects: import("@/types/projects").ProjectBudgetRow[] }> {
  return apiFetch("/api/money/projects");
}

// ── Integrations (CLAUDE.md §193) ────────────────────────────────────────────────────────────────

const integrationsPath = (slug: string, id?: string) => `/api/clients/${encodeURIComponent(slug)}/integrations${id ? `/${encodeURIComponent(id)}` : ""}`;

export async function getClientIntegrations(slug: string): Promise<import("@/types/integrations").IntegrationsResponse> {
  return apiFetch(integrationsPath(slug));
}

/** Every client's work that needs a look (§482). */
export async function getClientWork(): Promise<import("@/types/client-work").ClientWorkResponse> {
  return apiFetch("/api/client-work");
}

export type AddIntegrationBody =
  | { provider: import("@/lib/integrations/providers").LinkedProviderId; connectionId?: string }
  | { provider: "PUSH"; name?: string; connectionId?: string }
  | { provider: "AI"; name?: string; links: string[]; text?: string; brief?: string };

export async function addClientIntegration(
  slug: string,
  body: AddIntegrationBody,
): Promise<{ connection: import("@/types/integrations").IntegrationConnectionDTO; connectUrl: string | null }> {
  return apiFetch(integrationsPath(slug), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

export async function removeClientIntegration(slug: string, id: string): Promise<{ ok: true }> {
  return apiFetch(`${integrationsPath(slug, id)}?remove=1`, { method: "DELETE" });
}

export async function setIntegrationStatuses(slug: string, id: string, statusNames: import("@/lib/integrations/status-map").SeenStatus[]): Promise<{ connection: import("@/types/integrations").IntegrationConnectionDTO }> {
  return apiFetch(integrationsPath(slug, id), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ statusNames }) });
}

export async function getIntegrationColumns(slug: string, id: string): Promise<import("@/lib/integrations/columns").ColumnsResponse> {
  return apiFetch(`${integrationsPath(slug, id)}/columns`);
}

export async function setIntegrationColumns(slug: string, id: string, columns: import("@/lib/integrations/columns").Choices): Promise<{ connection: import("@/types/integrations").IntegrationConnectionDTO }> {
  return apiFetch(integrationsPath(slug, id), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ columns }) });
}

export async function getIntegrationPeople(slug: string, id: string): Promise<import("@/lib/integrations/people").PeopleResponse> {
  return apiFetch(`${integrationsPath(slug, id)}/people`);
}

export async function setIntegrationPeople(slug: string, id: string, people: { userId: string; id: string | null }[]): Promise<{ connection: import("@/types/integrations").IntegrationConnectionDTO }> {
  return apiFetch(integrationsPath(slug, id), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ people }) });
}

export async function setIntegrationSending(slug: string, id: string, sendChanges: boolean): Promise<{ connection: import("@/types/integrations").IntegrationConnectionDTO }> {
  return apiFetch(integrationsPath(slug, id), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sendChanges }) });
}

export async function getCardIntegration(taskId: string): Promise<import("@/types/integrations").CardIntegration> {
  return apiFetch(`/api/tasks/${encodeURIComponent(taskId)}/integration`);
}

export async function addCardToTool(taskId: string, connectionId: string): Promise<import("@/types/integrations").CardIntegration> {
  return apiFetch(`/api/tasks/${encodeURIComponent(taskId)}/integration`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ connectionId }) });
}

export async function getIntegrationReviews(slug: string, id: string, page: number): Promise<import("@/types/integrations").IntegrationReviewPage> {
  return apiFetch(`${integrationsPath(slug, id)}/reviews?page=${page}`);
}

export async function decideIntegrationReviews(
  slug: string,
  id: string,
  decisions: import("@/types/integrations").ReviewDecision[],
): Promise<import("@/types/integrations").ReviewOutcome> {
  return apiFetch(`${integrationsPath(slug, id)}/reviews`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decisions }) });
}

export async function syncClientIntegration(slug: string, id: string): Promise<{ status: "synced"; stats: import("@/types/integrations").IntegrationSyncStats }> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/integrations/${encodeURIComponent(id)}/sync`, { method: "POST" });
}

export async function disconnectClientIntegration(slug: string, id: string): Promise<{ ok: true }> {
  return apiFetch(`/api/clients/${encodeURIComponent(slug)}/integrations/${encodeURIComponent(id)}`, { method: "DELETE" });
}
