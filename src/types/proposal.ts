export type DocumentStatus =
  | "DRAFT"
  | "PRODUCT_SIGN_OFF"
  | "TECH_SIGN_OFF"
  | "IN_REVIEW"
  | "APPROVED"
  | "SENT"
  | "ACCEPTED"
  | "DECLINED"
  | "ARCHIVED";

/**
 * Every document type, in `prisma/schema.prisma`'s order — the ONE list, which everything else
 * derives from.
 *
 * It used to be a bare union, and the same twelve strings were then re-typed by hand in the Zod
 * schema, in the MCP tool schemas and in two label maps. Adding PRESS and GRID to the Prisma enum
 * and the union (§194) left the Zod schema behind, so the Press card on the Docs library answered
 * every click with `Validation failed: documentType — Invalid option`. A union cannot catch that:
 * the stale list was a *narrower* literal set, which still type-checks everywhere.
 *
 * So the array is the source and the union is derived from it, and
 * `__tests__/document-types.test.ts` reconciles the array against the Prisma enum — the same
 * drift guard the Pulse check catalogue uses, for the same reason.
 */
export const DOCUMENT_TYPES = [
  "PROPOSAL",
  "SLA",
  "SOW",
  "MSA",
  "NDA",
  "CO",
  "DSA",
  "HANDOVER",
  "REPORT",
  "BRIEF",
  "DECK",
  "PRESS",
  "GRID",
  "OTHER",
] as const;

export type DocumentType = (typeof DOCUMENT_TYPES)[number];

/**
 * The types whose content is a FILE on the Document rather than `DocumentSection` rows —
 * `deckDoc`, `pressDoc`, `gridDoc` respectively.
 *
 * One list, because the same fact was being restated: the MCP refuses to create these (nothing
 * there can write the file, so it would hand back an empty shell), and the create route must not
 * seed them with sections. It did, because the template lookup falls back to the proposal
 * blueprint for any type with no seeded template — so a new spreadsheet got seven proposal
 * sections and the library drew a Grid card reading "7 BLOCKS" (§208).
 */
export const FILE_BACKED_DOC_TYPES = ["DECK", "PRESS", "GRID"] as const satisfies ReadonlyArray<
  (typeof DOCUMENT_TYPES)[number]
>;

export type FileBackedDocumentType = (typeof FILE_BACKED_DOC_TYPES)[number];

export type SectionKey =
  // ── Shared / proposal-original ─────────────────────────────────────────────
  | "cover"
  | "introduction"
  | "product_overview"
  | "objectives"
  | "touchpoints"
  | "timeline"
  | "costing"
  | "cta_next_steps"
  | "supporting_links_assets"
  | "assumptions"
  | "out_of_scope"
  | "signoff_footer"
  // ── SLA / contract sections (Sprint 3) ────────────────────────────────────
  | "parties"          // signatories / counterparties block
  | "service_tiers"    // table of service tiers, uptime targets, support hours
  | "response_times"   // table of priorities, first-response + resolution SLAs
  | "escalation"       // ordered escalation ladder
  | "exclusions"       // bulleted exclusions with rationale
  | "penalties"        // service credit / penalty schedule
  | "term"             // effective date, duration, renewal, notice period
  | "signatures"       // signature blocks for each party
  // ── Generic blocks (Sprint 7 — new) ────────────────────────────────────────
  | "heading"          // visual section heading, three sizes
  | "prose"            // freeform markdown-ish prose
  | "callout"          // highlighted note (info / warning / success / danger)
  | "image"            // standalone image with caption + alignment
  | "divider"          // visual rule, spacer, or page break
  // ── Sprint 8 expansion (P4.15) ─────────────────────────────────────────────
  | "data_table"       // generic editable rows/columns table
  | "pricing_tiers"    // 3-column tier comparison (Bronze / Silver / Gold)
  | "kpi_strip"        // 4-column big-figure stat row
  | "faq"              // Q + A pairs
  | "comparison_table" // us vs them with checkmarks
  | "video_embed"      // YouTube / Loom / Vimeo with caption
  | "code_snippet"     // monospace code block with language label
  | "checklist"        // polarity-aware list (include / exclude) — P4.16 consolidation
  | "breakdown"        // labelled breakdown list (label · count · description, hairline rules)
  // ── Sprint 9 (infographic-inspired) ─────────────────────────────────────────
  | "process_steps"     // numbered step/workflow pills with connecting arrows
  | "do_dont"           // paired do (green ticks) / don't (red crosses) panels
  | "principles_grid"   // numbered principles grid (light or navy)
  | "category_checklist"; // grid of small titled checklist cards

