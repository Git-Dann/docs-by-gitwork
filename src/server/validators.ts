import { COLUMN_FIELDS, COLUMN_NAME_MAX, type ColumnField } from "@/lib/integrations/columns";
import { MAX_HEAD, MAX_ITEMS, MAX_SLIDES, PACK_IDS, SCENE_KINDS, type PackId, type SceneKind } from "@/lib/social/scenes";
import { KEY_DATE_LIMITS, isRealDay } from "@/lib/wiki-board-key-dates";
import { SUITE_TEMPLATE_IDS } from "@/lib/press-suite";
import { SuiteItemsSchema } from "@/lib/press-billing";
import { z } from "zod";
import { HANDBOOK_LIMITS } from "@/lib/handbook";
import { COLLECT_LIMITS } from "@/lib/integrations/collect";
import { LINKED_PROVIDERS } from "@/lib/integrations/providers";
import { RELEASE_LIMITS, safeReleaseDocUrl } from "@/lib/tasks/releases";
import { PROJECT_LIMITS, PROJECT_STATUSES } from "@/lib/project-budget";
import {
  HANDOVER_ITEM_KINDS,
  HANDOVER_ITEM_STATUSES,
  HANDOVER_STATUSES,
} from "@/types/handover";
import { MAX_PLATFORM_LINKS } from "@/lib/platform-links";
import { LAUNCHPAD_LINK_ERROR, safeLaunchpadLink } from "@/lib/launchpad/field-types";
import { normalizeGithubRepo } from "@/lib/github";
import { DOCUMENT_TYPES } from "@/types/proposal";
import { PRESS_COVERS } from "@/types/proposal";
import { LEAD_STAGES } from "@/lib/crm/lead-stage-engine";
import { ESTIMATE_LIMITS } from "@/lib/wiki-estimates";
import { COMPARISON_LIMITS as CMP } from "@/lib/wiki-comparisons";
import { BOARD_EDIT_TYPES, BOARD_LIMITS, CLIENT_CARD_TYPES, FEEDBACK_ACTIONS } from "@/lib/wiki-board";
import { BOARD_LIST_MAX, TIERS } from "@/lib/tasks/product-cards";
import { withoutTracking } from "@/lib/pulse-clean-url";
import { normaliseGa4PropertyId, normaliseSearchConsoleSite } from "@/lib/ai-search";
import {
  LIST_AREA_MAX,
  LIST_COLORS,
  LIST_NAME_MAX,
  LIST_SYMBOL_MAX,
  LIST_SYMBOL_RE,
  MAX_REORDER_IDS,
} from "@/lib/commitments";
import { AI_ANSWER_LIMITS, AI_ENGINE_IDS, normaliseBrandName, normaliseDomain } from "@/lib/ai-answers";

export const documentStatusSchema = z.enum([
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

export const sectionSchema = z.object({
  id: z.string().optional(),
  key: z.string(),
  title: z.string().default(""),
  description: z.string().optional(),
  sortOrder: z.number().int().nonnegative(),
  isVisible: z.boolean(),
  data: z.record(z.string(), z.unknown()).or(z.array(z.unknown())),
  // Presenter-only notes (presentation mode). Optional; empty/whitespace allowed.
  speakerNotes: z.string().optional(),
  // Per-section text scale (S / M / L). Applied as a CSS zoom on the section wrapper.
  fontSize: z.enum(["sm", "base", "lg"]).optional(),
});

export const costLineItemSchema = z.object({
  id: z.string().optional(),
  category: z.string().default(""),
  itemName: z.string().default(""),
  description: z.string().optional(),
  quantity: z.number().nonnegative(),
  unitCost: z.number().nonnegative(),
  subtotal: z.number().nonnegative().optional(),
  costKind: z.enum(["ONE_OFF", "RECURRING"]),
  sortOrder: z.number().int().nonnegative(),
});

export const costTeamAllocationSchema = z.object({
  id: z.string(),
  teamMemberName: z.string(),
  role: z.string(),
  techStack: z.string(),
  monthsRequired: z.number().nonnegative(),
  dayRate: z.number().nonnegative().nullable().optional(),
  monthlyRate: z.number().nonnegative().nullable().optional(),
  totalCost: z.number().nonnegative().nullable().optional(),
  included: z.boolean(),
});

export const paymentScheduleRowSchema = z.object({
  id: z.string(),
  timelinePhaseId: z.string().optional(),
  phaseLabel: z.string().optional(),
  phaseDuration: z.string().optional(),
  phaseTotal: z.number().nonnegative().nullable().optional(),
  action: z.string(),
  periodCovered: z.string(),
  paymentPercent: z.number().nonnegative().nullable().optional(),
  includedWork: z.string(),
  amount: z.number().nonnegative().nullable().optional(),
});

export const timelinePhaseSchema = z.object({
  id: z.string().optional(),
  name: z.string().default(""),
  duration: z.string().default(""),
  summary: z.string().default(""),
  deliverables: z.array(z.string()),
  sortOrder: z.number().int().nonnegative(),
  viewMode: z.enum(["LIST", "MILESTONE"]),
});

export const linkSchema = z.object({
  id: z.string().optional(),
  label: z.string().min(1),
  url: z.string().min(1),
  type: z.enum([
    "INTERNAL_ROUTE",
    "EXTERNAL_URL",
    "DECK_LINK",
    "DOCUMENT_LINK",
    "EMAIL_LINK",
  ]),
  notes: z.string().optional(),
  sortOrder: z.number().int().nonnegative(),
});

export const ctaSchema = z.object({
  id: z.string().optional(),
  role: z.enum(["PRIMARY", "SECONDARY"]),
  label: z.string().min(1),
  destination: z.string().min(1),
  destinationType: z.enum([
    "INTERNAL_ROUTE",
    "EXTERNAL_URL",
    "DECK_LINK",
    "DOCUMENT_LINK",
    "EMAIL_LINK",
  ]),
  sortOrder: z.number().int().nonnegative(),
});

export const assetSchema = z.object({
  id: z.string().optional(),
  sectionId: z.string().optional(),
  type: z.enum([
    "COVER_IMAGE",
    "SECTION_GRAPHIC",
    "DIAGRAM",
    "LOGO",
    "SCREENSHOT",
  ]),
  title: z.string().min(1),
  url: z.string().min(1),
  altText: z.string().min(1),
  placement: z.string().min(1),
  caption: z.string().optional(),
  size: z.enum(["SMALL", "MEDIUM", "LARGE", "FULL"]),
  alignment: z.enum(["LEFT", "CENTER", "RIGHT", "FULL"]),
  sortOrder: z.number().int().nonnegative(),
});

export const metadataSchema = z.object({
  client: z.string(),
  owner: z.string(),
  expiryDate: z.string().optional(),
  version: z.string(),
  notes: z.string().optional(),
  internalComments: z.string().optional(),
  productSignOff: z.boolean(),
  techSignOff: z.boolean(),
  approvalChecked: z.boolean(),
  approvalTrackEnabled: z.boolean().optional(),
  // Per-document render theme. MUST be listed here: Zod strips unknown keys, so while this was
  // missing the theme toggle appeared to do nothing — the switch updated the local draft, then the
  // save dropped it and the next refetch reverted the document. Keep in sync with DocTheme.
  docTheme: z.enum(["gitwork", "foundry"]).optional(),
});

const requiredTrimmedString = z.string().trim().min(1);
const currencyCodeSchema = z
  .string()
  .trim()
  .length(3)
  .transform((value) => value.toUpperCase());

export const rateBillingPeriodSchema = z.enum(["DAY", "WEEK", "MONTH"]);
export const pipelineStatusSchema = z.enum([
  "SOURCED",
  "INVITED",
  "ASSESSMENT_IN_PROGRESS",
  "CODECLEAR_COMPLETE",
  "PLACED",
  "RECHECK_DUE",
]);
export const codeClearTierSchema = z.enum(["TIER_1", "TIER_2", "TIER_3"]);
export const identityConfidenceSchema = z.enum(["HIGH", "MEDIUM", "LOW", "PENDING"]);
export const candidateSignalSourceSchema = z.enum([
  "GITHUB",
  "LINKEDIN",
  "CV",
  "PORTFOLIO",
  "INTERVIEW",
  "REFERENCE",
  "ASSESSMENT",
]);

export const rateCardPersonCreateSchema = z.object({
  name: requiredTrimmedString,
  area: requiredTrimmedString,
  sourceRate: z.coerce.number().positive(),
  sourceCurrencyCode: currencyCodeSchema,
  billingPeriod: rateBillingPeriodSchema.default("MONTH"),
});

export const workspaceClientStatusSchema = z.enum([
  "PENDING_REVIEW",
  "ACTIVE",
  "ARCHIVED",
  "LEAD",
  "INACTIVE",
]);

export const leadStageSchema = z.enum(LEAD_STAGES);

export const clientEngagementTypeSchema = z.enum([
  "FIXED_SCOPE",
  "PHASED",
  "ROLLING",
  "RETAINER",
]);

export const touchpointTypeSchema = z.enum(["CALL", "EMAIL", "MEETING", "NOTE"]);

/** Optional ISO date string (or empty/null to clear) coerced through trim. */
const optionalDateString = z.string().trim().nullable().optional();

const clientContactFields = {
  website: z.string().trim().optional(),
  addressLine1: z.string().trim().optional(),
  addressLine2: z.string().trim().optional(),
  city: z.string().trim().optional(),
  postcode: z.string().trim().optional(),
  country: z.string().trim().optional(),
  notes: z.string().trim().optional(),
  primaryContactName: z.string().trim().optional(),
  primaryContactEmail: z.string().trim().optional(),
  primaryContactPhone: z.string().trim().optional(),
  googleDriveFolderUrl: z.string().trim().optional(),
  clickupUrl: z.string().trim().optional(),
  slackChannelId: z.string().trim().optional(),
  slackInternalChannelId: z.string().trim().optional(),
  slackInternalChannelName: z.string().trim().optional(),
  slackExternalChannelId: z.string().trim().optional(),
  slackExternalChannelName: z.string().trim().optional(),
  legalCompanyName: z.string().trim().optional(),
  companyNumber: z.string().trim().optional(),
  vatNumber: z.string().trim().optional(),
  retainerDays: z.coerce.number().int().min(0).max(31).nullable().optional(),
  retainerDaysUsed: z.coerce.number().int().min(0).max(31).nullable().optional(),
  // Engagement structure + project end date — optional/clearable.
  engagementType: clientEngagementTypeSchema.nullable().optional(),
  endDate: optionalDateString,
  // Lead (status LEAD) + paused-client (status INACTIVE) fields — all optional/clearable.
  leadSource: z.string().trim().nullable().optional(),
  leadStage: leadStageSchema.nullable().optional(),
  leadFollowUpAt: optionalDateString,
  leadValue: z.coerce.number().int().min(0).max(100_000_000).nullable().optional(),
  leadValueCurrency: z.string().trim().max(3).nullable().optional(),
  resumeAt: optionalDateString,
  pauseNote: z.string().trim().nullable().optional(),
};

export const clientCreateSchema = z.object({
  name: requiredTrimmedString,
  logoUrl: z.string().trim().url().optional(),
  /** Initial status — omit for a normal ACTIVE client; pass "LEAD" from "Add lead". */
  status: workspaceClientStatusSchema.optional(),
  ...clientContactFields,
  /** Phase 3: optionally provision Slack channels for this client at create time.
   *  Failure to provision NEVER blocks client creation — the error lands on
   *  `WorkspaceClient.slackProvisionError` and the Edit modal shows a retry button. */
  createInternalChannel: z.boolean().optional(),
  createExternalChannel: z.boolean().optional(),
  externalInviteeEmail: z.string().trim().email().optional(),
  customInternalName: z.string().trim().optional(),
  customExternalName: z.string().trim().optional(),
});

export const clientUpdateSchema = z
  .object({
    name: requiredTrimmedString.optional(),
    // "" takes the logo off.
    logoUrl: z.string().trim().url().or(z.literal("")).optional(),
    ...clientContactFields,
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one client field is required.",
  });

export const clientPlatformCreateSchema = z.object({
  name: requiredTrimmedString,
  platformType: z.string().trim().optional(),
  url: z.string().trim().optional(),
  stagingUrl: z.string().trim().optional(),
  repoUrl: z.string().trim().optional(),
  // Encrypted at rest (AES-256-GCM). Omit on update to leave existing creds untouched.
  username: z.string().optional(),
  password: z.string().optional(),
  notes: z.string().trim().optional(),
  previewImageUrl: z.string().optional(),
  featuredInWiki: z.boolean().optional(),
  /** `YYYY-MM-DD`, or "" to clear. The next thing on this platform that renews or expires. */
  renewsOn: z
    .string()
    .trim()
    .regex(/^(\d{4}-\d{2}-\d{2})?$/, "Use a date like 2026-11-30.")
    .optional(),
  /** What renews on that date — "Domain", "Apple developer account". */
  renewalNote: z.string().trim().max(80).optional(),
  /**
   * Extra links a client provides beyond production/staging/repo — a ClickUp
   * board, a Figma file. Scheme-checked again server-side by
   * normalisePlatformLinks: these are rendered as anchors, so a stored
   * `javascript:` URL would be script execution on click.
   */
  links: z
    .array(z.object({ label: z.string().trim().max(60).optional(), url: z.string().trim() }))
    .max(MAX_PLATFORM_LINKS)
    .optional(),
});

// Product team = ordered list of workspace-member User ids shown on the wiki header.
export const clientProductTeamSchema = z.object({
  userIds: z.array(z.string().cuid()).max(20),
});

export const clientPlatformUpdateSchema = clientPlatformCreateSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one platform field is required.",
  });

// A platform "login" (credential set). username/password encrypted at rest.
export const platformLoginCreateSchema = z.object({
  label: z.string().trim().optional(),
  username: z.string().optional(),
  password: z.string().optional(),
});

export const platformLoginUpdateSchema = z
  .object({
    label: z.string().trim().nullable().optional(),
    username: z.string().optional(),
    password: z.string().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field is required.",
  });

export const clientDesignCreateSchema = z.object({
  name: requiredTrimmedString,
  url: z.string().trim().optional(),
  notes: z.string().trim().optional(),
  previewImageUrl: z.string().optional(),
});

export const clientDesignUpdateSchema = clientDesignCreateSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one design field is required.",
  });

export const clientDocumentLinkCreateSchema = z.object({
  name: requiredTrimmedString,
  url: z.string().trim().url("Enter a valid document URL (including https://)."),
  notes: z.string().trim().optional(),
});

export const clientDocumentLinkUpdateSchema = clientDocumentLinkCreateSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field is required.",
  });

/** §430: PATCH /api/study/studies/[id]. No `status`: only the runner moves a study's status. */
export const studyUpdateSchema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  problemStatement: z.string().max(20_000).optional(),
  researchGoals: z.array(z.string().max(2_000)).max(50).optional(),
  sessionMode: z.enum(["ONE_ON_ONE", "GROUP"]).optional(),
  selectedPersonaIds: z.array(z.string().min(1).max(100)).max(50).optional(),
  workspaceClientId: z.string().trim().min(1).nullable().optional(),
});

export const proofCreateSchema = z.object({
  title: z.string().trim().min(1),
  markdown: z.string().optional(),
  proposalId: z.string().cuid().nullable().optional(),
});

export const proofUpdateSchema = z
  .object({
    proposalId: z.string().cuid().nullable().optional(),
    touch: z.boolean().optional(),
    archived: z.boolean().optional(),
    title: z.string().trim().min(1).optional(),
    markdown: z.string().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one proof field is required.",
  });

