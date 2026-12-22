import { documentAccessFor } from "@/lib/document-access";
import { invoicePayment } from "@/lib/press-billing";
import {
  DocumentStatus,
  LinkType,
  Prisma,
  TimelineView,
  type CTA,
  type CostLineItem,
  type DocumentSection,
  type Export,
  type Link,
  type TimelinePhase,
} from "@prisma/client";
import {
  DEFAULT_PROPOSAL_METADATA,
  defaultAssets,
  defaultCostLineItems,
  defaultCtas,
  defaultLinks,
  defaultTimelinePhases,
  getDefaultProposalSections,
} from "@/lib/default-template";
import type {
  ProposalDocument,
  ProposalMetadata,
  ProposalSection,
  ProposalListItem,
} from "@/types/proposal";

export const DEFAULT_WORKSPACE_SLUG = "gitwork";
export const DEFAULT_TEMPLATE_SLUG = "gitwork-proposal-template";
export const DEFAULT_USER_EMAIL = "owner@gitwork.io";

export const proposalInclude = {
  sections: {
    orderBy: {
      sortOrder: "asc",
    },
  },
  costLineItems: {
    orderBy: {
      sortOrder: "asc",
    },
  },
  timelinePhases: {
    orderBy: {
      sortOrder: "asc",
    },
  },
  assets: {
    orderBy: {
      sortOrder: "asc",
    },
  },
  links: {
    orderBy: {
      sortOrder: "asc",
    },
  },
  ctas: {
    orderBy: {
      sortOrder: "asc",
    },
  },
  template: true,
  // Only what serializeProposal reads (ownerName), never the whole User row with its
  // avatarImage (§430).
  owner: { select: { id: true, name: true, email: true } },
  // Linked Portal client — used to auto-fill the cover's "Client × Gitwork" logo when the
  // document is tied to a WorkspaceClient that already has a logo (falls back to the name).
  client: { select: { id: true, name: true, logoUrl: true } },
} satisfies Prisma.DocumentInclude;

export type ProposalDocumentRecord = Prisma.DocumentGetPayload<{
  include: typeof proposalInclude;
}>;

function asJson<T>(value: Prisma.JsonValue | null | undefined, fallback: T): T {
  if (value === null || value === undefined) {
    return fallback;
  }

  return value as T;
}

function normalizeMetadata(value: Prisma.JsonValue | null | undefined): ProposalMetadata {
  const metadata = asJson<Partial<ProposalMetadata>>(value, {});

  return {
    ...DEFAULT_PROPOSAL_METADATA,
    ...metadata,
    client: metadata.client ?? DEFAULT_PROPOSAL_METADATA.client,
    owner: metadata.owner ?? DEFAULT_PROPOSAL_METADATA.owner,
    version: metadata.version ?? DEFAULT_PROPOSAL_METADATA.version,
    productSignOff: Boolean(metadata.productSignOff),
    techSignOff: Boolean(metadata.techSignOff),
    approvalChecked: Boolean(metadata.approvalChecked),
  };
}

function normalizeSections(sections: DocumentSection[]): ProposalSection[] {
  if (sections.length === 0) {
    return getDefaultProposalSections();
  }

  return sections.map((section) => ({
    id: section.id,
    key: section.key as ProposalSection["key"],
    title: section.title,
    description: section.description ?? undefined,
    sortOrder: section.sortOrder,
    isVisible: section.isVisible,
    data: section.data as unknown as ProposalSection["data"],
    speakerNotes: section.speakerNotes ?? undefined,
    fontSize:
      section.fontSize === "sm" || section.fontSize === "base" || section.fontSize === "lg"
        ? section.fontSize
        : undefined,
  }));
}

function decimalToNumber(value: Prisma.Decimal): number {
  return Number(value.toString());
}

export interface SerializeProposalOptions {
  /** When false, cost line items + the costing section's monetary fields are blanked —
   *  the caller lacks `docs.viewCosts`. Defaults to visible. */
  canViewCosts?: boolean;
}

/** Blank the money out of the costing section's data (keeps narrative copy + currency). */
export function blankCostingData(data: unknown): unknown {
  if (!data || typeof data !== "object") return data;
  return {
    ...(data as Record<string, unknown>),
    discount: 0,
    taxRate: 0,
    teamAllocations: [],
    paymentSchedule: [],
    monthlyCostSummary: "",
    totalCostLabel: "",
  };
}

