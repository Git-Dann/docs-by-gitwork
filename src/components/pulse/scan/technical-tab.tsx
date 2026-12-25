"use client";

import { describeAiError } from "@/lib/ai-error-words";
import { Button } from "@/components/ui/button";
import { AgentPanel } from "./agent-panel";
import type { ScanView } from "./use-scan-view";

export function renderTechnicalPanels(v: ScanView) {
  const { canActAsAgency, canGenerateAi, canManagePulse, creatingMonitor, handleMonitor, inTechnical, monitorWebhookUrl, scan, setActiveTab } = v;
  return (
    <>
      {/* Agent panel */}
      {inTechnical && scan.status === "COMPLETED" && (
        <AgentPanel
          scan={scan}
          onMonitor={canActAsAgency && canManagePulse && canGenerateAi ? handleMonitor : null}
          creatingMonitor={creatingMonitor}
          monitorWebhookUrl={monitorWebhookUrl}
          onDiscoverySuccess={() => setActiveTab("discovery")}
        />
      )}

    </>
  );
}

/** Said once, under the findings it does not affect: the AI write-up failed or came back thin. */
export function renderAiNotice(v: ScanView) {
  const { primary, handleReanalyse, reanalyseContext, reanalyseError, reanalysing, scan, setReanalyseContext, setReanalyseError, setShowReanalyseInput, showReanalyseBanner, showReanalyseInput } = v;
  return (
    <>
      {showReanalyseBanner && (primary === "summary" || primary === "plan") && (
        <div className="rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-1)] px-4 py-3 text-sm text-[var(--text-2)]">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex-1 min-w-0">
              {scan.aiError ? (
                <>
                  <p className="font-medium text-[var(--text-1)]">{scan.llmAnalysis ? "The AI write-up could not be regenerated, so the earlier one is still shown" : "No AI write-up for this scan"}</p>
                  <p className="mt-0.5 text-xs leading-5 text-[var(--text-3)]" title={scan.aiError}>{describeAiError(scan.aiError)}</p>
                  <p className="mt-0.5 text-xs leading-5 text-[var(--text-3)]">The findings and the score do not depend on it.</p>
                </>
              ) : (
                <>
                  <p className="font-medium text-[var(--text-1)]">AI analysis returned incomplete results</p>
                  <p className="mt-0.5 text-xs leading-5 text-[var(--text-3)]">Key narrative sections are empty. Regenerating may produce a better result.</p>
                </>
              )}
            </div>
            <Button size="sm" variant="secondary" onClick={() => setShowReanalyseInput((v) => !v)} disabled={reanalysing || scan.status === "RUNNING"}>
              {reanalysing ? "Regenerating…" : "Try again"}
            </Button>
          </div>

          {showReanalyseInput && (
            <div className="mt-3 space-y-2 border-t border-[var(--border-2)] pt-3">
              <label className="block app-field-label">
                Optional context — helps the AI produce a better result
              </label>
              <textarea
                value={reanalyseContext}
                onChange={(e) => setReanalyseContext(e.target.value)}
                placeholder="e.g. This is a B2B SaaS product for construction teams. The main concern is GDPR compliance and scalability."
                rows={3}
                className="app-input w-full"
              />
              {reanalyseError && (
                <p className="text-xs text-red-600">{reanalyseError}</p>
              )}
              <div className="flex items-center gap-2">
                <Button
                  onClick={handleReanalyse}
                  disabled={reanalysing}
                  size="sm"
                  variant="primary"
                >
                  {reanalysing ? "Regenerating…" : "Regenerate"}
                </Button>
                <button
                  onClick={() => { setShowReanalyseInput(false); setReanalyseError(null); }}
                  className="text-xs text-[var(--text-3)] hover:underline"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