export const rateCardPersonUpdateSchema = z
  .object({
    name: requiredTrimmedString.optional(),
    area: requiredTrimmedString.optional(),
    sourceRate: z.coerce.number().positive().optional(),
    sourceCurrencyCode: currencyCodeSchema.optional(),
    billingPeriod: rateBillingPeriodSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one rate card field is required.",
  });

const optionalTrimmedString = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => {
    if (value === undefined) {
      return undefined;
    }

    if (value === null) {
      return null;
    }

    const trimmed = value.trim();
    return trimmed.length ? trimmed : null;
  });

const scoreMetricSchema = z.coerce.number().min(0).max(100);
const githubHandleSchema = requiredTrimmedString.transform((value) =>
  value.replace(/^@+/, ""),
);

// Shared by create + update: the validation-product fields beyond the
// original lightweight pipeline. URLs are accepted as plain strings (not
// strict z.string().url()) so legacy data with bare domains still validates.
const candidateOriginSchema = z.enum(["INTERNAL", "EXTERNAL"]);
const candidateDevGroupSchema = z.enum(["BENCH", "PRO_BONO"]);
const candidateAvailabilitySchema = z.enum(["AVAILABLE", "ENGAGED", "UNAVAILABLE"]);

export const candidateCreateSchema = z.object({
  name: requiredTrimmedString,
  githubHandle: githubHandleSchema,
  email: optionalTrimmedString,
  primaryStack: requiredTrimmedString,
  techStacks: z.array(requiredTrimmedString).min(1).optional(),
  signalSources: z.array(candidateSignalSourceSchema).min(1).optional(),
  location: optionalTrimmedString,
  bio: optionalTrimmedString,
  wikiBio: z.string().trim().max(25, "Wiki bio must be 25 characters or fewer").nullable().optional(),
  // Allow admin to set tier on create (will be overwritten by the derived
  // value once a score lands unless tierManualOverride is also set).
  tier: codeClearTierSchema.default("TIER_3"),
  tierManualOverride: codeClearTierSchema.nullable().optional(),
  rateCardPersonId: z.string().cuid().nullable().optional(),
  origin: candidateOriginSchema.default("INTERNAL"),
  devGroup: candidateDevGroupSchema.default("BENCH"),
  published: z.boolean().optional(),
  linkedinUrl: optionalTrimmedString,
  cvUrl: optionalTrimmedString,
  portfolioUrl: optionalTrimmedString,
  yearsExperience: z.coerce.number().int().min(0).max(60).nullable().optional(),
  hourlyRate: z.coerce.number().min(0).nullable().optional(),
  currency: z
    .string()
    .trim()
    .length(3)
    .transform((value) => value.toUpperCase())
    .nullable()
    .optional(),
  timezone: optionalTrimmedString,
  availability: candidateAvailabilitySchema.nullable().optional(),
});

export const candidateUpdateSchema = z
  .object({
    name: optionalTrimmedString,
    githubHandle: githubHandleSchema.optional(),
    email: optionalTrimmedString,
    primaryStack: optionalTrimmedString,
    techStacks: z.array(requiredTrimmedString).optional(),
    signalSources: z.array(candidateSignalSourceSchema).optional(),
    location: optionalTrimmedString,
    bio: optionalTrimmedString,
    wikiBio: z.string().trim().max(25, "Wiki bio must be 25 characters or fewer").nullable().optional(),
    status: pipelineStatusSchema.optional(),
    tier: codeClearTierSchema.optional(),
    tierManualOverride: codeClearTierSchema.nullable().optional(),
    rateCardPersonId: z.string().cuid().nullable().optional(),
    recheckDueAt: z.coerce.date().nullable().optional(),
    origin: candidateOriginSchema.optional(),
    devGroup: candidateDevGroupSchema.optional(),
    published: z.boolean().optional(),
    linkedinUrl: optionalTrimmedString,
    cvUrl: optionalTrimmedString,
    portfolioUrl: optionalTrimmedString,
    yearsExperience: z.coerce.number().int().min(0).max(60).nullable().optional(),
    hourlyRate: z.coerce.number().min(0).nullable().optional(),
    currency: z
      .string()
      .trim()
      .length(3)
      .transform((value) => value.toUpperCase())
      .nullable()
      .optional(),
    timezone: optionalTrimmedString,
    availability: candidateAvailabilitySchema.nullable().optional(),
    requestSignalSource: candidateSignalSourceSchema.optional(),
    scrapeSignalSource: candidateSignalSourceSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one candidate field is required.",
  });

/** TechStack create/update — admin-only endpoint inputs. */
export const techStackCreateSchema = z.object({
  name: requiredTrimmedString,
  category: optionalTrimmedString,
  color: optionalTrimmedString,
});

export const techStackUpdateSchema = techStackCreateSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field is required.",
  });

/** Bulk-import — accepts a small array of candidate rows with permissive
 *  field types so an upstream CSV → JSON helper can hand them straight here. */
export const candidateBulkImportSchema = z.object({
  candidates: z
    .array(
      z.object({
        name: requiredTrimmedString,
        githubHandle: githubHandleSchema,
        primaryStack: requiredTrimmedString,
        techStacks: z.array(requiredTrimmedString).optional(),
        email: optionalTrimmedString,
        linkedinUrl: optionalTrimmedString,
        cvUrl: optionalTrimmedString,
        portfolioUrl: optionalTrimmedString,
        yearsExperience: z.coerce.number().int().min(0).max(60).optional(),
        hourlyRate: z.coerce.number().min(0).optional(),
        currency: z.string().trim().length(3).optional(),
        timezone: optionalTrimmedString,
        location: optionalTrimmedString,
        bio: optionalTrimmedString,
      }),
    )
    .min(1)
    .max(500),
  origin: candidateOriginSchema.default("EXTERNAL"),
});

export const candidateBulkUpdateSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("MOVE_STAGE"),
    ids: z.array(z.string().cuid()).min(1),
    status: pipelineStatusSchema,
  }),
  z.object({
    action: z.literal("FLAG_RECHECK"),
    ids: z.array(z.string().cuid()).min(1),
    recheckDueAt: z.coerce.date().optional(),
  }),
  z.object({
    // Bulk move between Bench / Off Bench. Gated to ADMIN+ in the
    // route handler — not exposed to staff/dev roles.
    action: z.literal("SET_DEV_GROUP"),
    ids: z.array(z.string().cuid()).min(1),
    devGroup: z.enum(["BENCH", "PRO_BONO"]),
  }),
]);

export const candidateNoteSchema = z.object({
  body: requiredTrimmedString,
});

export const candidateScoreSchema = z
  .object({
    technicalDepth: scoreMetricSchema.optional(),
    codeQuality: scoreMetricSchema.optional(),
    aiFluency: scoreMetricSchema.optional(),
    deliveryReadiness: scoreMetricSchema.optional(),
    identityConfidence: identityConfidenceSchema.optional(),
    taskScore: scoreMetricSchema.nullable().optional(),
    taskTimeSeconds: z.coerce.number().int().min(0).nullable().optional(),
    taskAiReview: optionalTrimmedString,
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one score field is required.",
  });

export const proposalCreateSchema = z.object({
  title: z.string().min(1).default("Untitled Proposal"),
  clientName: z.string().optional(),
  clientId: z.string().cuid().optional(),
  productName: z.string().optional(),
  templateId: z.string().optional(),
  // Document type for the new record. Defaults to PROPOSAL at the API layer if omitted, so
  // existing callers (legacy "New document" flow that didn't know about types) still work.
  // Derived from DOCUMENT_TYPES, never re-typed: this list sat one release behind the Prisma enum
  // and rejected every PRESS and GRID create with "Invalid option" (§199).
  documentType: z.enum(DOCUMENT_TYPES).optional(),
  // DECK only — the starting deck's slug (src/lib/deck-templates.ts). Recorded on
  // metadata.deckTemplate; the Deck app materialises the slides on first open.
  deckTemplate: z.string().trim().max(64).optional(),
  // PRESS only — which front cover the starting .docx is built with (§213). Defaults to the
  // house `light` cover.
  pressCover: z.enum(PRESS_COVERS).optional(),
  /** A business-suite template (§337): a Press document written from the template, Admin+ only. */
  pressSuite: z.enum(SUITE_TEMPLATE_IDS).optional(),
  /** Priced lines for a suite quote or invoice (§340). */
  pressSuiteMoney: z.object({ items: SuiteItemsSchema, vatRate: z.number().min(0).max(100) }).optional(),
});

export const supportClientCreateSchema = z.object({
  name: requiredTrimmedString,
  slug: z.string().trim().min(1),
  status: z.enum(["active", "inactive"]).optional(),
  supportDaysPerMonth: z.coerce.number().int().positive().optional(),
  supportDaysUsed: z.coerce.number().int().nonnegative().optional(),
  reportingRecipient: z.string().trim().optional(),
  reportDueDay: z.coerce.number().int().min(1).max(31).optional(),
  workspaceClientId: z.string().cuid().optional(),
});

// Optional repo-scope inputs shared by create + update. When the placement is
// linked to a ClientPlatform, these define what part of that platform's repo
// the dev is responsible for, for the scoped GitHub validation scan.
const placementRepoScopeFields = {
  clientPlatformId: z.string().cuid().nullable().optional(),
  repoPaths: z.array(z.string().trim().min(1)).max(20).optional(),
  repoBranch: z
    .union([z.string().trim().min(1), z.literal(""), z.null()])
    .optional()
    .transform((value) => (value === "" || value === undefined ? undefined : value)),
};

/** End dates are days ("2026-12-24" is stored as that midnight), so the day they start is fine. */
export function endsBeforeStart(start: Date | null | undefined, end: Date | null | undefined): boolean {
  if (!start || !end) return false;
  return end.toISOString().slice(0, 10) < start.toISOString().slice(0, 10);
}
const placementDates = { message: "The end date is before the start.", path: ["endDate"] };

export const placementCreateSchema = z.object({
  clientId: z.string().cuid().optional(),
  clientName: requiredTrimmedString,
  projectName: requiredTrimmedString,
  startDate: z.coerce.date(),
  endDate: z.coerce.date().nullable().optional(),
  // Daily allocation. Defaults to 100 (= full day). 50 = half-day.
  allocationPercent: z.coerce.number().int().min(1).max(100).optional(),
  notes: optionalTrimmedString,
  ...placementRepoScopeFields,
}).refine((value) => !endsBeforeStart(value.startDate, value.endDate), placementDates);

// Update an existing placement. Superset of fields — iOS "schedule off"
// just sends { endDate }, the web edit form sends the full set. All fields
// optional individually; the refine guarantees at least one is provided.
export const placementUpdateSchema = z
  .object({
    clientId: z.string().cuid().nullable().optional(),
    clientName: requiredTrimmedString.optional(),
    projectName: requiredTrimmedString.optional(),
    startDate: z.coerce.date().optional(),
    endDate: z.coerce.date().nullable().optional(),
    allocationPercent: z.coerce.number().int().min(1).max(100).optional(),
    notes: optionalTrimmedString,
    ...placementRepoScopeFields,
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one placement field is required.",
  });

// Used by the Code roster's per-dev "Current client" dropdown.
// Pass clientId to assign, omit (or pass null) to unassign.
export const currentClientUpdateSchema = z.object({
  clientId: z.string().cuid().nullable().optional(),
});

// Multi-client version. Empty array → unassigned everywhere. The endpoint
// closes any open placement whose clientId isn't in this list and opens new
// placements for ids that don't have one open yet.
export const currentClientsUpdateSchema = z.object({
  clientIds: z.array(z.string().cuid()).max(20),
});

/** PUT /api/documents/[id]/access: who inside the workspace may open a document (§279). */
export const documentAccessSchema = z.object({
  visibility: z.enum(["PRIVATE", "SHARED", "WORKSPACE"]),
  // Only read for SHARED. Capped well above any team, so a bad client can't send a huge list.
  memberIds: z.array(z.string().min(1)).max(200).default([]),
});

export const proposalUpdateSchema = z.object({
  title: z.string().optional(),
  status: documentStatusSchema.optional(),
  productName: z.string().optional(),
  clientName: z.string().optional(),
  clientId: z.union([z.string().cuid(), z.literal(""), z.null()]).transform((val) => (val === "" ? null : val)).optional(),
  summary: z.string().optional(),
  version: z.string().optional(),
  expiresAt: z.string().nullable().optional(),
  metadata: metadataSchema.partial().optional(),
  exportSettings: z.record(z.string(), z.unknown()).optional(),
  sections: z.array(sectionSchema).optional(),
  costLineItems: z.array(costLineItemSchema).optional(),
  timelinePhases: z.array(timelinePhaseSchema).optional(),
  links: z.array(linkSchema).optional(),
  ctas: z.array(ctaSchema).optional(),
  assets: z.array(assetSchema).optional(),
  // P0.4 + P5.18
  labels: z.array(z.string().min(1).max(40)).max(20).optional(),
  parentId: z.string().nullable().optional(),
});

export const proposalCostingSchema = z.object({
  costLineItems: z.array(costLineItemSchema),
  currency: z.enum(["GBP", "USD", "EUR"]).optional(),
  // A percentage. Clamped rather than refused (§430): the total already treated anything over 100
  // as 100, and refusing would stop an older document that stored more from saving its costing.
  discount: z.number().nonnegative().transform((v) => Math.min(v, 100)).optional(),
  taxRate: z.number().min(0).max(100).optional(),
  monthlyCostSummary: z.string().optional(),
  durationSummary: z.string().optional(),
  totalCostLabel: z.string().optional(),
  supportingNarrative: z.string().optional(),
  paymentScheduleIntro: z.string().optional(),
  paymentTerms: z.string().optional(),
  vatNotice: z.string().optional(),
  ipTransferNotice: z.string().optional(),
  teamAllocations: z.array(costTeamAllocationSchema).optional(),
  paymentSchedule: z.array(paymentScheduleRowSchema).optional(),
  additionalNotes: z.array(z.string()).optional(),
  assignmentTimelineMode: z.record(z.string(), z.enum(["DEFAULT", "MANUAL"])).optional(),
});

export const proposalTimelineSchema = z.object({
  timelinePhases: z.array(timelinePhaseSchema),
  viewMode: z.enum(["LIST", "MILESTONE"]).optional(),
});

export const proposalEngagementSchema = z.object({
  ctas: z.array(ctaSchema),
  links: z.array(linkSchema),
});

export const proposalExportSchema = z.object({
  format: z.enum(["PRINT", "PDF", "SHARE_LINK"]).default("PRINT"),
  settings: z.record(z.string(), z.unknown()).optional(),
});

export const pulseScanInputTypeSchema = z.enum(["URL", "GITHUB_REPO", "FREE_TEXT"]);

