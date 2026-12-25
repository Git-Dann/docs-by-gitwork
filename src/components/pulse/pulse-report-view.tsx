import { MARKET_CAVEAT, marketResult, marketTone } from "@/lib/pulse-market";
import { SpeedReportCard } from "@/components/pulse/scan/speed-card";
import { UNREAD_WHY } from "@/lib/pulse-unread";
import Link from "next/link";
import { TIER_WORDS, countIssuesByTier } from "@/lib/pulse-issues";
import { reportIssues, type ReportDecisions } from "@/lib/pulse-report-issues";
import { STATUS_WORDS } from "@/lib/pulse-status-words";
import { GATE_LABEL, ReleaseGateBanner } from "@/components/pulse/release-gate-banner";
import {
  CheckCircleIcon,
  ExclamationTriangleIcon,
  XCircleIcon,
  ArrowRightIcon,
} from "@heroicons/react/24/outline";
import { DocumentCover, HealthScoreRing } from "@/components/document-cover";
import { CodeHealthPanel } from "@/components/pulse/code-health-panel";
import { ReportIssues } from "@/components/pulse/report-issues";
import { cn, formatDate } from "@/lib/format";
import type { PulseScanRecord } from "@/types/pulse";
// Report-view domain groupings are derived from the single source of truth.
import { DOMAIN_DEFS } from "@/server/pulse-checks/categories";
import { describeScanSubject } from "@/lib/pulse-store-url";

/**
 * The shared Pulse report, the page a client opens from a share link and the page the
 * PDF is printed from. Used by /report/[token] (a real scan) and by the /pulse/features
 * example reports (example data), so the examples can never drift from the real design.
 */

// ─── Components ─────────────────────────────────────────────────────────────

// Score ring now lives in `@/components/document-cover` as `HealthScoreRing` so that the
// Pulse internal report and the public share render the exact same visual.

function UrgencyBadge({ urgency }: { urgency: string }) {
  const cls =
    urgency === "CRITICAL" ? "bg-red-100 text-red-700 border-red-200"
    : urgency === "HIGH"   ? "bg-orange-100 text-orange-700 border-orange-200"
    : "bg-amber-100 text-amber-700 border-amber-200";
  return (
    <span className={cn("inline-flex items-center rounded-[4px] border px-2 py-0.5 text-[11px] font-semibold uppercase", cls)}>
      {urgency}
    </span>
  );
}

function EffortBadge({ effort }: { effort: string }) {
  return (
    <span className="rounded border border-gray-200 bg-gray-50 px-1.5 py-0.5 text-[10px] font-semibold text-gray-500">
      {effort}
    </span>
  );
}

function ValueBadge({ value }: { value: string }) {
  const cls = value === "HIGH" ? "bg-emerald-50 text-emerald-700 border-emerald-200"
    : value === "MEDIUM" ? "bg-amber-50 text-amber-700 border-amber-200"
    : "bg-gray-50 text-gray-500 border-gray-200";
  return (
    <span className={cn("rounded border px-1.5 py-0.5 text-[10px] font-semibold", cls)}>
      {value}
    </span>
  );
}