export function serializeProposal(
  document: ProposalDocumentRecord,
  opts?: SerializeProposalOptions,
): ProposalDocument {
  const hideCosts = opts?.canViewCosts === false;
  const sections = normalizeSections(document.sections);
  return {
    id: document.id,
    workspaceId: document.workspaceId,
    ownerId: document.ownerId,
    templateId: document.templateId,
    documentType: document.documentType,
    status: document.status,
    title: document.title,
    productName: document.productName,
    clientName: document.clientName,
    clientId: document.clientId ?? null,
    // Logo of the linked Portal client (if any) — the cover uses this to auto-fill the
    // "Client × Gitwork" lockup when the per-document override is blank.
    linkedClientLogoUrl: document.client?.logoUrl ?? null,
    summary: document.summary,
    version: document.version,
    documentNumber: document.documentNumber ?? null,
    shareToken: document.shareToken ?? null,
    isShared: document.isShared,
    labels: asJson<string[]>(document.labels, []),
    parentId: document.parentId ?? null,
    expiresAt: document.expiresAt?.toISOString() ?? null,
    metadata: normalizeMetadata(document.metadata),
    exportSettings: asJson<Record<string, unknown>>(document.exportSettings, {}),
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
    sections: hideCosts
      ? sections.map((s) =>
          s.key === "costing" ? { ...s, data: blankCostingData(s.data) as typeof s.data } : s,
        )
      : sections,
    costLineItems: hideCosts
      ? []
      : document.costLineItems.map((item) => ({
          id: item.id,
          category: item.category,
          itemName: item.itemName,
          description: item.description ?? "",
          quantity: decimalToNumber(item.quantity),
          unitCost: decimalToNumber(item.unitCost),
          subtotal: decimalToNumber(item.subtotal),
          costKind: item.costKind,
          sortOrder: item.sortOrder,
        })),
    timelinePhases: document.timelinePhases.map((phase) => ({
      id: phase.id,
      name: phase.name,
      duration: phase.duration,
      summary: phase.summary,
      deliverables: asJson<string[]>(phase.deliverables, []),
      sortOrder: phase.sortOrder,
      viewMode: phase.viewMode,
    })),
    assets: document.assets.map((asset) => ({
      id: asset.id,
      sectionId: asset.sectionId ?? undefined,
      type: asset.type,
      title: asset.title,
      url: asset.url,
      altText: asset.altText,
      placement: asset.placement,
      caption: asset.caption ?? undefined,
      size: asset.size,
      alignment: asset.alignment,
      sortOrder: asset.sortOrder,
    })),
    links: document.links.map((link) => ({
      id: link.id,
      label: link.label,
      url: link.url,
      type: link.type,
      notes: link.notes ?? "",
      sortOrder: link.sortOrder,
    })),
    ctas: document.ctas.map((cta) => ({
      id: cta.id,
      role: cta.role,
      label: cta.label,
      destination: cta.destination,
      destinationType: cta.destinationType,
      sortOrder: cta.sortOrder,
    })),
  };
}

/**
 * Minimal column set for the Docs list. The list only renders the 12 fields below,
 * so selecting them (instead of `include`-ing the full row) keeps heavy JSON columns
 * — `metadata`, `exportSettings`, `summary` — and every child relation off the wire.
 */
export const proposalListSelect = {
  id: true,
  title: true,
  clientName: true,
  productName: true,
  status: true,
  updatedAt: true,
  documentNumber: true,
  documentType: true,
  labels: true,
  parentId: true,
  ownerId: true,
  visibility: true,
  template: { select: { name: true } },
  owner: { select: { name: true } },
  // Visible-block count for the card meta readout, and how many people it's shared with (§279).
  // Cheap aggregates, no heavy JSON on the wire.
  _count: { select: { sections: true, members: true } },
  // Read on the server only, for a suite invoice's paid / due state (§342). Not sent as is.
  metadata: true,
} satisfies Prisma.DocumentSelect;

/**
 * The list select for one viewer (§279): adds whether THEY starred it and whether it is shared
 * with THEM, each filtered to their own row so the payload stays one row at most. A null viewer
 * (the API key) gets the base select and reads as "not starred, not named".
 */
export function proposalListSelectFor(viewerId: string | null) {
  const userId = viewerId ?? "";
  return {
    ...proposalListSelect,
    favorites: { where: { userId }, select: { id: true }, take: 1 },
    members: { where: { userId }, select: { id: true }, take: 1 },
  } satisfies Prisma.DocumentSelect;
}

/** `favorites` / `members` hold the VIEWER's own row at most; only their length is read. */
export type ProposalListRow = Prisma.DocumentGetPayload<{ select: typeof proposalListSelect }> & {
  favorites?: unknown[];
  members?: unknown[];
};