export const pulseScanCreateSchema = z
  .object({
    projectName: z.string().trim().min(1).max(200),
    inputType: pulseScanInputTypeSchema,
    // Without the tags a search result or an advert adds, so reports show the page's own address.
    inputUrl: z.string().trim().transform(withoutTracking).optional(),
    // Normalised to canonical `owner/repo` on the way in, so the stored value never
    // depends on what form the user pasted. Rendering can then prefix `github.com/`
    // unconditionally — previously a pasted full URL was stored verbatim and displayed
    // as `github.com/https://github.com/owner/repo`. An unparseable value is left as
    // typed so the refine below still rejects it with a useful message.
    inputGithubRepo: z
      .string()
      .trim()
      .transform((v) => (v === "" ? v : (normalizeGithubRepo(v) ?? v)))
      .optional(),
    inputDescription: z.string().max(10000).optional(),
    platform: z.string().trim().max(50).optional(),
    clientId: z.string().cuid().optional(),
    aiProvider: z.enum(["ANTHROPIC", "OPENAI", "GEMINI", "LOCAL"]).optional(),
    competitorUrls: z.array(z.string().trim().min(1)).max(3).optional(),
    // Jurisdiction codes the product serves (e.g. "EU", "UK", "US", "US-CA"). Validated
    // loosely here; unknown codes are dropped downstream by resolveTargetMarkets().
    targetMarkets: z.array(z.string().trim().min(1).max(16)).max(30).optional(),
    projectDescription: z.string().trim().max(500).optional(),
    testEmail: z.string().email().optional(),
    testPassword: z.string().max(200).optional(),
  })
  .refine(
    (d) => {
      if (d.inputType === "URL") return Boolean(d.inputUrl);
      if (d.inputType === "GITHUB_REPO") return Boolean(d.inputGithubRepo);
      if (d.inputType === "FREE_TEXT") return Boolean(d.inputDescription);
      return false;
    },
    { message: "Input data must match inputType." },
  );

// ─── Client Onboarding ──────────────────────────────────────────────────────

// workspaceClientStatusSchema / leadStageSchema / touchpointTypeSchema are defined above
// `clientContactFields` so the create/update schemas can reference them (TDZ-safe).

export const onboardingLinkCreateSchema = z.object({
  label: z.string().trim().max(200).optional(),
  // Which form to mint from. Omitted → the workspace default form.
  formId: z.string().trim().min(1).max(64).optional(),
});

// Shared: optional + nullable trimmed string — a field can save partial or clear.
const optionalNullableString = z.string().trim().max(2000).nullable().optional();

// Public autosave — answers keyed by field id; the server routes each answer to its
// system column or into the answers JSON using the link's form snapshot. currentStep
// and the billing toggle stay first-class. All optional so a partial step can save.
export const onboardingAutosaveSchema = z
  .object({
    currentStep: z.number().int().min(0).max(50).optional(),
    billingDiffers: z.boolean().optional(),
    answers: z.record(z.string(), z.unknown()).optional(),
  })
  .refine(
    (v) =>
      v.currentStep !== undefined || v.billingDiffers !== undefined || v.answers !== undefined,
    { message: "At least one field is required." },
  );

export const onboardingBankSchema = z.object({
  accountHolder: optionalNullableString,
  bankName: optionalNullableString,
  sortCode: optionalNullableString,
  accountNumber: optionalNullableString,
  iban: optionalNullableString,
  swiftBic: optionalNullableString,
  currency: z
    .string()
    .trim()
    .length(3)
    .toUpperCase()
    .nullable()
    .optional(),
});

export const onboardingSubmitSchema = z.object({
  confirm: z.literal(true),
});

// ─── Onboarding forms (templates) ─────────────────────────────────────────────

const onboardingFieldTypeSchema = z.enum([
  "short_text",
  "long_text",
  "email",
  "phone",
  "url",
  "number",
  "select",
  "multiselect",
  "checkbox",
  "bank_details",
  "static",
]);

const onboardingFieldSchema = z.object({
  id: z.string().trim().min(1).max(64),
  type: onboardingFieldTypeSchema,
  label: z.string().max(300),
  hint: z.string().max(500).optional(),
  placeholder: z.string().max(200).optional(),
  required: z.boolean().optional(),
  systemKey: z.string().trim().max(64).optional(),
  options: z
    .array(z.object({ id: z.string().trim().min(1).max(64), label: z.string().max(200) }))
    .max(40)
    .optional(),
  config: z
    .object({
      width: z.enum(["full", "half"]).optional(),
      default: z.string().max(200).optional(),
      maxLength: z.number().int().positive().max(20000).optional(),
      rows: z.number().int().positive().max(40).optional(),
      transform: z.enum(["upper", "alnum_upper"]).optional(),
      datalist: z.enum(["uk-banks"]).optional(),
      body: z.string().max(4000).optional(),
    })
    .optional(),
  showIf: z
    .object({
      fieldId: z.string().trim().min(1).max(64),
      equals: z.union([z.string(), z.number(), z.boolean()]),
    })
    .optional(),
});

const onboardingStepSchema = z.object({
  id: z.string().trim().min(1).max(64),
  key: z.string().trim().min(1).max(64),
  title: z.string().max(200),
  blurb: z.string().max(2000).optional(),
  fields: z.array(onboardingFieldSchema).max(60),
});

export const onboardingFormStructureSchema = z.object({
  welcome: z.object({
    eyebrow: z.string().max(120).optional(),
    heading: z.string().max(200),
    subheading: z.string().max(300).optional(),
    bullets: z.array(z.string().max(300)).max(8),
    ctaLabel: z.string().max(60).optional(),
  }),
  steps: z.array(onboardingStepSchema).max(20),
  review: z.object({
    blurb: z.string().max(500).optional(),
    legal: z.string().max(1000).optional(),
    agreement: z.string().max(1000).optional(),
  }),
});

export const onboardingFormCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  cloneFromId: z.string().trim().min(1).max(64).optional(),
  structure: onboardingFormStructureSchema.optional(),
});

export const onboardingFormUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    structure: onboardingFormStructureSchema.optional(),
    isDefault: z.boolean().optional(),
    isArchived: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update." });

export const clientStatusUpdateSchema = z.object({
  status: workspaceClientStatusSchema,
  /** Optional when pausing (status INACTIVE): a "pick back up" date + a reason note.
   *  Reactivating to ACTIVE clears both. */
  resumeAt: z.string().trim().nullable().optional(),
  pauseNote: z.string().trim().nullable().optional(),
});

export const touchpointCreateSchema = z.object({
  type: touchpointTypeSchema,
  note: z.string().trim().max(2000).optional(),
  occurredAt: z.string().trim().optional(),
});

// ── Backstage (internal ops): leave + expenses ──────────────────────────

export const leaveTypeSchema = z.enum(["ANNUAL", "SICK", "UNPAID", "OTHER"]);

export const leaveStatusSchema = z.enum([
  "PENDING",
  "APPROVED",
  "REJECTED",
  "CANCELLED",
]);

const isoDateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}/, "Date must be ISO-8601 (YYYY-MM-DD or full ISO)");

export const leaveRequestInputSchema = z
  .object({
    type: leaveTypeSchema,
    startDate: isoDateString,
    endDate: isoDateString,
    halfDayStart: z.boolean().optional().default(false),
    halfDayEnd: z.boolean().optional().default(false),
    reason: z.string().max(500).optional(),
    countsToAllowance: z.boolean().optional(),
    // Admin-only: file a leave request on behalf of another user
    userId: z.string().cuid().optional(),
  })
  .refine((v) => new Date(v.endDate) >= new Date(v.startDate), {
    message: "endDate must be on or after startDate",
    path: ["endDate"],
  });

export const absenceKindSchema = z.enum(["AWAY", "ILL", "WFH", "APPOINTMENT"]);

// ─── Handover ────────────────────────────────────────────────────────────────
// The four kinds and three statuses are declared once in @/types/handover and
// read here, so a new kind cannot be added to the UI and silently rejected at
// the edge (§43.1's allow-list trap, one layer down).
export const wikiLinkInputSchema = z.object({
  linkedClientId: z.string().cuid(),
  label: z.string().trim().max(80).nullish(),
});

export const handoverInputSchema = z
  .object({
    userId: z.string().cuid().optional(),
    title: z.string().trim().min(1).max(200),
    startsOn: isoDateString,
    endsOn: isoDateString,
    notes: z.string().max(8000).nullish(),
    details: z.string().max(20_000).nullish(),
    status: z.enum(HANDOVER_STATUSES).optional(),
  })
  .refine((v) => v.endsOn >= v.startsOn, {
    message: "The end date is before the start date.",
    path: ["endsOn"],
  });

export const handoverPatchSchema = z.object({
  // Who is away. Missing from the original patch shape, which made it the one
  // field on a handover that could never be corrected after it was created.
  userId: z.string().cuid().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  startsOn: isoDateString.optional(),
  endsOn: isoDateString.optional(),
  notes: z.string().max(8000).nullish(),
  details: z.string().max(20_000).nullish(),
  status: z.enum(HANDOVER_STATUSES).optional(),
});

export const handoverItemInputSchema = z.object({
  kind: z.enum(HANDOVER_ITEM_KINDS),
  title: z.string().trim().min(1).max(300),
  detail: z.string().max(4000).nullish(),
  clientId: z.string().cuid().nullish(),
  ownerUserId: z.string().cuid().nullish(),
  cadence: z.string().max(120).nullish(),
  channel: z.string().max(200).nullish(),
  // A client entry holds paragraphs, so these are generous on purpose — a 4000
  // cap silently truncating somebody's handover note is the worst failure here.
  duties: z.string().max(20_000).nullish(),
  other: z.string().max(20_000).nullish(),
  status: z.enum(HANDOVER_ITEM_STATUSES).optional(),
  orderKey: z.number().int().min(0).max(10_000).optional(),
});

export const handoverItemPatchSchema = handoverItemInputSchema.partial();

export const absenceInputSchema = z
  .object({
    userId: z.string().cuid(),
    kind: absenceKindSchema,
    note: z.string().max(500).optional(),
    // ISO day; defaults to today (UTC) server-side when omitted.
    date: isoDateString.optional(),
    // Last day inclusive (multi-day absence). Omit for a single day.
    endDate: isoDateString.optional(),
    // Slack channel to announce in (optional — absence is still recorded without it).
    channelId: z.string().min(1).max(64).optional(),
    channelName: z.string().max(200).optional(),
    // Cover: a stand-in dev picks up this person's work on ONE client for the period.
    coverUserId: z.string().cuid().optional(),
    coverClientId: z.string().cuid().optional(),
  })
  .refine((v) => !v.coverUserId || Boolean(v.coverClientId), {
    message: "Pick a client for the cover dev to pick up.",
    path: ["coverClientId"],
  })
  .refine((v) => !v.endDate || !v.date || new Date(v.endDate) >= new Date(v.date), {
    message: "endDate must be on or after the start date",
    path: ["endDate"],
  });

export const leaveRequestUpdateSchema = z.object({
  startDate: isoDateString.optional(),
  endDate: isoDateString.optional(),
  type: leaveTypeSchema.optional(),
  halfDayStart: z.boolean().optional(),
  halfDayEnd: z.boolean().optional(),
  reason: z.string().max(500).optional(),
  countsToAllowance: z.boolean().optional(),
});

export const approvalDecisionSchema = z.object({
  note: z.string().max(1000).optional(),
});

export const expenseStatusSchema = z.enum([
  "SUBMITTED",
  "APPROVED",
  "REJECTED",
  "REIMBURSED",
]);

export const expenseCategorySchema = z.enum([
  "TRAVEL",
  "EQUIPMENT",
  "SOFTWARE",
  "MEALS",
  "ACCOMMODATION",
  "OTHER",
]);

export const expenseInputSchema = z.object({
  amount: z.number().positive().max(1_000_000),
  currency: z.string().length(3).default("GBP"),
  category: expenseCategorySchema,
  vendor: z.string().max(120).optional(),
  occurredOn: isoDateString,
  notes: z.string().max(1000).optional(),
  // Admin-only: file an expense on behalf of another user
  userId: z.string().cuid().optional(),
});

export const expenseUpdateSchema = expenseInputSchema.partial().omit({ userId: true });

export const expenseReviewSchema = z.object({
  status: z.enum(["APPROVED", "REJECTED", "REIMBURSED"]),
  note: z.string().max(1000).optional(),
});

export const backstageListQuerySchema = z.object({
  scope: z.enum(["me", "team", "all"]).optional().default("me"),
  status: z.string().optional(),
  limit: z.coerce.number().int().positive().max(200).optional().default(50),
  cursor: z.string().optional(),
});

export const memberCountrySchema = z.object({
  countryCode: z.string().length(2).regex(/^[A-Z]{2}$/, "Must be ISO-3166-1 alpha-2"),
});

export const memberAnnualLeaveSchema = z.object({
  annualLeaveDays: z.number().int().nonnegative().max(366).nullable(),
});

export const backstagePermissionSchema = z.object({
  canApprove: z.boolean(),
});

// ── Tasks (Portal task tracker + daily standups) ─────────────────────────

export const taskStatusSchema = z.enum([
  "BACKLOG",
  "TODO",
  "DOING",
  "IN_REVIEW",
  "UI_DONE",
  "DONE",
]);

export const taskPrioritySchema = z.enum(["LOW", "MEDIUM", "HIGH"]);

export const taskLabelSchema = z.enum(["BACKEND", "FRONTEND", "UI_UX", "RESEARCH", "DESIGN", "SUPPORT"]);

/** Product card fields (src/lib/tasks/product-cards.ts). "" clears, like null. */
const itemTypeSchema = z.union([z.enum(["feature", "subitem", "bug", "feedback"]), z.literal("")]).nullable().optional();
const tierSchema = z.union([z.enum(["free", "premium", "scoping"]), z.literal("")]).nullable().optional();
const cardFields = {
  itemType: itemTypeSchema,
  tier: tierSchema,
  area: z.string().trim().max(80, "Keep the area under 80 characters").nullable().optional(),
  estimateHours: z.number().min(0).max(10_000).nullable().optional(),
  externalRef: z.string().trim().max(120).nullable().optional(),
  /** A named list on the client's board (CLAUDE.md §127). "" or null takes the card out of it. */
  boardList: z.string().trim().max(80, "Keep the list name under 80 characters").nullable().optional(),
  productCardId: z.union([z.string().cuid(), z.literal("")]).nullable().optional(),
};

export const taskInputSchema = z.object({
  clientId: z.string().cuid(),
  title: z.string().min(1).max(200),
  description: z.string().max(10000).optional(),
  acceptanceCriteria: z.string().max(10000).nullable().optional(),
  status: taskStatusSchema.optional().default("BACKLOG"),
  priority: taskPrioritySchema.optional().default("MEDIUM"),
  label: taskLabelSchema.nullable().optional(),
  assigneeIds: z.array(z.string().cuid()).optional(),
  featureBlockId: z.string().cuid().nullable().optional(),
  releaseId: z.string().cuid().nullable().optional(),
  /** The client's project this task belongs to (§150); null takes it out. */
  projectId: z.string().cuid().nullable().optional(),
  parentId: z.string().cuid().nullable().optional(),
  dueDate: isoDateString.nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  ...cardFields,
});

export const taskUpdateSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(10000).nullable().optional(),
  acceptanceCriteria: z.string().max(10000).nullable().optional(),
  status: taskStatusSchema.optional(),
  priority: taskPrioritySchema.optional(),
  label: taskLabelSchema.nullable().optional(),
  assigneeIds: z.array(z.string().cuid()).optional(),
  featureBlockId: z.string().cuid().nullable().optional(),
  releaseId: z.string().cuid().nullable().optional(),
  projectId: z.string().cuid().nullable().optional(),
  dueDate: isoDateString.nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  // Soft-archive toggle: true archives (stamps archivedAt), false unarchives (clears it).
  archived: z.boolean().optional(),
  // Blocked flag: a non-empty string blocks (the client-facing ask); "" or null clears it.
  blockedReason: z.string().max(2000).nullable().optional(),
  /** Flag for follow-up: `{ note? }` flags it, null clears it. */
  flag: z.object({ note: z.string().max(500).nullable().optional() }).nullable().optional(),
  ...cardFields,
});

/**
 * Drag move. The client computes the new fractional `orderKey` as the midpoint
 * between the drop target's neighbours (it already holds the full board), so the
 * server just persists status + key.
 */