export type CostKind = "ONE_OFF" | "RECURRING";

export type LinkType =
  | "INTERNAL_ROUTE"
  | "EXTERNAL_URL"
  | "DECK_LINK"
  | "DOCUMENT_LINK"
  | "EMAIL_LINK";

export type AssetType =
  | "COVER_IMAGE"
  | "SECTION_GRAPHIC"
  | "DIAGRAM"
  | "LOGO"
  | "SCREENSHOT";

export type AssetSize = "SMALL" | "MEDIUM" | "LARGE" | "FULL";

export type AssetAlignment = "LEFT" | "CENTER" | "RIGHT" | "FULL";

export type TimelineViewMode = "LIST" | "MILESTONE";
export type AssignmentTimelineMode = "DEFAULT" | "MANUAL";

/**
 * The optional parts of a cover. The registry that gives each one a label, a default and an
 * empty-check lives in `src/lib/sections/cover-elements.ts` — these ids are here because this is
 * where the section data shapes live, and importing them back would invert the dependency.
 */
export type CoverElementId =
  | "contents"
  | "covers"
  | "parties"
  | "executiveSummary"
  | "stats"
  | "confidentiality";

/** A detail-strip row whose value the document already knows — picked, never retyped. */
export type CoverDetailSource =
  | "client"
  | "preparedBy"
  | "date"
  | "version"
  | "status"
  | "documentNumber";

export type CoverDetailRow =
  /** `label` overrides the source's own ("Prepared for" instead of "Client"). */
  | { kind: "auto"; source: CoverDetailSource; label?: string }
  | { kind: "custom"; label: string; value: string };

export interface CoverSectionData {
  proposalTitle: string;
  productName: string;
  clientName: string;
  subtitle: string;
  date: string;
  confidentiality: string;
  confidentialityMode?: "INTERNAL" | "EXTERNAL";
  heroImage?: string;
  /**
   * Visual treatment of the cover hero. `light` (editorial, warm canvas, blue used only as a
   * thin accent) is the Docs default; `minimal` is the barest variant; `bold` is the legacy
   * full-bleed blue gradient. `undefined` → the Docs surface defaults to `light`.
   */
  coverStyle?: "light" | "minimal" | "bold";
  brandLockup?: "GITWORK" | "CLIENT_X_GITWORK";
  /** Per-document override for the Foundry/Gitwork mark. Blank → workspace branding logo. */
  brandLogoUrl?: string;
  /** Client logo for the "Client × Gitwork" lockup. Blank → the client name is shown instead. */
  clientLogoUrl?: string;
  /**
   * The cover's bordered `COVERS · a · b · c` scope strip — one line saying what the document
   * covers (e.g. `THE MATCHMAKER UK PLATFORM` · `SHUFFLE LOVE (IN FORMATION)`). Authored per
   * document in the cover editor; empty/absent → no strip is rendered at all.
   */
  covers?: string[];
  /**
   * @deprecated Superseded by `elements.contents`. **Kept and still read** as a fallback in
   * `coverElementVisible` — documents saved while this was the only shape carry it, and dropping it
   * would silently flip those covers back on. Write `elements` for anything new.
   */
  showContents?: boolean;
  /**
   * Per-element visibility overrides for the cover. Absent → each element's own default
   * (`COVER_ELEMENTS` in `src/lib/sections/cover-elements.ts`).
   *
   * An explicit choice always wins, so turning something off sticks rather than being re-applied
   * by the default on the next render.
   */
  elements?: Partial<Record<CoverElementId, boolean>>;
  /**
   * The cover's bottom detail strip, composed by the author — known sources (Client, Date, Status…)
   * plus free label/value rows, in order.
   *
   * ⚠️ `undefined` means "never edited" and renders `DEFAULT_DETAIL_ROWS` — the exact strip every
   * cover showed before it was composable. That is a back-compat contract: an untouched document,
   * including one already sent to a client, must not change.
   */
  details?: CoverDetailRow[];
}

export interface IntroductionSectionData {
  statement: string;
  summary: string;
  graphic?: string;
}

export interface ProductOverviewSectionData {
  platformDescription: string;
  audience: string;
  valueProposition: string;
  platformsSupported: string;
  workflowGraphic?: string;
}

export interface ObjectiveItem {
  id: string;
  title: string;
  description: string;
  icon?: string;
}

export interface ObjectivesSectionData {
  items: ObjectiveItem[];
}