export function serializeProposalListItem(proposal: ProposalListRow, viewerId: string | null = null): ProposalListItem {
  return {
    id: proposal.id,
    title: proposal.title,
    clientName: proposal.clientName,
    productName: proposal.productName,
    status: proposal.status,
    updatedAt: proposal.updatedAt.toISOString(),
    templateName: proposal.template?.name ?? null,
    ownerName: proposal.owner.name,
    documentNumber: proposal.documentNumber ?? null,
    documentType: proposal.documentType,
    labels: asJson<string[]>(proposal.labels, []),
    parentId: proposal.parentId ?? null,
    isFavorite: (proposal.favorites?.length ?? 0) > 0,
    sectionCount: proposal._count?.sections ?? 0,
    visibility: proposal.visibility,
    sharedWithCount: proposal._count?.members ?? 0,
    payment: invoicePayment(proposal.metadata),
    access: documentAccessFor(viewerId, {
      ownerId: proposal.ownerId,
      visibility: proposal.visibility,
      sharedWithViewer: (proposal.members?.length ?? 0) > 0,
    }),
  };
}

export function getDefaultSectionPayload(): Array<
  Prisma.DocumentSectionCreateWithoutDocumentInput
> {
  return getDefaultProposalSections().map((section, index) => ({
    key: section.key,
    title: section.title,
    description: section.description,
    sortOrder: section.sortOrder ?? index,
    isVisible: section.isVisible,
    data: section.data as unknown as Prisma.InputJsonValue,
  }));
}

export function getDefaultCostsPayload(): Array<
  Prisma.CostLineItemCreateWithoutDocumentInput
> {
  return defaultCostLineItems.map((item, index) => ({
    ...(item.id ? { id: item.id } : {}),
    category: item.category,
    itemName: item.itemName,
    description: item.description,
    quantity: new Prisma.Decimal(item.quantity),
    unitCost: new Prisma.Decimal(item.unitCost),
    subtotal: new Prisma.Decimal(item.subtotal),
    costKind: item.costKind,
    sortOrder: item.sortOrder ?? index,
  }));
}

export function getDefaultTimelinePayload(): Array<
  Prisma.TimelinePhaseCreateWithoutDocumentInput
> {
  return defaultTimelinePhases.map((phase, index) => ({
    name: phase.name,
    duration: phase.duration,
    summary: phase.summary,
    deliverables: phase.deliverables as unknown as Prisma.InputJsonValue,
    sortOrder: phase.sortOrder ?? index,
    viewMode: phase.viewMode,
  }));
}

export function getDefaultLinkPayload(): Array<Prisma.LinkCreateWithoutDocumentInput> {
  return defaultLinks.map((link, index) => ({
    label: link.label,
    url: link.url,
    type: link.type,
    notes: link.notes,
    sortOrder: link.sortOrder ?? index,
  }));
}

export function getDefaultCtaPayload(): Array<Prisma.CTACreateWithoutDocumentInput> {
  return defaultCtas.map((cta, index) => ({
    role: cta.role,
    label: cta.label,
    destination: cta.destination,
    destinationType: cta.destinationType,
    sortOrder: cta.sortOrder ?? index,
  }));
}

export function getDefaultAssetPayload(): Array<Prisma.AssetCreateWithoutDocumentInput> {
  return defaultAssets.map((asset, index) => ({
    type: asset.type,
    title: asset.title,
    url: asset.url,
    altText: asset.altText,
    placement: asset.placement,
    caption: asset.caption,
    size: asset.size,
    alignment: asset.alignment,
    sortOrder: asset.sortOrder ?? index,
  }));
}

export function resolveStatus(value?: string | null): DocumentStatus | undefined {
  if (!value) {
    return undefined;
  }

  const upper = value.toUpperCase();
  if (upper in DocumentStatus) {
    return upper as DocumentStatus;
  }

  return undefined;
}

export function resolveDestinationType(value?: string | null): LinkType {
  if (!value) {
    return LinkType.EXTERNAL_URL;
  }

  const upper = value.toUpperCase();
  if (upper in LinkType) {
    return upper as LinkType;
  }

  return LinkType.EXTERNAL_URL;
}

export function normalizeSubtotal(item: {
  quantity: number;
  unitCost: number;
  subtotal?: number;
}): Prisma.Decimal {
  const subtotal = item.subtotal ?? item.quantity * item.unitCost;
  return new Prisma.Decimal(subtotal);
}

export function mapDeliverables(value: string[] | Prisma.JsonValue): Prisma.InputJsonValue {
  if (Array.isArray(value)) {
    return value;
  }

  return [];
}

export function pickViewMode(mode?: string): TimelineView {
  if (mode === "MILESTONE") {
    return TimelineView.MILESTONE;
  }

  return TimelineView.LIST;
}

export type ProposalGraph = {
  sections: DocumentSection[];
  costLineItems: CostLineItem[];
  timelinePhases: TimelinePhase[];
  links: Link[];
  ctas: CTA[];
  exports: Export[];
};