export const taskMoveSchema = z.object({
  status: taskStatusSchema,
  orderKey: z.number().finite(),
  /** A custom board column inside `status`, or null/absent for the status column itself. */
  boardColumnId: z.string().max(40).nullish(),
  /** The card it was dropped in front of, if any: places it when the lane's keys must be re-spaced (§430). */
  beforeId: z.string().max(64).nullish(),
});

export const boardColumnsSchema = z.object({
  columns: z
    .array(
      z.object({
        id: z.string().regex(/^col_[a-z0-9]{6,24}$/),
        name: z.string().trim().min(1, "Name the column").max(40),
        stage: z.enum(["BACKLOG", "TODO", "DOING", "IN_REVIEW", "DONE"]),
        isDefault: z.boolean().optional(),
      }),
    )
    .max(12, "A board can have up to 12 extra columns")
    .refine(
      (cols) => {
        const seen = new Set<string>();
        for (const c of cols) {
          if (!c.isDefault) continue;
          if (seen.has(c.stage)) return false;
          seen.add(c.stage);
        }
        return true;
      },
      { message: "Only one column can be the default for each status" },
    ),
});

export const taskCommentSchema = z.object({
  body: z.string().min(1).max(5000),
  /** Also add it to the client's own tool, where they'll read it (§483). Never assumed. */
  toClientTool: z.boolean().optional(),
});

export const taskListQuerySchema = z.object({
  clientId: z.string().cuid().optional(),
  status: taskStatusSchema.optional(),
  // "me" resolves to the caller server-side; a cuid filters to that assignee.
  assigneeId: z.string().optional(),
  sourceMeetingId: z.string().cuid().optional(),
  // "true" → only archived tasks (the Archived tab); default/absent → active only.
  archived: z.enum(["true", "false"]).optional(),
  // Optional safety ceiling on rows returned (dashboard summaries pass this so a
  // user with a huge task list can't pull an unbounded payload). Absent = no cap.
  limit: z.coerce.number().int().positive().max(500).optional(),
  // Cap DONE tasks to those completed within N days (payload trim on long-lived
  // boards). "all" disables the cap so older done tasks load on demand. The route
  // applies a sensible default when absent.
  doneWithinDays: z.union([z.coerce.number().int().min(0).max(3650), z.literal("all")]).optional(),
  // "true" → each task's description too (the CSV download). Boards leave them out.
  descriptions: z.enum(["true", "false"]).optional(),
});

/** Bulk edit — apply one patch (any subset of fields) to many tasks at once. */
export const taskBatchUpdateSchema = z.object({
  ids: z.array(z.string().cuid()).min(1).max(1000),
  patch: z
    .object({
      status: taskStatusSchema.optional(),
      priority: taskPrioritySchema.optional(),
      assigneeIds: z.array(z.string().cuid()).optional(),
      featureBlockId: z.string().cuid().nullable().optional(),
      releaseId: z.string().cuid().nullable().optional(),
      dueDate: isoDateString.nullable().optional(),
      archived: z.boolean().optional(),
      itemType: itemTypeSchema,
      tier: tierSchema,
      area: cardFields.area,
      productCardId: cardFields.productCardId,
    })
    .refine((p) => Object.keys(p).length > 0, { message: "Patch must set at least one field" }),
});

export const taskBatchDeleteSchema = z.object({
  ids: z.array(z.string().cuid()).min(1).max(1000),
});

/**
 * Bulk-create tasks for one client from a single source (e.g. a Pulse scan's
 * priority action plan, or "+ Task" on a failing check). Title-deduped server-side
 * against existing tasks from the same `metadata.source` so re-pushing is idempotent.
 */
export const taskBatchCreateSchema = z.object({
  clientId: z.string().cuid(),
  tasks: z
    .array(
      z.object({
        title: z.string().min(1).max(200),
        description: z.string().max(10000).nullable().optional(),
        status: taskStatusSchema.optional(),
        priority: taskPrioritySchema.optional(),
        metadata: z.record(z.string(), z.unknown()).nullable().optional(),
      }),
    )
    .min(1)
    .max(200),
});

/** CSV import — bulk-create tasks for one client. Names are resolved to ids client-side. */
export const taskImportSchema = z.object({
  /** Rows with an `id` update that task (on this client only) instead of creating one. */
  updateExisting: z.boolean().optional(),
  tasks: z
    .array(
      z.object({
        id: z.string().cuid().optional(),
        title: z.string().min(1).max(200),
        description: z.string().max(10000).nullable().optional(),
        status: taskStatusSchema.optional(),
        priority: taskPrioritySchema.optional(),
        assigneeIds: z.array(z.string().cuid()).optional(),
        featureBlockId: z.string().cuid().nullable().optional(),
        releaseId: z.string().cuid().nullable().optional(),
        dueDate: isoDateString.nullable().optional(),
      }),
    )
    .min(1)
    .max(1000),
});

export const dailyUpdatePushSchema = z.object({
  phase: z.enum(["AM", "PM"]),
  weekPlan: z.string().max(5000).optional(),
  note: z.string().max(2000).optional(),
  // Optional target filter — when a dev's work this phase spans multiple clients,
  // the composer lets them pick which client channel(s) the update posts to.
  // Absent/empty = post to every involved client (unchanged behaviour).
  clientIds: z.array(z.string()).max(100).optional(),
});

// ── Slack push (per-client "Push to Slack" composer + DevOps broadcast) ──────

export const taskCardDetailSchema = z.enum(["TITLES", "TITLES_AND_DESCRIPTIONS"]);
export const projectUpdateStatusGroupSchema = z.enum(["DOING", "DONE", "UPCOMING"]);

export const slackPushPrefsSchema = z.object({
  detail: taskCardDetailSchema,
  statusGroups: z.array(projectUpdateStatusGroupSchema).min(1),
  // Free strings, not cuids — the "none" sentinel (no feature block) is valid.
  excludedCategoryIds: z.array(z.string().max(64)),
  defaultNote: z.string().max(2000).nullable(),
});

export const projectUpdatePushSchema = z.object({
  clientId: z.string().cuid(),
  // Include-list of feature-block ids + the "none" sentinel → not .cuid().
  categoryIds: z.array(z.string().max(64)).optional(),
  statusGroups: z.array(projectUpdateStatusGroupSchema).min(1).optional(),
  detail: taskCardDetailSchema.optional(),
  note: z.string().max(2000).optional(),
  markPhases: z.array(z.enum(["AM", "PM"])).optional(),
  toRollup: z.boolean().optional(),
  saveAsDefaults: z.boolean().optional(),
});

export const broadcastSchema = z.object({
  clientIds: z.array(z.string().cuid()).min(1).max(50),
  message: z.string().trim().min(1).max(4000),
  perClientMessages: z.record(z.string(), z.string().trim().max(4000)).optional(),
  toRollup: z.boolean().optional(),
});

export const clientAssignmentSchema = z.object({
  clientIds: z.array(z.string().cuid()),
});

// ── Feature blocks ("lists") + timeline share ───────────────────────────

export const featureBlockInputSchema = z
  .object({
    clientId: z.string().cuid(),
    name: z.string().min(1).max(160),
    description: z.string().max(2000).optional(),
    // Optional — a block becomes a Gantt bar only once both dates are set.
    startDate: isoDateString.nullable().optional(),
    endDate: isoDateString.nullable().optional(),
    color: z.string().max(20).optional(),
  })
  .refine((v) => !v.startDate || !v.endDate || new Date(v.endDate) >= new Date(v.startDate), {
    message: "endDate must be on or after startDate",
    path: ["endDate"],
  });

export const featureBlockUpdateSchema = z.object({
  name: z.string().min(1).max(160).optional(),
  description: z.string().max(2000).nullable().optional(),
  startDate: isoDateString.nullable().optional(),
  endDate: isoDateString.nullable().optional(),
  color: z.string().max(20).nullable().optional(),
  orderKey: z.number().finite().optional(),
});

// ── Releases (ClientRelease — src/lib/tasks/releases.ts) ─────────────────
/** The release doc: an http(s) link or nothing. "" clears it. */
const releaseDocUrl = z
  .string()
  .trim()
  .max(RELEASE_LIMITS.docUrl)
  .nullable()
  .optional()
  .refine((v) => !v || safeReleaseDocUrl(v) !== null, { message: "Use a link that starts with https://" });

export const releaseInputSchema = z
  .object({
    clientId: z.string().cuid(),
    version: z.string().trim().min(1).max(RELEASE_LIMITS.version),
    name: z.string().trim().max(RELEASE_LIMITS.name).nullable().optional(),
    startDate: isoDateString.nullable().optional(),
    endDate: isoDateString.nullable().optional(),
    docUrl: releaseDocUrl,
    projectId: z.string().cuid().nullable().optional(),
    /** The changelog version this release ships as ("2.0.4"); '' or null clears it (§162). */
    changelogVersion: z.string().trim().max(RELEASE_LIMITS.version).nullable().optional(),
  })
  .refine((v) => !v.startDate || !v.endDate || new Date(v.endDate) >= new Date(v.startDate), {
    message: "The end date must be on or after the start date",
    path: ["endDate"],
  });

export const releaseUpdateSchema = z
  .object({
    version: z.string().trim().min(1).max(RELEASE_LIMITS.version).optional(),
    name: z.string().trim().max(RELEASE_LIMITS.name).nullable().optional(),
    startDate: isoDateString.nullable().optional(),
    endDate: isoDateString.nullable().optional(),
    docUrl: releaseDocUrl,
    orderKey: z.number().finite().optional(),
    projectId: z.string().cuid().nullable().optional(),
    /**
     * The changelog version (§162). It was missing here, so zod stripped it and the Timeline's
     * "Changelog version" field never saved (found in §179).
     */
    changelogVersion: z.string().trim().max(RELEASE_LIMITS.version).nullable().optional(),
    /** Hidden from the Board Timeline (§179). */
    timelineHidden: z.boolean().optional(),
  })
  .refine((v) => !v.startDate || !v.endDate || new Date(v.endDate) >= new Date(v.startDate), {
    message: "The end date must be on or after the start date",
    path: ["endDate"],
  });

// ── Projects (src/lib/project-budget.ts, CLAUDE.md §150) ─────────────────
const projectFields = {
  name: z.string().trim().min(1, "Give the project a name").max(PROJECT_LIMITS.name),
  status: z.enum(PROJECT_STATUSES),
  startDate: isoDateString,
  endDate: isoDateString.nullable(),
  /** The accepted proposal or SOW it came from; it sets the budget. */
  documentId: z.string().cuid().nullable(),
  /** Typed by hand. Only when no document is linked. */
  budgetAmount: z.number().finite().positive().max(PROJECT_LIMITS.budget).nullable(),
  budgetCurrency: z.string().regex(/^[A-Z]{3}$/, "Use a three-letter currency code, e.g. GBP").nullable(),
  featureBlockIds: z.array(z.string().cuid()).max(200),
};

type ProjectShape = { startDate?: string; endDate?: string | null; documentId?: string | null; budgetAmount?: number | null };
const datesInOrder = (v: ProjectShape) => !v.startDate || !v.endDate || new Date(v.endDate) >= new Date(v.startDate);
const oneBudget = (v: ProjectShape) => !(v.documentId && v.budgetAmount != null);
const DATES_MESSAGE = { message: "The end date must be on or after the start date", path: ["endDate"] };
const BUDGET_MESSAGE = { message: "A linked document sets the budget. Remove the typed budget or the document.", path: ["budgetAmount"] };

export const projectCreateSchema = z
  .object({
    ...projectFields,
    status: projectFields.status.optional(),
    endDate: projectFields.endDate.optional(),
    documentId: projectFields.documentId.optional(),
    budgetAmount: projectFields.budgetAmount.optional(),
    budgetCurrency: projectFields.budgetCurrency.optional(),
    featureBlockIds: projectFields.featureBlockIds.optional(),
  })
  .strict()
  .refine(datesInOrder, DATES_MESSAGE)
  .refine(oneBudget, BUDGET_MESSAGE);

export const projectUpdateSchema = z
  .object(projectFields)
  .partial()
  .strict()
  .refine(datesInOrder, DATES_MESSAGE)
  .refine(oneBudget, BUDGET_MESSAGE);

export const timelineShareSchema = z.object({
  enabled: z.boolean(),
});

// ── Milestones (single-date timeline markers) ───────────────────────────

export const milestoneInputSchema = z.object({
  clientId: z.string().cuid(),
  name: z.string().min(1).max(160),
  date: isoDateString,
  description: z.string().max(2000).optional(),
  color: z.string().max(20).optional(),
});

export const milestoneUpdateSchema = z.object({
  name: z.string().min(1).max(160).optional(),
  date: isoDateString.optional(),
  description: z.string().max(2000).nullable().optional(),
  color: z.string().max(20).nullable().optional(),
});

// ── Scribe (meeting notes) ───────────────────────────────────────────────
export const meetingIngestSchema = z.object({
  calendarEventId: z.string().min(1),
  meetingCode: z.string().min(1), // bare code or full Meet URL
  title: z.string().min(1),
  start: z.string().optional(),
  end: z.string().optional(),
  attendees: z.array(z.string()).optional(),
});

export const meetingUpdateSchema = z
  .object({
    actionItemId: z.string().optional(),
    done: z.boolean().optional(),
    taskId: z.string().nullable().optional(),
    clientId: z.string().nullable().optional(),
    decisionText: z.string().trim().min(1).max(1000).optional(),
    removeDecisionIndex: z.number().int().nonnegative().optional(),
  })
  .refine(
    (v) =>
      (v.actionItemId !== undefined && v.done !== undefined) ||
      (v.actionItemId !== undefined && v.taskId !== undefined) ||
      v.clientId !== undefined ||
      v.decisionText !== undefined ||
      v.removeDecisionIndex !== undefined,
    {
      message:
        "Provide actionItemId + done, actionItemId + taskId, clientId, decisionText, or removeDecisionIndex.",
    },
  );

// ── Design system (per-client brand tokens; see src/types/design-tokens.ts) ──
const colourTokenSchema = z.object({
  name: z.string(),
  hex: z.string(),
  rgb: z.string().optional(),
  pantone: z.string().optional(),
  role: z.string(),
  usage: z.string().default(""),
});

const typographyTokenSchema = z.object({
  role: z.string(),
  fontFamily: z.string(),
  fontWeight: z.number(),
  fontSize: z.string(),
  lineHeight: z.number(),
  letterSpacing: z.string().optional(),
  textTransform: z.string().optional(),
  // A wide/narrow cut of a variable font, e.g. "122%" (§281). Kept short: it lands in a style attribute.
  fontStretch: z.string().max(12).optional(),
  usage: z.string().optional(),
  sample: z.string().optional(),
});

const gradientTokenSchema = z.object({
  name: z.string(),
  css: z.string(),
  usage: z.string().default(""),
});

const shadowTokenSchema = z.object({
  name: z.string(),
  css: z.string(),
  usage: z.string().default(""),
});

const buttonVariantSchema = z.object({
  name: z.string(),
  className: z.string().optional(),
  background: z.string(),
  textColour: z.string(),
  border: z.string().optional(),
  hoverBackground: z.string().optional(),
  surfaces: z.array(z.string()).default([]),
  usage: z.string().optional(),
});

const emptyStateTokensSchema = z.object({
  background: z.string(),
  stroke: z.string(),
  strokeWidth: z.string(),
  strokeStyle: z.string(),
});

const inputStateTokenSchema = z.object({
  state: z.string(),
  border: z.string().optional(),
  ring: z.string().optional(),
  background: z.string().optional(),
  textColour: z.string().optional(),
  note: z.string().optional(),
});

const badgeTokenSchema = z.object({
  label: z.string(),
  background: z.string(),
  textColour: z.string(),
  border: z.string().optional(),
  group: z.string().optional(),
});