export interface TouchpointItem {
  id: string;
  title: string;
  summary: string;
  features: string[];
  notes?: string;
  graphic?: string;
  callout?: string;
}

export interface TouchpointsSectionData {
  items: TouchpointItem[];
}

export interface TimelineSectionData {
  viewMode: TimelineViewMode;
}

export interface CostTeamAllocationRow {
  id: string;
  teamMemberName: string;
  role: string;
  techStack: string;
  monthsRequired: number;
  dayRate: number | null;
  monthlyRate: number | null;
  totalCost: number | null;
  included: boolean;
}

export interface PaymentScheduleRow {
  id: string;
  timelinePhaseId?: string;
  phaseLabel?: string;
  phaseDuration?: string;
  phaseTotal?: number | null;
  action: string;
  periodCovered: string;
  paymentPercent?: number | null;
  includedWork: string;
  amount: number | null;
}

export interface CostingSectionData {
  currency: "GBP" | "USD" | "EUR";
  discount: number;
  taxRate: number;
  monthlyCostSummary: string;
  durationSummary: string;
  totalCostLabel: string;
  supportingNarrative: string;
  paymentScheduleIntro: string;
  paymentTerms: string;
  vatNotice: string;
  ipTransferNotice: string;
  teamAllocations: CostTeamAllocationRow[];
  paymentSchedule: PaymentScheduleRow[];
  additionalNotes: string[];
  assignmentTimelineMode?: Record<string, AssignmentTimelineMode>;
}

export interface CtaSectionData {
  headline: string;
  body: string;
  /**
   * `default` = the original eyebrow + headline + body + CTA buttons card (unchanged).
   * `contact` = the MD's live-proposal closing: an optional contact card, one full-width accent
   * button, and an optional small-print legal line. Every field below is optional, so a document
   * written before this existed renders exactly as it always did.
   */
  style?: "default" | "contact";
  /** Named contact for the closing card (`contact` style). Nothing renders when `name` is blank. */
  contact?: { name?: string; role?: string; email?: string };
  /** Secondary people listed under an "ALSO ON THIS ENGAGEMENT" label. */
  alsoOn?: Array<{ name: string; role?: string }>;
  /** Full-width accent pill button. Falls back to the PRIMARY `Cta` record when blank. */
  buttonLabel?: string;
  buttonUrl?: string;
  /** Small-print line beneath the button (validity, VAT, contract precedence…). */
  legalNote?: string;
}

export interface SupportingLinksSectionData {
  notes: string;
}

export interface ListSectionData {
  items: string[];
}

export interface SignoffFooterSectionData {
  preparedBy: string;
  team: string;
  contactDetails: string;
  footerNote: string;
  showBrandingBlock: boolean;
  signatureName: string;
  signatureDate: string;
}

// ── SLA / contract section data shapes (Sprint 3) ─────────────────────────────────────────

export interface PartyItem {
  id: string;
  name: string;
  role: string;          // e.g. "Service Provider", "Customer", "Authorised Signatory"
  organization: string;
  email: string;
  /** Whether this party signs the document. Used by the signatures block. */
  signatureRequired: boolean;
  /**
   * Optional detail lines describing the party — company number, registered office, "in a personal
   * capacity". One entry per rendered line/clause fragment; blank entries are dropped at render.
   * Mirrors `SignatureBlockItem.details`. Documents written before this field carried the same
   * information in `organization` / `email`, which stay the back-compat fallback
   * (`partyDetailLines` in `src/lib/sections/parties-text.ts`).
   */
  details?: string[];
  /**
   * The term this party is referred to by for the rest of the agreement — rendered in quotes at the
   * end of its clause, e.g. `("Gitwork")` / `("the Client")`. Derived from `role`, else the name
   * with its entity words stripped, when left blank (`partyDefinedTerm`).
   */
  definedTerm?: string;
}

export interface PartiesSectionData {
  /** Free-text preamble shown above the parties list (e.g. "This Agreement is made between:"). */
  intro: string;
  parties: PartyItem[];
}

export interface ServiceTierItem {
  id: string;
  name: string;            // e.g. "Standard", "Premium"
  services: string;        // What's included at this tier
  uptimeTarget: string;    // e.g. "99.9%"
  supportHours: string;    // e.g. "Mon-Fri 09:00-18:00 UK"
}

export interface ServiceTiersSectionData {
  intro: string;
  tiers: ServiceTierItem[];
}

export interface ResponsePriorityItem {
  id: string;
  priority: string;        // e.g. "P1 - Critical"
  definition: string;      // What qualifies as this priority
  firstResponse: string;   // e.g. "Within 1 business hour"
  resolution: string;      // e.g. "Within 4 business hours"
}

