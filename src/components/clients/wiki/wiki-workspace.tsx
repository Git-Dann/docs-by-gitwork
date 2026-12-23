"use client";

import { Modal } from "@/components/ui/modal";
import { teamSeesInvoices } from "@/lib/wiki-invoices";
import { useEffect, useRef, useState, type ComponentProps, type ComponentType, type SVGProps } from "react";
import { LoadingState } from "@/components/ui/motion/loading-state";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import {
  ArrowLeftIcon,
  Cog6ToothIcon,
  PlusIcon,
  XMarkIcon,
  InboxArrowDownIcon,
  CodeBracketIcon,
  ArrowPathIcon,
  CheckCircleIcon,
  CheckIcon,
  TrashIcon,
  EllipsisHorizontalIcon,
  PencilSquareIcon,
  EyeIcon,
  BookmarkSquareIcon,
  ArrowTopRightOnSquareIcon,
} from "@heroicons/react/24/outline";
import {
  WikiSidebar,
  type WikiSection,
  COURSE_REQUESTS_SLUGS,
  GOLF_DATA_SLUGS,
  OPTIONAL_DOC_SECTIONS,
} from "./wiki-sidebar";
import { WikiPageActions, WikiPageHeader } from "./wiki-page-header";
import { WikiRequestsTabs } from "./wiki-requests-tabs";
import { foldedInto } from "@/lib/wiki-section-folds";
import { WIKI_PAGE_TITLES } from "@/lib/wiki-page-meta";
import { WikiBrandCell } from "./wiki-brand-cell";
import { WikiPageEditor, type WikiPageEditorHandle } from "./wiki-page-editor";
import { WikiDocTabs } from "./wiki-doc-tabs";
import { WikiMobileNav } from "./wiki-mobile-nav";
import { clientVisibleSections } from "@/lib/wiki-client-visibility";
import { isDocPageSection } from "@/lib/wiki-section-groups";
import { useBoardCardIds, useBoardReleases, useSetWikiBoardEnabled, useSetWikiDashboardDefault } from "@/hooks/use-wiki-board";
import { usePermissions } from "@/hooks/use-permissions";
import { WikiBlockersSection } from "./wiki-blockers-section";
import type { CourseRequestPayload } from "./course-request-form";
import { WikiDashboard } from "./wiki-dashboard";
import { isAgencyClient } from "@/lib/agency-client";
import {
  ApiDocsPageEditor,
  normalizeApiDocsContent,
  type ApiDocsContent,
} from "./api-docs-page-editor";
import { ThemeToggle } from "@/components/theme-toggle";
import { DashboardEditButton } from "@/components/clients/wiki/dashboard-edit";
import {
  useClientWiki,
  useUpsertWikiPage,
  useDeleteWikiPage,
  useAddChangelogEntry,
  useDeleteChangelogEntry,
  useUpdateWikiPlatforms,
  useUpdateEntryStatus,
  useUpdateChangelogEntry,
  useAddCourseRequest,
  useUpdateCourseRequest,
  useDeleteCourseRequest,
  useDeleteCourseRequests,
  useSetCourseRequestsStatus,
  useWikiCourseRequests,
  useSyncBigWedgeStatus,
  useSetWikiMonitorsEnabled,
  useSetWikiDocumentsEnabled,
  useSetWikiIntakeEnabled,
  useSetWikiCodeEnabled,
} from "@/hooks/use-wiki";
import { useSetLaunchpadEnabled } from "@/hooks/use-launchpad";
import {
  useSetWikiDeliveryEnabled,
  useSetWikiTeamEnabled,
  useSetWikiInsightsEnabled,
  useSetWikiCostsEnabled,
  useSwitchOffWikiInvoices,
  useSetWikiEstimatesEnabled,
  useSetWikiComparisonsEnabled,
  useSetWikiTextPagesEnabled,
  useSetWikiRoundupEnabled,
  useSetWikiUpdatesEnabled,
  useSetWikiSupportEnabled,
  useUpdateWikiMetrics,
  useSetWikiMeetingsEnabled,
  useSetWikiPlatformsEnabled,
} from "@/hooks/use-wiki";
import type { BigWedgeSyncResult } from "@/lib/api";
import type { ChangelogEntryPayload, ChangelogEditInitial } from "./changelog-entry-form";
import { useToast } from "@/components/ui/toast";
import type { CourseRequestRecord } from "@/lib/api";

// Each section's code loads when that section is opened, not with the wiki: the page used to
// ship every section (≈860 KB of JavaScript it never ran) before showing the dashboard.
function SectionLoading() {
  return <LoadingState label="Loading…" />;
}
const ChangelogSection = dynamic(() => import("./changelog-section").then((m) => m.ChangelogSection), { loading: SectionLoading });
const CourseRequestsSection = dynamic(() => import("./course-requests-section").then((m) => m.CourseRequestsSection), { loading: SectionLoading });
const GolfDataConsoleView = dynamic(() => import("./golf-data-console").then((m) => m.GolfDataConsoleView), { loading: SectionLoading });
const WikiIntakeSection = dynamic(() => import("./wiki-intake-section").then((m) => m.WikiIntakeSection), { loading: SectionLoading });
const LaunchpadSection = dynamic(() => import("@/components/clients/launchpad/launchpad-section").then((m) => m.LaunchpadSection), { loading: SectionLoading });
const WikiInsightsSectionView = dynamic(() => import("@/components/clients/insights/insights-section").then((m) => m.WikiInsightsSectionView), { loading: SectionLoading });
const WikiDeliverySection = dynamic(() => import("@/components/clients/wiki/wiki-delivery-section").then((m) => m.WikiDeliverySection), { loading: SectionLoading });
const WikiTeamSection = dynamic(() => import("@/components/clients/wiki/wiki-team-section").then((m) => m.WikiTeamSection), { loading: SectionLoading });
const WikiCostsSection = dynamic(() => import("./wiki-costs-section").then((m) => m.WikiCostsSection), { loading: SectionLoading });
const WikiInvoicesSection = dynamic(() => import("./wiki-invoices-section").then((m) => m.WikiInvoicesSection), { loading: SectionLoading });
const WikiInvoicesSettingsDialog = dynamic(() => import("./wiki-invoices-settings").then((m) => m.WikiInvoicesSettingsDialog));
const WikiEstimatesSection = dynamic(() => import("./wiki-estimates-section").then((m) => m.WikiEstimatesSection), { loading: SectionLoading });
const WikiTextPagesSection = dynamic(() => import("./wiki-text-pages-section").then((m) => m.WikiTextPagesSection), { loading: SectionLoading });
const WikiComparisonsSectionView = dynamic(() => import("./wiki-comparisons-section").then((m) => m.WikiComparisonsSectionView), { loading: SectionLoading });
const BoardCards = dynamic(() => import("./board-cards").then((m) => m.BoardCards), { loading: SectionLoading });
const WikiRoundupSection = dynamic(() => import("./wiki-roundup-section").then((m) => m.WikiRoundupSection), { loading: SectionLoading });
const WikiUpdatesSection = dynamic(() => import("./wiki-updates-section").then((m) => m.WikiUpdatesSection), { loading: SectionLoading });
const WikiSupportSectionView = dynamic(() => import("@/components/clients/wiki/wiki-support-section").then((m) => m.WikiSupportSectionView), { loading: SectionLoading });
const WikiMetricsSectionView = dynamic(() => import("@/components/clients/wiki/wiki-metrics-section").then((m) => m.WikiMetricsSectionView), { loading: SectionLoading });
const WikiMeetingsSectionView = dynamic(() => import("@/components/clients/wiki/wiki-meetings-section").then((m) => m.WikiMeetingsSectionView), { loading: SectionLoading });
const WikiPlatformsSectionView = dynamic(() => import("@/components/clients/wiki/wiki-platforms-section").then((m) => m.WikiPlatformsSectionView), { loading: SectionLoading });
const WikiCodeSection = dynamic(() => import("./wiki-code-section").then((m) => m.WikiCodeSection), { loading: SectionLoading });
const WikiTimelineSection = dynamic(() => import("./wiki-timeline-section").then((m) => m.WikiTimelineSection), { loading: SectionLoading });
const MonitorsManager = dynamic(() => import("./monitors-section").then((m) => m.MonitorsManager), { loading: SectionLoading });
const AgencyMonitorBoard = dynamic(() => import("./monitor-board").then((m) => m.AgencyMonitorBoard), { loading: SectionLoading });
const DocumentsManager = dynamic(() => import("./documents-section").then((m) => m.DocumentsManager), { loading: SectionLoading });
const WikiAccessSettings = dynamic(() => import("./wiki-access-settings").then((m) => m.WikiAccessSettings), { loading: SectionLoading });
const DesignSystemWorkspace = dynamic(() => import("@/components/clients/design-system/design-system-workspace").then((m) => m.DesignSystemWorkspace), { loading: SectionLoading });
const ChangelogEntryForm = dynamic(() => import("./changelog-entry-form").then((m) => m.ChangelogEntryForm), { ssr: false });
const CourseRequestForm = dynamic(() => import("./course-request-form").then((m) => m.CourseRequestForm), { ssr: false });
const CourseFeedbackImportModal = dynamic(() => import("./course-feedback-import-modal").then((m) => m.CourseFeedbackImportModal), { ssr: false });
const CourseApiIntakeModal = dynamic(() => import("./course-api-intake-modal").then((m) => m.CourseApiIntakeModal), { ssr: false });

type WikiPageType =
  | "IA_GUIDE"
  | "DEV_API_GUIDE"
  | "API_DOCS"
  | "ARCHITECTURE"
  | "RUNBOOK"
  | "DATA_MODEL"
  | "CUSTOM";

const SECTION_TO_TYPE: Partial<Record<WikiSection, WikiPageType>> = {
  ia: "IA_GUIDE",
  "dev-guide": "DEV_API_GUIDE",
  "api-docs": "API_DOCS",
  architecture: "ARCHITECTURE",
  runbook: "RUNBOOK",
  "data-model": "DATA_MODEL",
};

const TYPE_TO_SECTION: Partial<Record<WikiPageType, WikiSection>> = {
  IA_GUIDE: "ia",
  DEV_API_GUIDE: "dev-guide",
  API_DOCS: "api-docs",
  ARCHITECTURE: "architecture",
  RUNBOOK: "runbook",
  DATA_MODEL: "data-model",
};

const SECTION_TITLES = WIKI_PAGE_TITLES;

const SECTION_WIDGET_LABELS: Partial<Record<WikiSection, string>> = {
  timeline: "TIMELINE",
  launchpad: "LAUNCHPAD",
  insights: "CHARTS",
  costs: "RUNNING COSTS",
  invoices: "INVOICES",
  estimates: "ESTIMATES",
  comparisons: "COMPARISONS",
  pages: "PAGES",
  board: "PLAN",
  roundup: "ROUNDUP",
  updates: "UPDATES",
  delivery: "DELIVERY",
  team: "TEAM",
  support: "SUPPORT",
  metrics: "METRICS",
  meetings: "MEETINGS",
  platforms: "PLATFORMS",
  ia: "IA GUIDE",
  "dev-guide": "DEVELOPER GUIDE",
  "api-docs": "API DOCS",
  architecture: "ARCHITECTURE",
  runbook: "RUNBOOK",
  "data-model": "DATA MODEL",
  changelog: "CHANGELOG",
  "course-requests": "COURSE REQUESTS",
};