const alertTokenSchema = z.object({
  name: z.string(),
  background: z.string(),
  textColour: z.string(),
  border: z.string().optional(),
  usage: z.string().optional(),
});

const logoRulesSchema = z.object({
  minSizes: z.record(z.string(), z.string()).optional(),
  clearSpace: z.string().optional(),
  colourRules: z
    .array(z.object({ surface: z.string(), logoVersion: z.string() }))
    .optional(),
  notes: z.string().optional(),
  assets: z
    .array(
      z.object({
        label: z.string(),
        src: z.string(),
        background: z.enum(["light", "dark"]).optional(),
      }),
    )
    .optional(),
  brandStrapline: z.string().optional(),
  formats: z.record(z.string(), z.string()).optional(),
  rules: z.array(z.string()).optional(),
  fileNamingConvention: z.string().optional(),
  colourCodes: z.array(z.string()).optional(),
  formatCodes: z.record(z.string(), z.string()).optional(),
});

export const designSystemStatusSchema = z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]);

export const designTokensSchema = z.object({
  clientName: z.string().min(1),
  version: z.string().default("1.0"),
  generatedAt: z.string().default(""),
  brandVoice: z.string().optional(),
  colours: z.object({
    primary: z.array(colourTokenSchema),
    secondary: z.array(colourTokenSchema),
    neutrals: z.array(colourTokenSchema),
  }),
  gradients: z.array(gradientTokenSchema).default([]),
  typography: z.object({
    displayFont: z.string(),
    bodyFont: z.string(),
    systemFallback: z.string(),
    monoFont: z.string().optional(),
    scale: z.array(typographyTokenSchema),
  }),
  spacing: z.object({
    base: z.number(),
    scale: z.record(z.string(), z.string()),
  }),
  radius: z.record(z.string(), z.string()),
  colourRamps: z.record(z.string(), z.record(z.string(), z.string())).optional(),
  shadows: z.array(shadowTokenSchema).default([]),
  buttons: z.array(buttonVariantSchema).default([]),
  emptyState: emptyStateTokensSchema.optional(),
  inputs: z.array(inputStateTokenSchema).optional(),
  badges: z.array(badgeTokenSchema).optional(),
  alerts: z.array(alertTokenSchema).optional(),
  logoRules: logoRulesSchema.optional(),
  cssVariables: z.string().default(""),
  confidence: z.record(z.string(), z.enum(["HIGH", "MEDIUM", "LOW"])).optional(),
});

export const designSystemSaveSchema = z.object({
  tokens: designTokensSchema,
  status: designSystemStatusSchema.optional(),
});

export const designSystemShareSchema = z.object({
  enabled: z.boolean(),
});

export const designSystemEnabledSchema = z.object({
  enabled: z.boolean(),
});

export const designSystemFoundryBrandingSchema = z.object({
  enabled: z.boolean(),
});

export const designSystemGuidelinesEnabledSchema = z.object({
  enabled: z.boolean(),
});


export const notificationTabSchema = z.enum(["for-you", "clients", "monitoring"]);

export const notificationListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional().default(30),
  unreadOnly: z.string().optional(),
  tab: notificationTabSchema.optional(),
});

export const notificationReadSchema = z.object({
  all: z.boolean().optional(),
  ids: z.array(z.string()).optional(),
  /** With `all`: only this tab of the bell (§285). */
  tab: notificationTabSchema.optional(),
});

// ── Starters (Prompt→Production library) ─────────────────────────────────────
export const starterTypeSchema = z.enum(["PROMPT", "SKILL", "PLUGIN", "KIT", "COLLECTION"]);
export const starterStatusSchema = z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]);

// content is a loose payload ("what you get" bullets, install steps, prompt text, etc.).
// Passed through untyped — the server strips the internal `_buildRef` before serialization.
const starterContentSchema = z.record(z.string(), z.unknown());

export const starterCreateSchema = z.object({
  name: z.string().min(1).max(120),
  summary: z.string().min(1).max(280),
  description: z.string().max(20000).nullish(),
  type: starterTypeSchema,
  status: starterStatusSchema.optional(),
  tags: z.array(z.string().min(1).max(40)).max(30).optional(),
  content: starterContentSchema.nullish(),
});

export const starterUpdateSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  summary: z.string().min(1).max(280).optional(),
  description: z.string().max(20000).nullish(),
  type: starterTypeSchema.optional(),
  status: starterStatusSchema.optional(),
  tags: z.array(z.string().min(1).max(40)).max(30).optional(),
  content: starterContentSchema.nullish(),
  featured: z.boolean().optional(),
  isArchived: z.boolean().optional(),
  pinned: z.boolean().optional(),
  curatorState: z.enum(["ACTIVE", "STALE", "ARCHIVED"]).optional(),
});

export const starterAdoptSchema = z.object({
  scanId: z.string().min(1),
  starterId: z.string().min(1),
});

// ── Starter Recipes (curated bundles of existing Starters) ───────────────────
export const starterRecipeCreateSchema = z.object({
  name: z.string().min(1).max(120),
  summary: z.string().min(1).max(280),
  description: z.string().max(20000).nullish(),
  starterIds: z.array(z.string().min(1)).max(20).optional(),
});

export const starterRecipeUpdateSchema = z
  .object({
    name: z.string().min(1).max(120).optional(),
    summary: z.string().min(1).max(280).optional(),
    description: z.string().max(20000).nullish(),
    starterIds: z.array(z.string().min(1)).max(20).optional(),
    isArchived: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "At least one field is required" });

// ── Curator (background maintenance agent) ───────────────────────────────────
export const curatorRunSchema = z.object({
  mode: z.enum(["prune", "consolidate"]).optional(),
  dryRun: z.boolean().optional(),
});

export const curatorConfigSchema = z.object({
  enabled: z.boolean().optional(),
  staleAfterDays: z.number().int().min(1).max(365).optional(),
  archiveAfterDays: z.number().int().min(1).max(730).optional(),
  consolidate: z.boolean().optional(),
  intervalDays: z.number().int().min(1).max(90).optional(),
});

export const curatorProposalActionSchema = z.object({
  runId: z.string().min(1),
  proposalId: z.string().min(1),
  action: z.enum(["apply", "dismiss"]),
});

export const curatorRestoreSchema = z.object({ runId: z.string().min(1) });

// ── Foreman (daily delivery-risk watchdog) ───────────────────────────────────
export const foremanRunSchema = z.object({
  consolidate: z.boolean().optional(),
  dryRun: z.boolean().optional(),
});

export const foremanConfigSchema = z.object({
  enabled: z.boolean().optional(),
  dueSoonDays: z.number().int().min(1).max(30).optional(),
  criticalOverdue: z.number().int().min(1).max(100).optional(),
  staleDoingDays: z.number().int().min(1).max(90).optional(),
  consolidate: z.boolean().optional(),
});

export const foremanFindingActionSchema = z.object({
  findingKeys: z.array(z.string().min(1).max(300)).min(1).max(1000),
  action: z.enum(["dismiss", "mute", "clear"]),
});

// ── Handbook (internal developer knowledgebase) ──────────────────────────────
export const handbookStatusSchema = z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]);

export const handbookCreateSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(HANDBOOK_LIMITS.title),
  summary: z.string().max(HANDBOOK_LIMITS.summary).nullish(),
  category: z.string().trim().max(HANDBOOK_LIMITS.category).nullish(),
  content: z.string().max(200000).nullish(),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
  keywords: z.array(z.string().trim().min(1).max(60)).max(60).optional(),
  status: handbookStatusSchema.optional(),
});

export const handbookUpdateSchema = z.object({
  title: z.string().trim().min(1).max(HANDBOOK_LIMITS.title).optional(),
  summary: z.string().max(HANDBOOK_LIMITS.summary).nullish(),
  category: z.string().trim().max(HANDBOOK_LIMITS.category).nullish(),
  content: z.string().max(200000).nullish(),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
  keywords: z.array(z.string().trim().min(1).max(60)).max(60).optional(),
  status: handbookStatusSchema.optional(),
  featured: z.boolean().optional(),
});

// ─── On Your Desk: reminders + broadcasts ────────────────────────────────────

export const deskReminderCreateSchema = z.object({
  body: z.string().trim().min(1, "Reminder can't be empty").max(280),
});

export const deskReminderUpdateSchema = z
  .object({
    body: z.string().trim().min(1).max(280).optional(),
    done: z.boolean().optional(),
  })
  .refine((v) => v.body !== undefined || v.done !== undefined, {
    message: "Nothing to update",
  });

// ─── My work (§282): a person's own to-dos ───────────────────────────────────

const myWorkDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const myWorkTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");

export const myWorkItemCreateSchema = z.object({
  title: z.string().trim().min(1, "Write something first").max(500),
  note: z.string().max(20_000).optional(),
  listId: z.string().min(1).max(64).nullable().optional(),
  dueDate: myWorkDate.nullable().optional(),
  dueTime: myWorkTime.nullable().optional(),
  repeat: z.enum(["DAILY", "WEEKDAYS", "WEEKLY", "MONTHLY"]).nullable().optional(),
});

export const myWorkItemUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(500).optional(),
    note: z.string().max(20_000).nullable().optional(),
    listId: z.string().min(1).max(64).nullable().optional(),
    dueDate: myWorkDate.nullable().optional(),
    dueTime: myWorkTime.nullable().optional(),
    status: z.enum(["TODO", "DOING", "DONE"]).optional(),
    orderKey: z.number().finite().optional(),
    repeat: z.enum(["DAILY", "WEEKDAYS", "WEEKLY", "MONTHLY"]).nullable().optional(),
    /** The owner's own calendar day, for placing a repeat's next one. Not stored. */
    today: myWorkDate.optional(),
  })
  .refine((v) => Object.keys(v).some((k) => k !== "today"), { message: "Nothing to update" });

export const myWorkListCreateSchema = z.object({
  name: z.string().trim().min(1, "Name the list").max(60),
});

export const myWorkListUpdateSchema = z.object({
  name: z.string().trim().min(1, "Name the list").max(60),
});

// ── Social planner (§444) ───────────────────────────────────────────────────

const socialArtSchema = z.object({
  kind: z.enum(SCENE_KINDS as [SceneKind, ...SceneKind[]]),
  brand: z.string().min(1).max(120),
  tone: z.number().int().min(0).max(2),
  head: z.string().max(MAX_HEAD),
  items: z.array(z.string().max(200)).max(MAX_ITEMS),
  photo: z.string().max(64).nullable().optional(),
});

const socialPostFields = z.object({
  date: myWorkDate.nullable(),
  about: z.string().trim().max(60),
  strength: z.string().trim().max(60),
  text: z.string().trim().min(1, "Write something first").max(3000, "LinkedIn allows 3,000 characters"),
  comment: z.string().max(1250),
  check: z.string().max(500),
  carousel: z.boolean(),
  slides: z.array(socialArtSchema).min(1).max(MAX_SLIDES),
});
const socialFor = z.string().min(1).max(64).nullable().optional();

export const socialPostCreateSchema = socialPostFields.extend({ for: socialFor });
export const socialPostUpdateSchema = socialPostFields
  .partial()
  .extend({ posted: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update" });

export const socialProfileSchema = z.object({
  for: socialFor,
  role: z.string().trim().max(160),
  voice: z.string().trim().max(1000),
  topics: z.array(z.string().trim().min(1).max(60)).max(20),
  facts: z.string().trim().max(12_000),
  link: z.union([z.literal(""), z.string().trim().max(300).regex(/^https:\/\/\S+$/i, "Start the link with https://")]),
  brands: z.array(z.string().min(1).max(120)).max(12),
  packs: z.array(z.enum(PACK_IDS as [PackId, ...PackId[]])).max(PACK_IDS.length),
  days: z.array(z.number().int().min(0).max(6)).max(7),
});

export const socialWriteSchema = z.object({
  for: socialFor,
  topic: z.string().max(60),
  brief: z.string().max(1500),
  carousel: z.boolean(),
  slot: z.number().int().min(0).max(9),
  used: z.array(z.string().max(200)).max(60),
});

/** Change one post (§451): its words as asked, or a new idea for its picture. */
export const socialChangeSchema = z.object({
  for: socialFor,
  what: z.enum(["words", "picture"]),
  ask: z.string().trim().max(300),
  text: z.string().trim().min(1, "Write something first").max(3000),
  art: socialArtSchema,
});

export const broadcastCreateSchema = z.object({
  message: z.string().trim().min(1, "Message can't be empty").max(500),
  durationDays: z.union([
    z.literal(1),
    z.literal(3),
    z.literal(5),
    z.literal(14),
    z.literal(30),
  ]),
});

// ─── DevSignal (developer vetting engine) ────────────────────────────────────

const devSignalNewCandidateSchema = z.object({
  name: requiredTrimmedString,
  githubHandle: githubHandleSchema,
  email: z.string().email().optional(),
  primaryStack: z.string().min(1).optional(),
});

export const devSignalAssessmentCreateSchema = z
  .object({
    candidateId: z.string().min(1).optional(),
    candidate: devSignalNewCandidateSchema.optional(),
    clientId: z.string().min(1).optional(),
  })
  .refine((v) => Boolean(v.candidateId) || Boolean(v.candidate), {
    message: "Provide candidateId or candidate details.",
  });

export const devSignalDecisionSchema = z.object({
  decision: z.enum(["APPROVED_FOR_STAGING", "REJECTED", "NEEDS_MORE_INFO", "NONE"]),
  reason: z.string().max(2000).optional(),
});

export const devSignalPromoteSchema = z.object({
  reason: z.string().max(2000).optional(),
});

export const devSignalOutcomeLinkSchema = z.object({
  assessmentId: z.string().min(1),
  placementId: z.string().min(1).optional(),
  deliveryMetrics: z.record(z.string(), z.unknown()).optional(),
  source: z.string().max(120).optional(),
  notes: z.string().max(4000).optional(),
  // Structured outcome signals — the criterion the score is validated against.
  retained: z.boolean().optional(),
  tenureDays: z.number().int().min(0).max(20_000).optional(),
  clientRating: z.number().int().min(1).max(5).optional(),
  churned: z.boolean().optional(),
});

export const devSignalPipelineConfigSchema = z.object({
  name: z.string().min(1),
  clientId: z.string().min(1).optional(),
  version: z.string().min(1).default("v1"),
  isDefault: z.boolean().optional(),
  enabledStages: z.array(z.string()).min(1),
  stageOrder: z.array(z.string()).min(1),
  stageWeights: z.record(z.string(), z.number().int().min(0).max(100)),
  blockingRules: z.record(z.string(), z.boolean()).optional(),
  thresholds: z.record(z.string(), z.unknown()).optional(),
});

// ─── DevSignal public candidate flow (/vet/[token]) ──────────────────────────

export const vetIntakeSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  email: z.string().email().max(320).optional().or(z.literal("")),
  location: z.string().max(200).optional().or(z.literal("")),
  timezone: z.string().max(120).optional().or(z.literal("")),
  primaryStack: z.string().max(200).optional().or(z.literal("")),
  yearsExperience: z.number().int().min(0).max(70).optional(),
  linkedinUrl: z.string().max(500).optional().or(z.literal("")),
  portfolioUrl: z.string().max(500).optional().or(z.literal("")),
  availability: z.string().max(120).optional().or(z.literal("")),
});

export const vetConnectSchema = z.object({
  githubHandle: z.string().min(1).max(120),
});

const vetTelemetryEventSchema = z.object({
  t: z.number().nonnegative(),
  type: z.enum(["keystroke", "paste", "run", "focus", "blur", "edit"]),
  size: z.number().int().nonnegative().optional(),
});

