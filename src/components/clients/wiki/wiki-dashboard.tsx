"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ComponentType, ReactNode, SVGProps } from "react";
import {
  ArrowRightIcon,
  ArrowTopRightOnSquareIcon,
  BanknotesIcon,
  DocumentCurrencyPoundIcon,
  BoltIcon,
  BookOpenIcon,
  CalculatorIcon,
  TableCellsIcon,
  RectangleStackIcon,
  CalendarDaysIcon,
  ChartBarIcon,
  ChartBarSquareIcon,
  ChartPieIcon,
  CircleStackIcon,
  ClockIcon,
  CodeBracketIcon,
  CpuChipIcon,
  CubeTransparentIcon,
  DocumentDuplicateIcon,
  DocumentTextIcon,
  EnvelopeIcon,
  FlagIcon,
  GlobeAltIcon,
  LifebuoyIcon,
  NewspaperIcon,
  EnvelopeOpenIcon,
  PhoneIcon,
  PresentationChartLineIcon,
  RocketLaunchIcon,
  ServerStackIcon,
  Squares2X2Icon,
  UserIcon,
  VideoCameraIcon,
  WrenchScrewdriverIcon,
  UserGroupIcon,
} from "@heroicons/react/24/outline";
import { projectProgress, summariseDelivery } from "@/lib/wiki-delivery";
import { formatCostMoney, projectAt } from "@/lib/wiki-costs";
import { buildEstimateReadout, planDurationParts, formatShortDate, isPlannable } from "@/lib/wiki-estimates";
import { summariseRoundup } from "@/lib/wiki-roundup";
import { isPublishable as isPublishableComparison } from "@/lib/wiki-comparisons";
import { formatMetric, metricTrend } from "@/lib/wiki-metrics";
import { upcomingRenewals } from "@/lib/wiki-platforms";
import { metricsHeadline } from "./wiki-metrics-section";
import { meetingDate, openActionCount } from "./wiki-meetings-section";
import { RenewalLine } from "./wiki-platforms-section";
import { TrendBadge } from "@/components/analytics/analytics-widgets";
import { footerFacts, latestWikiActivity, type FooterFact } from "@/lib/wiki-footer";
import { useWorkspaceIdentity } from "@/components/brand/workspace-identity-context";
import { disclosureLineFor } from "@/lib/workspace-identity";
import type { WikiDTO } from "@/lib/api";
import type { WikiSection } from "./wiki-sidebar";
import { WikiStandupsCard } from "./wiki-standups-card";
import { WikiDashboardGrid } from "./wiki-dashboard-grid";
import { STANDUPS_CARD, type DashboardLayout } from "@/lib/wiki-dashboard-layout";
import { CountUpText } from "@/components/ui/motion/count-up-text";
import { Avatar } from "@/components/ui/avatar";
import { boardSummaryOf } from "@/lib/wiki-board-summary";

// JetBrains Mono stack — consistent with wiki-workspace / wiki-public-view.
const MONO = "var(--font-mono), 'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace";
// Editorial serif — Fraunces (Gitwork parent brand), falling back to the app's
// DM Serif. Used for the hero name + pull-out stat figures per the Gitwork brand
// guide, paired with mono labels (the DESIGN.md data signature).
const SERIF = "var(--font-fraunces), var(--font-display), 'Times New Roman', Georgia, serif";

type DocSection = "ia" | "dev-guide" | "api-docs" | "architecture" | "runbook" | "data-model";

const SECTION_META: Record<
  Exclude<WikiSection, "dashboard" | "settings">,
  { label: string; icon: ComponentType<SVGProps<SVGSVGElement>> }
> = {
  timeline: { label: "Timeline", icon: CalendarDaysIcon },
  monitors: { label: "Monitors", icon: BoltIcon },
  documents: { label: "Resources", icon: DocumentDuplicateIcon },
  intake: { label: "Requests", icon: FlagIcon },
  launchpad: { label: "Launchpad", icon: RocketLaunchIcon },
  insights: { label: "Charts", icon: ChartPieIcon },
  costs: { label: "Running costs", icon: BanknotesIcon },
  invoices: { label: "Invoices", icon: DocumentCurrencyPoundIcon },
  estimates: { label: "Estimates", icon: CalculatorIcon },
  comparisons: { label: "Comparisons", icon: TableCellsIcon },
  pages: { label: "Pages", icon: DocumentTextIcon },
  board: { label: "Plan", icon: RectangleStackIcon },
  roundup: { label: "RoundUp", icon: NewspaperIcon },
  updates: { label: "Updates", icon: EnvelopeOpenIcon },
  delivery: { label: "Delivery", icon: ChartBarSquareIcon },
  team: { label: "Team", icon: UserGroupIcon },
  support: { label: "Support", icon: LifebuoyIcon },
  metrics: { label: "Metrics", icon: PresentationChartLineIcon },
  meetings: { label: "Meetings", icon: VideoCameraIcon },
  platforms: { label: "Platforms", icon: GlobeAltIcon },
  "code-handover": { label: "Code Handover", icon: CpuChipIcon },
  "design-system": { label: "Brand", icon: CubeTransparentIcon },
  ia: { label: "Information Architecture", icon: BookOpenIcon },
  "dev-guide": { label: "Developer Guide", icon: CodeBracketIcon },
  "api-docs": { label: "API Docs", icon: ServerStackIcon },
  architecture: { label: "Architecture", icon: DocumentTextIcon },
  runbook: { label: "Runbook", icon: WrenchScrewdriverIcon },
  "data-model": { label: "Data Model", icon: CircleStackIcon },
  changelog: { label: "Changelog", icon: ClockIcon },
  "course-requests": { label: "Course Requests", icon: FlagIcon },
  "golf-data": { label: "Golf Data", icon: ChartBarIcon },
};

const SECTION_PAGE_TYPE: Record<DocSection, string> = {
  ia: "IA_GUIDE",
  "dev-guide": "DEV_API_GUIDE",
  "api-docs": "API_DOCS",
  architecture: "ARCHITECTURE",
  runbook: "RUNBOOK",
  "data-model": "DATA_MODEL",
};

/**
 * Overall completion — the ONE project rule (`projectProgress`, src/lib/wiki-delivery.ts),
 * so this tile can never disagree with Timeline, Delivery or RoundUp. Null when there is
 * nothing to count: no phases, or phases with no tasks yet (§49.1 — never a fall-back to
 * averaging the phase bars, which is how the same project read 41% here and 29% there).
 */