export interface ResponseTimesSectionData {
  intro: string;
  priorities: ResponsePriorityItem[];
}

export interface EscalationLevelItem {
  id: string;
  level: number;           // 1, 2, 3...
  contact: string;         // Role + name (e.g. "Account Manager — Dan Lindsay")
  timeframe: string;       // When to escalate (e.g. "After 2 hours without response")
  criteria: string;        // Trigger criteria
}

export interface EscalationSectionData {
  intro: string;
  levels: EscalationLevelItem[];
}

export interface ExclusionItem {
  id: string;
  exclusion: string;
  rationale: string;       // Why this is excluded
}

export interface ExclusionsSectionData {
  intro: string;
  items: ExclusionItem[];
}

export interface PenaltyTierItem {
  id: string;
  trigger: string;         // What event triggers a credit (e.g. "Uptime falls below 99.0%")
  credit: string;          // The credit amount (e.g. "10% of monthly fee")
  cap: string;             // Optional cap (e.g. "Capped at 50% of monthly fee")
}

export interface PenaltiesSectionData {
  intro: string;
  tiers: PenaltyTierItem[];
}

export interface TermSectionData {
  effectiveDate: string;       // ISO date
  initialTermMonths: number;   // e.g. 12
  autoRenew: boolean;
  renewalTerm: string;         // Free-text, e.g. "Successive 12-month periods"
  noticePeriodDays: number;    // e.g. 60
  governingLaw: string;        // e.g. "England and Wales"
  terminationForCause: string; // Free-text describing termination rights
}

export interface SignatureBlockItem {
  id: string;
  partyName: string;
  signatoryName: string;
  signatoryRole: string;
  signatoryEmail: string;
  /** Filled at signing time (Sprint 4 e-sig); kept blank in v3. */
  signatureDate: string;
  /** Captured signature data URL (PNG), typed string, or DocuSeal reference. */
  signaturePayload?: string;
  /** Exact name recorded when consent was signed. */
  signedName?: string;
  /** True when this block has been signed. */
  signed?: boolean;
  /** Optional detail lines printed under the party name (company number, registered office, …).
   *  One entry per rendered line; blank entries are dropped at render. */
  details?: string[];
  /** True when this block is an individual signing in a personal capacity rather than an officer
   *  signing for a company — the card then reads "SIGNED PERSONALLY BY" and asks for a witness
   *  name in place of a position. */
  personal?: boolean;
  /** Signatory classification for DocuSeal integration: "gitwork" (supplier) or "client" (counterparty). */
  type?: "gitwork" | "client";
  /** Variable key for the signature field in doc / DocuSeal tags (e.g. "gitwork_signature", "client_signature_1"). */
  variableName?: string;
}

export interface SignaturesSectionData {
  intro: string;
  blocks: SignatureBlockItem[];
  /** Optional accent-ruled "NOTE ON SIGNING" callout under the signature cards (counterpart
   *  clauses, wet-ink instructions, …). Nothing renders when empty. */
  note?: string;
}

// ── Generic blocks (Sprint 7 — new) ───────────────────────────────────────────────────────

export interface HeadingSectionData {
  /** Visual size — h1 (page-level), h2 (section), h3 (subsection). */
  level: "h1" | "h2" | "h3";
  /**
   * Heading text. A word or phrase wrapped in single asterisks is rendered as the **accent tail** —
   * serif italic in `--doc-accent` — e.g. `Five angles of *attack.*`. Plain text is unaffected, so
   * this is backwards-compatible; see `parseAccentSegments` in `src/lib/sections/variant-helpers.ts`.
   */
  text: string;
  /** Optional eyebrow above the heading (mono caps). */
  eyebrow?: string;
  /** `default` = plain heading; `banner` = full-bleed navy hero band (mono eyebrow + serif title
   *  + optional lead), like the infographic's opener. */
  style?: "default" | "banner";
  /** Optional lead paragraph shown under a banner-style heading. */
  subtitle?: string;
}

// ── Infographic-inspired blocks (Sprint 9) ──────────────────────────────────
export interface ProcessStepsSectionData {
  intro?: string;
  /** `description` renders only in the `stepped` style (the muted line under each step title). */
  steps: Array<{ label: string; note?: string; description?: string }>;
  /** Highlight the final step in the accent colour (the "Deploy to production" pill). */
  highlightLast?: boolean;
  /** Show connecting arrows between steps. */
  arrows?: boolean;
  /** Flowing row of pills vs a vertical stack. */
  layout?: "row" | "stack";
  /**
   * `pills` (default, unchanged) = connected pills. `stepped` = the MD's reference: full-width rows
   * with a serif-italic accent roman numeral in the gutter, a serif title, a muted description, and
   * a hairline between rows.
   */
  style?: "pills" | "stepped";
}