export const vetChallengeSubmitSchema = z.object({
  challengeId: z.string().min(1),
  code: z.string().max(50_000),
  testsPassed: z.number().int().min(0),
  testsTotal: z.number().int().min(0),
  timeTakenSec: z.number().int().min(0),
  telemetry: z.array(vetTelemetryEventSchema).max(20_000).default([]),
})
  // A candidate can't report more passes than tests (§430): 999/1 used to score 99,900%.
  .refine((v) => v.testsPassed <= v.testsTotal, {
    message: "testsPassed can't exceed testsTotal",
    path: ["testsPassed"],
  });

export const vetStarterFluencySubmitSchema = z.object({
  starterId: z.string().min(1),
  response: z.string().min(1).max(20_000),
});

export const devSignalInterviewSchema = z.object({
  dimensions: z
    .array(
      z.object({
        key: z.string().min(1),
        label: z.string().min(1),
        score: z.number().int().min(0).max(100),
      }),
    )
    .min(1)
    .max(20),
  verdict: z.enum(["PASS", "WARN", "FAIL", "NEEDS_SECOND_REVIEW"]),
  notes: z.string().max(4000).optional(),
});

export const devSignalIdentitySchema = z.object({
  confirmed: z.boolean(),
  /** How they checked, in their own words. Kept with the result, so it's never optional. */
  how: z.string().trim().min(3, "Say how you checked.").max(500),
});

export const vetVideoSubmitSchema = z
  .object({
    audioBase64: z.string().max(30_000_000).optional(),
    mimeType: z.string().max(120).optional(),
    transcript: z.string().max(50_000).optional(),
    consentRetainTranscript: z.boolean().default(false),
  })
  .refine((v) => Boolean(v.audioBase64) || Boolean(v.transcript), {
    message: "Provide audio or a transcript.",
  });

// ─── DevSignal challenge bank ────────────────────────────────────────────────

const challengeTestSchema = z.object({
  name: z.string().min(1).max(120),
  args: z.array(z.unknown()).max(20),
  expected: z.unknown(),
  hidden: z.boolean().optional(),
});

export const devSignalChallengeSchema = z.object({
  slug: z
    .string()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/, "Use lowercase letters, numbers and hyphens only."),
  title: z.string().min(2).max(160),
  language: z.enum(["javascript", "typescript"]),
  difficulty: z.enum(["junior", "mid", "senior", "staff"]),
  roles: z.array(z.string().min(1).max(40)).max(12).default([]),
  stacks: z.array(z.string().min(1).max(40)).max(12).default([]),
  competencies: z.array(z.string().min(1).max(40)).max(12).default([]),
  promptMarkdown: z.string().min(1).max(8000),
  functionName: z
    .string()
    .min(1)
    .max(80)
    .regex(/^[A-Za-z_$][A-Za-z0-9_$]*$/, "Must be a valid function name."),
  starterCode: z.string().min(1).max(8000),
  timeLimitSec: z.number().int().min(60).max(14_400),
  tests: z.array(challengeTestSchema).min(1).max(40),
  isActive: z.boolean().default(true),
});

/** Partial update — the slug is the path key, everything else is optional. */
export const devSignalChallengeUpdateSchema = devSignalChallengeSchema
  .omit({ slug: true })
  .partial();

// ─── DevSignal candidate consent + data-rights (GDPR) ────────────────────────

export const vetConsentSchema = z.object({
  processing: z.literal(true),
  humanReview: z.literal(true),
});

export const vetDataRequestSchema = z.object({
  type: z.enum(["EXPLANATION", "APPEAL", "ERASURE"]),
  message: z.string().max(4000).optional(),
});

export const devSignalDataRequestUpdateSchema = z.object({
  status: z.enum(["OPEN", "ACKNOWLEDGED", "RESOLVED"]),
});

export const devSignalNoticeUpdateSchema = z.object({
  contactEmail: z.string().email().max(320),
  explanationStages: z
    .array(
      z.object({
        title: z.string().min(1).max(200),
        measures: z.string().max(1200),
        automated: z.boolean(),
      }),
    )
    .max(20),
  dataHandlingPoints: z.array(z.string().min(1).max(1200)).max(20),
  consentItems: z
    .array(
      z.object({
        key: z.enum(["processing", "humanReview"]),
        required: z.boolean(),
        label: z.string().min(1).max(2000),
      }),
    )
    .max(4),
});

// ── Gitwork Costing & Quote tool (Super-Admin only) — aligned to the site packages ──
export const costingAdvancedConfigSchema = z.object({
  fxFromUsd: z.number().positive().max(100).optional(),
  ukReviewOverheadPercent: z.number().min(0).max(100).optional(),
  contingencyPercent: z.number().min(0).max(100).optional(),
});

export const tierRateSchema = z.object({
  amount: z.number().min(0).max(10000000),
  period: z.enum(["day", "month"]),
});

export const tierRatesSchema = z.object({
  junior: tierRateSchema,
  mid: tierRateSchema,
  senior: tierRateSchema,
});

export const tierCountsSchema = z.object({
  junior: z.number().min(0).max(999),
  mid: z.number().min(0).max(999),
  senior: z.number().min(0).max(999),
});

export const costingPreviewSchema = z.object({
  packageType: z.enum(["launch_pad", "mvp_sprint", "greenfield", "care_plan"]),
  targetPriceGbp: z.number().min(0).max(100000000).optional(),
  weeks: z.number().min(0).max(520).optional(),
  months: z.number().min(1).max(60).optional(),
  team: tierCountsSchema.optional(),
  pricePerDevMonthGbp: z.number().min(0).max(1000000).optional(),
  pricePerMonthGbp: z.number().min(0).max(1000000).optional(),
  tierRates: tierRatesSchema.optional(),
  config: costingAdvancedConfigSchema.optional(),
});

export const costingConfigSaveSchema = costingAdvancedConfigSchema.extend({
  tierRates: tierRatesSchema,
});

// ── Provenance (countermark attestations) ───────────────────────────────────────────────
export const countermarkIssueSchema = z.object({
  scanId: z.string().min(1),
  /** Defaults to DEFAULT_STANDARD_ID server-side; validated against the registry there. */
  standardId: z.string().min(1).max(64).optional(),
});

/** "Keep this mark current" (src/server/provenance/recheck.ts). cadenceDays null = re-examine
 *  when the mark enters its notice window; otherwise one of the offered cadences. */
export const countermarkScheduleSchema = z
  .object({
    enabled: z.boolean(),
    cadenceDays: z.union([z.literal(30), z.literal(60), z.literal(90)]).nullable().default(null),
  })
  .strict();

export const countermarkRevokeSchema = z.object({
  // Required and non-trivial: a withdrawal with no stated reason is useless to the person
  // holding the certificate, who is the only reader that matters here.
  reason: z.string().trim().min(10).max(2000),
});

export const pulseScanRenameSchema = z.object({
  projectName: z.string().trim().min(1).max(200),
});

// ─── Launchpad ────────────────────────────────────────────────────────────────
// Everything Gitwork needs FROM a client to start and ship. Mirrors the onboarding
// form schemas above; the structure column is `structure` (modules), not `steps`.

const launchpadFieldTypeSchema = z.enum([
  // Shared with onboarding.
  "short_text",
  "long_text",
  "email",
  "phone",
  "url",
  "number",
  "select",
  "multiselect",
  "checkbox",
  "static",
  // Launchpad's own. `bank_details` is deliberately absent — Launchpad points a
  // client at their payment provider and must never become a second place bank
  // details are collected.
  "link",
  "checklist_item",
  "legal_doc",
]);

const launchpadFieldSchema = z.object({
  id: z.string().trim().min(1).max(64),
  type: launchpadFieldTypeSchema,
  label: z.string().max(200),
  helper: z.string().max(1000).optional(),
  hint: z.string().max(500).optional(),
  placeholder: z.string().max(200).optional(),
  required: z.boolean().optional(),
  options: z
    .array(z.object({ id: z.string().trim().min(1).max(64), label: z.string().max(200) }))
    .max(40)
    .optional(),
  config: z
    .object({
      width: z.enum(["full", "half"]).optional(),
      default: z.string().max(200).optional(),
      maxLength: z.number().int().positive().max(20000).optional(),
      rows: z.number().int().positive().max(40).optional(),
      transform: z.enum(["upper", "alnum_upper"]).optional(),
      body: z.string().max(4000).optional(),
    })
    .optional(),
  showIf: z
    .object({
      fieldId: z.string().trim().min(1).max(64),
      equals: z.union([z.string(), z.number(), z.boolean()]),
    })
    .optional(),
  ownedByClient: z.boolean().optional(),
  docKey: z.enum(["cookie", "terms", "privacy"]).optional(),
  /** Validated against the PREFILL_SOURCES allow-list at resolve time, not here —
   *  an unknown key prefills nothing rather than reading an arbitrary column. */
  prefillKey: z.string().trim().max(64).optional(),
});

const launchpadModuleSchema = z.object({
  id: z.string().trim().min(1).max(64),
  title: z.string().max(200),
  blurb: z.string().max(2000).optional(),
  alwaysOn: z.boolean().optional(),
  fields: z.array(launchpadFieldSchema).max(80),
});

export const launchpadStructureSchema = z.object({
  modules: z.array(launchpadModuleSchema).max(20),
});

export const launchpadTemplateCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  cloneFromId: z.string().trim().min(1).max(64).optional(),
  structure: launchpadStructureSchema.optional(),
});

export const launchpadTemplateUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    structure: launchpadStructureSchema.optional(),
    isDefault: z.boolean().optional(),
    isArchived: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update." });

/** Enable/disable the wiki section, and assign or re-assign a template. */
export const launchpadEnableSchema = z.object({ enabled: z.boolean() });

export const launchpadAssignSchema = z.object({
  templateId: z.string().trim().min(1).max(64).optional(),
  enabledModules: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
});

export const launchpadModulesSchema = z.object({
  enabledModules: z.array(z.string().trim().min(1).max(64)).max(20),
});

/**
 * One requirement's patch. Every field optional — the status machine
 * (`applyItemPatch`) infers a status change from a link arriving or being cleared,
 * so a caller sending only `link` is the normal case, not a partial write.
 *
 * `link` is `nullable` AND accepts "" so a client can clear it; the empty string is
 * what a cleared input actually sends.
 */
export const launchpadItemPatchSchema = z
  .object({
    status: z.enum(["NEEDED", "PROVIDED", "NA"]).optional(),
    /**
     * ⚠️ http(s) only, via the SAME rule the `link` field type uses. This was a bare
     * `z.string().max(2048)`, so an item link accepted `javascript:…` — and it is
     * rendered as an `<a href>`. "" is allowed through because that is how a cleared
     * input arrives, and the status machine reads it as "evidence withdrawn".
     */
    link: z
      .string()
      .trim()
      .max(2048)
      .nullable()
      .optional()
      .refine((v) => v == null || v === "" || safeLaunchpadLink(v) !== null, {
        message: LAUNCHPAD_LINK_ERROR,
      }),
    note: z.string().trim().max(4000).nullable().optional(),
    ownedByClient: z.boolean().nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update." });

/**
 * A requirement Gitwork adds to ONE client's kit (written into that kit's snapshot,
 * never the template). The same copy fields and limits a template `checklist_item`
 * carries (`launchpadFieldSchema`), and nothing else: no `id` (the server mints a
 * `custom-` id), no `type` (always a requirement), no `showIf`/`prefillKey`.
 */
const launchpadCustomItemFields = {
  label: z.string().trim().min(1, "Give the requirement a name.").max(200),
  helper: z.string().trim().max(1000).nullable().optional(),
  hint: z.string().trim().max(500).nullable().optional(),
  ownedByClient: z.boolean().nullable().optional(),
};

export const launchpadCustomItemCreateSchema = z.object({
  moduleId: z.string().trim().min(1).max(64),
  ...launchpadCustomItemFields,
});

export const launchpadCustomItemPatchSchema = z
  .object({
    label: launchpadCustomItemFields.label.optional(),
    helper: launchpadCustomItemFields.helper,
    hint: launchpadCustomItemFields.hint,
    ownedByClient: launchpadCustomItemFields.ownedByClient,
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update." });

export const launchpadAnswersSchema = z.object({
  answers: z.record(z.string().trim().min(1).max(64), z.unknown()),
});

export const launchpadDocPatchSchema = z
  .object({
    answers: z.record(z.string().trim().min(1).max(64), z.unknown()).optional(),
    /** Empty string reverts to the generated draft (clears the override). */
    body: z.string().max(200_000).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update." });

export const launchpadDocApproveSchema = z.object({
  approved: z.boolean(),
});

// ─── Wiki Insights (charts & diagrams) ────────────────────────────────────────

/**
 * One board and its complete content.
 *
 * ⚠️ Rejects rather than coerces, and the two guards that matter are the ones a flat
 * point table could not have expressed at all:
 *
 *  - a PIE may not carry a negative value — there is no such thing as a negative slice,
 *    and rendering `Math.abs()` of one would quietly show the opposite of the truth;
 *  - a VENN item may only sit in a region the board's SET COUNT can express, so a
 *    two-set board can never hold an `ABC` item.
 */
export const insightColorKeySchema = z.enum([
  "blue",
  "violet",
  "emerald",
  "amber",
  "rose",
  "slate",
]);

const seriesPointSchema = z.object({
  label: z.string().trim().min(1).max(80),
  value: z.number().finite(),
  color: insightColorKeySchema.nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

const vennItemSchema = z.object({
  label: z.string().trim().min(1).max(80),
  region: z.enum(["A", "B", "C", "AB", "AC", "BC", "ABC"]),
  note: z.string().trim().max(500).nullable().optional(),
});

const nodeBranchSchema = z.object({
  label: z.string().trim().min(1).max(80),
  color: insightColorKeySchema.nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  link: z.string().trim().max(2048).nullable().optional(),
  leaves: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(80),
        note: z.string().trim().max(500).nullable().optional(),
        link: z.string().trim().max(2048).nullable().optional(),
      }),
    )
    .max(120)
    .optional(),
});

export const boardSchema = z
  .object({
    type: z.enum(["BAR", "PIE", "VENN", "NODE"]),
    title: z.string().trim().min(1).max(120),
    caption: z.string().trim().max(1000).nullable().optional(),
    valueUnit: z.string().trim().max(12).nullable().optional(),
    setALabel: z.string().trim().max(60).nullable().optional(),
    setBLabel: z.string().trim().max(60).nullable().optional(),
    setCLabel: z.string().trim().max(60).nullable().optional(),
    coreLabel: z.string().trim().max(80).nullable().optional(),
    points: z.array(seriesPointSchema).max(40).optional(),
    items: z.array(vennItemSchema).max(120).optional(),
    // 10 matches MAX_BRANCHES_RADIAL — past that the renderer shows the list instead, and
    // accepting an eleventh would store a board the figure deliberately will not draw.
    branches: z.array(nodeBranchSchema).max(10).optional(),
  })
  .superRefine((board, ctx) => {
    if (board.type === "PIE") {
      (board.points ?? []).forEach((p, i) => {
        if (p.value < 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["points", i, "value"],
            message: "A pie slice cannot be negative.",
          });
        }
      });
    }
    if (board.type === "VENN") {
      const threeSets = Boolean(board.setCLabel?.trim());
      const allowed = threeSets
        ? new Set(["A", "B", "C", "AB", "AC", "BC", "ABC"])
        : new Set(["A", "B", "AB"]);
      (board.items ?? []).forEach((item, i) => {
        if (!allowed.has(item.region)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["items", i, "region"],
            message: threeSets
              ? `Unknown region "${item.region}".`
              : `Region "${item.region}" needs a third set — this board has two.`,
          });
        }
      });
    }
  });

/* ---------------------------------------------------------------- wiki: running costs */

const money = z.number().finite().min(0).max(100_000_000);

const costTierSchema = z.object({
  /** `null` is the unbounded top band — "5,000 users and up". */
  upToUsers: z.number().int().min(1).max(100_000_000).nullable(),
  amountMonthly: money,
  label: z.string().trim().max(60).nullable().optional(),
});

export const costItemSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    vendor: z.string().trim().max(80).nullable().optional(),
    kind: z.enum(["FLAT", "PER_USER", "METERED", "STEPPED"]),
    amountMonthly: money.nullable().optional(),
    amountAnnual: money.nullable().optional(),
    unitLabel: z.string().trim().max(40).nullable().optional(),
    includedUnits: z.number().finite().min(0).max(1_000_000_000).nullable().optional(),
    unitPrice: z.number().finite().min(0).max(1_000_000).nullable().optional(),
    unitsPerUser: z.number().finite().min(0).max(1_000_000).nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    /** False = priced as an option, kept out of the total. Absent means committed. */
    included: z.boolean().optional(),
    tiers: z.array(costTierSchema).max(20).optional(),
  })
  .superRefine((item, ctx) => {
    if (item.kind !== "STEPPED") return;
    const tiers = item.tiers ?? [];
    // ⚠️ A stepped plan with no bands prices at nothing, so the engine reports it as a
    // blind spot rather than as £0 — but storing one is still a mistake worth catching
    // at the edge, where the author can see the message.
    if (tiers.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["tiers"],
        message: "A stepped plan needs at least one band.",
      });
      return;
    }
    // Bands must ASCEND and only the last may be unbounded. Out of order, `tierFor`
    // would pick the first band whose cap covers the head count and quietly under-price.
    let prev = 0;
    tiers.forEach((tier, i) => {
      if (tier.upToUsers === null) {
        if (i !== tiers.length - 1) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["tiers", i, "upToUsers"],
            message: "Only the last band can be open-ended.",
          });
        }
        return;
      }
      if (tier.upToUsers <= prev) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["tiers", i, "upToUsers"],
          message: "Bands must go up — each one covers more users than the last.",
        });
      }
      prev = tier.upToUsers;
    });
  });