function VitalsGrid({ insights, num }: { num: string; insights: NonNullable<PulseScanRecord["browserInsights"]> }) {
  const fmt = (ms: number | null) => ms !== null ? (ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`) : "—";
  const lcpStatus = (insights.lcp ?? 99999) <= 2500 ? "good" : (insights.lcp ?? 99999) <= 4000 ? "ok" : "poor";
  const fcpStatus = (insights.fcp ?? 99999) <= 1800 ? "good" : (insights.fcp ?? 99999) <= 3000 ? "ok" : "poor";
  const tbtStatus = (insights.tbt ?? 99999) <= 200  ? "good" : (insights.tbt ?? 99999) <= 600  ? "ok" : "poor";
  const clsStatus = (insights.cls ?? 99)    <= 0.1  ? "good" : (insights.cls ?? 99)    <= 0.25 ? "ok" : "poor";
  const metricColor = (s: string) => s === "good" ? "text-emerald-600" : s === "ok" ? "text-amber-500" : "text-red-500";
  const scoreColor  = (s: number | null) => !s ? "text-gray-400" : s >= 90 ? "text-emerald-600" : s >= 50 ? "text-amber-500" : "text-red-500";
  const scoreBg     = (s: number | null) => !s ? "bg-gray-50 border-gray-200" : s >= 90 ? "bg-emerald-50 border-emerald-200" : s >= 50 ? "bg-amber-50 border-amber-200" : "bg-red-50 border-red-200";

  return (
    <div className="widget-card">
      <div className="widget-header">
        <span className="widget-header-label">{`${num} // WEB VITALS`}</span>
        <span className="widget-header-right">Lighthouse · mobile</span>
      </div>
      <div className="widget-body-compact">
      <div className="mb-4 grid grid-cols-4 gap-2">
        {[
          { label: "Performance",    score: insights.performanceScore },
          { label: "Accessibility",  score: insights.accessibilityScore },
          { label: "SEO",            score: insights.seoScore },
          { label: "Best practices", score: insights.bestPracticesScore },
        ].map(({ label, score }) => (
          <div key={label} className={cn("flex flex-col items-center gap-1 rounded-[10px] border p-3", scoreBg(score))}>
            <span className={cn("text-xl font-bold tabular-nums", scoreColor(score))}>{score ?? "—"}</span>
            <span className="text-center text-[9px] font-semibold uppercase tracking-wide text-gray-400">{label}</span>
          </div>
        ))}
      </div>
      {(insights.lcp !== null || insights.fcp !== null || insights.tbt !== null || insights.cls !== null) && (
        <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
          {insights.lcp !== null && (
            <div className="flex items-center justify-between rounded-[6px] bg-gray-50 px-3 py-2">
              <span className="font-medium text-gray-500">LCP</span>
              <span className={cn("font-bold", metricColor(lcpStatus))}>{fmt(insights.lcp)}</span>
            </div>
          )}
          {insights.fcp !== null && (
            <div className="flex items-center justify-between rounded-[6px] bg-gray-50 px-3 py-2">
              <span className="font-medium text-gray-500">FCP</span>
              <span className={cn("font-bold", metricColor(fcpStatus))}>{fmt(insights.fcp)}</span>
            </div>
          )}
          {insights.tbt !== null && (
            <div className="flex items-center justify-between rounded-[6px] bg-gray-50 px-3 py-2">
              <span className="font-medium text-gray-500">TBT</span>
              <span className={cn("font-bold", metricColor(tbtStatus))}>{fmt(insights.tbt)}</span>
            </div>
          )}
          {insights.cls !== null && (
            <div className="flex items-center justify-between rounded-[6px] bg-gray-50 px-3 py-2">
              <span className="font-medium text-gray-500">CLS</span>
              <span className={cn("font-bold", metricColor(clsStatus))}>{insights.cls.toFixed(3)}</span>
            </div>
          )}
        </div>
      )}
      {insights.cruxCategory && (
        <p className="mt-3 text-xs text-[var(--text-4)]">
          Real-user experience (Chrome UX Report):{" "}
          <span className={cn(
            "font-semibold",
            insights.cruxCategory === "FAST" ? "text-emerald-600"
            : insights.cruxCategory === "AVERAGE" ? "text-amber-500"
            : "text-red-500",
          )}>
            {insights.cruxCategory.toLowerCase()}
          </span>
        </p>
      )}
      </div>
    </div>
  );
}