export interface DoDontSectionData {
  doTitle?: string;
  doItems: string[];
  dontTitle?: string;
  dontItems: string[];
  footnote?: string;
  /** The "don't" panel: dark (navy) or light. Applies to the `panels` style only. */
  dontStyle?: "dark" | "light";
  /**
   * `panels` (default, unchanged) = the tick/cross panels. `ledger` = the MD's reference: two
   * mono-headed columns of hairline-separated rows, accent ✓ against muted ✕, no panel fill.
   */
  style?: "panels" | "ledger";
}

export interface PrinciplesGridSectionData {
  /** `label` and `highlighted` render in the `cards` style only. */
  items: Array<{ title: string; detail?: string; label?: string; highlighted?: boolean }>;
  columns?: 2 | 3;
  /**
   * `light` (default) / `dark` — unchanged. `cards` = the MD's reference: separated cards with a
   * mono `NN / LABEL` eyebrow, one optionally accent-highlighted.
   */
  style?: "light" | "dark" | "cards";
  /** Optional full-width card below the grid (`cards` style) — the reference's closing statement. */
  footer?: { title?: string; body?: string };
}

export interface CategoryChecklistSectionData {
  groups: Array<{ title: string; items: string[] }>;
  columns?: 1 | 2 | 3 | 4;
}

export interface ProseSectionData {
  /** Markdown-ish content. The preview renders paragraphs split on \n\n and trims line breaks. */
  content: string;
  /**
   * How the content is rendered. Absent or `"prose"` = markdown paragraphs (the original, unchanged
   * behaviour). `"clauses"` = the house legal numbering — each non-indented line becomes a `1.1`
   * clause and each indented line an `(a)` sub-item, numbered automatically by CSS counters.
   */
  style?: "prose" | "clauses";
  /**
   * The section number that drives clause numbering (`"2"` → `2.1`, `2.2`, …). Clause style only;
   * defaults to `"1"`. Not a stored document field — it's authored per prose block.
   */
  clauseSection?: string;
}

export interface CalloutSectionData {
  /** `outline` = no fill, hairline border, serif headline + body (the reference's "a disclosure,
   *  up front"). The five filled tones are unchanged. */
  tone: "info" | "warning" | "success" | "danger" | "neutral" | "outline";
  /** Optional headline above the body. */
  headline?: string;
  body: string;
}

export interface ImageSectionData {
  url: string;
  altText: string;
  caption?: string;
  /** Image width — fits to its alignment. */
  size: "small" | "medium" | "large" | "full";
  alignment: "left" | "center" | "right";
}

export interface DividerSectionData {
  /** Variant determines visual: rule = hairline; spacer = empty whitespace; page-break = forces a new page on print. */
  variant: "rule" | "spacer" | "page-break";
  /** Used by `spacer` variant — controls the gap height (px). */
  spacing?: number;
}

// ── Sprint 8 — new block data shapes (P4.15 / P4.16) ──────────────────────────────────────

export interface DataTableSectionData {
  /** Column headers. Length controls column count. */
  columns: string[];
  /** Each row is an array of cell strings; aligned to `columns` by index. */
  rows: string[][];
  /** Optional caption rendered above the table. */
  caption?: string;
  /** Show the column-heading row. Default true. When false the table renders body rows only. */
  showHeader?: boolean;
}

export interface PricingTierItem {
  name: string;
  price: string;
  /** Single-line frequency / cadence — e.g. "/ month", "one-off". */
  cadence?: string;
  /** Optional one-line tagline below the name. */
  tagline?: string;
  /** Feature bullets. Plain strings; checkmarks are added in preview. */
  features: string[];
  /** Optional CTA button label + url. Only renders when label is set. */
  ctaLabel?: string;
  ctaUrl?: string;
  /** Highlights this tier ("most popular" / "recommended"). At most one should be highlighted. */
  highlighted?: boolean;
  /** Mono label above the price in the `recommended` style. Defaults to `FROM`. */
  priceLabel?: string;
  /** Muted line under the price ("5 days, fixed price"). Falls back to `cadence`. */
  subline?: string;
  /** Badge text on the highlighted tier. Defaults to `RECOMMENDED`. */
  badgeLabel?: string;
}

