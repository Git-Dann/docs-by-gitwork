"use client";

import { useState, useCallback, useEffect } from "react";
import { useBoardCardIds, useBoardReleases } from "@/hooks/use-wiki-board";
import type { WikiDTO } from "@/lib/api";
import { WikiSidebar, type WikiSection } from "./wiki-sidebar";
import { WikiMobileNav } from "./wiki-mobile-nav";
import { WikiPageEditor } from "./wiki-page-editor";
import { ApiDocsReference, normalizeApiDocsContent } from "./api-docs-page-editor";
import { isPlannable } from "@/lib/wiki-estimates";
import { isPublishable as isPublishableComparison } from "@/lib/wiki-comparisons";
import { WikiBlockersSection } from "./wiki-blockers-section";
import { WikiDashboard } from "./wiki-dashboard";
import { apiFetch } from "@/lib/api";
import { clientVisibleSections } from "@/lib/wiki-client-visibility";
import { isDocPageSection } from "@/lib/wiki-section-groups";
import { WikiDocTabs } from "./wiki-doc-tabs";
import { WikiPageHeader } from "./wiki-page-header";
import { WikiRequestsTabs } from "./wiki-requests-tabs";
import { foldedInto } from "@/lib/wiki-section-folds";
import { WIKI_PAGE_TITLES } from "@/lib/wiki-page-meta";
import dynamic from "next/dynamic";
import { LoadingState } from "@/components/ui/motion/loading-state";
import { BoardCards } from "./board-cards";
import { WikiTextPagesSection } from "./wiki-text-pages-section";
import { PublicCourseRequests } from "./public-course-requests";

// Each section's code loads when it's opened, as on the team's wiki (CLAUDE.md §140).
function SectionLoading() {
  return <LoadingState label="Loading…" />;
}
const ChangelogSection = dynamic(() => import("./changelog-section").then((m) => m.ChangelogSection), { loading: SectionLoading });
const WikiIntakeSection = dynamic(() => import("./wiki-intake-section").then((m) => m.WikiIntakeSection), { loading: SectionLoading });
const LaunchpadSection = dynamic(() => import("@/components/clients/launchpad/launchpad-section").then((m) => m.LaunchpadSection), { loading: SectionLoading });
const WikiInsightsSectionView = dynamic(() => import("@/components/clients/insights/insights-section").then((m) => m.WikiInsightsSectionView), { loading: SectionLoading });
const WikiTeamSection = dynamic(() => import("@/components/clients/wiki/wiki-team-section").then((m) => m.WikiTeamSection), { loading: SectionLoading });
const WikiDeliverySection = dynamic(() => import("@/components/clients/wiki/wiki-delivery-section").then((m) => m.WikiDeliverySection), { loading: SectionLoading });
const WikiCostsSection = dynamic(() => import("./wiki-costs-section").then((m) => m.WikiCostsSection), { loading: SectionLoading });
const WikiInvoicesSection = dynamic(() => import("./wiki-invoices-section").then((m) => m.WikiInvoicesSection), { loading: SectionLoading });
const WikiEstimatesSection = dynamic(() => import("./wiki-estimates-section").then((m) => m.WikiEstimatesSection), { loading: SectionLoading });
const WikiComparisonsSectionView = dynamic(() => import("./wiki-comparisons-section").then((m) => m.WikiComparisonsSectionView), { loading: SectionLoading });
const WikiRoundupSection = dynamic(() => import("./wiki-roundup-section").then((m) => m.WikiRoundupSection), { loading: SectionLoading });
const WikiUpdatesSection = dynamic(() => import("./wiki-updates-section").then((m) => m.WikiUpdatesSection), { loading: SectionLoading });
const WikiSupportSectionView = dynamic(() => import("@/components/clients/wiki/wiki-support-section").then((m) => m.WikiSupportSectionView), { loading: SectionLoading });
const WikiMetricsSectionView = dynamic(() => import("@/components/clients/wiki/wiki-metrics-section").then((m) => m.WikiMetricsSectionView), { loading: SectionLoading });
const WikiMeetingsSectionView = dynamic(() => import("@/components/clients/wiki/wiki-meetings-section").then((m) => m.WikiMeetingsSectionView), { loading: SectionLoading });
const WikiPlatformsSectionView = dynamic(() => import("@/components/clients/wiki/wiki-platforms-section").then((m) => m.WikiPlatformsSectionView), { loading: SectionLoading });
const WikiCodeSection = dynamic(() => import("./wiki-code-section").then((m) => m.WikiCodeSection), { loading: SectionLoading });
const WikiTimelineSection = dynamic(() => import("./wiki-timeline-section").then((m) => m.WikiTimelineSection), { loading: SectionLoading });
const DesignSystemViewer = dynamic(() => import("@/components/clients/design-system/design-system-viewer").then((m) => m.DesignSystemViewer), { loading: SectionLoading });
const MonitorStatusBoard = dynamic(() => import("./monitors-section").then((m) => m.MonitorStatusBoard), { loading: SectionLoading });
const DocumentsList = dynamic(() => import("./documents-section").then((m) => m.DocumentsList), { loading: SectionLoading });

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