const MARKDOWN_DOC_SECTIONS = [
  "ia",
  "dev-guide",
  "architecture",
  "runbook",
  "data-model",
] as const satisfies readonly WikiSection[];

type MarkdownDocSection = (typeof MARKDOWN_DOC_SECTIONS)[number];

function isMarkdownDocSection(section: WikiSection): section is MarkdownDocSection {
  return (MARKDOWN_DOC_SECTIONS as readonly string[]).includes(section);
}

function isDocsPageSection(section: WikiSection): section is MarkdownDocSection | "api-docs" {
  return isMarkdownDocSection(section) || section === "api-docs";
}

const chipBtn =
  "inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-2)] bg-white px-2.5 py-1.5 text-[13px] font-medium text-[var(--text-2)] transition hover:bg-[var(--surface-1)] disabled:opacity-50";
const menuPanel =
  "z-50 mt-1.5 min-w-[12rem] rounded-[10px] border border-[rgba(0,0,0,0.10)] bg-white p-1.5 shadow-[0_12px_32px_-4px_rgba(0,0,0,0.18)] focus:outline-none";
const menuItemCls =
  "flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 text-left text-[13px] text-[var(--text-2)] transition data-[focus]:bg-[var(--surface-1)] disabled:opacity-40";

interface ActionItem {
  key: string;
  label: string;
  icon?: ComponentType<SVGProps<SVGSVGElement>>;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** Shows a check on the right (used for the current Edit/Preview mode). */
  active?: boolean;
}

/** Clean 3-dot overflow menu — every wiki page folds its tools in here. */
function ActionMenu({ items, label = "Page actions" }: { items: ActionItem[]; label?: string }) {
  if (items.length === 0) return null;
  return (
    <Menu as="div" className="relative">
      <MenuButton className={`${chipBtn} px-2`} aria-label={label}>
        <EllipsisHorizontalIcon className="h-4 w-4" />
      </MenuButton>
      <MenuItems anchor="bottom end" className={menuPanel}>
        {items.map((item) => (
          <MenuItem key={item.key}>
            <button
              type="button"
              onClick={item.onClick}
              disabled={item.disabled}
              className={[
                menuItemCls,
                item.danger ? "text-rose-600 data-[focus]:bg-rose-50" : "",
              ].join(" ")}
            >
              {item.icon ? <item.icon className="h-4 w-4 shrink-0" /> : null}
              <span className="flex-1">{item.label}</span>
              {item.active ? (
                <CheckIcon className="h-3.5 w-3.5 shrink-0 text-[var(--brand-600)]" />
              ) : null}
            </button>
          </MenuItem>
        ))}
      </MenuItems>
    </Menu>
  );
}

// ─── Default starter templates ────────────────────────────────────────────────

const IA_TEMPLATE = `## Product Overview
One sentence describing what this product is, who it's for, and its core value.

---

## User Roles & Permissions

| Role | Description | Access level |
|------|-------------|--------------|
| Admin | Full access — manages users, settings, and content | Full |
| Member | Standard registered account | Standard |
| Guest / Public | Unauthenticated or free-tier access | Limited |

---

## Site Map

### Primary Navigation
- **Home** \`/\`
- **Dashboard** \`/dashboard\`
- **[Feature]** \`/feature\`
- **Settings** \`/settings\`
  - Profile
  - Billing
  - Notifications

### Authenticated Areas
- **[Area]** — describe what lives here
- **[Area]** — describe what lives here

### Admin / Internal
- **[Admin area]** — accessible only to Admin role

---

## Content Types

| Type | Description | Key Fields | Status States |
|------|-------------|------------|---------------|
| [Entity] | What this represents | title, body, author | draft / published |
| [Entity] | What this represents | name, price, sku | active / archived |

---

## URL Structure

| Pattern | Description | Example |
|---------|-------------|---------|
| \`/\` | Marketing homepage | — |
| \`/[slug]\` | Public content pages | \`/about\` |
| \`/app\` | Authenticated app shell | — |
| \`/app/[feature]\` | Feature pages | \`/app/dashboard\` |
| \`/api/v1/[resource]\` | REST API | \`/api/v1/users\` |

---

## Key User Flows

### Sign Up / Onboarding
1. Land on homepage
2. Click Sign up → enter email + password
3. Verify email → complete profile
4. Redirected to dashboard / onboarding checklist

### Core Flow — [Primary Action]
1. Navigate to [feature]
2. [Action] → [Outcome]
3. Confirm / save → success state or error feedback

### [Second Key Flow]
1. Step one
2. Step two

---

## Search & Discovery
Describe how users find content — global search, filters, category browse, autocomplete, empty states.

---

## Navigation Conventions
- **Mobile:** bottom tab bar / hamburger menu / full-screen nav
- **Desktop:** sidebar / top nav / split view
- **Active state:** highlighted nav item / left border / underline
- **Breadcrumbs:** shown on [pages] — format: Parent › Child
- **Deep links:** describe any shareable or bookmarkable URLs

---

## Integrations & Third-Party Services

| Service | Purpose | Auth method | Docs |
|---------|---------|-------------|------|
| [Service name] | What it does | API key / OAuth | [link] |
| [Service name] | What it does | Webhook | [link] |

---

## Error & Empty States

| State | Where it appears | Message / Treatment |
|-------|-----------------|---------------------|
| 404 Not found | Any invalid URL | "Page not found" + back link |
| 500 Server error | API failure | "Something went wrong" + retry |
| Empty list | No data yet | Illustration + CTA to create first item |
| No results | Search / filter | "No results for [query]" + clear filter |
| Offline | Network unavailable | [describe behaviour] |

---

## Notifications

| Type | Channel | Trigger |
|------|---------|---------|
| [e.g. New message] | In-app / Email / Push | [when it fires] |
| [e.g. Payment success] | Email | [when it fires] |
`;

const DEV_TEMPLATE = `## Prerequisites

| Tool | Version | Notes |
|------|---------|-------|
| Node.js | 18+ | Use nvm or fnm for version management |
| npm | Latest | Or pnpm — see package.json |
| Git | Latest | — |
| [Database] | — | See Database Setup below |

---

## Quick Start

\`\`\`bash
# 1. Clone the repo
git clone https://github.com/[org]/[repo]
cd [repo]

# 2. Install dependencies
npm install

# 3. Copy the env file and fill in values
cp .env.example .env.local

# 4. Push the database schema
npm run db:push

# 5. Start the dev server
npm run dev
\`\`\`

Open **http://localhost:3000**

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Framework | [e.g. Next.js 15 / React 19] |
| Language | TypeScript |
| Database | [e.g. PostgreSQL (Neon) + Prisma ORM] |
| Styling | [e.g. Tailwind CSS] |
| Deployment | [e.g. Vercel] |
| Auth | [e.g. NextAuth / Clerk / custom JWT] |

---

## Folder Structure

\`\`\`
src/
  app/         ← Pages and API routes (App Router)
  components/  ← React components
  server/      ← Server-side business logic
  lib/         ← Shared utilities and helpers
  hooks/       ← Data-fetching hooks
prisma/
  schema.prisma ← Database schema
\`\`\`

---

## Environment Variables

| Variable | Description | Required |
|----------|-------------|----------|
| \`DATABASE_URL\` | Postgres connection string (pooled) | ✓ |
| \`DIRECT_URL\` | Postgres direct URL (for migrations) | ✓ |
| \`NEXTAUTH_SECRET\` | Auth session signing secret | ✓ |
| \`NEXTAUTH_URL\` | Base URL for auth callbacks | ✓ |
| \`API_KEY\` | Internal API authentication | ✓ |
| \`[SERVICE]_API_KEY\` | [Third-party service] | — |

---

## Database Setup

\`\`\`bash
npm run db:generate   # Regenerate Prisma client after schema changes
npm run db:push       # Push schema changes to the database (dev / preview)
npm run db:migrate    # Create a named migration (staging / production)
\`\`\`

Schema file: \`prisma/schema.prisma\`

---

## Key API Endpoints

| Method | Route | Description | Auth |
|--------|-------|-------------|------|
| \`GET\` | \`/api/health\` | Health check | None |
| \`GET\` | \`/api/[resource]\` | List resources | Bearer |
| \`POST\` | \`/api/[resource]\` | Create resource | Bearer |
| \`PATCH\` | \`/api/[resource]/[id]\` | Update resource | Bearer |
| \`DELETE\` | \`/api/[resource]/[id]\` | Delete resource | Bearer |

All authenticated routes require: \`Authorization: Bearer {API_KEY}\`

---

## Authentication
Describe the auth approach — session model, protected routes, token refresh, role-based access.

---

## Testing

\`\`\`bash
npm run test          # Run all tests
npm run test:watch    # Watch mode
npm run test:e2e      # End-to-end tests (Playwright/Cypress)
\`\`\`

Test files live alongside the source: \`*.test.ts\` / \`*.spec.ts\`. E2E tests in \`/e2e\` or \`/tests\`.

**Conventions:**
- Unit tests: pure functions and server logic
- Integration tests: API routes with a test database
- E2E: critical user journeys (sign in, core action, sign out)

---

## Deployment

### Preview (auto)
Push any branch → a preview URL is created automatically.

### Production
\`\`\`bash
# Merge PR to main → auto-deploys to production
# Manual: vercel --prod
\`\`\`

Build command runs \`prisma db push\` (additive-only) before \`next build\`. Destructive schema changes must be applied manually.

---

## CI / CD Pipeline

| Trigger | What runs |
|---------|-----------|
| Every PR | Lint · TypeScript · Unit tests |
| Merge to main | Full build · Deploy to production |
| Nightly | [e.g. E2E test suite] |

---

## Performance Targets

| Metric | Target | Notes |
|--------|--------|-------|
| LCP (Largest Contentful Paint) | < 2.5s | Measured on 4G mobile |
| FID / INP | < 100ms | Interaction responsiveness |
| CLS | < 0.1 | No layout shifts |
| API p95 response time | < 500ms | Key read endpoints |
| API p95 response time | < 2s | Write endpoints |

---

## Monitoring & Observability

| Tool | What it tracks |
|------|---------------|
| [e.g. Sentry] | Runtime errors + stack traces |
| [e.g. Vercel Analytics] | Web vitals + traffic |
| [e.g. Logflare / Papertrail] | Server logs |
| [e.g. PlanetScale Insights] | Slow queries |

---

## Code Conventions
- **TypeScript strict** — avoid \`any\`; use explicit types
- **Absolute imports** — use \`@/\` prefix for cross-directory imports
- **API responses** — use \`apiOk()\` / \`apiError()\` helpers consistently
- **Components** — one component per file, PascalCase filenames
- **Commits** — Conventional Commits format (\`feat:\`, \`fix:\`, \`chore:\`)

---

## Branching Strategy

| Branch | Purpose |
|--------|---------|
| \`main\` | Production — every merge auto-deploys |
| \`feature/*\` | New features → squash merge via PR |
| \`fix/*\` | Bug fixes → squash merge via PR |

Rebase feature branches on \`main\` — do not merge \`main\` into the branch.

---

## Troubleshooting

| Issue | Likely cause | Fix |
|-------|-------------|-----|
| \`prisma generate\` fails | Node version mismatch | Use Node 18+ via nvm |
| \`next build\` fails on types | Strict mode violations | Run \`tsc --noEmit\` and fix errors |
| Database connection refused | Wrong \`DATABASE_URL\` | Check .env.local matches Neon/DB credentials |
| Stale data after update | React Query cache | Add \`queryClient.invalidateQueries()\` on mutation |
| API returns 401 | Missing \`API_KEY\` header | Ensure \`Authorization: Bearer ...\` header is set |

---

## Key Contacts

| Role | Name | Contact |
|------|------|---------|
| Tech Lead | — | — |
| DevOps / Infra | — | — |
| Product / Design | — | — |
| On-call / Incidents | — | — |
`;