function CategorySummary({ checks }: { checks: PulseScanRecord["checks"] }) {
  // Build per-category stats
  const byCategory = new Map<string, { pass: number; warn: number; fail: number }>();
  for (const check of checks) {
    // Only verdicts. A category holding only "could not establish" rows had a total of 0,
    // which rendered as a score of 100 on a green card — unmeasured, painted as passing.
    if (check.status !== "PASS" && check.status !== "WARN" && check.status !== "FAIL") continue;
    const s = byCategory.get(check.category) ?? { pass: 0, warn: 0, fail: 0 };
    if (check.status === "PASS") s.pass++;
    else if (check.status === "WARN") s.warn++;
    else if (check.status === "FAIL") s.fail++;
    byCategory.set(check.category, s);
  }

  // Group by domain
  const assignedCats = new Set<string>();
  const domainGroups = DOMAIN_DEFS.map((def) => {
    const cats = def.categories
      .filter((cat) => byCategory.has(cat))
      .map((cat) => { assignedCats.add(cat); return { name: cat, stats: byCategory.get(cat)! }; })
      .sort((a, b) => (b.stats.fail + b.stats.warn) - (a.stats.fail + a.stats.warn));
    return { label: def.label, categories: cats };
  }).filter((d) => d.categories.length > 0);

  // Catch-all for any unassigned categories
  const otherCats = [...byCategory.entries()]
    .filter(([cat]) => !assignedCats.has(cat))
    .map(([name, stats]) => ({ name, stats }))
    .sort((a, b) => (b.stats.fail + b.stats.warn) - (a.stats.fail + a.stats.warn));

  const renderCategoryCard = (name: string, stats: { pass: number; warn: number; fail: number }) => {
    const total = stats.pass + stats.warn + stats.fail;
    const score = total > 0 ? Math.round(((stats.pass + stats.warn * 0.5) / total) * 100) : 100;
    const tone = score >= 75 ? "border-emerald-200 bg-emerald-50"
      : score >= 50 ? "border-amber-200 bg-amber-50"
      : "border-red-200 bg-red-50";
    return (
      <div key={name} className={cn("flex items-center justify-between rounded-[10px] border px-3 py-2.5", tone)}>
        <span className="min-w-0 text-sm font-medium text-gray-700 [overflow-wrap:break-word]">{name}</span>
        <div className="ml-3 flex shrink-0 items-center gap-2 text-xs">
          {stats.pass > 0 && <span className="flex items-center gap-1 text-emerald-700"><CheckCircleIcon className="h-3.5 w-3.5" />{stats.pass}</span>}
          {stats.warn > 0 && <span className="flex items-center gap-1 text-amber-700"><ExclamationTriangleIcon className="h-3.5 w-3.5" />{stats.warn}</span>}
          {stats.fail > 0 && <span className="flex items-center gap-1 text-red-700"><XCircleIcon className="h-3.5 w-3.5" />{stats.fail}</span>}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {[...domainGroups, ...(otherCats.length > 0 ? [{ label: "Other", categories: otherCats }] : [])].map((domain, di) => {
        const domainPass  = domain.categories.reduce((s, c) => s + c.stats.pass, 0);
        const domainWarn  = domain.categories.reduce((s, c) => s + c.stats.warn, 0);
        const domainFail  = domain.categories.reduce((s, c) => s + c.stats.fail, 0);
        const domainTotal = domainPass + domainWarn + domainFail;
        const domainPct   = domainTotal > 0 ? Math.round((domainPass / domainTotal) * 100) : 100;
        const barColor    = domainPct >= 80 ? "bg-emerald-500" : domainPct >= 50 ? "bg-amber-500" : "bg-red-500";
        const scoreColor  = domainPct >= 80 ? "text-emerald-600" : domainPct >= 50 ? "text-amber-600" : "text-red-600";
        const idx         = String(di + 1).padStart(2, "0");
        return (
          <div key={domain.label}>
            <div className="mb-2 flex items-center justify-between gap-3">
              <span className="font-mono text-[10px] font-medium uppercase tracking-[1.2px] text-[var(--text-4)]">
                {`${idx} // ${domain.label}`}
              </span>
              <div className="flex items-center gap-2">
                <div className="h-1.5 w-16 overflow-hidden rounded-full bg-gray-100">
                  <div className={cn("h-full rounded-full", barColor)} style={{ width: `${domainPct}%` }} />
                </div>
                <span className={cn("text-xs font-bold tabular-nums", scoreColor)}>{domainPct}%</span>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {domain.categories.map(({ name, stats }) => renderCategoryCard(name, stats))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ─── Page ───────────────────────────────────────────────────────────────────

export function PulseReportView({
  scan,
  brandLogoUrl,
  example = false,
  brand,
  imageBase,
  decided,
}: {
  scan: PulseScanRecord;
  brandLogoUrl?: string;
  /**
   * The business that shared the report (§271). Omitted: Gitwork's own pitch, as before. Given:
   * "Talk to <them>" at their website or email, and the powered-by line they chose.
   */
  brand?: { companyName: string; href: string; poweredBy: string | null };
  /** Where the scan's pictures are served to whoever is reading this. Omitted: none are shown. */
  imageBase?: string;
  /** What the team has decided about its findings. Keys only: never the note, or who decided. */
  decided?: ReportDecisions;
  /** An illustrative report (the /pulse/features examples): says so on the cover. */
  example?: boolean;
}) {
  const llm = scan.llmAnalysis;
  // Sections come and go with what the scan has, so each takes the next number as it renders.
  let section = 0;
  const num = () => String(++section).padStart(2, "0");
  const inputRef = [scan.inputUrl, scan.inputGithubRepo && `github.com/${scan.inputGithubRepo}`].filter(Boolean).join(" and ") || null;

  // The counts the scan page opens with: problems to fix, not checks that failed, because one
  // problem can fail several checks. "Doesn't apply" is not shown: it is not about this product.
  const tiers = countIssuesByTier(reportIssues(scan.checks, decided).open);
  const passCount = scan.checks.filter((c) => c.status === "PASS").length;
  const coverStats = [
    { count: tiers.P1, label: TIER_WORDS.P1.title, color: "#DC2626", bg: "#FEF2F2" },
    { count: tiers.P2, label: TIER_WORDS.P2.title, color: "#D97706", bg: "#FFFBEB" },
    { count: tiers.P3, label: TIER_WORDS.P3.title, color: "#475569", bg: "#F9FAFB" },
    { count: passCount, label: STATUS_WORDS.PASS, color: "#16A34A", bg: "#F0FDF4" },
  ];

  const meta: Array<{ label: string; value: string }> = [];
  // What was assessed, and the decision — the two things a reader of a shared report most
  // needs, and the share page used to show neither.
  const subject = describeScanSubject(scan.inputUrl, scan.platform);
  if (subject) meta.push({ label: "Platform", value: subject });
  const gate = scan.scoreBreakdown?.gate;
  // No verdict on something Pulse never saw.
  if (gate && !scan.unread) {
    const decision = GATE_LABEL[gate.decision];
    meta.push({ label: "Release", value: `${decision} · ${gate.policy.label}` });
  }
  if (llm?.projectClassification?.type) {
    meta.push({
      label: "Type",
      value: `${llm.projectClassification.type}${llm.projectClassification.subtype ? ` · ${llm.projectClassification.subtype}` : ""}`,
    });
  }
  if (scan.completedAt) {
    meta.push({ label: "Scanned", value: formatDate(scan.completedAt) });
  }

  return (
    // Flex column + min-h-screen so the dark CTA band is pinned to the bottom:
    // on a short report it still sits at the foot of the viewport instead of
    // leaving the page background showing beneath it. `print:min-h-0` stops the
    // 100vh floor forcing blank space when this page is rendered to PDF.
    <div className="pulse-report flex min-h-screen flex-col bg-gray-50 print:min-h-0">
      <div className="flex-1">
      <div className="mx-auto max-w-3xl">
        {/* ═══════════════════════ COVER ═══════════════════════ */}
        <DocumentCover
          eyebrow={example ? "PULSE // EXAMPLE REPORT · SAMPLE DATA" : "PULSE // PROJECT HEALTH REPORT"}
          title={scan.projectName}
          subtitle={inputRef ?? undefined}
          meta={meta}
          rightSlot={scan.healthScore !== null ? <HealthScoreRing score={scan.healthScore} /> : scan.unread ? (
            // White on the navy cover, where the ring would be.
            <p className="max-w-[8.5rem] text-right text-sm font-medium leading-5 text-white">{UNREAD_WHY[scan.unread]}</p>
          ) : undefined}
          stats={scan.unread ? undefined : coverStats}
          executiveSummary={llm?.executiveSummary ?? undefined}
          callout={llm?.proposalHook ? { text: llm.proposalHook, tone: "blue" } : undefined}
          dated={scan.completedAt ? `Scanned ${formatDate(scan.completedAt)}` : "Recent"}
          variant="screen"
          boldPalette="navy"
          {...(brandLogoUrl ? { logoUrl: brandLogoUrl } : {})}
        />
      </div>

      <div className="mx-auto max-w-3xl space-y-5 px-4 py-8 sm:px-6">

        {/* Before any detail: the decision with its reasons, then every problem in plain words. */}
        {!scan.unread && scan.scoreBreakdown?.gate && <ReleaseGateBanner gate={scan.scoreBreakdown.gate} />}
        {scan.checks.some((c) => c.status === "FAIL" || c.status === "WARN") && <ReportIssues checks={scan.checks} num={num()} decided={decided} evidence={scan.evidence} imageBase={imageBase} />}

        {/* Tech stack */}
        {scan.techStack && scan.techStack.length > 0 && (
          <div className="widget-card">
            <div className="widget-header">
              <span className="widget-header-label">{`${num()} // TECH STACK`}</span>
              <span className="widget-header-right">{scan.techStack.length} detected</span>
            </div>
            <div className="widget-body-compact">
              <div className="flex flex-wrap gap-1.5">
                {scan.techStack.map((t) => (
                  <span key={t} className="inline-flex items-center rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-1)] px-2 py-0.5 text-xs font-medium text-[var(--text-2)]">
                    {t}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Code health — repo scans only: the full-checkout measure and its register */}
        {scan.codeHealth && <CodeHealthPanel report={scan.codeHealth} rows={25} num={num()} />}

        {/* Compliance by market */}
        {scan.complianceScorecard && scan.complianceScorecard.length > 0 && (
          <div className="widget-card">
            <div className="widget-header">
              <span className="widget-header-label">{`${num()} // COMPLIANCE BY MARKET`}</span>
              <span className="widget-header-right">
                {scan.complianceScorecard.reduce((n, e) => n + e.failing, 0)} to sort out
              </span>
            </div>
            <div className="widget-body space-y-4">
              <p className="text-xs leading-5 text-[var(--text-3)]">{MARKET_CAVEAT}</p>
              {scan.complianceScorecard.map((entry) => {
                const tone = { good: "text-emerald-600", fair: "text-amber-600", poor: "text-red-600" }[marketTone(entry)];
                return (
                  <div key={entry.jurisdiction}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-semibold text-[var(--text-1)]">{entry.label} · {entry.primaryLaw}</span>
                      <span className={cn("text-xs font-bold tabular-nums", tone)}>{marketResult(entry)}</span>
                    </div>
                    {entry.missing.length > 0 && (
                      <ul className="mt-1.5 space-y-1">
                        {entry.missing.map((m) => (
                          <li key={m.checkKey} className="text-xs leading-5 text-[var(--text-3)]">• {m.label}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Recommended architecture (no pricing on shared reports) */}
        {scan.llmAnalysis?.techStackAnalysis?.targetArchitecture && scan.llmAnalysis.techStackAnalysis.targetArchitecture.length > 0 && (
          <div className="widget-card">
            <div className="widget-header">
              <span className="widget-header-label">{`${num()} // RECOMMENDED ARCHITECTURE`}</span>
            </div>
            <div className="widget-body space-y-2.5">
              {scan.llmAnalysis.techStackAnalysis.targetArchitecture.map((t) => {
                const riskColor = t.risk.level === "LOW" ? "text-emerald-600" : t.risk.level === "MEDIUM" ? "text-amber-600" : "text-red-600";
                return (
                  <div key={t.layer} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-4)]">{t.layer}</span>
                    {t.current && <span className="text-xs text-[var(--text-4)]">{t.current} →</span>}
                    <span className="text-sm font-semibold text-[var(--text-1)]">{t.recommended}</span>
                    <span className={cn("text-[11px] font-medium", riskColor)}>· {t.risk.level} risk · {t.migration.effort}/~{t.migration.weeks}w</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Core Web Vitals */}
        {scan.browserInsights && <VitalsGrid num={num()} insights={scan.browserInsights} />}
        {!scan.browserInsights && scan.speedLab && <SpeedReportCard num={num()} lab={scan.speedLab} />}

        {/* Health narrative */}
        {llm?.healthNarrative && (
          <div className="widget-card">
            <div className="widget-header">
              <span className="widget-header-label">{`${num()} // HEALTH SUMMARY`}</span>
            </div>
            <div className="widget-body">
              <p className="text-sm leading-relaxed text-[var(--text-2)] [overflow-wrap:break-word]">{llm.healthNarrative}</p>
            </div>
          </div>
        )}

        {/* Production blockers */}
        {llm?.productionBlockers && (llm.productionBlockers as Array<{blocker:string;why:string;urgency:string;category:string;recommendedService?:string}>).length > 0 && (
          <div className="widget-card">
            <div className="widget-header">
              <span className="widget-header-label">{`${num()} // PRODUCTION BLOCKERS`}</span>
              <span className="widget-header-right" style={{ color: "#dc2626" }}>
                {(llm.productionBlockers as Array<{urgency:string}>).filter((b) => b.urgency === "CRITICAL").length} critical
              </span>
            </div>
            <div className="divide-y divide-[var(--border-2)]">
              {(llm.productionBlockers as Array<{blocker:string;why:string;urgency:string;category:string;recommendedService?:string}>).map((blocker, i) => (
                <div key={i} className="flex items-start gap-3 px-4 py-3.5">
                  <XCircleIcon className={cn("mt-0.5 h-4 w-4 shrink-0", blocker.urgency === "CRITICAL" ? "text-red-500" : "text-orange-400")} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-[var(--text-1)] [overflow-wrap:break-word]">{blocker.blocker}</p>
                      <span className={cn("rounded-[4px] px-1.5 py-0.5 text-[10px] font-semibold uppercase", blocker.urgency === "CRITICAL" ? "bg-red-100 text-red-700" : "bg-orange-100 text-orange-700")}>
                        {blocker.urgency}
                      </span>
                      {blocker.recommendedService && (
                        <span className="rounded-[4px] bg-blue-50 px-1.5 py-0.5 text-[11px] font-medium text-blue-700">→ {blocker.recommendedService}</span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-3)] [overflow-wrap:break-word]">{blocker.why}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Check categories — domain-grouped */}
        <div className="widget-card">
          <div className="widget-header">
            <span className="widget-header-label">{`${num()} // AUTOMATED CHECKS`}</span>
            <span className="widget-header-right">{scan.checks.filter((c) => c.status !== "SKIPPED").length} checks</span>
          </div>
          <div className="widget-body">
            <CategorySummary checks={scan.checks} />
          </div>
        </div>

        {/* Critical gaps */}
        {llm?.criticalGaps && llm.criticalGaps.length > 0 && (
          <div className="widget-card">
            <div className="widget-header">
              <span className="widget-header-label">{`${num()} // CRITICAL GAPS`}</span>
              <span className="widget-header-right">{llm.criticalGaps.length} identified</span>
            </div>
            <div className="divide-y divide-[var(--border-2)]">
              {llm.criticalGaps.map((gap, i) => (
                <div key={i} className="flex gap-3 px-4 py-3">
                  <XCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-[var(--text-1)] [overflow-wrap:break-word]">{gap.gap}</span>
                      <UrgencyBadge urgency={gap.urgency} />
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-3)] [overflow-wrap:break-word]">{gap.impact}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Strengths */}
        {llm?.strengths && llm.strengths.length > 0 && (
          <div className="widget-card">
            <div className="widget-header">
              <span className="widget-header-label">{`${num()} // STRENGTHS`}</span>
            </div>
            <div className="divide-y divide-[var(--border-2)]">
              {llm.strengths.slice(0, 4).map((s, i) => (
                <div key={i} className="flex gap-3 px-4 py-3">
                  <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--text-1)] [overflow-wrap:break-word]">{s.title}</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-3)] [overflow-wrap:break-word]">{s.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Build opportunities */}
        {llm?.buildOpportunities && llm.buildOpportunities.length > 0 && (
          <div className="widget-card">
            <div className="widget-header">
              <span className="widget-header-label">{`${num()} // BUILD OPPORTUNITIES`}</span>
              <span className="widget-header-right">{llm.buildOpportunities.length} identified</span>
            </div>
            <div className="divide-y divide-[var(--border-2)]">
              {llm.buildOpportunities.map((opp, i) => (
                <div key={i} className="flex items-start gap-3 px-4 py-3">
                  <ArrowRightIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-4)]" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-[var(--text-1)] [overflow-wrap:break-word]">{opp.title}</span>
                      <EffortBadge effort={opp.estimatedEffort} />
                      <ValueBadge value={opp.businessValue} />
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-3)] [overflow-wrap:break-word]">{opp.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Roadmap */}
        {llm?.scalingRoadmap && llm.scalingRoadmap.length > 0 && (
          <div className="widget-card">
            <div className="widget-header">
              <span className="widget-header-label">{`${num()} // BUILD ROADMAP`}</span>
              <span className="widget-header-right">{llm.scalingRoadmap.length} phases</span>
            </div>
            <div className="widget-body space-y-4">
              {llm.scalingRoadmap.map((phase) => (
                <div key={phase.phase} className="flex gap-4">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] bg-gray-900 text-xs font-bold text-white">
                    {phase.phase}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-[var(--text-1)] [overflow-wrap:break-word]">{phase.title}</p>
                      <span className="text-xs text-[var(--text-4)]">{phase.duration}</span>
                    </div>
                    <ul className="mt-1.5 space-y-0.5">
                      {phase.goals.map((g, gi) => (
                        <li key={gi} className="text-xs leading-relaxed text-[var(--text-3)] [overflow-wrap:break-word]">· {g}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

      </div>
      </div>

      {/* CTA footer — a FULL-BLEED band, deliberately outside the max-w-3xl
          padded column: as a rounded card it left the page's light background
          visible around and below it. Square corners, edge-to-edge, and last
          child of the flex column so it always closes the page. */}
      {brand ? (
        <div className="pulse-report-cta bg-gray-900 px-4 py-8 text-center sm:px-6">
          <div className="mx-auto max-w-3xl">
            <p className="text-sm font-semibold text-white">Want to act on this report?</p>
            {brand.href ? (
              <div className="mt-4">
                <Link
                  href={brand.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-[10px] bg-white px-5 py-2.5 text-sm font-semibold text-gray-900 hover:bg-gray-100"
                >
                  Talk to {brand.companyName}
                </Link>
              </div>
            ) : null}
            {brand.poweredBy ? <p className="mt-4 text-[10px] text-gray-600">{brand.poweredBy}</p> : null}
          </div>
        </div>
      ) : (
      <div className="pulse-report-cta bg-gray-900 px-4 py-8 text-center sm:px-6">
        <div className="mx-auto max-w-3xl">
          <p className="text-sm font-semibold text-white">Want to act on this report?</p>
          <p className="mt-1 text-sm text-gray-400">
            Gitwork specialises in taking AI-built apps from prototype to production.
          </p>
          <div className="mt-4">
            <Link
              href="https://gitwork.co.uk"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-[10px] bg-white px-5 py-2.5 text-sm font-semibold text-gray-900 hover:bg-gray-100"
            >
              Talk to Gitwork
            </Link>
          </div>
          <p className="mt-4 text-[10px] text-gray-600">
            Powered by <span className="font-medium text-gray-400">Gitwork Pulse</span> — from prompt to production.
          </p>
        </div>
      </div>
      )}
    </div>
  );
}
