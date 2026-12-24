"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/format";
import type { PulseScanRecord } from "@/types/pulse";
import { PulseReview } from "@/components/pulse/pulse-review";
import { PulsePages } from "@/components/pulse/pulse-pages";
import { PulseHandover } from "@/components/pulse/pulse-handover";
import { CompetitorsTab } from "./scan/competitors-tab";
import { useScanView } from "./scan/use-scan-view";
import { renderScanToolbar } from "./scan/scan-toolbar";
import { renderScanHeader } from "./scan/scan-header";
import { renderOverviewDashboard, renderSummaryAnnotations } from "./scan/summary-tab";
import { renderAiNotice, renderTechnicalPanels } from "./scan/technical-tab";
import { renderChecksTab, renderComplianceScorecard } from "./scan/all-checks-view";
import { renderPlanOpportunitiesAndStack, renderRoadmap } from "./scan/plan-tab";

/**
 * The scan page. The pieces live in ./scan/: `useScanView` (state and derived values), the
 * toolbar, and one renderer per tab. Renderers are plain functions called in place, not
 * components, so the running section numbers (`sectionNo`) count in the same order as before.
 */
export function PulseScanResults({ scan }: { scan: PulseScanRecord }) {
  const v = useScanView(scan);
  const { activeTab, inTechnical, planParts, primary, setActiveTab, tabs } = v;
  // On a phone the row scrolls, and a link to a later tab opened with that tab off the edge.
  const tabRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = tabRow.current;
    const tab = row?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (row && tab) row.scrollTo({ left: tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2 });
  }, [primary]);

  return (
    <div className="space-y-5">
      {renderScanToolbar(v)}

      {renderScanHeader(v)}

      {/* Tabs. The plan's five parts are a row of choices inside Plan. */}
      <div className="border-b border-[var(--border-2)]">
        <div ref={tabRow} className="relative flex gap-0 overflow-x-auto" role="tablist">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={primary === tab.id}
              onClick={() => setActiveTab(tab.to)}
              className={cn(
                "flex items-center gap-1.5 whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium transition",
                primary === tab.id
                  ? "border-[var(--brand-600)] text-[var(--brand-700)]"
                  : "border-transparent text-[var(--text-3)] hover:text-[var(--text-1)]",
              )}
            >
              {tab.label}
              {tab.count !== undefined && tab.count > 0 && (
                <span className={cn(
                  "rounded-[4px] px-1.5 py-0.5 text-xs tabular-nums",
                  tab.badgeColor === "red" ? "bg-[var(--danger-50)] text-[var(--danger-500)]"
                  : tab.badgeColor === "amber" ? "bg-[var(--warning-50)] text-[var(--warning-text)]"
                  : "bg-[var(--surface-2)] text-[var(--text-3)]",
                )}>
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {primary === "plan" && (
        <div className="flex flex-wrap gap-1 rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] p-1" role="tablist" aria-label="Plan">
          {planParts.map((part) => (
            <button
              key={part.id}
              type="button"
              role="tab"
              aria-selected={activeTab === part.id}
              onClick={() => setActiveTab(part.id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.08em] transition",
                activeTab === part.id
                  ? "bg-[var(--surface-0)] text-[var(--brand-700)] shadow-sm"
                  : "text-[var(--text-3)] hover:text-[var(--text-1)]",
              )}
            >
              {part.label}
              {part.count !== undefined && part.count > 0 && <span className="tabular-nums text-[var(--text-4)]">{part.count}</span>}
            </button>
          ))}
        </div>
      )}

      {renderTechnicalPanels(v)}

      {renderOverviewDashboard(v)}

      {v.inSummary && scan.inputGithubRepo && scan.status === "COMPLETED" && <PulseReview scan={scan} canRun={v.canManagePulse && v.canGenerateAi} num={v.sectionNo()} />}

      {renderSummaryAnnotations(v)}

      {renderAiNotice(v)}

      {renderChecksTab(v)}

      {primary === "pages" && <PulsePages pages={scan.pages} evidence={scan.evidence} imageBase={`/api/pulse/scans/${scan.id}/images`} nums={[v.sectionNo(), v.sectionNo()]} />}

      {primary === "handover" && (
        <PulseHandover scan={scan} issues={v.issues} canManage={v.canManagePulse} onOpenFindings={() => setActiveTab("checks")} sendToBoard={v.canManagePulse && v.findingData?.clientId ? (key) => v.sendFinding.mutateAsync(key) : null} />
      )}

      {renderPlanOpportunitiesAndStack(v)}

      {inTechnical && scan.competitorData && scan.healthScore !== null && (
        <CompetitorsTab data={scan.competitorData} mainScore={scan.healthScore} />
      )}

      {renderComplianceScorecard(v)}

      {renderRoadmap(v)}
    </div>
  );
}