const API_DOCS_TEMPLATE: ApiDocsContent = normalizeApiDocsContent(
  {
    title: "Client API",
    schemaPath: "/api/schema/",
    environment: "STAGE",
    specVersion: "OAS 3.0",
    description: "API documentation for the client application.",
    websiteLabel: "Client Website",
    websiteUrl: "",
    servers: [
      { url: "https://api.example.com", label: "STAGE" },
      { url: "https://api.example.com", label: "PRODUCTION" },
    ],
    endpoints: [
      {
        tag: "analytics",
        method: "GET",
        path: "/api/analytics/reports/",
        operationId: "analytics_reports_retrieve",
        auth: true,
        summary: "Retrieve analytics reports.",
      },
      {
        tag: "analytics",
        method: "GET",
        path: "/api/analytics/subscriptions/",
        operationId: "analytics_subscriptions_retrieve",
        auth: true,
        summary: "Retrieve subscription analytics.",
      },
      {
        tag: "users",
        method: "POST",
        path: "/api/users/",
        operationId: "users_create",
        auth: true,
        summary: "Create a user record.",
      },
    ],
  },
  "API Docs",
);

const ARCHITECTURE_TEMPLATE = `## System Summary
Describe the system boundaries, major apps/services, and the high-level data flow.

---

## Architecture Map

| Area | Responsibility | Owner |
|------|----------------|-------|
| Web app | User interface and app shell | — |
| API | Business logic and integrations | — |
| Database | Persistent product data | — |
| Background jobs | Scheduled or async work | — |
| Third-party services | Payments, email, analytics, storage | — |

---

## Runtime Environments

| Environment | Purpose | Deployment |
|-------------|---------|------------|
| Local | Developer work | Manual |
| Preview | Branch testing | Automatic |
| Staging | Client/UAT sign-off | Automatic/manual |
| Production | Live users | Protected |

---

## Core Data Flow

1. User enters the app through [entry point].
2. App reads/writes through [API/service].
3. Server validates auth, permissions, and payload.
4. Data persists to [database/storage].
5. Events trigger [notifications/jobs/webhooks].
6. Monitoring captures success/failure signals.

---

## Key Services

| Service | Purpose | Criticality | Failure mode |
|---------|---------|-------------|--------------|
| [Service] | [What it does] | High/Med/Low | [What breaks] |
| [Service] | [What it does] | High/Med/Low | [What breaks] |

---

## Security Boundaries

| Boundary | Rule | Notes |
|----------|------|-------|
| Authentication | [Session/API key/OAuth] | — |
| Authorization | [Roles/scopes] | — |
| Secrets | [Where stored] | Never commit secrets |
| Public data | [What can be shared] | — |

---

## Known Constraints

- [Constraint]
- [Constraint]
- [Constraint]

---

## Decision Log

| Date | Decision | Reason | Owner |
|------|----------|--------|-------|
| YYYY-MM-DD | [Decision] | [Why] | — |
`;

const RUNBOOK_TEMPLATE = `## Operating Model
Define how this product is operated day to day: owners, escalation paths, routine checks, and recovery steps.

---

## Contacts

| Role | Person/team | Channel |
|------|-------------|---------|
| Product owner | — | — |
| Technical owner | — | — |
| Support owner | — | — |
| Escalation | — | — |

---

## Routine Checks

| Cadence | Check | Owner |
|---------|-------|-------|
| Daily | Review error logs and support queue | — |
| Weekly | Check analytics, uptime, failed jobs | — |
| Monthly | Rotate keys, review access, archive stale data | — |

---

## Common Incidents

### API outage

1. Confirm health endpoint and hosting status.
2. Check recent deploys and environment variables.
3. Review logs for request ids and repeated errors.
4. Roll back or patch forward.
5. Record incident notes and follow-up actions.

### Failed integration

1. Confirm provider status.
2. Check credentials and rate limits.
3. Retry a known-safe request.
4. Notify affected stakeholders.

---

## Deployment Checklist

- [ ] Change reviewed
- [ ] TypeScript/lint/tests pass
- [ ] Database changes are additive or migration-approved
- [ ] Environment variables configured
- [ ] Rollback path understood
- [ ] Stakeholders notified where needed

---

## Recovery Notes

| Scenario | Recovery step | Verification |
|----------|---------------|--------------|
| Bad deploy | Roll back to previous deployment | Smoke critical routes |
| Broken env var | Restore last known value | Check service health |
| Data issue | Restore/fix with approved script | Confirm affected records |

---

## Post-Incident Template

| Field | Notes |
|-------|-------|
| Start/end time | — |
| Impact | — |
| Root cause | — |
| Resolution | — |
| Follow-ups | — |
`;

const DATA_MODEL_TEMPLATE = `## Data Model Overview
Document the core entities, relationships, and ownership rules.

---

## Entities

| Entity | Description | Owner | Lifecycle |
|--------|-------------|-------|-----------|
| User | Authenticated account | Product | invited / active / disabled |
| Organisation | Customer workspace | Product | trial / active / churned |
| [Entity] | [What it represents] | — | — |

---

## Relationships

| Parent | Child | Cardinality | Notes |
|--------|-------|-------------|-------|
| Organisation | User | 1:many | Members belong to one org |
| User | [Entity] | 1:many | Created by / assigned to |

---

## Key Fields

| Entity | Field | Type | Required | Notes |
|--------|-------|------|----------|-------|
| [Entity] | \`id\` | string | Yes | Primary identifier |
| [Entity] | \`status\` | enum | Yes | Drives lifecycle |
| [Entity] | \`createdAt\` | datetime | Yes | Audit trail |

---

## Statuses

| Status | Meaning | Allowed transitions |
|--------|---------|---------------------|
| \`DRAFT\` | Not yet published | ACTIVE / ARCHIVED |
| \`ACTIVE\` | Live and usable | ARCHIVED |
| \`ARCHIVED\` | Hidden from normal use | ACTIVE |

---

## Data Ownership

| Data | Source of truth | Edited by | Retention |
|------|-----------------|-----------|-----------|
| Profile data | App database | User/admin | Account lifetime |
| Billing data | Payment provider | Provider/admin | Legal requirement |
| Analytics | Analytics provider | System | Policy-defined |

---

## Privacy & Compliance

- Identify personal data fields.
- Identify sensitive operational data.
- Record export/delete expectations.
- Record audit-log coverage.

---

## Import / Export Notes

| Flow | Format | Owner | Notes |
|------|--------|-------|-------|
| Import | CSV / API / manual | — | Validate before write |
| Export | CSV / JSON | — | Include timestamps and ids |
`;

// ─── Component ────────────────────────────────────────────────────────────────

interface Props {
  slug: string;
  clientName: string;
}

const ALL_PLATFORM_OPTIONS = [
  { value: "IOS", label: "iOS App Store" },
  { value: "ANDROID", label: "Google Play" },
  { value: "FIRESTICK", label: "Amazon Fire TV" },
  { value: "WEB", label: "Web" },
];

/** Every valid section id — used to validate a section restored from the URL hash. */
const ALL_WIKI_SECTIONS: WikiSection[] = [
  "dashboard", "timeline", "monitors", "documents", "intake", "launchpad", "insights", "costs", "invoices", "estimates", "comparisons", "pages", "board", "roundup", "updates", "delivery", "team", "support", "metrics", "meetings", "platforms", "code-handover",
  "design-system", "ia", "dev-guide", "api-docs", "architecture", "runbook",
  "data-model", "changelog", "course-requests", "golf-data", "settings",
];