export const costSettingsSchema = z.object({
  /** ISO 4217, entered by hand. One currency per model — see src/types/wiki-costs.ts. */
  currency: z.string().trim().length(3).toUpperCase().optional(),
  /** ⚠️ min 0, not 1 — a client before launch has no users and still pays the fixed
   *  fees. That floor is a real figure the page is built to show; rejecting it would
   *  force an operator to enter a user count the client does not have. */
  headlineUsers: z.number().int().min(0).max(100_000_000).optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});

export const teamMessageCreateSchema = z.object({
  subject: z.string().trim().min(1, "Give it a subject").max(200),
  // Generous, and deliberately so: this is where a weekly summary lives, and a limit
  // that truncates the thing the feature exists for is worse than a long row.
  body: z.string().trim().min(1, "Write something").max(20000),
  recipientIds: z.array(z.string().min(1)).min(1, "Pick at least one person").max(200),
});

// ── CRM (lead automation, actions, conversion) ──────────────────────────────

export const crmSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  emailDomains: z.array(z.string().trim().max(253)).max(20).optional(),
  ownerId: z.string().min(1).nullable().optional(),
  /** Only `false` is accepted — "resume automation". Pinning happens by setting a stage by hand. */
  pinned: z.literal(false).optional(),
});

export const crmSuggestionResolveSchema = z.object({ action: z.enum(["accept", "dismiss"]) });

export const leadActionCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  dueAt: z.string().trim().nullable().optional(),
  ownerId: z.string().min(1).nullable().optional(),
});

export const leadActionUpdateSchema = z.object({
  title: z.string().max(200).optional(),
  dueAt: z.string().trim().nullable().optional(),
  ownerId: z.string().min(1).nullable().optional(),
  transition: z.enum(["accept", "dismiss", "done", "reopen"]).optional(),
});

export const crmMailboxSchema = z.object({ enabled: z.boolean() });

export const crmConvertSchema = z.object({
  fields: z.array(z.enum(["primaryContactName", "primaryContactEmail", "website"])).max(3),
});

// ─── Wiki: Estimates ───────────────────────────────────────────────────────────
// Limits come from ESTIMATE_LIMITS so the editor and the route cannot disagree — the
// request-title bug (src/lib/wiki-request-title.ts) was exactly a limit the form never knew.

const estimatePhaseSchema = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1, "Every phase needs a name").max(80),
  effortDays: z
    .number()
    .positive("Effort must be more than zero")
    .max(ESTIMATE_LIMITS.maxEffortDays),
  maxDevs: z.number().int().min(1).max(ESTIMATE_LIMITS.maxTeam).nullable(),
});

export const estimateSchema = z.object({
  title: z.string().trim().min(1, "Give the estimate a title").max(120),
  summary: z.string().trim().max(600).nullable().optional(),
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Start date must be YYYY-MM-DD")
    .nullable()
    .optional(),
  teamSizes: z
    .array(z.number().int().min(1).max(ESTIMATE_LIMITS.maxTeam))
    .min(1, "Compare at least one team size")
    .max(ESTIMATE_LIMITS.maxTeamSizes),
  recommendedTeam: z.number().int().min(1).max(ESTIMATE_LIMITS.maxTeam).nullable().optional(),
  coordination: z.enum(["LOW", "TYPICAL", "HIGH"]),
  contingencyPct: z.number().int().min(0).max(ESTIMATE_LIMITS.maxContingencyPct),
  phases: z
    .array(estimatePhaseSchema)
    .min(1, "Add at least one phase")
    .max(ESTIMATE_LIMITS.maxPhases),
});
export type EstimateInput = z.infer<typeof estimateSchema>;

// ─── Wiki: Comparisons ─────────────────────────────────────────────────────────
// Limits come from COMPARISON_LIMITS, shared with the editor and the MCP tools. Columns and
// rows are replaced wholesale on every write; the server re-parses them with
// parseComparisonContent, so a cell keyed on a column that is not in `columns` is dropped.

const comparisonCellSchema = z.object({
  state: z.enum(["yes", "no", "partial", "text", "none"]),
  text: z.string().trim().max(CMP.maxText, `A cell holds at most ${CMP.maxText} characters`).optional(),
});

const comparisonColumnSchema = z.object({
  id: z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/, "Invalid column id"),
  title: z.string().trim().min(1, "Every column needs a title").max(CMP.maxColumnTitle),
  subtitle: z.string().trim().max(CMP.maxColumnSubtitle).optional(),
  highlight: z.boolean().optional(),
});

const comparisonRowSchema = z.object({
  id: z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/, "Invalid row id"),
  kind: z.enum(["row", "group"]),
  // Empty is allowed: a row the editor has just added and nobody has named yet.
  label: z.string().trim().max(CMP.maxLabel),
  note: z.string().trim().max(CMP.maxNote).optional(),
  cells: z.record(z.string(), comparisonCellSchema),
});

export const comparisonSchema = z.object({
  title: z.string().trim().min(1, "Give the table a title").max(CMP.maxTableTitle),
  description: z.string().trim().max(CMP.maxDescription).nullable().optional(),
  columns: z
    .array(comparisonColumnSchema)
    .max(CMP.maxColumns, `A comparison can have at most ${CMP.maxColumns} columns`),
  rows: z.array(comparisonRowSchema).max(CMP.maxRows, `A comparison can have at most ${CMP.maxRows} rows`),
});
export type ComparisonInput = z.infer<typeof comparisonSchema>;

export const comparisonOrderSchema = z.object({
  order: z.array(z.string().min(1).max(64)).max(CMP.maxTables),
});

// ─── AI search (Pulse → AI search) ───────────────────────────────────────────
// Blank clears a field. Anything else must be a real property, or it's refused with a sentence.
export const aiSearchConfigSchema = z
  .object({
    searchConsoleSite: z.string().trim().max(300),
    ga4PropertyId: z.string().trim().max(40),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.searchConsoleSite && !normaliseSearchConsoleSite(v.searchConsoleSite)) {
      ctx.addIssue({
        code: "custom",
        path: ["searchConsoleSite"],
        message: "Use sc-domain:example.com for a domain property, or the full URL (https://example.com/) for a URL-prefix one.",
      });
    }
    if (v.ga4PropertyId && !normaliseGa4PropertyId(v.ga4PropertyId)) {
      ctx.addIssue({
        code: "custom",
        path: ["ga4PropertyId"],
        message: "The GA4 property id is the number under Admin → Property details, e.g. 412345678.",
      });
    }
  })
  .transform((v) => ({
    searchConsoleSite: v.searchConsoleSite ? normaliseSearchConsoleSite(v.searchConsoleSite) : null,
    ga4PropertyId: v.ga4PropertyId ? normaliseGa4PropertyId(v.ga4PropertyId) : null,
  }));

// ─── AI search: buyer questions ──────────────────────────────────────────────
export const aiAnswersConfigSchema = z
  .object({
    questions: z
      .array(z.string().trim().min(1).max(AI_ANSWER_LIMITS.maxQuestionLength))
      .min(1, "Add at least one question.")
      .max(AI_ANSWER_LIMITS.maxQuestions, `Up to ${AI_ANSWER_LIMITS.maxQuestions} questions.`),
    brandNames: z
      .array(z.string().trim())
      .min(1, "Add the name the answers should mention.")
      .max(AI_ANSWER_LIMITS.maxBrandNames),
    domains: z.array(z.string().trim()).min(1, "Add the domain the answers should cite.").max(AI_ANSWER_LIMITS.maxDomains),
    engines: z.array(z.enum(AI_ENGINE_IDS as [string, ...string[]])).min(1, "Pick at least one assistant to ask."),
    autoWeekly: z.boolean(),
  })
  .strict()
  .superRefine((v, ctx) => {
    v.brandNames.forEach((b, i) => {
      if (!normaliseBrandName(b)) ctx.addIssue({ code: "custom", path: ["brandNames", i], message: "A name is 2 to 60 characters." });
    });
    v.domains.forEach((d, i) => {
      if (!normaliseDomain(d)) ctx.addIssue({ code: "custom", path: ["domains", i], message: `"${d}" isn't a domain. Use the form gitwork.co.uk.` });
    });
  });

// ── Commitments (Backstage → Commitments, and the Mac app) ──────────────────
const commitmentDate = z.string().trim().max(40).nullable().optional();
/** To-do fields (Foundry for Mac). Shapes only: limits and cleaning are in `@/lib/commitments`,
 *  so the errors read as sentences. `null` clears a field on PATCH; absent leaves it. */
const commitmentTodoFields = {
  listId: z.string().trim().min(1).max(64).nullable().optional(),
  tags: z.array(z.string().max(200)).max(200).nullable().optional(),
  priority: z.number().int().min(0, "Priority is 0 to 3.").max(3, "Priority is 0 to 3.").optional(),
  startAt: commitmentDate,
  evening: z.boolean().optional(),
  someday: z.boolean().optional(),
  remindAt: commitmentDate,
  recurrence: z.string().trim().max(40).nullable().optional(),
  checklist: z
    .array(z.object({ id: z.string().max(200).nullable().optional(), text: z.string().max(2000), done: z.boolean().optional() }))
    .max(1000)
    .nullable()
    .optional(),
  orderKey: z.number().refine(Number.isFinite, "That number isn't valid.").optional(),
};
export const commitmentCreateSchema = z.object({
  title: z.string().trim().min(1, "A commitment needs a title").max(200),
  notes: z.string().max(4000).nullable().optional(),
  dueAt: commitmentDate,
  counterpart: z.string().trim().max(120).nullable().optional(),
  ...commitmentTodoFields,
});
export const commitmentUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    notes: z.string().max(4000).nullable().optional(),
    dueAt: commitmentDate,
    counterpart: z.string().trim().max(120).nullable().optional(),
    state: z.enum(["suggested", "open", "done", "dismissed"]).optional(),
    snoozedUntil: commitmentDate,
    ...commitmentTodoFields,
  })
  .strict();
const finiteNumber = z.number().refine(Number.isFinite, "That number isn't valid.");
const commitmentListFields = {
  color: z.enum(LIST_COLORS).nullable().optional(),
  symbol: z
    .string()
    .trim()
    .max(LIST_SYMBOL_MAX)
    .regex(LIST_SYMBOL_RE, "A list symbol is an SF Symbol name: lowercase letters, digits and dots.")
    .nullable()
    .optional(),
  area: z.string().trim().max(LIST_AREA_MAX).nullable().optional(),
  orderKey: finiteNumber.optional(),
};
export const commitmentListCreateSchema = z
  .object({ name: z.string().trim().min(1, "A list needs a name").max(LIST_NAME_MAX), ...commitmentListFields })
  .strict();
export const commitmentListUpdateSchema = z
  .object({ name: z.string().trim().min(1, "A list needs a name").max(LIST_NAME_MAX).optional(), ...commitmentListFields })
  .strict();
export const commitmentReorderSchema = z
  .object({ ids: z.array(z.string().trim().min(1).max(64)).max(MAX_REORDER_IDS, `At most ${MAX_REORDER_IDS} to-dos can be reordered at once.`) })
  .strict();
export const commitmentSettingsSchema = z
  .object({
    gmailEnabled: z.boolean().optional(),
    slackEnabled: z.boolean().optional(),
    meetingsEnabled: z.boolean().optional(),
    calendarEnabled: z.boolean().optional(),
  })
  .strict();


// ─── Client Board (src/lib/wiki-board.ts) ─────────────────────────────────────

/** A card a client adds from their wiki Board. Links must be http(s), the Launchpad allow-list. */
/** The card fields a client or the team may set from the Board. No assignee field, ever (§126). */
const boardCardFields = {
  title: z.string().trim().min(1, "Give the card a title.").max(BOARD_LIMITS.title),
  releaseId: z.string().min(1).max(40).nullish(),
  tier: z.enum(TIERS).nullish(),
  area: z.string().trim().max(BOARD_LIMITS.area, `Keep the area under ${BOARD_LIMITS.area} characters.`).nullish(),
  list: z.string().trim().max(BOARD_LIST_MAX, `Keep the list name under ${BOARD_LIST_MAX} characters.`).nullish(),
  priority: taskPrioritySchema.optional(),
  estimateHours: z
    .number()
    .finite()
    .min(0, "The estimate can't be negative.")
    .max(BOARD_LIMITS.estimateHours, `Estimates go up to ${BOARD_LIMITS.estimateHours} hours.`)
    .nullish(),
  dueDate: isoDateString.nullish(),
  description: z.string().max(BOARD_LIMITS.description).nullish(),
  links: z
    .array(
      z
        .string()
        .trim()
        .max(2048)
        .refine((v) => safeLaunchpadLink(v) !== null, LAUNCHPAD_LINK_ERROR),
    )
    .max(BOARD_LIMITS.links)
    .optional(),
  dependsOn: z.array(z.string().min(1).max(40)).max(BOARD_LIMITS.dependsOn).optional(),
};

export const boardCardCreateSchema = z
  .object({
    ...boardCardFields,
    itemType: z.enum(CLIENT_CARD_TYPES),
    laneKey: z.string().min(1).max(40),
    parentId: z.string().min(1).max(40).nullish(),
  })
  .strict()
  .refine((b) => b.itemType !== "subitem" || Boolean(b.parentId), {
    message: "Pick the feature this sub-item belongs to.",
    path: ["parentId"],
  });

