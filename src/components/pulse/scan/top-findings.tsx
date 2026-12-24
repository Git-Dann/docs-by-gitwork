"use client";

import { CopyPromptButton } from "@/components/pulse/copy-prompt-button";
import { batchPrompt } from "@/lib/pulse-fix-prompt";
import { EFFORT_WORDS } from "@/lib/pulse-issues";
import { cn } from "@/lib/format";
import type { ScanView } from "./use-scan-view";

const SHOWN = 5;

/** The Summary's answer to "what do I do first?": the most serious open issues, in the Findings tab's own order. */
export function renderTopFindings(v: ScanView, num: string) {
  const { openIssueList, promptTarget, setActiveTab } = v;
  if (openIssueList.length === 0) return null;
  const serious = openIssueList.filter((i) => i.tier !== "P3");
  const shown = (serious.length > 0 ? serious : openIssueList).slice(0, SHOWN);
  return (
    <div className="widget-card">
      <div className="widget-header">
        <span className="widget-header-label">{`${num} // ${serious.length > 0 ? "START HERE" : "COULD BE BETTER"}`}</span>
        <button type="button" onClick={() => setActiveTab("checks")} className="widget-header-right hover:text-[var(--text-1)] hover:underline">
          {openIssueList.length === 1 ? "See it in Findings" : `All ${openIssueList.length} findings`} →
        </button>
      </div>
      <div className="widget-body space-y-4">
        <ol className="space-y-3.5">
          {shown.map((issue, n) => (
            <li key={issue.id} className="flex gap-3">
              <span className={cn("w-5 shrink-0 font-serif text-lg leading-5 tabular-nums", issue.tier === "P1" ? "text-[var(--danger-500)]" : "text-[var(--text-4)]")}>{n + 1}</span>
              <div className="min-w-0">
                <p className="text-sm font-medium leading-5 text-[var(--text-1)]">{issue.title}</p>
                {issue.why && <p className="mt-0.5 max-w-[46rem] text-[13px] leading-5 text-[var(--text-3)]">{issue.why}</p>}
                <p className="mt-1 text-xs text-[var(--text-3)]">
                  {[issue.effort ? `${EFFORT_WORDS[issue.effort]} to fix` : null, issue.owner].filter(Boolean).join(" · ")}
                </p>
              </div>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[var(--border-2)] pt-3">
          <CopyPromptButton size="sm" label={`Copy prompt to fix ${shown.length === 1 ? "this" : `these ${shown.length}`}`} build={() => batchPrompt(shown, promptTarget)} />
          <span className="text-xs text-[var(--text-3)]">Paste it into Claude Code, Cursor or Lovable.</span>
        </div>
      </div>
    </div>
  );
}