export interface PricingTiersSectionData {
  intro?: string;
  tiers: PricingTierItem[];
  /**
   * `cards` (default, unchanged) = the app-styled comparison cards. `recommended` = the MD's
   * reference: the highlighted tier on a dark face with an accent badge, a `FROM` label, a big
   * serif price, a muted sub-line and an accent-tick feature list; the rest light, same skeleton.
   */
  style?: "cards" | "recommended";
}

export interface KpiStripItem {
  /** The big figure — usually a number with unit. */
  value: string;
  /** Caption below the figure. */
  label: string;
  /** Optional context line above the value (e.g. "Q2 result"). */
  context?: string;
  /** Render this card inverted (dark background, light text) to make one stat stand out. */
  emphasis?: boolean;
}

export interface KpiStripSectionData {
  items: KpiStripItem[];
}

/** One row of a `breakdown` block — a bold label, an optional accent count, and a description. */
export interface BreakdownItem {
  /** Bold label, e.g. "Subscription confusion (Stripe vs App Store)". */
  label: string;
  /** Optional short count/metric shown in the accent colour after the label, e.g. "6". */
  count?: string;
  /** Explanatory sentence beneath the label. */
  description: string;
}

export interface BreakdownSectionData {
  items: BreakdownItem[];
}

export interface FaqItem {
  question: string;
  answer: string;
}

export interface FaqSectionData {
  intro?: string;
  items: FaqItem[];
}

export interface ComparisonRow {
  /** Row label (capability / feature). */
  label: string;
  /** Optional sub-line under the label. */
  detail?: string;
  /** "us" cell: true → checkmark, false → cross, string → freeform text. */
  us: boolean | string;
  /** "them" cell — same as `us`. */
  them: boolean | string;
}

export interface ComparisonTableSectionData {
  /** Heading for our side (default "Gitwork"). */
  usLabel: string;
  /** Heading for the other side (default "Status quo"). */
  themLabel: string;
  rows: ComparisonRow[];
  /** Show the column-heading row. Default true. When false the table renders body rows only. */
  showHeader?: boolean;
}

export interface VideoEmbedSectionData {
  /** Full URL — Loom share link, YouTube watch URL, Vimeo, etc. */
  url: string;
  /** Optional caption shown beneath the player. */
  caption?: string;
  /** Aspect ratio (default 16:9). */
  aspectRatio?: "16:9" | "4:3" | "1:1";
}

export interface CodeSnippetSectionData {
  /** Display label (e.g. "TypeScript", "Bash"). Purely cosmetic. */
  language?: string;
  /** Optional filename shown in the snippet header. */
  filename?: string;
  code: string;
  /** Optional caption rendered below the snippet — supports inline markdown. */
  caption?: string;
  /** Show 1-based line numbers in a gutter. Off by default; useful when prose cites a line. */
  showLineNumbers?: boolean;
  /**
   * Wrap long lines instead of scrolling them.
   *
   * ON by default, and that default is deliberate: a document is often printed to PDF, and a
   * horizontally scrolling `<pre>` silently CUTS OFF everything past the page edge on paper —
   * there is no scrollbar to drag on a printed page. Turn it off only for a block whose
   * alignment matters more than its completeness.
   */
  wrapLines?: boolean;
}

export interface ChecklistSectionData {
  /** INCLUDE → green checks ("what's in scope"). EXCLUDE → red crosses ("what's out"). */
  polarity: "INCLUDE" | "EXCLUDE";
  intro?: string;
  items: string[];
  /**
   * `icon` (default, unchanged) = the polarity tick/cross circles. `arrow` = the reference's accent
   * `→` markers on hairline-separated rows ("what we need from you").
   */
  marker?: "icon" | "arrow";
  /** 1 (default) or 2 columns. */
  columns?: 1 | 2;
}

export type ProposalSectionData =
  | CoverSectionData
  | IntroductionSectionData
  | ProductOverviewSectionData
  | ObjectivesSectionData
  | TouchpointsSectionData
  | TimelineSectionData
  | CostingSectionData
  | CtaSectionData
  | SupportingLinksSectionData
  | ListSectionData
  | SignoffFooterSectionData
  | PartiesSectionData
  | ServiceTiersSectionData
  | ResponseTimesSectionData
  | EscalationSectionData
  | ExclusionsSectionData
  | PenaltiesSectionData
  | TermSectionData
  | SignaturesSectionData
  | HeadingSectionData
  | ProseSectionData
  | CalloutSectionData
  | ImageSectionData
  | DividerSectionData
  | DataTableSectionData
  | PricingTiersSectionData
  | KpiStripSectionData
  | FaqSectionData
  | ComparisonTableSectionData
  | VideoEmbedSectionData
  | CodeSnippetSectionData
  | ChecklistSectionData
  | BreakdownSectionData
  | ProcessStepsSectionData
  | DoDontSectionData
  | PrinciplesGridSectionData
  | CategoryChecklistSectionData;