/**
 * Editing a card from the Board. `.strict()` is the allow-list: anything not named here,
 * `assignees` and `assigneeId` above all, is a 400 rather than silently dropped.
 */
export const boardCardEditSchema = z
  .object({
    ...boardCardFields,
    title: boardCardFields.title.optional(),
    itemType: z.enum(BOARD_EDIT_TYPES).optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, "Nothing to change");

export const boardMoveSchema = z
  .object({
    laneKey: z.string().min(1).max(40),
    orderKey: z.number().finite(),
  })
  .strict();

export const boardFeedbackSchema = z
  .object({
    kind: z.enum(FEEDBACK_ACTIONS),
    body: z.string().max(BOARD_LIMITS.feedback).nullish(),
  })
  .strict();

/**
 * A key date on the Board's Schedule (a content drop, a launch, an event). `.strict()`, like the
 * cards: anything else is a 400. Limits in `KEY_DATE_LIMITS` (src/lib/wiki-board-key-dates.ts).
 */
const keyDateFields = {
  title: z.string().trim().min(1, "Give the date a title.").max(KEY_DATE_LIMITS.title),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date.").refine(isRealDay, "Pick a real date."),
  note: z.string().trim().max(KEY_DATE_LIMITS.note).nullish(),
};
export const boardKeyDateCreateSchema = z.object(keyDateFields).strict();
/** The client moves a release's dates from their Board Timeline (§178), or hides it (§179): nothing else. */
const boardDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date.").refine(isRealDay, "Pick a real date.");
/**
 * A release, from the Plan's Timeline (§178, §179, §214): its dates, its version, its name and
 * whether it's hidden. `.strict()`: the changelog number goes in as Version (the server decides
 * which column), and a document link or project is a 400, those stay the team's.
 */
const boardReleaseVersion = z.string().trim().min(1, "Give the release a version.").max(RELEASE_LIMITS.version);
const boardReleaseName = z.string().trim().max(RELEASE_LIMITS.name, `Keep the name under ${RELEASE_LIMITS.name} characters.`).nullable();
export const boardReleaseDatesSchema = z
  .object({
    startDate: boardDay.nullable().optional(),
    endDate: boardDay.nullable().optional(),
    hidden: z.boolean().optional(),
    version: boardReleaseVersion.optional(),
    name: boardReleaseName.optional(),
  })
  .strict()
  .refine((b) => Object.values(b).some((v) => v !== undefined), "Nothing to change")
  .refine((b) => !b.startDate || !b.endDate || b.endDate >= b.startDate, { message: "The end date is before the start.", path: ["endDate"] });
export const boardReleaseCreateSchema = z
  .object({
    version: boardReleaseVersion,
    name: boardReleaseName.optional(),
    startDate: boardDay.nullable().optional(),
    endDate: boardDay.nullable().optional(),
  })
  .strict()
  .refine((b) => !b.startDate || !b.endDate || b.endDate >= b.startDate, { message: "The end date is before the start.", path: ["endDate"] });
/** Hide a card from the Plan, or put it back (§214). */
export const boardCardHiddenSchema = z.object({ hidden: z.boolean() }).strict();
export const boardKeyDatePatchSchema = z
  .object({ title: keyDateFields.title.optional(), date: keyDateFields.date.optional(), note: keyDateFields.note })
  .strict()
  .refine((b) => Object.keys(b).length > 0, "Nothing to change");

/** The team's reply, approval, request for changes or Completed (§235) (`feedbackRefusal` decides when a note is needed). */
export const teamFeedbackSchema = z
  .object({
    kind: z.enum(FEEDBACK_ACTIONS).default("comment"),
    body: z.string().trim().max(BOARD_LIMITS.feedback).default(""),
  })
  .strict();

/** POST /api/hq/needs-you/state — a person's own snooze, dismissal or clear of one inbox item. */
export const needsYouHoldSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("snooze"),
      itemKey: z.string().trim().min(3).max(300),
      fingerprint: z.string().max(500),
      until: z.string().datetime({ offset: true }),
    })
    .strict(),
  z
    .object({
      action: z.literal("dismiss"),
      itemKey: z.string().trim().min(3).max(300),
      fingerprint: z.string().max(500),
    })
    .strict(),
  z.object({ action: z.literal("clear"), itemKey: z.string().trim().min(3).max(300) }).strict(),
]);

// ── Wiki Pages (src/server/wiki-text-pages.ts, CLAUDE.md §180) ─────────────
const textPageTitle = z.string().trim().min(1, "Give the page a title.").max(120);
const textPageContent = z.string().max(200_000, "That page is too long to save in one go. Split it into two pages.");
/** The client's fields: never `teamOnly`, which is the team's (strict, so sending it is a 400). */
export const textPageCreateSchema = z.object({ title: textPageTitle, content: textPageContent.optional() }).strict();
export const textPagePatchSchema = z
  .object({ title: textPageTitle.optional(), content: textPageContent.optional(), baseUpdatedAt: z.string().datetime().optional() })
  .strict()
  .refine((b) => b.title !== undefined || b.content !== undefined, "Nothing to change");
/** The team's fields: the same, plus who sees the page. */
export const teamTextPageCreateSchema = z
  .object({ title: textPageTitle, content: textPageContent.optional(), teamOnly: z.boolean().optional() })
  .strict();
export const teamTextPagePatchSchema = z
  .object({
    title: textPageTitle.optional(),
    content: textPageContent.optional(),
    teamOnly: z.boolean().optional(),
    baseUpdatedAt: z.string().datetime().optional(),
  })
  .strict()
  .refine((b) => b.title !== undefined || b.content !== undefined || b.teamOnly !== undefined, "Nothing to change");

// ── Integrations (src/server/integrations/, CLAUDE.md §193) ─────────────────
const connectionRef = z.string().trim().min(1).max(100);
/** Make a client's connect link, or a fresh one for a connection that's there. */
const integrationLinkSchema = z
  .object({ provider: z.enum(LINKED_PROVIDERS), connectionId: connectionRef.optional() })
  .strict();
/** An address for an automation to send to, or a new one for a connection that's there (§448). */
const integrationPushSchema = z
  .object({ provider: z.literal("PUSH"), name: z.string().trim().max(120, "Keep the name under 120 characters.").optional(), connectionId: connectionRef.optional() })
  .strict();
/** Two-way sync on or off, and adding one card to a tool (§447). */
export const integrationSettingsSchema = z.union([
  z.object({ sendChanges: z.boolean() }).strict(),
  // Where each of the tool's statuses goes (§448).
  z
    .object({
      statusNames: z
        .array(z.object({ name: z.string().trim().min(1).max(200), status: z.enum(["BACKLOG", "TODO", "DOING", "IN_REVIEW", "UI_DONE", "DONE"]) }).strict())
        .max(60, "That's more statuses than a board can have."),
    })
    .strict(),
  // Which of the client's columns each field comes from (§481). Null: don't read it.
  z
    .object({
      columns: z
        .object(Object.fromEntries(COLUMN_FIELDS.map(({ field }) => [field, z.string().min(1).max(COLUMN_NAME_MAX).nullable().optional()])) as Record<ColumnField, z.ZodOptional<z.ZodNullable<z.ZodString>>>)
        .strict()
        .refine((c) => {
          const used = Object.values(c).filter((n) => typeof n === "string");
          return new Set(used).size === used.length;
        }, "Each column can only be used once."),
    })
    .strict(),
  // Who each of the team is in the tool (§484). Null: nobody.
  z.object({ people: z.array(z.object({ userId: z.string().min(1).max(100), id: z.string().min(1).max(200).nullable() }).strict()).max(1000) }).strict(),
]);
export const integrationCardSchema = z.object({ connectionId: connectionRef }).strict();
/** Set up the AI collector (§445). */
export const integrationCollectorSchema = z
  .object({
    provider: z.literal("AI"),
    name: z.string().trim().max(120, "Keep the name under 120 characters.").optional(),
    links: z.array(z.string().trim().min(1).max(2000)).max(COLLECT_LIMITS.links, `Add up to ${COLLECT_LIMITS.links} links.`).default([]),
    text: z.string().max(COLLECT_LIMITS.text, `Paste up to ${COLLECT_LIMITS.text.toLocaleString("en-GB")} characters.`).optional(),
    brief: z.string().trim().max(COLLECT_LIMITS.brief, `Keep it under ${COLLECT_LIMITS.brief} characters.`).optional(),
  })
  .strict();
export const integrationCreateSchema = z.discriminatedUnion("provider", [integrationLinkSchema, integrationPushSchema, integrationCollectorSchema]);
/** The keys a client pastes on their connect link. Which ones are needed is the provider's (readCredentialFields). */
export const integrationCredentialsSchema = z
  .object({ fields: z.record(z.string().max(40), z.string().max(4000, "That's too long to be a key.")).refine((f) => Object.keys(f).length <= 10, "Too many fields.") })
  .strict();
/** What the client picks on their connect link. Both ids come from the tool's own list. */
export const integrationScopeSchema = z
  .object({ groupId: z.string().trim().min(1, "Choose one.").max(300), scopeId: z.string().trim().min(1, "Choose one.").max(300) })
  .strict();
const reviewId = z.string().trim().min(1).max(100);
export const integrationDecisionsSchema = z
  .object({
    decisions: z
      .array(
        z.discriminatedUnion("action", [
          z.object({ id: reviewId, action: z.literal("link"), taskId: z.string().trim().min(1, "Choose the card to link it to.").max(100) }).strict(),
          z.object({ id: reviewId, action: z.literal("create") }).strict(),
          z.object({ id: reviewId, action: z.literal("skip") }).strict(),
        ]),
      )
      .min(1, "Nothing to save.")
      .max(100, "Up to 100 at a time."),
  })
  .strict();

// ── Foundry OS ingest (/api/os/v1, docs/foundry-os.md) ─────────────────────
// Mirrors CreateUploadRequest in Git-Dann/foundry-os-android
// docs/api/foundry-os-ingest-v1.openapi.yaml. Extra fields are ignored so an older server
// accepts a newer phone. `workspaceId` is accepted and ignored: the token decides.

export const OS_MAX_SEGMENT_BYTES = 50 * 1024 * 1024;
export const OS_MAX_SEGMENTS = 2000;
/** About seven hours of 16 kHz mono 16-bit audio. */
export const OS_MAX_TOTAL_BYTES = 1024 * 1024 * 1024;

export const OS_RECORDING_MODES = [
  "VOICE_NOTE", "MEETING", "INTERVIEW", "BRAIN_DUMP", "PRODUCT_IDEA", "JOURNAL",
  "DEV_INSTRUCTION", "RESEARCH_QUESTION", "GENERAL",
] as const;

const osSha256 = z.string().regex(/^[a-f0-9]{64}$/, "must be a lowercase hex SHA-256");

export const osCreateUploadSchema = z
  .object({
    idempotencyKey: z.string().trim().min(1).max(200),
    clientRecordingId: z.string().uuid(),
    title: z.string().trim().max(200).optional().nullable(),
    mode: z.enum(OS_RECORDING_MODES).optional().nullable(),
    workspaceId: z.string().optional().nullable(),
    capturedAt: z.number().int().positive().optional().nullable(),
    durationMs: z.number().int().nonnegative().max(2_147_483_647).optional().nullable(),
    format: z
      .object({
        container: z.string().max(20).optional(),
        codec: z.string().max(40).optional(),
        sampleRateHz: z.number().int().positive().max(384_000).optional(),
        channels: z.number().int().positive().max(8).optional(),
        bitsPerSample: z.number().int().positive().max(64).optional(),
      })
      .optional()
      .nullable(),
    segments: z
      .array(
        z.object({
          index: z.number().int().min(0).max(OS_MAX_SEGMENTS - 1),
          bytes: z.number().int().min(1).max(OS_MAX_SEGMENT_BYTES),
          sha256: osSha256,
          durationMs: z.number().int().nonnegative().optional().nullable(),
        }),
      )
      .min(1)
      .max(OS_MAX_SEGMENTS),
  })
  .superRefine((v, ctx) => {
    const seen = new Set<number>();
    for (const s of v.segments) {
      if (seen.has(s.index)) {
        ctx.addIssue({ code: "custom", path: ["segments"], message: `index ${s.index} appears twice` });
        return;
      }
      seen.add(s.index);
    }
    const total = v.segments.reduce((n, s) => n + s.bytes, 0);
    if (total > OS_MAX_TOTAL_BYTES) {
      ctx.addIssue({ code: "custom", path: ["segments"], message: "recording is larger than 1 GiB" });
    }
  });

export type OsCreateUploadInput = z.infer<typeof osCreateUploadSchema>;

/** Voice id → who it is (§465). An empty name puts "Speaker 2" back. One line each: the names go into the transcript's text. */
const osSpeakerNames = z.record(z.string().min(1).max(60), z.string().max(60).transform((s) => s.replace(/[\r\n:]+/g, " ").trim())).refine((r) => Object.keys(r).length <= 100, "Too many speakers.");
export const osTranscriptSchema = z.object({
  names: osSpeakerNames.optional(),
  language: z.string().max(20).optional().nullable(),
  segments: z.array(z.object({ start: z.number().min(0), end: z.number().min(0), text: z.string().max(5000) })).max(200_000),
  turns: z.array(z.object({ start: z.number().min(0), end: z.number().min(0), speaker: z.string().min(1).max(40) })).max(200_000),
});
export const osWorkerFailSchema = z.object({ error: z.string().min(1).max(1000) });
export const osFileUnderClientSchema = z.object({ clientId: z.string().min(1).max(64).nullable() });
/** Changes to one of your own recordings (§449): its name, where it's filed, who spoke, its bookmarks. */
export const osRecordingPatchSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    clientId: z.string().min(1).max(64).nullable().optional(),
    speakers: osSpeakerNames.optional(),
    /** All of them, in milliseconds from the start (§492). */
    bookmarks: z.array(z.number().int().min(0).max(2_147_483_647)).max(1000).optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), "Nothing to change.");
export const osUploadPatchSchema = z
  .object({ title: z.string().trim().min(1).max(200).optional(), speakers: osSpeakerNames.optional() })
  .refine((b) => b.title !== undefined || b.speakers !== undefined, "Nothing to change.");
export const osTaskPatchSchema = z.object({ status: z.enum(["BACKLOG", "TODO", "DOING", "IN_REVIEW", "UI_DONE", "DONE"]) }).strict();
export const osActionItemPatchSchema = z.object({ done: z.boolean() });
export const osChatSchema = z.object({
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(20_000) })).min(1).max(100),
});
/** Questions about one recording (§491). Ends on the question being asked. */
export const recordingAskSchema = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().trim().min(1).max(8_000) }))
    .min(1)
    .max(30)
    .refine((m) => m.at(-1)?.role === "user", "End with a question."),
});
export const osApproveSchema = z.object({ approve: z.boolean() });
export const osMemorySchema = z.object({ text: z.string().trim().min(1).max(500) });
export const osPushSchema = z.object({
  endpoint: z.string().trim().url().max(2000),
  p256dh: z.string().trim().min(40).max(200),
  auth: z.string().trim().min(16).max(64),
});
export const osPushRemoveSchema = z.object({ endpoint: z.string().trim().max(2000) });
export const osAgentHostIssueSchema = z.object({ name: z.string().trim().min(1).max(100) });
export const osAgentSessionSchema = z.object({
  idempotencyKey: z.string().min(1).max(200),
  hostId: z.string().min(1).max(100),
  action: z.string().min(1).max(64),
  args: z.record(z.string(), z.string().max(4000)).default({}),
});
export const osAgentDecisionSchema = z.object({ decision: z.enum(["APPROVE", "DENY"]) });