/** Read the active section from the URL hash (e.g. `#api-docs`), defaulting to dashboard. */
function readSectionFromHash(): WikiSection {
  if (typeof window === "undefined") return "dashboard";
  const hash = window.location.hash.replace(/^#/, "");
  // Sheets was retired into the Board (CLAUDE.md §127): an old #sheets link lands there.
  const raw = hash === "sheets" ? "board" : hash;
  if ((ALL_WIKI_SECTIONS as string[]).includes(raw)) return raw as WikiSection;
  // No section in the hash (§399): a `?section=` from a shared link, or a `?page=` that only
  // means something in Pages. Anything else is the dashboard.
  const query = new URLSearchParams(window.location.search);
  const fromQuery = query.get("section") ?? "";
  if ((ALL_WIKI_SECTIONS as string[]).includes(fromQuery)) return fromQuery as WikiSection;
  return query.get("page") ? "pages" : "dashboard";
}

/** The page in Pages and the heading on it that a shared link opened on (§399), read once. */
function readPageLink(): { page: string | null; at: string | null } {
  if (typeof window === "undefined") return { page: null, at: null };
  const query = new URLSearchParams(window.location.search);
  return { page: query.get("page"), at: query.get("at") };
}

export function WikiWorkspace({ slug, clientName }: Props) {
  // Restore the open section from the URL hash so a refresh lands on the same page.
  // Safe from hydration mismatch: the first render shows the loader (below), which
  // doesn't depend on activeSection, so server/client output match until wiki loads.
  const [activeSection, setActiveSection] = useState<WikiSection>(readSectionFromHash);
  const [pageLink] = useState(readPageLink);
  /** Latest available sections, mirrored from render so the guard effect can read them. */
  const availableSectionsRef = useRef<WikiSection[]>([]);
  const [showChangelogForm, setShowChangelogForm] = useState(false);
  /** Version string currently being edited, or null when adding a new one. */
  const [editingVersion, setEditingVersion] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  /** Platforms already added by a save that then failed part way ("version|platform"). */
  const addedEntries = useRef(new Set<string>());
  const toast = useToast();
  const saveFailed = (what: string) => (err: unknown) =>
    toast.error(what, err instanceof Error ? err.message : "Please try again.");
  const [showPlatformModal, setShowPlatformModal] = useState(false);
  const [pendingPlatforms, setPendingPlatforms] = useState<string[]>([]);
  // Course requests (Wedge)
  const [showCourseForm, setShowCourseForm] = useState(false);
  const [editingCourse, setEditingCourse] = useState<CourseRequestRecord | null>(null);
  const [showCourseImport, setShowCourseImport] = useState(false);
  const [showCourseApi, setShowCourseApi] = useState(false);
  const [courseSaving, setCourseSaving] = useState(false);
  const [syncResult, setSyncResult] = useState<BigWedgeSyncResult | null>(null);
  const syncMutation = useSyncBigWedgeStatus(slug);

  // Page editor state — controlled by this workspace, not the editor itself
  const [pageMode, setPageMode] = useState<"edit" | "preview">("edit");
  const [pageSavedLabel, setPageSavedLabel] = useState<string | null>(null);
  const editorRef = useRef<WikiPageEditorHandle>(null);

  // Reset editor state when switching sections. The mode itself is chosen further down,
  // once the wiki has loaded (it depends on whether the page has been written).
  useEffect(() => {
    setPageSavedLabel(null);
  }, [activeSection]);

  // Mirror the active section into the URL hash so a browser refresh restores it.
  // A shared link's `?section=` has done its job once the hash says the same; a page and a heading
  // only mean something in Pages, which keeps them up to date itself (§399).
  useEffect(() => {
    const url = new URL(window.location.href);
    url.hash = activeSection;
    url.searchParams.delete("section");
    if (activeSection !== "pages") {
      url.searchParams.delete("page");
      url.searchParams.delete("at");
    }
    if (url.href !== window.location.href) {
      window.history.replaceState(null, "", url.href);
    }
  }, [activeSection]);

  // Follow back/forward navigation between sections.
  useEffect(() => {
    const onHashChange = () => setActiveSection(readSectionFromHash());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const { data: wiki, isPending } = useClientWiki(slug);
  const wikiLoaded = Boolean(wiki);

  // A doc page opens READ, formatted — reading is the common case, and opening in the editor
  // showed the team raw Markdown (`# Runbook`, `**bold**`) every time. An unwritten page opens
  // in the editor, because there is nothing to read yet. Decided once per section, and again
  // when the wiki first arrives — deliberately not on every refetch, or saving would throw the
  // editor back to the read view mid-edit.
  useEffect(() => {
    const type = SECTION_TO_TYPE[activeSection];
    const saved = type ? wiki?.pages.find((p) => p.type === type) : undefined;
    const written =
      typeof saved?.content === "string" ? saved.content.trim().length > 0 : saved !== undefined;
    setPageMode(activeSection === "api-docs" || written ? "preview" : "edit");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSection, wikiLoaded]);

  // If the restored section isn't available for this client (e.g. a deleted page or
  // a Wedge-only section on another client), fall back to the dashboard once loaded.
  // Design System + Changelog are exempt: they have no enable flag and are
  // deliberately navigable before they have any content — that's how content
  // gets added (see handleAddSection) — so they never count as "unavailable"
  // here. Without this exemption, clicking either from "+ Add New" bounced
  // straight back to the dashboard before the operator could add anything.
  useEffect(() => {
    if (activeSection === "dashboard") return;
    if (activeSection === "design-system" || activeSection === "changelog") return;
    const avail = availableSectionsRef.current;
    if (avail.length && !avail.includes(activeSection)) setActiveSection("dashboard");
  }, [activeSection, wiki]);

  const upsertPage = useUpsertWikiPage(slug);
  const deletePage = useDeleteWikiPage(slug);
  const setMonitorsEnabled = useSetWikiMonitorsEnabled(slug);
  const setDocumentsEnabled = useSetWikiDocumentsEnabled(slug);
  const setIntakeEnabled = useSetWikiIntakeEnabled(slug);
  const setLaunchpadEnabled = useSetLaunchpadEnabled(slug);
  const setInsightsEnabled = useSetWikiInsightsEnabled(slug);
  const setCostsEnabled = useSetWikiCostsEnabled(slug);
  const setEstimatesEnabled = useSetWikiEstimatesEnabled(slug);
  const setComparisonsEnabled = useSetWikiComparisonsEnabled(slug);
  const setTextPagesEnabled = useSetWikiTextPagesEnabled(slug);
  const setBoardEnabled = useSetWikiBoardEnabled(slug);
  const setDashboardDefault = useSetWikiDashboardDefault(slug);
  const { canManageClients, role, permissions } = usePermissions();
  // Invoices (§390): Admins and above, and anyone granted `clients.viewFinancials` (HR). Not the
  // "Developer rates" switch, which hides rates; invoices are billing. The server refuses
  // everyone else whatever this says.
  const seesMoney = teamSeesInvoices(role, permissions);
  const switchOffInvoices = useSwitchOffWikiInvoices(slug);
  const [invoicesSetupOpen, setInvoicesSetupOpen] = useState(false);
  const setRoundupEnabled = useSetWikiRoundupEnabled(slug);
  const setUpdatesEnabled = useSetWikiUpdatesEnabled(slug);
  const setDeliveryEnabled = useSetWikiDeliveryEnabled(slug);
  const setTeamEnabled = useSetWikiTeamEnabled(slug);
  const setSupportEnabled = useSetWikiSupportEnabled(slug);
  const updateMetrics = useUpdateWikiMetrics(slug);
  const setMeetingsEnabled = useSetWikiMeetingsEnabled(slug);
  const setPlatformsEnabled = useSetWikiPlatformsEnabled(slug);
  const setCodeEnabled = useSetWikiCodeEnabled(slug);
  const addEntry = useAddChangelogEntry(slug);
  const deleteEntry = useDeleteChangelogEntry(slug);
  const updatePlatforms = useUpdateWikiPlatforms(slug);
  const updateStatus = useUpdateEntryStatus(slug);
  const updateEntry = useUpdateChangelogEntry(slug);
  const addCourse = useAddCourseRequest(slug);
  const updateCourse = useUpdateCourseRequest(slug);
  const deleteCourse = useDeleteCourseRequest(slug);
  const deleteCourses = useDeleteCourseRequests(slug);
  const setCoursesStatus = useSetCourseRequestsStatus(slug);
  // A request ↔ its card (§205): which section to open, on which item. Cleared on any other move.
  const [focus, setFocus] = useState<{ section: WikiSection; id: string } | null>(null);
  useEffect(() => {
    if (focus && focus.section !== activeSection) setFocus(null);
  }, [activeSection, focus]);
  const planTaskIds = useBoardCardIds({ mode: "internal", slug }, Boolean(wiki?.board.enabled) && activeSection === "intake");
  const planReleases = useBoardReleases({ mode: "internal", slug }, Boolean(wiki?.board.enabled) && activeSection === "intake");

  if (isPending) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-sm text-[var(--text-4)]">Loading wiki…</div>
      </div>
    );
  }

  if (!wiki) return null;

  const allDocsPageSections = OPTIONAL_DOC_SECTIONS.map((item) => item.section);
  const docsPageSectionSet = new Set<WikiSection>(allDocsPageSections);
  const hiddenSections = new Set<WikiSection>(
    (wiki.hiddenSections ?? []).filter((section): section is WikiSection =>
      docsPageSectionSet.has(section as WikiSection),
    ),
  );
  const existingDocsPageSections = new Set<WikiSection>(
    wiki.pages
      .map((page) => TYPE_TO_SECTION[page.type as WikiPageType])
      .filter((section): section is WikiSection => {
        if (!section) return false;
        return docsPageSectionSet.has(section);
      }),
  );
  const monitorsOn = wiki.monitors.enabled;
  // Course requests and Golf Data are Big Wedge's, in Gitwork's workspace only (§270).
  const courseRequestsOn = COURSE_REQUESTS_SLUGS.includes(slug) && wiki.gitworkSections !== false;
  const golfDataOn = GOLF_DATA_SLUGS.includes(slug) && wiki.gitworkSections !== false;
  const documentsOn = wiki.documents.enabled;
  // Requests section shows when intake is enabled OR there are dev-raised blockers to surface.
  const intakeOn = wiki.intakeEnabled || wiki.blockers.length > 0;
  const codeOn = wiki.codeHandover.enabled;
  const launchpadOn = Boolean(wiki.launchpad?.enabled);
  const insightsOn = wiki.insights.enabled;
  const costsOn = wiki.costs.enabled;
  const invoicesOn = seesMoney && wiki.invoicesEnabled;
  const estimatesOn = wiki.estimates.enabled;
  const comparisonsOn = wiki.comparisons.enabled;
  const pagesOn = wiki.freePages.enabled;
  const boardOn = wiki.board.enabled;
  const roundupOn = wiki.roundupEnabled ?? false;
  const updatesOn = wiki.updates?.enabled ?? false;
  const deliveryOn = wiki.deliveryEnabled;
  const teamOn = wiki.teamEnabled ?? false;
  const supportOn = wiki.support.enabled;
  const metricsOn = wiki.metrics.enabled;
  const meetingsOn = wiki.meetings.enabled;
  const platformsOn = wiki.clientPlatforms.enabled;
  // A fresh wiki shows only Dashboard + Timeline (both permanent, non-deletable).
  // Every other section appears once it has real content OR is explicitly enabled,
  // and is otherwise offered under "+ Add New".
  const designSystemOn = Boolean(wiki.designSystem);
  const changelogOn = wiki.changelog.length > 0;
  const availableSections: WikiSection[] = [
    "dashboard",
    "timeline",
    ...(monitorsOn ? (["monitors"] as const) : []),
    ...(documentsOn ? (["documents"] as const) : []),
    ...(intakeOn ? (["intake"] as const) : []),
    ...(launchpadOn ? (["launchpad"] as const) : []),
    ...(insightsOn ? (["insights"] as const) : []),
    ...(costsOn ? (["costs"] as const) : []),
    ...(invoicesOn ? (["invoices"] as const) : []),
    ...(estimatesOn ? (["estimates"] as const) : []),
    ...(comparisonsOn ? (["comparisons"] as const) : []),
    ...(pagesOn ? (["pages"] as const) : []),
    ...(boardOn ? (["board"] as const) : []),
    ...(roundupOn ? (["roundup"] as const) : []),
    ...(updatesOn ? (["updates"] as const) : []),
    ...(deliveryOn ? (["delivery"] as const) : []),
    ...(teamOn ? (["team"] as const) : []),
    ...(supportOn ? (["support"] as const) : []),
    ...(metricsOn ? (["metrics"] as const) : []),
    ...(meetingsOn ? (["meetings"] as const) : []),
    ...(platformsOn ? (["platforms"] as const) : []),
    ...(codeOn ? (["code-handover"] as const) : []),
    ...(designSystemOn ? (["design-system"] as const) : []),
    ...OPTIONAL_DOC_SECTIONS.filter(
      (item) => !hiddenSections.has(item.section) && existingDocsPageSections.has(item.section),
    ).map((item) => item.section),
    ...(changelogOn ? (["changelog"] as const) : []),
    ...(courseRequestsOn ? (["course-requests"] as const) : []),
    ...(golfDataOn ? (["golf-data"] as const) : []),
    "settings",
  ];
  availableSectionsRef.current = availableSections;
  const addableSections = [
    ...OPTIONAL_DOC_SECTIONS.filter(
      (item) => hiddenSections.has(item.section) || !existingDocsPageSections.has(item.section),
    ),
    ...(monitorsOn ? [] : [{ section: "monitors" as WikiSection, label: "Monitors" }]),
    ...(documentsOn ? [] : [{ section: "documents" as WikiSection, label: "Resources" }]),
    ...(intakeOn ? [] : [{ section: "intake" as WikiSection, label: "Requests" }]),
    ...(launchpadOn ? [] : [{ section: "launchpad" as WikiSection, label: "Launchpad" }]),
    ...(insightsOn ? [] : [{ section: "insights" as WikiSection, label: "Charts" }]),
    ...(costsOn ? [] : [{ section: "costs" as WikiSection, label: "Running costs" }]),
    ...(invoicesOn || !seesMoney ? [] : [{ section: "invoices" as WikiSection, label: "Invoices" }]),
    ...(estimatesOn ? [] : [{ section: "estimates" as WikiSection, label: "Estimates" }]),
    ...(comparisonsOn ? [] : [{ section: "comparisons" as WikiSection, label: "Comparisons" }]),
    ...(pagesOn ? [] : [{ section: "pages" as WikiSection, label: "Pages" }]),
    ...(boardOn ? [] : [{ section: "board" as WikiSection, label: "Plan" }]),
    ...(roundupOn ? [] : [{ section: "roundup" as WikiSection, label: "RoundUp" }]),
    ...(updatesOn ? [] : [{ section: "updates" as WikiSection, label: "Updates" }]),
    ...(deliveryOn ? [] : [{ section: "delivery" as WikiSection, label: "Delivery" }]),
    ...(teamOn ? [] : [{ section: "team" as WikiSection, label: "Team" }]),
    ...(supportOn ? [] : [{ section: "support" as WikiSection, label: "Support" }]),
    ...(metricsOn ? [] : [{ section: "metrics" as WikiSection, label: "Metrics" }]),
    ...(meetingsOn ? [] : [{ section: "meetings" as WikiSection, label: "Meetings" }]),
    ...(platformsOn ? [] : [{ section: "platforms" as WikiSection, label: "Platforms" }]),
    ...(codeOn ? [] : [{ section: "code-handover" as WikiSection, label: "Code Handover" }]),
    ...(designSystemOn ? [] : [{ section: "design-system" as WikiSection, label: "Design System" }]),
    ...(changelogOn ? [] : [{ section: "changelog" as WikiSection, label: "Changelog" }]),
  ];

  // Which sections are publicly shared (for the sidebar globe indicator):
  // the whole-wiki link covers every page; otherwise only per-page-shared ones.
  const wikiShareOn = wiki.shareEnabled && Boolean(wiki.shareToken);
  const sharedSections: WikiSection[] = (
    wikiShareOn
      ? availableSections
      : (Object.keys(wiki.pageShares ?? {}) as WikiSection[])
  // Never Invoices: the whole-wiki link doesn't open it (§390), so it isn't marked as shared.
  ).filter((section) => section !== "settings" && section !== "invoices");

  // Switched on, but with nothing in it — so the client's link leaves it out. The same rule
  // the share page uses, so the EMPTY marker can never disagree with what the client sees.
  // Settings and Golf Data are internal by design, not empty, so they are never marked.
  const clientSees = new Set(clientVisibleSections(wiki));
  const emptySections = availableSections.filter(
    (s) => s !== "settings" && s !== "golf-data" && s !== "invoices" && !clientSees.has(s),
  );
  const docTabSections = availableSections.filter(isDocPageSection);

  function getPage(section: WikiSection) {
    const type = SECTION_TO_TYPE[section];
    if (!type) return null;
    return wiki!.pages.find((p) => p.type === type) ?? null;
  }

  async function handleSavePage(section: WikiSection, title: string, content: unknown) {
    const type = SECTION_TO_TYPE[section];
    if (!type) return;
    await upsertPage.mutateAsync({ type, title, content });
  }

  async function handleAddSection(section: WikiSection) {
    if (section === "monitors") {
      await setMonitorsEnabled.mutateAsync(true);
      setActiveSection("monitors");
      return;
    }
    if (section === "documents") {
      await setDocumentsEnabled.mutateAsync(true);
      setActiveSection("documents");
      return;
    }
    if (section === "intake") {
      await setIntakeEnabled.mutateAsync(true);
      setActiveSection("intake");
      return;
    }
    if (section === "launchpad") {
      // Enabling also assigns the default template + prefills, server-side — see the
      // PATCH route. Otherwise the operator lands on an empty page and has to know
      // to press a second button, which is how §40.1's "enabled but rejects
      // everything" defect happened.
      await setLaunchpadEnabled.mutateAsync(true);
      setActiveSection("launchpad");
      return;
    }
    if (section === "insights") {
      await setInsightsEnabled.mutateAsync(true);
      setActiveSection("insights");
      return;
    }
    if (section === "costs") {
      await setCostsEnabled.mutateAsync(true);
      setActiveSection("costs");
      return;
    }
    if (section === "invoices") {
      // Switching it on needs a folder, so Add New opens the settings rather than a bare flag.
      setInvoicesSetupOpen(true);
      return;
    }
    if (section === "estimates") {
      await setEstimatesEnabled.mutateAsync(true);
      setActiveSection("estimates");
      return;
    }
    if (section === "pages") {
      await setTextPagesEnabled.mutateAsync(true);
      setActiveSection("pages");
      return;
    }
    if (section === "comparisons") {
      await setComparisonsEnabled.mutateAsync(true);
      setActiveSection("comparisons");
      return;
    }
    if (section === "board") {
      await setBoardEnabled.mutateAsync(true);
      setActiveSection("board");
      return;
    }
    if (section === "roundup") {
      await setRoundupEnabled.mutateAsync(true);
      setActiveSection("roundup");
      return;
    }
    if (section === "updates") {
      await setUpdatesEnabled.mutateAsync(true);
      setActiveSection("updates");
      return;
    }
    if (section === "delivery") {
      await setDeliveryEnabled.mutateAsync(true);
      setActiveSection("delivery");
      return;
    }
    if (section === "team") {
      await setTeamEnabled.mutateAsync(true);
      setActiveSection("team");
      return;
    }
    if (section === "support") {
      await setSupportEnabled.mutateAsync(true);
      setActiveSection("support");
      return;
    }
    if (section === "metrics") {
      await updateMetrics.mutateAsync({ enabled: true });
      setActiveSection("metrics");
      return;
    }
    if (section === "meetings") {
      await setMeetingsEnabled.mutateAsync(true);
      setActiveSection("meetings");
      return;
    }
    if (section === "platforms") {
      await setPlatformsEnabled.mutateAsync(true);
      setActiveSection("platforms");
      return;
    }
    if (section === "code-handover") {
      await setCodeEnabled.mutateAsync(true);
      setActiveSection("code-handover");
      return;
    }
    // Design System + Changelog have no enable flag — they persist by content
    // (imported tokens / a changelog entry). Adding just opens them so the
    // operator can add that content; they then stay in the sidebar.
    if (section === "design-system" || section === "changelog") {
      setActiveSection(section);
      return;
    }
    if (!isDocsPageSection(section)) return;
    const type = SECTION_TO_TYPE[section];
    if (!type) return;
    await upsertPage.mutateAsync({
      type,
      title: SECTION_TITLES[section],
      content: getDefaultContent(section),
    });
    setActiveSection(section);
    setPageMode("edit");
  }

  async function handleDeletePage(section: WikiSection) {
    if (section === "monitors") {
      await setMonitorsEnabled.mutateAsync(false);
      setActiveSection(availableSections.find((s) => s !== "monitors") ?? "dashboard");
      return;
    }
    if (section === "documents") {
      await setDocumentsEnabled.mutateAsync(false);
      setActiveSection(availableSections.find((s) => s !== "documents") ?? "dashboard");
      return;
    }
    if (section === "intake") {
      await setIntakeEnabled.mutateAsync(false);
      setActiveSection(availableSections.find((s) => s !== "intake") ?? "dashboard");
      return;
    }
    if (section === "launchpad") {
      await setLaunchpadEnabled.mutateAsync(false);
      setActiveSection(availableSections.find((s) => s !== "launchpad") ?? "dashboard");
      return;
    }
    if (section === "insights") {
      await setInsightsEnabled.mutateAsync(false);
      setActiveSection(availableSections.find((s) => s !== "insights") ?? "dashboard");
      return;
    }
    if (section === "costs") {
      await setCostsEnabled.mutateAsync(false);
      setActiveSection(availableSections.find((s) => s !== "costs") ?? "dashboard");
      return;
    }
    if (section === "invoices") {
      await switchOffInvoices.mutateAsync();
      setActiveSection(availableSections.find((s) => s !== "invoices") ?? "dashboard");
      return;
    }
    if (section === "estimates") {
      await setEstimatesEnabled.mutateAsync(false);
      setActiveSection(availableSections.find((s) => s !== "estimates") ?? "dashboard");
      return;
    }
    if (section === "pages") {
      await setTextPagesEnabled.mutateAsync(false);
      setActiveSection(availableSections.find((s) => s !== "pages") ?? "dashboard");
      return;
    }
    if (section === "comparisons") {
      await setComparisonsEnabled.mutateAsync(false);
      setActiveSection(availableSections.find((s) => s !== "comparisons") ?? "dashboard");
      return;
    }
    if (section === "board") {
      await setBoardEnabled.mutateAsync(false);
      setActiveSection(availableSections.find((s) => s !== "board") ?? "dashboard");
      return;
    }
    if (section === "roundup") {
      await setRoundupEnabled.mutateAsync(false);
      setActiveSection(availableSections.find((s) => s !== "roundup") ?? "dashboard");
      return;
    }
    if (section === "updates") {
      await setUpdatesEnabled.mutateAsync(false);
      setActiveSection(availableSections.find((s) => s !== "updates") ?? "dashboard");
      return;
    }
    if (section === "delivery") {
      await setDeliveryEnabled.mutateAsync(false);
      setActiveSection(availableSections.find((s) => s !== "delivery") ?? "dashboard");
      return;
    }
    if (section === "team") {
      await setTeamEnabled.mutateAsync(false);
      setActiveSection(availableSections.find((s) => s !== "team") ?? "dashboard");
      return;
    }
    if (section === "support") {
      await setSupportEnabled.mutateAsync(false);
      setActiveSection(availableSections.find((s) => s !== "support") ?? "dashboard");
      return;
    }
    if (section === "metrics") {
      await updateMetrics.mutateAsync({ enabled: false });
      setActiveSection(availableSections.find((s) => s !== "metrics") ?? "dashboard");
      return;
    }
    if (section === "meetings") {
      await setMeetingsEnabled.mutateAsync(false);
      setActiveSection(availableSections.find((s) => s !== "meetings") ?? "dashboard");
      return;
    }
    if (section === "platforms") {
      await setPlatformsEnabled.mutateAsync(false);
      setActiveSection(availableSections.find((s) => s !== "platforms") ?? "dashboard");
      return;
    }
    if (section === "code-handover") {
      await setCodeEnabled.mutateAsync(false);
      setActiveSection(availableSections.find((s) => s !== "code-handover") ?? "dashboard");
      return;
    }
    if (!isDocsPageSection(section)) return;
    const type = SECTION_TO_TYPE[section];
    if (!type) return;
    await deletePage.mutateAsync({ type });
    const nextSection = availableSections.find((item) => item !== section) ?? "design-system";
    setActiveSection(nextSection);
  }

  function confirmDeletePage(section: WikiSection) {
    if (
      !isDocsPageSection(section) &&
      section !== "monitors" &&
      section !== "documents" &&
      section !== "intake" &&
      section !== "launchpad" &&
      section !== "insights" &&
      section !== "costs" &&
      section !== "invoices" &&
      section !== "estimates" &&
      section !== "comparisons" &&
      section !== "pages" &&
      section !== "board" &&
      section !== "roundup" &&
      section !== "updates" &&
      section !== "delivery" &&
      section !== "team" &&
      section !== "support" &&
      section !== "metrics" &&
      section !== "meetings" &&
      section !== "platforms" &&
      section !== "code-handover"
    )
      return;
    const extra =
      section === "intake"
        ? " Clients and the intake API can no longer add items until you re-add it."
        : section === "launchpad"
          ? " The client can no longer update it. Their answers and statuses are kept, so re-adding it restores everything."
          : section === "insights"
            ? " The boards are kept, so re-adding it brings every chart back."
            : section === "costs"
              ? " The cost lines are kept, so re-adding it restores the whole model."
              : section === "invoices"
              ? " Nobody, the client included, sees invoices until it's added again. The folder and who was ticked are kept."
              : section === "estimates"
                ? " The estimates are kept, so re-adding it brings every one back."
                : section === "comparisons"
                ? " The tables are kept, so re-adding it brings every one back."
                : section === "pages"
                ? " The client can no longer read or edit them. Every page is kept, so re-adding it brings them back."
                : section === "board"
                ? " Every card and all the client's feedback are kept; they just can't see the board while it's off."
                : section === "metrics"
                  ? " The source, hidden metrics and stored figures are kept, so re-adding it restores them."
                  : section === "meetings"
                    ? " Meetings stay marked as shared, so re-adding it shows the same ones."
                    : section === "updates"
                      ? " Published updates are kept, so re-adding it shows them again."
                      : "";
    const ok = window.confirm(
      `Delete ${SECTION_TITLES[section]} from this wiki?${extra} You can add it back later from Add New.`,
    );
    if (!ok) return;
    void handleDeletePage(section).catch(saveFailed("Couldn't remove that page"));
  }

  /** Delete all entries in a version group (called with all their IDs). */
  async function handleDeleteVersion(ids: string[]) {
    await Promise.all(ids.map((id) => deleteEntry.mutateAsync(id)));
  }

  /** Toggle PENDING ↔ APPROVED for all entries in a version group. */
  async function handleToggleStatus(ids: string[], newStatus: string) {
    await Promise.all(ids.map((id) => updateStatus.mutateAsync({ id, status: newStatus })));
  }

  function openAddForm() {
    addedEntries.current.clear();
    setEditingVersion(null);
    setShowChangelogForm(true);
  }

  function openEditForm(version: string) {
    setEditingVersion(version);
    setShowChangelogForm(true);
  }

  function closeForm() {
    setShowChangelogForm(false);
    setEditingVersion(null);
  }

  /** Build the form's pre-fill data for the version currently being edited. */
  function buildEditInitial(): ChangelogEditInitial | undefined {
    if (!editingVersion) return undefined;
    const groupEntries = wiki!.changelog.filter((e) => e.version === editingVersion);
    if (groupEntries.length === 0) return undefined;
    return {
      version: editingVersion,
      title: groupEntries[0].title,
      releasedAt: groupEntries[0].releasedAt,
      status: groupEntries[0].status ?? "PENDING",
      entries: groupEntries.map((e) => ({ id: e.id, platform: e.platform, body: e.body })),
    };
  }

  /**
   * Save the form. When adding, creates one entry per filled platform. When
   * editing, updates existing platform entries in place, creates entries for
   * newly-filled platforms, and deletes entries for platforms that were cleared.
   */
  async function handleSaveEntries(entries: ChangelogEntryPayload[]) {
    setIsSubmitting(true);
    try {
      if (editingVersion) {
        const original = wiki!.changelog.filter((e) => e.version === editingVersion);
        const returnedPlatforms = new Set(entries.map((e) => e.platform));
        // Removals last, and only once everything else has saved.
        await Promise.all(
          entries.map((e) =>
            e.id
              ? updateEntry.mutateAsync({
                  id: e.id,
                  data: {
                    version: e.version,
                    title: e.title,
                    body: e.body ?? null,
                    releasedAt: e.releasedAt ?? null,
                    status: e.status,
                  },
                })
              : addEntry.mutateAsync(e),
          ),
        );
        // Platforms that had an entry but were cleared in the form → delete
        await Promise.all(
          original.filter((o) => !returnedPlatforms.has(o.platform)).map((o) => deleteEntry.mutateAsync(o.id)),
        );
      } else {
        // Saving again after one platform failed must not add the others a second time.
        const added = addedEntries.current;
        for (const e of entries) {
          const key = `${e.version}|${e.platform}`;
          if (added.has(key)) continue;
          await addEntry.mutateAsync(e);
          added.add(key);
        }
        added.clear();
      }
      closeForm();
    } finally {
      setIsSubmitting(false);
    }
  }

  function getDefaultContent(section: WikiSection): unknown {
    if (section === "ia") return IA_TEMPLATE;
    if (section === "dev-guide") return DEV_TEMPLATE;
    if (section === "api-docs") return API_DOCS_TEMPLATE;
    if (section === "architecture") return ARCHITECTURE_TEMPLATE;
    if (section === "runbook") return RUNBOOK_TEMPLATE;
    if (section === "data-model") return DATA_MODEL_TEMPLATE;
    return "";
  }

  // ── Course requests ──────────────────────────────────────────
  function openAddCourse() {
    setEditingCourse(null);
    setShowCourseForm(true);
  }
  function openEditCourse(req: CourseRequestRecord) {
    setEditingCourse(req);
    setShowCourseForm(true);
  }
  function closeCourseForm() {
    setShowCourseForm(false);
    setEditingCourse(null);
  }
  async function handleSaveCourse(payload: CourseRequestPayload) {
    setCourseSaving(true);
    try {
      if (editingCourse) {
        await updateCourse.mutateAsync({ id: editingCourse.id, data: payload });
      } else {
        await addCourse.mutateAsync(payload);
      }
      closeCourseForm();
    } finally {
      setCourseSaving(false);
    }
  }
  async function handleDeleteCourses(ids: string[]) {
    if (ids.length === 1) await deleteCourse.mutateAsync(ids[0]!);
    else await deleteCourses.mutateAsync(ids);
  }
  async function handleSetCourseStatus(ids: string[], status: string) {
    await setCoursesStatus.mutateAsync({ ids, status });
  }

  // The phases on a Gantt: the Timeline page, or the Plan's Timeline view (`bare`, §205). The
  // "edit it on the Tasks board" pointer lives IN its header — it used to sit loose above the
  // card, flush to the page edge, with an orphan ⋯ menu.
  const goTo = (section: WikiSection, id: string) => {
    setFocus({ section, id });
    setActiveSection(section);
  };
  const focusOn = (section: WikiSection) => (focus?.section === section ? focus.id : null);
  const linkPlanAndRequests = availableSections.includes("board") && availableSections.includes("intake");

  function timelineView(bare: boolean) {
    return (
      <WikiTimelineSection
        timeline={wiki!.timeline}
        bare={bare}
        teamAction={
          <a
            href={`/app/portal/${slug}/tasks`}
            title="Phases come live from this client's Tasks board — edit them there"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--brand-600)] hover:underline"
          >
            Edit on Tasks board
            <ArrowTopRightOnSquareIcon aria-hidden className="h-3 w-3" />
          </a>
        }
      />
    );
  }

  function renderContent() {
    // ── Dashboard — the client-facing landing overview. Same component the
    // public wiki uses; tiles deep-link into the other sections.
    if (activeSection === "dashboard") {
      return (
        <WikiDashboard
          wiki={wiki!}
          availableSections={availableSections}
          onSelect={setActiveSection}
          onSaveDefaultLayout={canManageClients ? (layout) => setDashboardDefault.mutateAsync(layout) : undefined}
        />
      );
    }

    // ── Settings — set the public-link username/password gate (internal only).
    if (activeSection === "settings") {
      return (
        // Every Settings card, Request categories included, renders inside WikiAccessSettings so
        // they number in one sequence.
        <WikiAccessSettings slug={slug} wiki={wiki!} availableSections={availableSections} />
      );
    }

    // ── Timeline — read-only Gantt preview of the client's delivery roadmap.
    // Sourced from the client's task-board feature blocks (loadWikiTimeline),
    // so it matches the public /timeline/[token] share. Edit phases on the
    // client's Tasks board, not here.
    if (activeSection === "timeline") {
      // With the Board on, the Timeline is the Plan's Timeline view (§205).
      if (foldedInto("timeline", availableSections) === "board") {
        return (
          <BoardCards
            target={{ mode: "internal", slug }}
            audience="team"
            clientName={clientName}
            phases={timelineView(true)}
            initialView="phases"
            onOpenRequest={linkPlanAndRequests ? (id) => goTo("intake", id) : undefined}
          />
        );
      }
      return timelineView(false);
    }

    // ── Monitors — automated uptime checks (HTTP/TCP connectors).
    if (activeSection === "monitors") {
      // Gitwork's own wiki also carries every client's monitors — Gitwork is the one watching
      // all of them. Its own services are managed in the card below, like any client's.
      if (isAgencyClient(slug)) {
        return (
          <div className="space-y-4">
            <AgencyMonitorBoard slug={slug} number="01" />
            <MonitorsManager slug={slug} monitors={wiki!.monitors.monitors} incidents={wiki!.monitors.incidents ?? []} number="02" label="OUR SERVICES" />
          </div>
        );
      }
      return <MonitorsManager slug={slug} monitors={wiki!.monitors.monitors} incidents={wiki!.monitors.incidents ?? []} />;
    }

    // ── Resources — clean list of links / Foundry docs / uploaded files.
    if (activeSection === "documents") {
      return <DocumentsManager slug={slug} documents={wiki!.documents.documents} drive={wiki!.drive} />;
    }

    // ── Client intake — bugs/feedback/requests stay in Wiki until promoted by Admin+.
    if (activeSection === "code-handover") {
      return <WikiCodeSection slug={slug} section={wiki!.codeHandover} mode="internal" />;
    }
    if (activeSection === "launchpad") {
      if (!wiki!.launchpad) return null;
      return <LaunchpadSection launchpad={wiki!.launchpad} slug={slug} mode="internal" />;
    }
    if (activeSection === "team") {
      return <WikiTeamSection productTeam={wiki!.productTeam} team={wiki!.team} chart={wiki!.teamChart ?? {}} slug={slug} editable />;
    }
    if (activeSection === "delivery") {
      return (
        <WikiDeliverySection
          blocks={wiki!.timeline.blocks}
          milestones={wiki!.timeline.milestones}
          blockers={wiki!.blockers}
         unassigned={wiki!.timeline.unassigned} />
      );
    }
    if (activeSection === "metrics") {
      return <WikiMetricsSectionView metrics={wiki!.metrics} slug={slug} editable />;
    }
    if (activeSection === "meetings") {
      return <WikiMeetingsSectionView meetings={wiki!.meetings} slug={slug} editable team={[...wiki!.team, ...wiki!.productTeam]} clientName={wiki!.clientName} clientLogoUrl={wiki!.designSystem?.logoUrl ?? null} />;
    }
    if (activeSection === "platforms") {
      return <WikiPlatformsSectionView platforms={wiki!.clientPlatforms} />;
    }
    if (activeSection === "support") {
      return <WikiSupportSectionView support={wiki!.support} />;
    }
    if (activeSection === "updates") {
      return <WikiUpdatesSection target={{ slug }} mode="internal" clientName={wiki!.clientName} />;
    }
    if (activeSection === "roundup") {
      return (
        <WikiRoundupSection
          blocks={wiki!.timeline.blocks}
          milestones={wiki!.timeline.milestones}
          blockers={wiki!.blockers}
          unassigned={wiki!.timeline.unassigned}
          cards={wiki!.timeline.cards}
          cardReleases={wiki!.timeline.cardReleases}
        />
      );
    }
    if (activeSection === "costs") {
      return <WikiCostsSection slug={slug} model={wiki!.costs} mode="internal" />;
    }
    if (activeSection === "invoices") {
      // Gated twice: not in the nav without Money's permission, and the routes 404 anyone else.
      if (!invoicesOn) return null;
      return <WikiInvoicesSection target={{ mode: "internal", slug }} />;
    }
    if (activeSection === "estimates") {
      return <WikiEstimatesSection slug={slug} section={wiki!.estimates} mode="internal" />;
    }
    if (activeSection === "board") {
      return (
        <BoardCards
          target={{ mode: "internal", slug }}
          audience="team"
          clientName={clientName}
          phases={timelineView(true)}
          openCardId={focusOn("board")}
          onOpenRequest={linkPlanAndRequests ? (id) => goTo("intake", id) : undefined}
        />
      );
    }
    if (activeSection === "pages") {
      return (
        <WikiTextPagesSection
          section={wiki!.freePages}
          target={{ mode: "internal", slug }}
          audience="team"
          linkSlug={slug}
          initialPageId={pageLink.page}
          initialAnchor={pageLink.at}
        />
      );
    }
    if (activeSection === "comparisons") {
      return (
        <WikiComparisonsSectionView slug={slug} section={wiki!.comparisons} mode="internal" />
      );
    }
    if (activeSection === "insights") {
      return (
        <WikiInsightsSectionView slug={slug} boards={wiki!.insights.boards} mode="internal" />
      );
    }
    if (activeSection === "intake") {
      return (
        <>
          <WikiBlockersSection
            blockers={wiki!.blockers}
            mode="internal"
            setup={
            wiki!.launchpad?.enabled && wiki!.launchpad.assigned
              ? {
                  needed: wiki!.launchpad.completeness.needed,
                  outstanding: wiki!.launchpad.completeness.outstanding,
                  onOpen: availableSections.includes("launchpad") ? () => setActiveSection("launchpad") : undefined,
                }
              : null
          }
          />
          {wiki!.intakeEnabled ? (
            <WikiIntakeSection
              slug={slug}
              items={wiki!.intakeItems}
              mode="internal"
              categories={wiki!.intakeCategories}
              firstNumber={wiki!.blockers.length > 0 ? 2 : 1}
              planTaskIds={planTaskIds}
              releases={planReleases}
              onOpenOnPlan={linkPlanAndRequests ? (taskId) => goTo("board", taskId) : undefined}
              focusItemId={focusOn("intake")}
            />
          ) : (
            /**
             * Requests is switched OFF for this client, yet we are standing on the
             * Requests page — which happens whenever a dev raises a blocker, because
             * `intakeOn` reveals the section on `intakeEnabled || blockers.length > 0`.
             *
             * That combination used to render the blockers and nothing else: no add
             * form, no explanation, and — the real trap — no way to fix it, because
             * `addableSections` only offers "Requests" under + ADD NEW while
             * `!intakeOn`. So the blocker that revealed the section simultaneously
             * hid the only control that switches it on, leaving the state
             * unreachable from the wiki UI. The control belongs here, where someone
             * hunting for the missing form actually is.
             */
            <section className="mb-6">
              <div className="widget-card">
                <div className="widget-body">
                  <p className="text-sm font-medium text-[var(--text-2)]">
                    Requests are switched off for this client
                  </p>
                  <p className="mt-1 max-w-[70ch] text-[13px] leading-5 text-[var(--text-4)]">
                    Any blocker above is still shown to the client, but they can&rsquo;t file
                    bugs, feedback or feature requests — and neither can you — until Requests
                    is on. Turning it on also enables this client&rsquo;s API intake token.
                  </p>
                  <button
                    type="button"
                    disabled={setIntakeEnabled.isPending}
                    onClick={() => setIntakeEnabled.mutate(true)}
                    className="mt-3 inline-flex items-center gap-2 rounded-[8px] bg-[var(--brand-600)] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[var(--brand-700)] disabled:opacity-60"
                  >
                    {setIntakeEnabled.isPending ? "Turning on…" : "Turn on requests"}
                  </button>
                </div>
              </div>
            </section>
          )}
        </>
      );
    }

    // ── Design System — embedded inline (has its own action bar)
    // -mt-6 cancels the parent pt-6 so DS workspace content starts flush at top;
    // the DS workspace itself adds its own pt-6, keeping its action bar in line.
    if (activeSection === "design-system") {
      return (
        <div className="-mx-4 -mt-4 md:-mx-8 md:-mt-6">
          {/* Sharing is managed centrally in the wiki Settings tab — no inline control. */}
          <DesignSystemWorkspace slug={slug} embedded />
        </div>
      );
    }

    // ── Changelog
    if (activeSection === "changelog") {
      const wikiPlatforms = wiki!.platforms;
      return (
        <>
          {/* The page's actions sit in the shared header (WikiPageHeader). */}
          <WikiPageActions>
            <button type="button" onClick={openAddForm} className="app-button app-button-primary app-button-sm inline-flex items-center gap-1.5">
              <PlusIcon className="h-4 w-4" />
              Add version
            </button>
            <ActionMenu
              items={[
                {
                  key: "platforms",
                  label: "Manage platforms",
                  icon: Cog6ToothIcon,
                  onClick: () => {
                    setPendingPlatforms(wikiPlatforms);
                    setShowPlatformModal(true);
                  },
                },
              ]}
            />
          </WikiPageActions>

          {/* Widget card */}
          <section className="widget-card">
            <div className="widget-header">
              <span className="widget-header__label">
                <span className="widget-header__label--number">01</span>
                {" // CHANGELOG"}
              </span>
            </div>
            <div className="p-6">
              <ChangelogSection
                entries={wiki!.changelog}
                platforms={wikiPlatforms}
                onAdd={openAddForm}
                onDelete={handleDeleteVersion}
                onToggleStatus={handleToggleStatus}
                onEdit={openEditForm}
              />
            </div>
          </section>
        </>
      );
    }

    // ── Course Requests (Wedge only)
    if (activeSection === "course-requests") {
      if (!courseRequestsOn) {
        return (
          <div className="rounded-[10px] border border-dashed border-[rgba(0,0,0,0.12)] py-14 text-center">
            <p className="text-[13px] text-[var(--text-4)]">
              Course Requests isn&apos;t enabled for this client.
            </p>
          </div>
        );
      }
      return (
        <>
          <WikiPageActions>
            <button type="button" onClick={openAddCourse} className="app-button app-button-primary app-button-sm inline-flex items-center gap-1.5">
              <PlusIcon className="h-4 w-4" />
              Add request
            </button>
            <ActionMenu
              items={[
                {
                  key: "import",
                  label: "Import from feedback",
                  icon: InboxArrowDownIcon,
                  onClick: () => setShowCourseImport(true),
                },
                {
                  key: "api",
                  label: "API intake",
                  icon: CodeBracketIcon,
                  onClick: () => setShowCourseApi(true),
                },
                {
                  key: "sync",
                  label: syncMutation.isPending ? "Syncing…" : "Sync status",
                  icon: ArrowPathIcon,
                  disabled: syncMutation.isPending,
                  onClick: () => {
                    setSyncResult(null);
                    syncMutation.mutate(
                      { dryRun: true },
                      { onSuccess: (data) => setSyncResult(data) },
                    );
                  },
                },
              ]}
            />
          </WikiPageActions>

          {/* Sync error panel */}
          {syncMutation.isError && !syncResult && (
            <div className="mb-5 rounded-[8px] border border-red-200 bg-red-50 px-4 py-3 flex items-start justify-between gap-3">
              <p className="text-sm text-red-700">
                <span className="font-semibold">Sync failed: </span>
                {syncMutation.error?.message ?? "Unknown error"}
              </p>
              <button
                type="button"
                onClick={() => syncMutation.reset()}
                className="shrink-0 rounded-[6px] p-1 text-red-400 hover:text-red-600"
              >
                <XMarkIcon className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Sync result panel */}
          {syncResult && (
            <div className="mb-5 rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-2)] px-4 py-3">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="font-mono text-[11px] uppercase tracking-widest text-[var(--color-text-secondary)] mb-1">
                    Sync preview
                  </p>
                  {syncResult.toMarkCount === 0 ? (
                    <p className="text-sm text-[var(--color-text-secondary)]">
                      No new requests to mark as Added — {syncResult.actionTakenCount} actioned on Big Wedge, none matched unresolved records here.
                    </p>
                  ) : (
                    <>
                      <p className="text-sm text-[var(--color-text-primary)] mb-2">
                        <span className="font-semibold">{syncResult.toMarkCount}</span>{" "}
                        {syncResult.toMarkCount === 1 ? "request" : "requests"} would be marked{" "}
                        <span className="font-semibold text-emerald-600">ADDED</span>.
                      </p>
                      {syncResult.sample.length > 0 && (
                        <ul className="mb-2 space-y-0.5">
                          {syncResult.sample.map((s, i) => (
                            <li key={i} className="font-mono text-xs text-[var(--color-text-secondary)] truncate">
                              {s.courseName}{s.country ? ` · ${s.country}` : ""}
                            </li>
                          ))}
                          {syncResult.toMarkCount > syncResult.sample.length && (
                            <li className="font-mono text-xs text-[var(--color-text-secondary)]">
                              +{syncResult.toMarkCount - syncResult.sample.length} more
                            </li>
                          )}
                        </ul>
                      )}
                    </>
                  )}
                  {syncResult.errors.length > 0 && (
                    <p className="mt-1 text-xs text-red-500">{syncResult.errors[0]}</p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {syncResult.toMarkCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        syncMutation.mutate(
                          { dryRun: false },
                          {
                            onSuccess: () => setSyncResult(null),
                          },
                        );
                      }}
                      disabled={syncMutation.isPending}
                      className="inline-flex items-center gap-1.5 rounded-[6px] bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <CheckCircleIcon className="h-3.5 w-3.5" />
                      Mark {syncResult.toMarkCount} as Added
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSyncResult(null)}
                    className="rounded-[6px] p-1 text-[var(--color-text-tertiary)] hover:text-[var(--color-text-secondary)]"
                  >
                    <XMarkIcon className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          )}

          <section className="widget-card">
            <div className="widget-header">
              <span className="widget-header__label">
                <span className="widget-header__label--number">01</span>
                {" // COURSE REQUESTS"}
              </span>
            </div>
            <div className="p-6">
              <InternalCourseRequests
                slug={slug}
                onAdd={openAddCourse}
                onEdit={openEditCourse}
                onDelete={handleDeleteCourses}
                onSetStatus={handleSetCourseStatus}
                feed={wiki!.courseFeed ?? null}
              />
            </div>
          </section>
        </>
      );
    }

    // ── Golf Data Console (Wedge only) — the Gitwork Golf Data platform console.
    // Renders its own numbered widget cards, so it is not wrapped in one card.
    if (activeSection === "golf-data") {
      if (!golfDataOn) {
        return (
          <div className="rounded-[10px] border border-dashed border-[rgba(0,0,0,0.12)] py-14 text-center">
            <p className="text-[13px] text-[var(--text-4)]">
              The Golf Data Console isn&apos;t enabled for this client.
            </p>
          </div>
        );
      }
      return <GolfDataConsoleView slug={slug} clientName={clientName} />;
    }

    // ── Documentation pages
    const page = getPage(activeSection);
    const savedContent = page?.content ?? null;
    const initialContent =
      activeSection === "api-docs"
        ? normalizeApiDocsContent(savedContent, SECTION_TITLES[activeSection])
        : typeof savedContent === "string"
          ? savedContent
          : getDefaultContent(activeSection);
    const widgetLabel = SECTION_WIDGET_LABELS[activeSection] ?? activeSection.toUpperCase();

    return (
      <>
        <WikiDocTabs
          sections={docTabSections}
          active={activeSection}
          titles={SECTION_TITLES}
          onSelect={setActiveSection}
        />
        {/* The page's actions sit in the shared header (WikiPageHeader). */}
        <WikiPageActions>
          {pageSavedLabel ? (
            <span className="text-[11px] text-[var(--text-4)]" style={{ fontFamily: "var(--font-mono)" }}>
              {pageSavedLabel}
            </span>
          ) : null}
          {/* The everyday action, visible: Edit to change the page, Done to read it back. */}
          <button
            type="button"
            onClick={() => setPageMode(pageMode === "edit" ? "preview" : "edit")}
            className="app-button app-button-secondary app-button-xs inline-flex items-center gap-1.5"
          >
            {pageMode === "edit" ? <EyeIcon className="h-4 w-4" /> : <PencilSquareIcon className="h-4 w-4" />}
            {pageMode === "edit" ? "Done" : "Edit"}
          </button>
          <ActionMenu
            items={[
              {
                key: "edit",
                label: "Edit",
                icon: PencilSquareIcon,
                onClick: () => setPageMode("edit"),
                active: pageMode === "edit",
              },
              {
                key: "preview",
                label: "Preview",
                icon: EyeIcon,
                onClick: () => setPageMode("preview"),
                active: pageMode === "preview",
              },
              {
                key: "save",
                label: upsertPage.isPending ? "Saving…" : "Save",
                icon: BookmarkSquareIcon,
                disabled: upsertPage.isPending,
                onClick: () => void editorRef.current?.save(),
              },
              {
                key: "delete",
                label: deletePage.isPending ? "Deleting…" : "Delete page",
                icon: TrashIcon,
                danger: true,
                disabled: deletePage.isPending,
                onClick: () => confirmDeletePage(activeSection),
              },
            ]}
          />
        </WikiPageActions>

        {/* Widget card */}
        <section className="widget-card">
          <div className="widget-header">
            <span className="widget-header__label">
              <span className="widget-header__label--number">01</span>
              {` // ${widgetLabel}`}
            </span>
          </div>
          <div className="p-6">
            {activeSection === "api-docs" ? (
              <ApiDocsPageEditor
                key={activeSection}
                ref={editorRef}
                title={page?.title ?? SECTION_TITLES[activeSection]}
                content={initialContent}
                onSave={(title, content) => handleSavePage(activeSection, title, content)}
                mode={pageMode}
                onSaved={(label) => {
                  setPageSavedLabel(label);
                  setTimeout(() => setPageSavedLabel(null), 2000);
                }}
              />
            ) : (
              <WikiPageEditor
                key={activeSection}
                ref={editorRef}
                section={activeSection}
                title={page?.title ?? SECTION_TITLES[activeSection]}
                content={typeof initialContent === "string" ? initialContent : ""}
                isNew={!page}
                onSave={(title, content) => handleSavePage(activeSection, title, content)}
                mode={pageMode}
                onSaved={(label) => {
                  setPageSavedLabel(label);
                  setTimeout(() => setPageSavedLabel(null), 2000);
                }}
              />
            )}
          </div>
        </section>
      </>
    );
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      {/* Header: the Foundry logo above the sidebar (WikiBrandCell), level with the bar beside it. */}
      <div className="sticky top-0 z-10 flex h-14 shrink-0 items-stretch border-b border-[var(--border-1)] bg-[var(--surface-0)]">
        <WikiBrandCell />
        <div className="flex min-w-0 flex-1 items-center justify-between gap-3 px-4 md:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            href={`/app/portal/${slug}`}
            className="flex items-center gap-1.5 text-xs text-[var(--text-4)] transition hover:text-[var(--text-1)]"
          >
            <ArrowLeftIcon className="h-3.5 w-3.5" />
            {clientName}
          </Link>
          <span className="text-[var(--text-4)]">/</span>
          <span className="widget-header__label">
            <span className="widget-header__label--number">01</span>
            {" // WIKI"}
          </span>
        </div>
        {/* Edit (dashboard only — it renders nothing elsewhere) sits beside the same
            Light/Dark/System control as the rest of Foundry. */}
        <div className="flex shrink-0 items-center gap-2">
          <DashboardEditButton />
          <ThemeToggle />
        </div>
        </div>
      </div>

      {/* Body — stacks on mobile (nav on top), side-by-side from md up.
          min-h-0 lets the columns own their scroll so the sidebar stays in view. */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col md:flex-row">
        {/* Phone: one section picker (the same one the client's link uses) instead of a
            sideways strip that hid most of a full wiki's sections. */}
        <div className="shrink-0 border-b border-[var(--border-1)] px-3 md:hidden">
          <WikiMobileNav
            sections={availableSections}
            active={activeSection}
            titles={SECTION_TITLES}
            onSelect={setActiveSection}
            addable={addableSections}
            onAdd={(section) => void handleAddSection(section).catch(saveFailed("Couldn't add that page"))}
            emptySections={emptySections}
          />
        </div>
        {/* Sidebar — pinned in view from md up; its list scrolls internally */}
        <div className="hidden shrink-0 px-2 md:block md:border-r md:border-[var(--border-1)]">
          <WikiSidebar
            slug={slug}
            active={activeSection}
            onSelect={setActiveSection}
            availableSections={availableSections}
            sharedSections={sharedSections}
            addableSections={addableSections}
            onAddSection={(section) => void handleAddSection(section).catch(saveFailed("Couldn't add that page"))}
            isAddingSection={upsertPage.isPending}
            deletableSections={availableSections.filter(
              (s) =>
                isDocsPageSection(s) ||
                s === "monitors" ||
                s === "documents" ||
                s === "intake" ||
                s === "launchpad" ||
                s === "insights" ||
                s === "costs" ||
                s === "invoices" ||
                s === "estimates" ||
                s === "comparisons" ||
                s === "pages" ||
                s === "board" ||
                s === "roundup" ||
                s === "updates" ||
                s === "delivery" ||
                s === "team" ||
                s === "support" ||
                s === "metrics" ||
                s === "meetings" ||
                s === "platforms" ||
                s === "code-handover",
            )}
            onDeleteSection={confirmDeletePage}
            isDeletingSection={deletePage.isPending}
            emptySections={emptySections}
          />
        </div>

        {/* Main content — pt-6 matches DesignSystemWorkspace's own pt-6 so action bars align */}
        {/* <main>: the wiki draws its own frame (not AppShell), so it names its own main region. */}
        <main className="min-h-0 min-w-0 flex-1 overflow-auto px-4 pt-4 pb-8 md:px-8 md:pt-6">
          {/* Every page but the dashboard (it has its own hero) opens on the same header. */}
          {/* A page shown inside another (Timeline in Plan, §205) opens on its parent's header. */}
          {activeSection !== "dashboard" ? <WikiPageHeader section={foldedInto(activeSection, availableSections)} link={{ slug, section: activeSection }} /> : null}
          {/* Each page's content rises in once its header has (motion-rise only transforms while it
              plays, so a dialog opened from the page isn't trapped afterwards, §108.3). */}
          <div key={activeSection} className="wiki-motion motion-rise" style={{ animationDelay: "60ms" }}>
            <WikiRequestsTabs active={activeSection} available={availableSections} onSelect={setActiveSection} />
            {renderContent()}
          </div>
        </main>
      </div>

      {/* Changelog entry form modal */}
      {showChangelogForm && (
        <ChangelogEntryForm
          platforms={wiki.platforms}
          initial={buildEditInitial()}
          onSave={handleSaveEntries}
          onClose={closeForm}
          isSaving={isSubmitting}
        />
      )}

      {/* Course request form + import modals */}
      {showCourseForm && (
        <CourseRequestForm
          initial={editingCourse ?? undefined}
          onSave={handleSaveCourse}
          onClose={closeCourseForm}
          isSaving={courseSaving}
        />
      )}
      {showCourseImport && (
        <CourseFeedbackImportModal slug={slug} onClose={() => setShowCourseImport(false)} />
      )}
      {showCourseApi && (
        <CourseApiIntakeModal slug={slug} onClose={() => setShowCourseApi(false)} />
      )}

      {/* Add New → Invoices (§390): switching it on needs a folder, so it opens the settings. */}
      {invoicesSetupOpen && seesMoney ? (
        <WikiInvoicesSettingsDialog slug={slug} onClose={() => setInvoicesSetupOpen(false)} />
      ) : null}

      {/* Platform management modal */}
      {showPlatformModal && (
        <Modal open onClose={() => setShowPlatformModal(false)} title="Changelog Platforms" panelClassName="w-full max-w-sm">
            <div className="p-6">
              <p className="mb-4 text-[13px] text-[var(--text-3)]">
                Choose which platforms appear in the changelog tabs and the &quot;Add version&quot; form.
              </p>
              <div className="space-y-3">
                {ALL_PLATFORM_OPTIONS.map((opt) => (
                  <label key={opt.value} className="flex cursor-pointer items-center gap-3">
                    <input
                      type="checkbox"
                      checked={pendingPlatforms.includes(opt.value)}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setPendingPlatforms((prev) => [...prev, opt.value]);
                        } else {
                          // Must keep at least one platform
                          if (pendingPlatforms.length > 1) {
                            setPendingPlatforms((prev) =>
                              prev.filter((p) => p !== opt.value),
                            );
                          }
                        }
                      }}
                      className="h-4 w-4 rounded border-[var(--border-2)] accent-[var(--brand-700)]"
                    />
                    <span className="text-sm text-[var(--text-1)]">{opt.label}</span>
                  </label>
                ))}
              </div>
              <div className="mt-6 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowPlatformModal(false)}
                  className="inline-flex items-center rounded-[6px] border border-[var(--border-2)] bg-white px-3.5 py-1.5 text-[13px] font-medium text-[var(--text-2)] transition hover:bg-[var(--surface-1)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={pendingPlatforms.length === 0 || updatePlatforms.isPending}
                  onClick={async () => {
                    try {
                      await updatePlatforms.mutateAsync(pendingPlatforms);
                      setShowPlatformModal(false);
                    } catch (err) {
                      saveFailed("Couldn't save the platforms")(err);
                    }
                  }}
                  className="inline-flex items-center rounded-[6px] bg-[var(--brand-700)] px-4 py-1.5 text-[13px] font-medium text-white transition hover:bg-[var(--brand-800)] disabled:opacity-60"
                >
                  {updatePlatforms.isPending ? "Saving…" : "Save"}
                </button>
              </div>
            </div>
        </Modal>
      )}
    </div>
  );
}

/** The Course Requests section on the team's wiki: loads its list on its own (5,000+ rows for Wedge). */
function InternalCourseRequests({
  slug,
  ...rest
}: { slug: string } & Omit<ComponentProps<typeof CourseRequestsSection>, "requests">) {
  const list = useWikiCourseRequests(slug);
  if (list.isPending) return <LoadingState label="Loading course requests" />;
  if (list.isError) {
    return (
      <p role="alert" className="text-[13px] text-[var(--danger-500)]">
        {list.error instanceof Error ? list.error.message : "Couldn't load the course requests"}
      </p>
    );
  }
  return <CourseRequestsSection requests={list.data} {...rest} />;
}