/** Per-section text-scale preset. Applied as a CSS zoom on the section wrapper so titles,
 *  body, tables, cards etc. scale proportionally without editing each section's CSS. */
export type SectionFontSize = "sm" | "base" | "lg";

export interface ProposalSection {
  id?: string;
  key: SectionKey;
  title: string;
  description?: string;
  sortOrder: number;
  isVisible: boolean;
  data: ProposalSectionData;
  /** Presenter-only notes surfaced in presentation mode's notes panel. Never rendered in the
   *  doc body, public share, or PDF. */
  speakerNotes?: string;
  /** Optional text-scale override for this section. Undefined = default ("base"). */
  fontSize?: SectionFontSize;
}

export interface CostLineItemInput {
  id?: string;
  category: string;
  itemName: string;
  description?: string;
  quantity: number;
  unitCost: number;
  subtotal: number;
  costKind: CostKind;
  sortOrder: number;
}

export interface TimelinePhaseInput {
  id?: string;
  name: string;
  duration: string;
  summary: string;
  deliverables: string[];
  sortOrder: number;
  viewMode: TimelineViewMode;
}

export interface AssetInput {
  id?: string;
  sectionId?: string;
  type: AssetType;
  title: string;
  url: string;
  altText: string;
  placement: string;
  caption?: string;
  size: AssetSize;
  alignment: AssetAlignment;
  sortOrder: number;
}

export interface ProposalLinkInput {
  id?: string;
  label: string;
  url: string;
  type: LinkType;
  notes?: string;
  sortOrder: number;
}

export interface CTAInput {
  id?: string;
  role: "PRIMARY" | "SECONDARY";
  label: string;
  destination: string;
  destinationType: LinkType;
  sortOrder: number;
}

export interface ProposalMetadata {
  client: string;
  owner: string;
  expiryDate?: string;
  version: string;
  notes?: string;
  internalComments?: string;
  productSignOff: boolean;
  techSignOff: boolean;
  approvalChecked: boolean;
  /**
   * Fingerprint baseline of document sections captured when DocuSeal is activated.
   * Stored on the document so staleness checks survive reloads and work across browsers.
   */
  docusealBaseline?: string | null;
  /**
   * Per-document override for whether the internal review track (Product / Tech / MD sign-off)
   * applies. `undefined` → fall back to the doc type's default (see `DOC_TYPE_CONFIG`). Set
   * explicitly to force the review track on or off regardless of type.
   */
  approvalTrackEnabled?: boolean;
  /**
   * Per-document visual theme — a PALETTE choice only; both themes share the standard Foundry type
   * system (DM Serif Display headings / Inter body / JetBrains Mono labels + clause numbers).
   * `"gitwork"` is the DEFAULT (see `DEFAULT_DOC_THEME`): brand cream paper, purple accent, white
   * tiles, navy cover + running header. `"foundry"` is the older cream/periwinkle statement look.
   * Drives `data-doc-theme` on `.proposal-document`.
   */
  docTheme?: DocTheme;
}

export type DocTheme = "foundry" | "gitwork";

/**
 * Gitwork FIRST — every document defaults to the brand theme. Single source of truth: read this
 * instead of writing `?? "gitwork"` at each call site (scattered literals silently drift, see
 * CLAUDE.md §31).
 */
export const DEFAULT_DOC_THEME: DocTheme = "gitwork";