const SECTION_TITLES = WIKI_PAGE_TITLES;

// JetBrains Mono stack — consistent with wiki-workspace.tsx
const MONO = "var(--font-mono), 'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace";

export function WikiPublicView({
  wiki,
  onlySection,
  initialSection,
  initialPage = null,
  initialAt = null,
  token,
  invoices = false,
}: {
  wiki: WikiDTO;
  /** When set, render only this one section (per-page share) — no sidebar nav. */
  onlySection?: string | null;
  /** Optional deep-link (?section=) to open the whole-wiki view on a section. */
  initialSection?: string | null;
  /** A page in Pages (?page=) and a heading on it (?at=) to open on (§399). */
  initialPage?: string | null;
  initialAt?: string | null;
  /** The share token from the URL — used to authenticate mutations on the public view. */
  token: string;
  /**
   * Whether THIS viewer sees Invoices (§390), decided by the share page for the person looking:
   * a signed-in client user ticked for it, or a member who sees money. Never from the DTO, which
   * every client user of the wiki gets alike. The invoice routes check again on every read.
   */
  invoices?: boolean;
}) {
  // Which sections the client sees — one rule, shared with the internal wiki's
  // "not shown to client" marker (`src/lib/wiki-client-visibility.ts`).
  // Invoices go in after Running costs (same group), only for a viewer the server cleared.
  const visible = clientVisibleSections(wiki);
  const availableSections: WikiSection[] =
    invoices && !onlySection
      ? visible.includes("costs")
        ? visible.flatMap((s) => (s === "costs" ? ["costs", "invoices"] : [s]) as WikiSection[])
        : [...visible, "invoices"]
      : visible;
  // Whole-wiki share opens on the Dashboard (the headline overview); per-page
  // shares open on their one section; a ?section= deep-link opens on that section
  // when it exists (else falls back to the Dashboard).
  const deepLink =
    initialSection && availableSections.includes(initialSection as WikiSection)
      ? (initialSection as WikiSection)
      : null;
  const [activeSection, setActiveSection] = useState<WikiSection>(
    (onlySection as WikiSection) ?? deepLink ?? "dashboard",
  );
  // The open page goes in the address (?section=), so a link copied from the browser opens on it
  // and previews as it in Slack (§240). A one-page share is already that page.
  useEffect(() => {
    if (onlySection) return;
    const url = new URL(window.location.href);
    if (activeSection === "dashboard") url.searchParams.delete("section");
    else url.searchParams.set("section", activeSection);
    // A page and heading only mean something in Pages, which keeps them up to date itself.
    if (activeSection !== "pages") {
      url.searchParams.delete("page");
      url.searchParams.delete("at");
    }
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url.href);
  }, [activeSection, onlySection]);
  const [changelog, setChangelog] = useState(wiki.changelog);
  // What the client adds or edits here, kept for as long as the page is open: each section is
  // drawn afresh when it's opened, and would otherwise go back to what the server first sent.
  const [intakeItems, setIntakeItems] = useState(wiki.intakeItems);
  const [textPages, setTextPages] = useState(wiki.freePages.pages);
  // What the folds (Timeline in Plan, Course requests in Requests, §205) may draw on: on a one-page
  // share, only that page, so a shared Timeline never opens onto a Board nobody shared.
  const foldScope: WikiSection[] = onlySection ? [onlySection as WikiSection] : availableSections;
  // A request ↔ its card (§205): which section to open, on which item. Cleared on any other move.
  const [focus, setFocus] = useState<{ section: WikiSection; id: string } | null>(null);
  const goTo = (section: WikiSection, id: string) => {
    setFocus({ section, id });
    setActiveSection(section);
  };
  useEffect(() => {
    if (focus && focus.section !== activeSection) setFocus(null);
  }, [activeSection, focus]);
  const focusOn = (section: WikiSection) => (focus?.section === section ? focus.id : null);
  // Both links need both pages, shared with this client, on this (whole-wiki) link.
  const linkPlanAndRequests = foldScope.includes("board") && foldScope.includes("intake");
  const planTaskIds = useBoardCardIds({ mode: "public", token }, linkPlanAndRequests && activeSection === "intake");
  const planReleases = useBoardReleases({ mode: "public", token }, linkPlanAndRequests && activeSection === "intake");

  // The client approves a release from here. Only approving: a client never un-approves,
  // and the server ignores anything not pending (src/server/wiki-changelog-access.ts).
  const handleApproveRelease = useCallback(
    async (ids: string[], status: string) => {
      if (status !== "APPROVED") return;
      const res = await apiFetch<{ approved: number; approvedByName: string }>(`/api/wiki/${token}/changelog/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      const at = new Date().toISOString();
      setChangelog((prev) =>
        prev.map((e) =>
          ids.includes(e.id) && e.status !== "APPROVED"
            ? { ...e, status: "APPROVED", approvedAt: at, approvedByName: res.approvedByName }
            : e,
        ),
      );
    },
    [token],
  );

  function getPage(section: WikiSection) {
    const type = SECTION_TO_TYPE[section];
    if (!type) return null;
    return wiki.pages.find((p) => p.type === type) ?? null;
  }

  function renderContent() {
    if (activeSection === "dashboard") {
      return (
        <WikiDashboard
          wiki={wiki}
          availableSections={availableSections}
          onSelect={setActiveSection}
        />
      );
    }

    if (activeSection === "timeline") {
      if (foldedInto("timeline", foldScope) === "board") {
        return (
          <BoardCards
            target={{ mode: "public", token }}
            audience="client"
            phases={<WikiTimelineSection timeline={wiki.timeline} bare />}
            initialView="phases"
            onOpenRequest={linkPlanAndRequests ? (id) => goTo("intake", id) : undefined}
          />
        );
      }
      return <WikiTimelineSection timeline={wiki.timeline} />;
    }

    if (activeSection === "monitors") {
      return <MonitorStatusBoard monitors={wiki.monitors.monitors} incidents={wiki.monitors.incidents ?? []} />;
    }

    if (activeSection === "documents") {
      return (
        <DocumentsList
          documents={wiki.documents.documents}
          fileBase={`/api/wiki/${token}`}
          drive={wiki.drive}
          driveTarget={{ mode: "public", token }}
        />
      );
    }

    if (activeSection === "intake") {
      return (
        <>
          <WikiBlockersSection
            blockers={wiki.blockers}
            mode="public"
            token={token}
            setup={
            wiki.launchpad?.enabled && wiki.launchpad.assigned
              ? {
                  needed: wiki.launchpad.completeness.needed,
                  outstanding: wiki.launchpad.completeness.outstanding,
                  onOpen: foldScope.includes("launchpad") ? () => setActiveSection("launchpad") : undefined,
                }
              : null
          }
          />
          {wiki.intakeEnabled ? (
            <WikiIntakeSection
              slug={wiki.clientSlug}
              token={token}
              items={intakeItems}
              onItemsChange={setIntakeItems}
              mode="public"
              categories={wiki.intakeCategories}
              firstNumber={wiki.blockers.length > 0 ? 2 : 1}
              planTaskIds={planTaskIds}
              releases={planReleases}
              onOpenOnPlan={linkPlanAndRequests ? (taskId) => goTo("board", taskId) : undefined}
              focusItemId={focusOn("intake")}
            />
          ) : null}
        </>
      );
    }

    if (activeSection === "team") {
      return <WikiTeamSection productTeam={wiki.productTeam} team={wiki.team} chart={wiki.teamChart ?? {}} />;
    }
    if (activeSection === "delivery") {
      return (
        <WikiDeliverySection
          blocks={wiki.timeline.blocks}
          milestones={wiki.timeline.milestones}
          blockers={wiki.blockers}
         unassigned={wiki.timeline.unassigned} />
      );
    }
    if (activeSection === "metrics") {
      return <WikiMetricsSectionView metrics={wiki.metrics} />;
    }
    if (activeSection === "meetings") {
      return <WikiMeetingsSectionView meetings={wiki.meetings} team={[...wiki.team, ...wiki.productTeam]} clientName={wiki.clientName} clientLogoUrl={wiki.designSystem?.logoUrl ?? null} />;
    }
    if (activeSection === "platforms") {
      return <WikiPlatformsSectionView platforms={wiki.clientPlatforms} />;
    }
    if (activeSection === "support") {
      return <WikiSupportSectionView support={wiki.support} />;
    }
    if (activeSection === "updates") {
      return <WikiUpdatesSection target={{ token }} mode="client" clientName={wiki.clientName} />;
    }
    if (activeSection === "roundup") {
      return (
        <WikiRoundupSection
          blocks={wiki.timeline.blocks}
          milestones={wiki.timeline.milestones}
          blockers={wiki.blockers}
          unassigned={wiki.timeline.unassigned}
          cards={wiki.timeline.cards}
          cardReleases={wiki.timeline.cardReleases}
        />
      );
    }
    if (activeSection === "costs") {
      return <WikiCostsSection slug={wiki.clientSlug} model={wiki.costs} mode="public" />;
    }
    if (activeSection === "invoices") {
      if (!availableSections.includes("invoices")) return null;
      return <WikiInvoicesSection target={{ mode: "public", token }} />;
    }
    if (activeSection === "board") {
      return (
        <BoardCards
          target={{ mode: "public", token }}
          audience="client"
          openCardId={focusOn("board")}
          onOpenRequest={linkPlanAndRequests ? (id) => goTo("intake", id) : undefined}
          // The Plan's Timeline view, only when this client was shared the Timeline too.
          phases={foldScope.includes("timeline") ? <WikiTimelineSection timeline={wiki.timeline} bare /> : undefined}
        />
      );
    }
    if (activeSection === "pages") {
      return (
        <WikiTextPagesSection
          section={{ ...wiki.freePages, pages: textPages }}
          onPagesChange={setTextPages}
          target={{ mode: "public", token }}
          audience="client"
          linkSlug={wiki.clientSlug}
          initialPageId={initialPage}
          initialAnchor={initialAt}
        />
      );
    }
    if (activeSection === "comparisons") {
      return (
        <WikiComparisonsSectionView
          slug={wiki.clientSlug}
          section={{
            ...wiki.comparisons,
            comparisons: wiki.comparisons.comparisons.filter(isPublishableComparison),
          }}
          mode="public"
        />
      );
    }
    if (activeSection === "estimates") {
      return (
        <WikiEstimatesSection
          slug={wiki.clientSlug}
          // Only the estimates that have a timeline: a client must never land on one
          // that reads "still being put together".
          section={{ ...wiki.estimates, estimates: wiki.estimates.estimates.filter(isPlannable) }}
          mode="public"
        />
      );
    }
    if (activeSection === "insights") {
      return (
        <WikiInsightsSectionView slug={wiki.clientSlug} boards={wiki.insights.boards} mode="public" />
      );
    }
    if (activeSection === "launchpad") {
      if (!wiki.launchpad) return null;
      return (
        <LaunchpadSection
          launchpad={wiki.launchpad}
          slug={wiki.clientSlug}
          token={token}
          mode="public"
        />
      );
    }

    if (activeSection === "code-handover") {
      return <WikiCodeSection slug={wiki.clientSlug} section={wiki.codeHandover} mode="public" token={token} />;
    }

    if (activeSection === "design-system") {
      if (!wiki.designSystem) return null;
      return (
        <DesignSystemViewer
          tokens={wiki.designSystem.tokens}
          clientLogoUrl={wiki.designSystem.logoUrl}
          showFoundryBranding={wiki.designSystem.showFoundryBranding}
        />
      );
    }

    if (activeSection === "changelog") {
      return (
        <ChangelogSection
          entries={changelog}
          onAdd={() => {}}
          onDelete={async () => {}}
          onToggleStatus={handleApproveRelease}
          readOnly
          canApprove
          audience="client"
        />
      );
    }

    if (activeSection === "course-requests") {
      return (
        <section className="widget-card">
          <div className="widget-header">
            <span className="widget-header__label" style={{ fontFamily: MONO }}>
              <span className="widget-header__label--number">01</span>
              {" // COURSE REQUESTS"}
            </span>
          </div>
          <div className="p-6">
            <PublicCourseRequests token={token} />
          </div>
        </section>
      );
    }

    const page = getPage(activeSection);
    // Tabs between the doc pages the client can see. Not on a single-page share: the other
    // pages were not shared, so offering them would be offering links that go nowhere.
    const docTabs = (
      <WikiDocTabs
        sections={onlySection ? [] : availableSections.filter(isDocPageSection)}
        active={activeSection}
        titles={SECTION_TITLES}
        onSelect={setActiveSection}
      />
    );
    if (activeSection === "api-docs") {
      return (
        <>
          {docTabs}
          <ApiDocsReference
            content={normalizeApiDocsContent(page?.content, page?.title ?? SECTION_TITLES[activeSection])}
          />
        </>
      );
    }
    const existingContent = typeof page?.content === "string" ? page.content : "";
    return (
      <>
        {docTabs}
        <WikiPageEditor
          section={activeSection}
          title={page?.title ?? SECTION_TITLES[activeSection]}
          content={existingContent}
          isNew={page === null}
          onSave={async () => {}}
          mode={"preview" as const}
          readOnly
        />
      </>
    );
  }

  // Per-page share: render just the one section, no sidebar nav.
  if (onlySection) {
    return (
      <div className="flex-1 overflow-auto p-4 md:p-8">
        {activeSection !== "dashboard" ? <WikiPageHeader section={foldedInto(activeSection, foldScope)} link={{ slug: wiki.clientSlug, section: activeSection }} /> : null}
        {/* Each page's content rises in once its header has (motion-rise only transforms while it
            plays, so a dialog opened from the page isn't trapped afterwards, §108.3). */}
        <div key={activeSection} className="wiki-motion motion-rise" style={{ animationDelay: "60ms" }}>
          {renderContent()}
        </div>
      </div>
    );
  }

  return (
    // flex-1 lets this row fill the <main> height so the sidebar divider spans fully.
    <div className="flex flex-1 flex-col md:flex-row">
      {/* Mobile: a single menu button + popover (replaces the old carousel). */}
      <div className="shrink-0 border-b border-[rgba(0,0,0,0.08)] px-3 md:hidden">
        <WikiMobileNav
          sections={availableSections}
          active={activeSection}
          titles={SECTION_TITLES}
          onSelect={setActiveSection}
        />
      </div>
      {/* Desktop: the vertical sidebar. */}
      <div className="hidden shrink-0 px-2 md:block md:border-r md:border-[rgba(0,0,0,0.08)]">
        <WikiSidebar
          slug={wiki.clientSlug}
          active={activeSection}
          onSelect={setActiveSection}
          availableSections={availableSections}
        />
      </div>
      <div className="min-w-0 flex-1 overflow-auto p-4 md:p-8">
        {/* The same header as the team's wiki (WikiPageHeader); the dashboard has its own hero. */}
        {activeSection !== "dashboard" ? <WikiPageHeader section={foldedInto(activeSection, foldScope)} link={{ slug: wiki.clientSlug, section: activeSection }} /> : null}
        {/* Each page's content rises in once its header has (motion-rise only transforms while it
            plays, so a dialog opened from the page isn't trapped afterwards, §108.3). */}
        <div key={activeSection} className="wiki-motion motion-rise" style={{ animationDelay: "60ms" }}>
          <WikiRequestsTabs active={activeSection} available={foldScope} onSelect={setActiveSection} />
          {renderContent()}
        </div>
      </div>
    </div>
  );
}