function overallProgress(wiki: WikiDTO): number | null {
  if (wiki.timeline.blocks.length === 0) return null;
  return projectProgress({ blocks: wiki.timeline.blocks, unassigned: wiki.timeline.unassigned }).percent;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

/** "3 days ago" / "today" — gentle relative time for "last updated". */
function relativeDate(iso: string): string {
  try {
    const then = new Date(iso).getTime();
    const days = Math.floor((Date.now() - then) / 86_400_000);
    if (days <= 0) return "today";
    if (days === 1) return "yesterday";
    if (days < 30) return `${days} days ago`;
    const months = Math.floor(days / 30);
    if (months < 12) return `${months} month${months === 1 ? "" : "s"} ago`;
    return formatDate(iso);
  } catch {
    return "";
  }
}

function normalizeUrl(url: string): string {
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

function displayHost(url: string): string {
  try {
    return new URL(normalizeUrl(url)).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function nextMilestone(wiki: WikiDTO) {
  const ms = wiki.timeline.milestones;
  if (ms.length === 0) return null;
  const now = Date.now();
  const sorted = [...ms].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  return sorted.find((m) => new Date(m.date).getTime() >= now) ?? sorted[sorted.length - 1];
}

/** A milestone whose day is over — compared by calendar day, so one due today is still ahead. */
function milestonePassed(iso: string): boolean {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return false;
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  return t < startOfToday.getTime();
}

function activePhase(wiki: WikiDTO) {
  const blocks = wiki.timeline.blocks;
  if (blocks.length === 0) return null;
  const now = Date.now();
  const inFlight = blocks.find(
    (b) => new Date(b.startDate).getTime() <= now && new Date(b.endDate).getTime() >= now,
  );
  return inFlight ?? blocks.find((b) => b.progress < 100) ?? blocks[blocks.length - 1];
}

/** First meaningful prose line of a markdown doc, for a preview snippet. */
function excerpt(content: unknown): string | null {
  if (typeof content !== "string") return null;
  const line = content
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.length > 0 && !l.startsWith("#") && !l.startsWith("|") && !l.startsWith("---"));
  const base = (line ?? "").replace(/[#*`>_]/g, "").trim();
  return base ? (base.length > 130 ? `${base.slice(0, 130)}…` : base) : null;
}

function endpointCount(content: unknown): number | null {
  if (content && typeof content === "object") {
    const eps = (content as { endpoints?: unknown }).endpoints;
    if (Array.isArray(eps)) return eps.length;
  }
  return null;
}

/** "01", "02" … — the `NN //` index every card on the platform carries (DESIGN.md). */
function cardNumber(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * A widget tile — a clickable card that surfaces real data from its section.
 *
 * ⚠️ No minimum height. Rows are as tall as their tallest card and every card stretches to
 * the row, so a floor (it was 220px) left 71–166px of empty card under short content — the
 * dashboard no-gaps rule. Card bodies are kept to a similar, short shape instead.
 *
 * It is a container (`@container`): the title is always on top, as on every card in the row,
 * and a body that has more to show when the grid stretches its card across two or three
 * columns says so with `@min-[620px]:` (Team's faces, Timeline's two halves). The title used
 * to move into its own 220px column on a wide card, which left an empty strip under it and
 * pushed the content into the middle of the card (§393).
 */
function Widget({
  section,
  onSelect,
  children,
  numeral,
  label,
}: {
  section: WikiSection;
  onSelect: (s: WikiSection) => void;
  children: ReactNode;
  numeral?: string;
  /** Overrides the section's own label (the folded Docs card). */
  label?: string;
}) {
  const meta = SECTION_META[section as Exclude<WikiSection, "dashboard" | "settings">];
  const Icon = meta.icon;
  const title = label ?? meta.label;
  return (
    <button
      type="button"
      onClick={() => onSelect(section)}
      className="group @container relative flex h-full flex-col overflow-hidden rounded-[14px] border border-[var(--border-1)] bg-[var(--surface-0)] p-5 text-left transition hover:border-[var(--brand-500)] hover:shadow-[0_10px_28px_-10px_rgba(0,0,0,0.14)]"
    >
      <div className="flex flex-1 flex-col">
        <div className="relative mb-3 flex min-w-0 items-center gap-2">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--brand-50)] text-[var(--brand-700)]">
            <Icon className="h-5 w-5" />
          </span>
          <span
            className="min-w-0 truncate text-[11px] uppercase tracking-[0.08em] text-[var(--text-2)]"
            style={{ fontFamily: MONO }}
            title={numeral ? `${numeral} // ${title}` : title}
          >
            {numeral ? (
              <>
                <span className="text-[var(--brand-600)]">{numeral}</span>
                <span className="text-[var(--text-4)]">{" // "}</span>
              </>
            ) : null}
            {title}
          </span>
          <ArrowRightIcon className="ml-auto h-4 w-4 shrink-0 text-[var(--text-4)] opacity-0 transition group-hover:translate-x-0.5 group-hover:opacity-100" />
        </div>
        <div className="relative min-w-0 flex-1">{children}</div>
      </div>
    </button>
  );
}

function Metric({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <div
        className="text-[38px] leading-none text-[var(--text-1)]"
        style={{ fontFamily: SERIF, fontWeight: 600, letterSpacing: "-0.01em" }}
      >
        <CountUpText value={value} />
      </div>
      <div
        className="mt-2 text-[10px] uppercase tracking-[0.1em] text-[var(--text-4)]"
        style={{ fontFamily: MONO }}
      >
        {label}
      </div>
    </div>
  );
}

export function WikiDashboard({
  wiki,
  availableSections,
  onSelect,
  onSaveDefaultLayout,
}: {
  wiki: WikiDTO;
  availableSections: WikiSection[];
  onSelect: (section: WikiSection) => void;
  /** Team only: save this arrangement as the client's default dashboard (Decision E). */
  onSaveDefaultLayout?: (layout: DashboardLayout | null) => Promise<unknown>;
}) {
  const activeMonitors = wiki.monitors.monitors.filter((m) => m.enabled);
  const monitorSeverity: Record<string, number> = { UP: 0, UNKNOWN: 1, DEGRADED: 2, DOWN: 3 };
  const worstMonitor = activeMonitors.reduce<string | null>(
    (worst, m) => (worst == null || monitorSeverity[m.status] > monitorSeverity[worst] ? m.status : worst),
    null,
  );

  const sections = availableSections
    .filter(
      (s): s is Exclude<WikiSection, "dashboard" | "settings"> =>
        s !== "dashboard" && s !== "settings",
    )
    // The status card only appears once at least one system is tracked — no
    // page/content means the button stays hidden.
    .filter((s) => s !== "monitors" || activeMonitors.length > 0)
    .filter((s) => s !== "documents" || wiki.documents.documents.length > 0)
    // No Invoices card (§390): the dashboard's arrangement is saved for everyone who opens the
    // wiki, and invoices are for some of them. Nor is there a figure to show without a Drive read.
    .filter((s) => s !== "invoices");

  /**
   * The Slack panel, when this audience gets one. Declared here rather than
   * inline so the tile numerals below can continue the sequence past it —
   * the `NN //` index is one run per screen, and two cards numbered `i.` is
   * what the grammar exists to prevent.
   */
  /**
   * The daily-updates panel. One card for both audiences — these are the same
   * AM/PM standups the devs already push to the client's channel, so there is
   * nothing here one audience may see and the other may not.
   *
   * Declared above the return so the tile numerals can continue past it: the
   * `NN //` index is one run per screen.
   */
  // The week strip reads the SAME summariseRoundup call the RoundUp tile makes,
  // with the same guard: no plan means no strip, never a row of zeroes.
  const hasPlan = wiki.timeline.blocks.length > 0 || wiki.timeline.unassigned.length > 0;
  const weekRoundup = hasPlan
    ? summariseRoundup(wiki.timeline.blocks, new Date(), { unassigned: wiki.timeline.unassigned })
    : null;
  const standupsCard = (numeral: string) => (
    <WikiStandupsCard standups={wiki.standups} roundup={weekRoundup} numeral={numeral} />
  );

  const pct = overallProgress(wiki);
  const phase = activePhase(wiki);
  const milestone = nextMilestone(wiki);
  const swatches = wiki.designSystem
    ? [
        ...(wiki.designSystem.tokens.colours?.primary ?? []),
        ...(wiki.designSystem.tokens.colours?.secondary ?? []),
        ...(wiki.designSystem.tokens.colours?.neutrals ?? []),
      ]
        .map((c) => c?.hex)
        .filter((h): h is string => Boolean(h))
        .slice(0, 8)
    : [];

  function docPage(section: DocSection) {
    const type = SECTION_PAGE_TYPE[section];
    return wiki.pages.find((p) => p.type === type) ?? null;
  }

  // Each section renders something real from its page — so the dashboard is a
  // live top-level summary, and any new section automatically contributes here.
  function widgetBody(section: Exclude<WikiSection, "dashboard" | "settings">): ReactNode {
    switch (section) {
      case "timeline": {
        return (
          <div className="space-y-3 @min-[620px]:grid @min-[620px]:grid-cols-2 @min-[620px]:items-end @min-[620px]:gap-x-10 @min-[620px]:space-y-0">
            {pct !== null && (
              <div>
                <div className="mb-1 flex items-baseline justify-between">
                  <span className="text-[38px] leading-none text-[var(--text-1)]" style={{ fontFamily: SERIF, fontWeight: 600, letterSpacing: "-0.01em" }}>
                    <CountUpText value={`${pct}%`} />
                  </span>
                  <span className="text-[11px] text-[var(--text-4)]">
                    {wiki.timeline.blocks.length} phase
                    {wiki.timeline.blocks.length === 1 ? "" : "s"}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-2,#eee)]">
                  <div
                    className="h-full rounded-full bg-[var(--brand-600)]"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            )}
            <div className="space-y-3 @min-[620px]:space-y-1.5">
            {phase && (
              <p className="text-[13px] text-[var(--text-2)]">
                <span className="text-[var(--text-4)]">Now:</span> {phase.name}
              </p>
            )}
            {milestone && (
              <p className="text-[13px] text-[var(--text-2)]">
                {/* ⚠️ `nextMilestone` falls back to the LAST milestone once every one
                    has passed. Labelling that "Next" tells a client a date that has
                    gone is still ahead of them. */}
                <span className="text-[var(--text-4)]">
                  {milestonePassed(milestone.date) ? "Last:" : "Next:"}
                </span>{" "}
                {milestone.name} · {formatDate(milestone.date)}
              </p>
            )}
            </div>
            {pct === null && !phase && (
              <p className="text-[13px] text-[var(--text-4)]">Project roadmap & phases.</p>
            )}
          </div>
        );
      }
      case "design-system": {
        const ds = wiki.designSystem?.tokens;
        return (
          <div className="space-y-3">
            {swatches.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {swatches.map((hex, i) => (
                  <span
                    key={`${hex}-${i}`}
                    className="h-6 w-6 rounded-[6px] border border-[rgba(0,0,0,0.08)]"
                    style={{ backgroundColor: hex }}
                    title={hex}
                  />
                ))}
              </div>
            )}
            {/* Clamped: the brand voice is free text, and on an equal-height grid one
                long paragraph would stretch every card on the dashboard. */}
            <p className="line-clamp-3 text-[13px] text-[var(--text-3)]" title={ds?.brandVoice ?? undefined}>
              {ds?.brandVoice
                ? ds.brandVoice
                : ds?.typography?.displayFont
                  ? `${ds.typography.displayFont} · ${ds.typography.bodyFont}`
                  : "Brand colours, type & components"}
            </p>
          </div>
        );
      }
      case "changelog": {
        const latest = wiki.changelog[0];
        return (
          <div className="space-y-2">
            {latest ? (
              <>
                <div className="flex items-center gap-2">
                  <span
                    className="rounded-[6px] bg-[var(--brand-50)] px-2 py-0.5 text-[12px] font-semibold text-[var(--brand-700)]"
                    style={{ fontFamily: MONO }}
                  >
                    v{latest.version}
                  </span>
                  <span className="text-[12px] text-[var(--text-4)]">
                    {latest.releasedAt ? formatDate(latest.releasedAt) : "Latest"}
                  </span>
                </div>
                <p className="line-clamp-2 text-[13px] text-[var(--text-2)]">{latest.title}</p>
                <p className="text-[11px] text-[var(--text-4)]">
                  {wiki.changelog.length} release{wiki.changelog.length === 1 ? "" : "s"}
                </p>
              </>
            ) : (
              <p className="text-[13px] text-[var(--text-4)]">Release notes.</p>
            )}
          </div>
        );
      }
      case "monitors": {
        const M: Record<string, { label: string; color: string; tone: string }> = {
          UP: { label: "All systems operational", color: "#059669", tone: "text-emerald-700" },
          DEGRADED: { label: "Some systems degraded", color: "#b45309", tone: "text-amber-700" },
          DOWN: { label: "Service disruption", color: "#e11d48", tone: "text-red-700" },
          UNKNOWN: { label: "Monitoring pending", color: "#6b7280", tone: "text-[var(--text-3)]" },
        };
        const meta = M[worstMonitor ?? "UNKNOWN"];
        const up = activeMonitors.filter((m) => m.status === "UP").length;
        return (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: meta.color }} />
              {/* Text uses the palette classes that flip in dark mode; the dot keeps the hue. */}
              <span className={`text-[14px] font-semibold ${meta.tone}`}>
                {meta.label}
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-4)]">
              {up}/{activeMonitors.length} up · {activeMonitors.length} monitor
              {activeMonitors.length === 1 ? "" : "s"}
            </p>
          </div>
        );
      }
      case "documents": {
        const docs = wiki.documents.documents;
        return (
          <div className="space-y-1.5">
            <Metric value={String(docs.length)} label={docs.length === 1 ? "Resource" : "Resources"} />
            {docs[0] && (
              <p className="truncate text-[12px] text-[var(--text-4)]" title={docs[0].title}>
                Latest: {docs[0].title}
              </p>
            )}
          </div>
        );
      }
      case "intake": {
        const items = wiki.intakeItems;
        const open = items.filter((r) => r.status === "NEW" || r.status === "TRIAGED").length;
        return items.length > 0 ? (
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            <Metric value={String(open)} label="Open" />
            <Metric value={String(items.length)} label="Total" />
          </div>
        ) : (
          <p className="text-[13px] text-[var(--text-4)]">No requests submitted yet.</p>
        );
      }
      case "updates": {
        // Leads with the latest update the client was sent: what this page is opened to read.
        const latest = wiki.updates?.latest;
        if (!latest) return <p className="text-[13px] text-[var(--text-4)]">No update published yet.</p>;
        return (
          <div className="space-y-1.5">
            <p className="line-clamp-2 text-[14px] font-medium text-[var(--text-1)]">{latest.subject}</p>
            <p className="text-[12px] text-[var(--text-4)]">
              {wiki.updates?.published === 1 ? "1 update" : `${wiki.updates?.published ?? 0} updates`} · latest{" "}
              {new Date(latest.publishedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
            </p>
          </div>
        );
      }
      case "roundup": {
        // A real case, not the markdown-doc default (§40.1). The card leads with what
        // moved this week — the one thing a weekly summary is opened to find out.
        const r = summariseRoundup(wiki.timeline.blocks, new Date(), {
          unassigned: wiki.timeline.unassigned,
        });
        if (wiki.timeline.blocks.length === 0 && wiki.timeline.unassigned.length === 0) {
          return <p className="text-[13px] text-[var(--text-4)]">No plan to summarise yet.</p>;
        }
        return (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
              <Metric value={String(r.delivered.length)} label={`Done / ${r.window.days}d`} />
              <Metric value={String(r.totals.inFlight)} label="In flight" />
            </div>
            {/* ⚠️ Never "0 delivered" when the truth is "we cannot tell which week". */}
            {r.deliveredUndated > 0 && r.delivered.length === 0 && (
              <p className="text-[12px] text-[var(--text-4)]">completion dates not recorded</p>
            )}
          </div>
        );
      }
      case "costs": {
        // A real case, not the markdown-doc default (§40.1). The card leads with the
        // number the page exists for — cost per user — not a line count.
        const cost = wiki.costs;
        if (cost.items.length === 0) {
          return <p className="text-[13px] text-[var(--text-4)]">No costs recorded yet.</p>;
        }
        const projection = projectAt(cost.items, cost.headlineUsers);
        // ⚠️ The SAME formatter the section uses — null at zero users, 4dp for a
        // fraction of a penny. Re-implementing it here printed "GBP 0.44" on the card
        // beside a page reading "£0.44".
        const per = formatCostMoney(projection.perUserMonthly, cost.currency, true);
        return (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
              <Metric value={per} label="Per user / mo" />
              <Metric value={String(cost.items.length)} label="Lines" />
            </div>
            <p className="text-[12px] text-[var(--text-4)]">
              at {cost.headlineUsers.toLocaleString("en-GB")} users
            </p>
          </div>
        );
      }
      case "estimates": {
        // A real case, not the markdown-doc default (§40.1). It leads with the answer the
        // page exists for — how long, with the team we would recommend — from the SAME
        // engine the section uses, so the card and the page cannot disagree.
        const estimate = wiki.estimates.estimates.find(isPlannable);
        if (!estimate) {
          return <p className="text-[13px] text-[var(--text-4)]">No estimates yet.</p>;
        }
        const now = new Date();
        const readout = buildEstimateReadout(
          estimate,
          new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())),
        );
        const plan = readout.recommended;
        if (!plan) {
          return <p className="text-[13px] text-[var(--text-4)]">No estimates yet.</p>;
        }
        const { figure, unit } = planDurationParts(plan);
        return (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
              <Metric value={figure} label={unit || "Duration"} />
              <Metric value={String(plan.devs)} label={plan.devs === 1 ? "Developer" : "Developers"} />
            </div>
            <p className="truncate text-[12px] text-[var(--text-4)]" title={estimate.title}>
              {estimate.title} · done by {formatShortDate(plan.end)}
            </p>
          </div>
        );
      }
      case "board": {
        // A real case, not the markdown-doc default (§52.1). It leads with what is waiting on
        // the client: cards in review they haven't signed off, then what they've approved.
        // From the summary: the wiki doesn't carry the Board's cards (it loads them on its own).
        const { cards: cardCount, waiting, approved, changes } = boardSummaryOf(wiki.board);
        if (cardCount === 0) {
          return <p className="text-[13px] text-[var(--text-4)]">No cards yet.</p>;
        }
        return (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
              <Metric value={String(waiting)} label="Waiting for your review" />
              <Metric value={String(approved)} label="Approved" />
            </div>
            {(() => {
              const line = `${cardCount} card${cardCount === 1 ? "" : "s"}${
                changes ? ` · ${changes} with changes asked for` : ""
              }`;
              return (
                <p className="truncate text-[12px] text-[var(--text-4)]" title={line}>
                  {line}
                </p>
              );
            })()}
          </div>
        );
      }
      case "pages": {
        // A real case, not the markdown-doc default (§180): how many pages, and the first few
        // by name, so the card says what's written down here.
        const pages = wiki.freePages.pages;
        if (pages.length === 0) {
          return <p className="text-[13px] text-[var(--text-4)]">No pages yet.</p>;
        }
        const names = pages.map((p) => p.title);
        return (
          <div className="space-y-1.5">
            <Metric value={String(pages.length)} label={pages.length === 1 ? "Page" : "Pages"} />
            <p className="truncate text-[12px] text-[var(--text-4)]" title={names.join(" · ")}>
              {names.slice(0, 3).join(" · ")}
              {names.length > 3 ? ` +${names.length - 3}` : ""}
            </p>
          </div>
        );
      }
      case "comparisons": {
        // A real case, not the markdown-doc default (§52.1). It names what is being
        // compared — the first table and its columns — rather than counting rows.
        const tables = wiki.comparisons.comparisons.filter(isPublishableComparison);
        const first = tables[0];
        if (!first) {
          return <p className="text-[13px] text-[var(--text-4)]">No comparisons yet.</p>;
        }
        const titles = first.columns.map((c) => c.title);
        const shown = titles.slice(0, 4).join(" · ");
        const more = titles.length > 4 ? ` +${titles.length - 4}` : "";
        return (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
              <Metric value={String(tables.length)} label={tables.length === 1 ? "Table" : "Tables"} />
              <Metric value={String(first.columns.length)} label={first.columns.length === 1 ? "Column" : "Columns"} />
            </div>
            <p className="truncate text-[13px] text-[var(--text-2)]" title={first.title}>
              {first.title}
            </p>
            <p className="truncate text-[12px] text-[var(--text-4)]" title={titles.join(" · ")}>
              {shown}
              {more}
            </p>
          </div>
        );
      }
      case "insights": {
        // A real case, not the markdown-doc default. A section with no case here falls
        // through and the dashboard card reads "Documentation." — which is exactly the
        // defect the Requests card shipped with (§40.1).
        const boards = wiki.insights.boards;
        const kinds = new Set(boards.map((b) => b.kind));
        return boards.length > 0 ? (
          <div className="space-y-1.5">
            <Metric value={String(boards.length)} label={boards.length === 1 ? "Board" : "Boards"} />
            <p
              className="truncate text-[12px] text-[var(--text-4)]"
              title={[...kinds].join(" · ")}
            >
              {[...kinds].join(" · ")}
            </p>
          </div>
        ) : (
          <p className="text-[13px] text-[var(--text-4)]">No charts yet.</p>
        );
      }
      case "launchpad": {
        // ⚠️ A section with NO case here falls through to the markdown-doc default and
        // the card reads "Documentation." — which is what Launchpad shipped with, and
        // the same defect the Requests card shipped with (§40.1). Launchpad is the one
        // section that asks the CLIENT for things, so its card must say what is still
        // outstanding rather than describe itself.
        const lp = wiki.launchpad;
        if (!lp || !lp.assigned) {
          return <p className="text-[13px] text-[var(--text-4)]">Nothing requested yet.</p>;
        }
        const c = lp.completeness;
        return (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
              {/* `needed` leads, not `percent`. The client's question is "what do you
                  still want from me", and 0 outstanding is the finish line — a
                  percentage makes them do the subtraction. */}
              <Metric value={String(c.needed)} label={c.needed === 1 ? "To send" : "To send"} />
              <Metric value={`${c.provided}/${c.total}`} label="Provided" />
            </div>
            {c.outstanding.length > 0 && (
              <p
                className="truncate text-[12px] text-[var(--text-4)]"
                title={c.outstanding.join(", ")}
              >
                {c.outstanding.join(" · ")}
              </p>
            )}
          </div>
        );
      }
      case "delivery": {
        const d = summariseDelivery({
          blocks: wiki.timeline.blocks,
          milestones: wiki.timeline.milestones,
          blockers: wiki.blockers,
          // Loose work counts, as on the Delivery page itself — without it this tile and
          // the page it links to disagreed.
          unassigned: wiki.timeline.unassigned,
        });
        return d.noTimeline ? (
          <p className="text-[13px] text-[var(--text-4)]">No delivery plan yet.</p>
        ) : (
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            {/* `percent` is null when a plan is drawn but no block has tasks yet — the
                normal state between a Gantt being laid out and work being broken down.
                Render an em-dash, never `null%`; this card is the landing page of a
                whole-wiki client share. The Delivery section itself already does this. */}
            <Metric value={d.percent === null ? "—" : `${d.percent}%`} label="Complete" />
            <Metric value={String(d.waitingOnClient)} label="Waiting on you" />
          </div>
        );
      }
      case "support": {
        const c = wiki.support.current;
        return c ? (
          // `flex-wrap` + a narrower gap: the card is overflow:hidden, so a second
          // tile that does not fit is UNREACHABLE rather than merely off-screen
          // (CLAUDE.md §45.2). Wrapping costs one line; clipping loses the figure.
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            <Metric value={String(c.totalTickets)} label="Tickets" />
            <Metric value={`${Math.round(c.resolutionRate)}%`} label="Resolved" />
          </div>
        ) : (
          <p className="text-[13px] text-[var(--text-4)]">Support reporting isn&rsquo;t connected.</p>
        );
      }
      case "metrics": {
        // The client's copy already has hidden metrics removed; the internal copy flags
        // them, so filter here too — the card must read the same to both audiences.
        const lead = wiki.metrics.metrics.filter((m) => m.featured && !m.hidden);
        const when = metricsHeadline(wiki.metrics);
        if (!wiki.metrics.source || lead.length === 0) {
          return (
            <p className="text-[13px] text-[var(--text-4)]">
              {wiki.metrics.source ? "No figures fetched yet." : "Not connected yet."}
            </p>
          );
        }
        return (
          <div className="space-y-2">
            {/* One row per metric, label left and figure right: three figures side by side
                in a ~330px card wrap and cut their labels off ("ACTIVE SUBSCRIPTIO…"). */}
            <ul className="space-y-2.5">
              {lead.map((m) => (
                <li key={m.key} className="flex items-baseline justify-between gap-3">
                  <span
                    className="min-w-0 truncate text-[10px] uppercase tracking-[0.1em] text-[var(--text-4)]"
                    style={{ fontFamily: MONO }}
                    title={m.label}
                  >
                    {m.label}
                  </span>
                  <span className="flex shrink-0 items-baseline gap-2">
                    <span
                      className="text-[24px] leading-none text-[var(--text-1)] tabular-nums"
                      style={{ fontFamily: SERIF, fontWeight: 600, letterSpacing: "-0.01em" }}
                    >
                      {formatMetric(m.value, m.unit, m.money)}
                    </span>
                    <TrendBadge delta={metricTrend(m.value, m.previous)} goodWhen="neutral" compact />
                  </span>
                </li>
              ))}
            </ul>
            {when ? (
              <p className="text-[11px] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
                {when}
              </p>
            ) : null}
          </div>
        );
      }
      case "team": {
        const people = wiki.productTeam.length + wiki.team.length;
        return people === 0 ? (
          <p className="text-[13px] text-[var(--text-4)]">Nobody on the team yet.</p>
        ) : (
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            <Metric value={String(wiki.productTeam.length)} label={wiki.productTeam.length === 1 ? "Lead" : "Leads"} />
            <Metric value={String(wiki.team.length)} label={wiki.team.length === 1 ? "Developer" : "Developers"} />
            {/* A wide card has room for who they are, not only how many (§393). */}
            <div className="ml-2 hidden min-w-0 items-end gap-8 border-l border-[var(--border-1)] pl-8 @min-[620px]:flex">
              <CardFaces label="Leads" members={wiki.productTeam} />
              <CardFaces label="Developers" members={wiki.team} />
            </div>
          </div>
        );
      }
      case "meetings": {
        const latest = wiki.meetings.meetings[0];
        if (!latest) return <p className="text-[13px] text-[var(--text-4)]">No meetings shared yet.</p>;
        const open = openActionCount(wiki.meetings.meetings);
        return (
          <div className="space-y-2">
            <div className="min-w-0">
              <p className="truncate text-[14px] font-medium text-[var(--text-1)]" title={latest.title}>
                {latest.title}
              </p>
              <p className="text-[11px] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
                {meetingDate(latest.startedAt)}
              </p>
            </div>
            <Metric value={String(open)} label={open === 1 ? "Open action" : "Open actions"} />
          </div>
        );
      }
      case "platforms": {
        const list = wiki.clientPlatforms.platforms;
        if (list.length === 0) {
          return <p className="text-[13px] text-[var(--text-4)]">No platforms recorded yet.</p>;
        }
        const due = upcomingRenewals(list, new Date(), 2);
        // The platforms themselves, not just a count — a renewal due soon leads, then as
        // many platforms as fit. Bounded (the card is one row tall), with the rest counted.
        const shown = list.slice(0, due.length > 0 ? 3 : 4);
        const more = list.length - shown.length;
        return (
          <div className="space-y-3">
            {due.length > 0 ? (
              <ul className="space-y-1.5 border-b border-[var(--border-1)] pb-2.5">
                {due.map((r) => (
                  <RenewalLine key={r.platformId} r={r} />
                ))}
              </ul>
            ) : null}
            <ul className="space-y-1.5">
              {shown.map((p) => (
                <li key={p.id} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate text-[13px] text-[var(--text-1)]" title={p.name}>
                    {p.name}
                  </span>
                  {p.platformType ? (
                    <span
                      className="shrink-0 text-[10px] uppercase tracking-[0.08em] text-[var(--text-4)]"
                      style={{ fontFamily: MONO }}
                    >
                      {p.platformType}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
              {more > 0 ? `+${more} MORE · ` : ""}
              {list.length} {list.length === 1 ? "PLATFORM" : "PLATFORMS"}
            </p>
          </div>
        );
      }
      case "course-requests": {
        const counts = wiki.courseRequestCounts;
        return (
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            <Metric value={String(counts.NEW)} label="New" />
            <Metric value={String(counts.total)} label="Total" />
          </div>
        );
      }
      case "golf-data": {
        const added = wiki.courseRequestCounts.ADDED;
        return (
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            <Metric value={String(added)} label="Live courses" />
            <Metric value="3" label="Providers" />
          </div>
        );
      }
      case "code-handover": {
        // A real case (§52.1): without it the card fell through to the doc default and read
        // "Documentation.". The newest version across every module leads.
        const modules = wiki.codeHandover.modules;
        if (modules.length === 0) {
          return <p className="text-[13px] text-[var(--text-4)]">No code handed over yet.</p>;
        }
        const versions = modules.flatMap((m) =>
          m.versions.map((v) => ({ module: m.name, label: v.label, createdAt: v.createdAt, files: v.files.length, isCurrent: v.isCurrent })),
        );
        const newest = [...versions].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
        const currentFiles = modules.reduce(
          (n, m) => n + (m.versions.find((v) => v.isCurrent) ?? m.versions[0])?.files.length || 0,
          0,
        );
        const latestLine = newest ? `${newest.module} ${newest.label} · ${formatDate(newest.createdAt)}` : "";
        return (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
              <Metric value={String(modules.length)} label={modules.length === 1 ? "Module" : "Modules"} />
              <Metric value={String(currentFiles)} label="Files" />
            </div>
            {newest && (
              <p className="truncate text-[12px] text-[var(--text-4)]" title={`Latest: ${latestLine}`}>
                Latest: {latestLine}
              </p>
            )}
          </div>
        );
      }
      case "api-docs": {
        const page = docPage("api-docs");
        const n = endpointCount(page?.content);
        return (
          <div className="space-y-1.5">
            {n !== null ? (
              <Metric value={String(n)} label="Endpoints" />
            ) : (
              <p className="text-[13px] text-[var(--text-3)]">REST API reference.</p>
            )}
            {page?.updatedAt && (
              <p className="text-[11px] text-[var(--text-4)]">
                Updated {relativeDate(page.updatedAt)}
              </p>
            )}
          </div>
        );
      }
      default: {
        // Markdown doc sections (ia / dev-guide / architecture / runbook / data-model)
        const page = docPage(section as DocSection);
        const snippet = excerpt(page?.content);
        return (
          <div className="space-y-1.5">
            <p className="line-clamp-2 text-[13px] text-[var(--text-3)]">
              {snippet ?? "Documentation."}
            </p>
            {page?.updatedAt && (
              <p className="text-[11px] text-[var(--text-4)]">
                Updated {relativeDate(page.updatedAt)}
              </p>
            )}
          </div>
        );
      }
    }
  }

  const teamCount = wiki.productTeam.length + wiki.team.length;
  const lastActivity = latestWikiActivity(wiki);
  const facts = footerFacts({
    lastActivity,
    lastActivityLabel: lastActivity ? relativeDate(lastActivity) : null,
    resources: wiki.documents.documents.length,
    activeMonitors: activeMonitors.length,
    worstMonitor,
  });

  return (
    <div className="mx-auto w-full max-w-5xl">
      {/* Masthead — a fixed-navy editorial band (the client's front door), always
          dark regardless of the app theme, so every colour here is hardcoded
          rather than pulled from the light/dark `--text-*`/`--surface-*` tokens. */}
      <section className="rounded-[14px] bg-[#0F172A] p-6 md:p-9">
        <div className="flex flex-col gap-5">
          {/* ⚠️ `lg:`, NOT `sm:`. The team stack beside this is `shrink-0`, so once the
              row goes horizontal the title column absorbs every pixel of squeeze. At
              768px — where the 256px sidebar mounts — that left the `<h1>` a 139px
              column for 52px serif, and `break-words` shattered the client's own name
              mid-word: "Nort / hwin / d / Studi / o." On their front door.
              Below `lg` the team stack sits under the title at full width instead. */}
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between lg:gap-6">
            <div className="flex min-w-0 items-start gap-4">
              {wiki.designSystem?.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={wiki.designSystem.logoUrl}
                  alt={`${wiki.clientName} logo`}
                  className="mt-1 h-12 w-12 shrink-0 overflow-hidden rounded-[10px] border border-white/10 bg-white object-cover"
                />
              ) : (
                <span className="mt-1 inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-[10px] border border-white/10 bg-white/[0.06] text-white/70">
                  <Squares2X2Icon className="h-6 w-6" />
                </span>
              )}
              <div className="min-w-0">
                <p
                  className="text-[10px] font-semibold uppercase tracking-[0.16em] text-white/50"
                  style={{ fontFamily: MONO }}
                >
                  Knowledge Wiki
                </p>
                <h1
                  className="mt-1.5 break-words pb-1 text-[40px] leading-[1.12] text-white md:text-[52px]"
                  style={{ fontFamily: SERIF, fontWeight: 600, letterSpacing: "-0.02em" }}
                >
                  {wiki.clientName}
                  <span className="text-[var(--brand-400)]">.</span>
                </h1>
                <p className="mt-2 max-w-md text-[13.5px] leading-relaxed text-white/60">
                  Everything about your project — timeline, docs, code and the
                  team behind it — in one place.
                </p>
              </div>
            </div>

            {/* Teams — stacked avatars with a name + italic-bio tooltip on
                hover. Product (account leads) above Delivery (the devs). */}
            {(wiki.productTeam.length > 0 || wiki.team.length > 0) && (
              <div className="flex shrink-0 flex-col items-start gap-2 lg:items-end">
                <span
                  className="text-[9px] font-semibold uppercase tracking-[0.14em] text-white/60"
                  style={{ fontFamily: MONO }}
                >
                  Team · {teamCount}
                </span>
                {wiki.productTeam.length > 0 && (
                  <TeamStack label="Product" members={wiki.productTeam} />
                )}
                {wiki.team.length > 0 && (
                  <TeamStack label="Delivery" members={wiki.team} />
                )}
              </div>
            )}
          </div>

          {/* Portal client info — website + primary contact */}
          {(wiki.website || wiki.contact) && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px]">
              {wiki.website && (
                <a
                  href={normalizeUrl(wiki.website)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-white/70 transition hover:text-white"
                >
                  <GlobeAltIcon className="h-4 w-4 text-white/40" />
                  {displayHost(wiki.website)}
                </a>
              )}
              {wiki.contact?.name && (
                <span className="inline-flex items-center gap-1.5 text-white/70">
                  <UserIcon className="h-4 w-4 text-white/40" />
                  {wiki.contact.name}
                </span>
              )}
              {wiki.contact?.email && (
                <a
                  href={`mailto:${wiki.contact.email}`}
                  className="inline-flex items-center gap-1.5 text-white/70 transition hover:text-white"
                >
                  <EnvelopeIcon className="h-4 w-4 text-white/40" />
                  {wiki.contact.email}
                </a>
              )}
              {wiki.contact?.phone && (
                <a
                  href={`tel:${wiki.contact.phone}`}
                  className="inline-flex items-center gap-1.5 text-white/70 transition hover:text-white"
                >
                  <PhoneIcon className="h-4 w-4 text-white/40" />
                  {wiki.contact.phone}
                </a>
              )}
            </div>
          )}

          {/* Quick links — the featured platform's production + staging URLs. */}
          {wiki.headerLinks &&
            (wiki.headerLinks.productionUrl || wiki.headerLinks.stagingUrl) && (
              <div className="flex flex-wrap items-center gap-2">
                {wiki.headerLinks.productionUrl && (
                  <a
                    href={normalizeUrl(wiki.headerLinks.productionUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-[8px] bg-[var(--brand-600)] px-3.5 py-2 text-[13px] font-medium text-white transition hover:bg-[var(--brand-700)]"
                  >
                    <ArrowTopRightOnSquareIcon className="h-4 w-4" />
                    Production
                  </a>
                )}
                {wiki.headerLinks.stagingUrl && (
                  <a
                    href={normalizeUrl(wiki.headerLinks.stagingUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-[8px] border border-white/15 bg-white/[0.06] px-3.5 py-2 text-[13px] font-medium text-white transition hover:bg-white/10"
                  >
                    <ArrowTopRightOnSquareIcon className="h-4 w-4 text-white/60" />
                    Staging
                  </a>
                )}
              </div>
            )}
        </div>
      </section>

      {/* Every card — Daily updates included — goes through the arrangeable grid. Each
          viewer can reorder, resize (1-3 columns, always one row tall) and hide cards for
          themselves; see wiki-dashboard-grid.tsx. The NN numbers follow THEIR order, so the
          01, 02, 03 run never reads out of sequence after a drag. */}
      <WikiDashboardGrid
        wikiId={wiki.id}
        roman={cardNumber}
        clientDefault={wiki.dashboardLayout ?? null}
        onSaveDefault={onSaveDefaultLayout}
        cards={[
          { id: STANDUPS_CARD, label: "Daily updates", render: standupsCard },
          ...sections.map((section) => ({
            id: section as string,
            label: SECTION_META[section].label,
            render: (numeral: string) => (
              <Widget section={section} onSelect={onSelect} numeral={numeral}>
                {widgetBody(section)}
              </Widget>
            ),
          })),
        ]}
      />

      {sections.length === 0 && (
        <p className="mt-8 text-center text-sm text-[var(--text-4)]">
          No published sections yet.
        </p>
      )}

      <WikiFooter clientName={wiki.clientName} facts={facts} />
    </div>
  );
}

const FACT_TONE: Record<NonNullable<FooterFact["tone"]>, string> = {
  up: "#4ADE80",
  degraded: "#FBBF24",
  down: "#F87171",
};

/**
 * The dashboard's cap — a slim navy band that bookends the masthead, so the page
 * closes rather than just stopping after the last card.
 *
 * Fixed navy like the masthead, so its colours are hardcoded rather than the
 * light/dark tokens (this band never flips). Rendered for every client, a brand
 * new one included: the readout simply has fewer facts, never zeroes.
 */
function WikiFooter({ clientName, facts }: { clientName: string; facts: FooterFact[] }) {
  // Who built it: the wiki's own workspace (§271). Gitwork's footer reads exactly as before.
  const identity = useWorkspaceIdentity();
  const { legal } = identity;
  const disclosure = disclosureLineFor(identity);
  return (
    <footer className="mt-4 rounded-[14px] bg-[#0F172A] px-6 py-5 md:px-8">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <p
            className="text-[10px] font-semibold uppercase tracking-[0.16em] text-white/65"
            style={{ fontFamily: MONO }}
          >
            Knowledge Wiki
          </p>
          <p
            className="mt-1 truncate text-[20px] leading-tight text-white"
            style={{ fontFamily: SERIF, fontWeight: 600 }}
            title={clientName}
          >
            {clientName}
          </p>
        </div>
        {facts.length > 0 && (
          <dl className="flex flex-wrap gap-x-6 gap-y-2">
            {facts.map((f) => (
              <div key={f.label} className="flex items-baseline gap-2">
                <dt
                  className="text-[10px] uppercase tracking-[0.12em] text-white/65"
                  style={{ fontFamily: MONO }}
                >
                  {f.label}
                </dt>
                <dd
                  className="text-[12px] text-white"
                  style={{ fontFamily: MONO, color: f.tone ? FACT_TONE[f.tone] : undefined }}
                >
                  {f.value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      <div className="mt-4 flex flex-col gap-2 border-t border-white/10 pt-4 text-[12px] text-white/60 sm:flex-row sm:items-center sm:justify-between">
        <p>
          Built and maintained by{" "}
          {legal.url ? (
            <a
              href={legal.url}
              target="_blank"
              rel="noreferrer"
              className="text-white transition hover:text-white/80"
            >
              {legal.name}
            </a>
          ) : (
            <span className="text-white">{legal.name}</span>
          )}
        </p>
        {legal.email ? (
          <p>
            Questions?{" "}
            <a
              href={`mailto:${legal.email}`}
              className="text-white transition hover:text-white/80"
            >
              {legal.email}
            </a>
          </p>
        ) : null}
      </div>
      {disclosure ? (
        <p
          className="mt-3 text-[10px] leading-relaxed tracking-[0.04em] text-white/60"
          style={{ fontFamily: MONO }}
        >
          {disclosure}
        </p>
      ) : null}
    </footer>
  );
}

/**
 * Avatar + hover tooltip. The tooltip is rendered in a portal to document.body
 * (position: fixed) so it always sits above the masthead and any other card,
 * and is clamped to the viewport so long names never run off-screen.
 */
function AvatarWithTooltip({ member }: { member: WikiDTO["team"][number] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<{ cx: number; top: number } | null>(null);

  const show = () => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setAnchor({ cx: r.left + r.width / 2, top: r.top });
  };
  const hide = () => setAnchor(null);

  return (
    <div
      ref={ref}
      className="relative"
      tabIndex={0}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
    >
      <TeamAvatar name={member.name} initials={member.initials} avatarUrl={member.avatarUrl} />
      {anchor && <MemberTooltip anchor={anchor} name={member.name} bio={member.bio} />}
    </div>
  );
}

function MemberTooltip({
  anchor,
  name,
  bio,
}: {
  anchor: { cx: number; top: number };
  name: string;
  bio: string | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(anchor.cx);

  // Keep the centred tooltip fully on-screen (clamp its half-width to the viewport).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const half = el.offsetWidth / 2;
    const margin = 8;
    setLeft(Math.max(margin + half, Math.min(anchor.cx, window.innerWidth - margin - half)));
  }, [anchor.cx]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={ref}
      style={{ position: "fixed", left, top: anchor.top - 8, transform: "translate(-50%, -100%)" }}
      className="pointer-events-none z-[100] rounded-md bg-[var(--text-1)] px-2.5 py-1.5 text-center shadow-lg"
    >
      <span className="block whitespace-nowrap text-[11px] font-medium text-[var(--surface-0)]">{name}</span>
      {bio && <span className="mt-0.5 block text-[10px] italic text-[var(--surface-0)]/70">{bio}</span>}
    </div>,
    document.body,
  );
}

/** A row of faces on a light card (the wide Team card): photos, else initials, names on hover. */
function CardFaces({ label, members }: { label: string; members: WikiDTO["team"] }) {
  if (!members.length) return null;
  const shown = members.slice(0, 8);
  return (
    <div className="min-w-0">
      <div className="flex -space-x-2" aria-label={`${label}: ${members.map((m) => m.name).join(", ")}`}>
        {shown.map((m, i) => (
          <Avatar key={i} src={m.avatarUrl} name={m.name} size={36} title={m.name} className="ring-2 ring-[var(--surface-0)]" />
        ))}
        {members.length > shown.length ? (
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[var(--surface-2)] text-[11px] font-semibold text-[var(--text-2)] ring-2 ring-[var(--surface-0)]">
            +{members.length - shown.length}
          </span>
        ) : null}
      </div>
      <p className="mt-2 text-[10px] uppercase tracking-[0.1em] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
        {label}
      </p>
    </div>
  );
}

/** Renders inside the fixed-navy masthead — colours are hardcoded, not the
 * light/dark `--text-*`/`--surface-*` tokens, since this band never flips. */
function TeamStack({ label, members }: { label: string; members: WikiDTO["team"] }) {
  return (
    <div className="flex items-center gap-2">
      <span
        className="text-[9px] font-semibold uppercase tracking-[0.12em] text-white/60"
        style={{ fontFamily: MONO }}
      >
        {label}
      </span>
      <div className="flex -space-x-2">
        {members.slice(0, 6).map((m, i) => (
          <AvatarWithTooltip key={i} member={m} />
        ))}
        {members.length > 6 && (
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#272E3F] text-[11px] font-semibold text-white/80 ring-2 ring-[#0F172A]">
            +{members.length - 6}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * Stacked team avatar. Falls back to initials when the avatar URL is missing OR
 * fails to load — some dev avatars are auth-gated (Google/Drive) or stale URLs
 * that 404 for anonymous public viewers, which otherwise renders a broken image.
 */
function TeamAvatar({
  name,
  initials,
  avatarUrl,
}: {
  name: string;
  initials: string;
  avatarUrl: string | null;
}) {
  const [failed, setFailed] = useState(false);
  // ⚠️ On a server-rendered page the image can fail BEFORE React attaches onError — the
  // event has already fired, so the handler never runs and the broken image (with its
  // alt text spilling out) stays. Check once on mount whether it already failed.
  const imgRef = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth === 0) setFailed(true);
  }, [avatarUrl]);
  if (avatarUrl && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        ref={imgRef}
        src={avatarUrl}
        alt={name}
        onError={() => setFailed(true)}
        className="h-8 w-8 rounded-full object-cover ring-2 ring-[#0F172A]"
      />
    );
  }
  return (
    // Opaque (§190): the same blue as the old 22% tint over the navy, but solid, because the
    // stack overlaps and a see-through disc showed the photo beside it through the initials.
    <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#192E57] text-[11px] font-semibold text-[#BFDBFE] ring-2 ring-[#0F172A]">
      {initials}
    </span>
  );
}