export interface ProposalDocument {
  id: string;
  workspaceId: string;
  ownerId: string;
  templateId?: string | null;
  documentType: DocumentType;
  status: DocumentStatus;
  title: string;
  productName?: string | null;
  clientName?: string | null;
  /** Linked Portal client id (Document.clientId), if this doc is tied to a WorkspaceClient. */
  clientId?: string | null;
  /** Logo of the linked Portal client. Used to auto-fill the cover's client lockup when the
   *  per-document `CoverSectionData.clientLogoUrl` override is blank. */
  linkedClientLogoUrl?: string | null;
  summary?: string | null;
  version: string;
  /** Workspace-scoped, type-prefixed, year-scoped identifier (e.g. PROP-2026-014). */
  documentNumber?: string | null;
  /** Random URL-safe token used to expose the doc at /docs/[token]. Null if never shared. */
  shareToken?: string | null;
  /** Sharing is "on" — public link returns the document. False = link 404s. */
  isShared: boolean;
  /** Workspace-defined labels for filtering/grouping (P0.4). */
  labels: string[];
  /** Optional parent document (P5.18). SOW → MSA, CO → SOW. */
  parentId?: string | null;
  expiresAt?: string | null;
  metadata: ProposalMetadata;
  exportSettings: Record<string, unknown>;
  updatedAt: string;
  createdAt: string;
  sections: ProposalSection[];
  costLineItems: CostLineItemInput[];
  timelinePhases: TimelinePhaseInput[];
  assets: AssetInput[];
  links: ProposalLinkInput[];
  ctas: CTAInput[];
}

export interface TemplateSummary {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  documentType: DocumentType;
  isDefault: boolean;
  sections: ProposalSection[];
  metadata?: Record<string, unknown> | null;
}

/** Who inside the workspace may open a document (§279). Mirrors the Prisma enum. */
export type DocumentVisibility = "PRIVATE" | "SHARED" | "WORKSPACE";

/** How a viewer comes to see a document. Mirrors `DocumentAccess` in `server/documents-scope.ts`. */
export type DocumentAccess = "owner" | "workspace" | "shared" | "admin";

/** One person in the "Who can see this" dialog (§279). */
export interface DocumentAccessPerson {
  userId: string;
  name: string;
  avatarUrl: string | null;
}

/** GET/PUT /api/documents/[id]/access — mirrors `DocumentAccessState` in `server/documents/access.ts`. */
export interface DocumentAccessDetails {
  visibility: DocumentVisibility;
  owner: DocumentAccessPerson;
  members: DocumentAccessPerson[];
  canManage: boolean;
  people: DocumentAccessPerson[];
}

export interface ProposalListItem {
  id: string;
  title: string;
  clientName?: string | null;
  productName?: string | null;
  status: DocumentStatus;
  updatedAt: string;
  templateName?: string | null;
  ownerName?: string | null;
  documentNumber?: string | null;
  documentType: DocumentType;
  labels?: string[];
  parentId?: string | null;
  /** Whether the VIEWER starred it (per person since §279) — the star + Favorites collection. */
  isFavorite?: boolean;
  /** Count of visible blocks, for the card meta readout. */
  sectionCount?: number;
  /** Who inside the workspace may open it (§279). */
  visibility?: DocumentVisibility;
  /** How many people it is shared with by name (only meaningful for SHARED). */
  sharedWithCount?: number;
  /** How the viewer comes to see it: theirs, set to everyone, shared with them, or admin-only. */
  access?: DocumentAccess;
  /** A business-suite invoice's total, due date and whether it is paid (§342). Null otherwise. */
  payment?: { total: number | null; dueAt: string | null; paidAt: string | null } | null;
  /** Sharing state — set on the Portal client-detail list (powers the doc-actions popup's
   *  "View share page" + "Add to wiki"). Undefined on the generic Docs list. */
  isShared?: boolean;
  shareToken?: string | null;
  /** Whether this doc is currently mirrored into the client's wiki Documents section. */
  inWiki?: boolean;
}

/**
 * The three front covers a Press document can start with (§213).
 *
 * Here, and not in `press-template.ts`, because that module reaches `node:fs` to embed the fonts
 * and `validators.ts` imports this list — which puts it in the client bundle, where `node:fs` is
 * an unhandled scheme and the build fails. `tsc` and `npm run verify` both pass on the broken
 * version; only `next build` catches it. Keep runtime values that a validator needs in a leaf.
 */
export const PRESS_COVERS = ["light", "dark", "simple"] as const;
export type PressCover = (typeof PRESS_COVERS)[number];

/**
 * The covers as a person picks them — the labels the New-document dialog shows and the ones
 * Insert → Cover shows in the editor (§224). One list, because two lists drift: the dialog and
 * the menu offer the same three things and should name them the same way.
 */
export const PRESS_COVER_CHOICES: Array<{ value: PressCover; label: string; hint: string }> = [
  { value: "dark", label: "Dark", hint: "The house cover — full-bleed navy, serif title, violet clause." },
  { value: "light", label: "Light", hint: "The same cover on cream, for something that gets printed." },
  { value: "simple", label: "Simple", hint: "Title and the facts, no standfirst. For an NDA or a change order." },
];
