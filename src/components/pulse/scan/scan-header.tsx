"use client";

import { ChevronRightIcon } from "@heroicons/react/20/solid";
import { GATE_LABEL } from "@/components/pulse/release-gate-banner";
import { cn } from "@/lib/format";
import { githubRepoLabel } from "@/lib/github";
import { summariseScan } from "@/lib/plain-report";
import { TIER_WORDS } from "@/lib/pulse-issues";
import { STATUS_WORDS } from "@/lib/pulse-status-words";
import { UNREAD_WHY, UNREAD_WORDS, type Unread } from "@/lib/pulse-unread";
import type { ReleaseDecisionState } from "@/types/pulse";
import type { ScanView } from "./use-scan-view";

/**
 * The top of a scan: what was scanned, the score, whether it can ship and why, and how much
 * there is to do. One card, so the first finding is on the first screen. The navy cover this
 * page used to open with is a document's front page and stays on the report a client is sent.
 */
export function renderScanHeader(v: ScanView) {
  const { gate, handleTitleChange, heroDated, issueCounts, issueTiers, llm, scan, scanTitle, setActiveTab, subject } = v;
  const s = summariseScan(scan.checks, 0, gate ? { decision: gate.decision, blocking: gate.blocking.length } : null, { urgent: issueTiers.P1, serious: issueTiers.P1 + issueTiers.P2 });
  const headline = scan.unread ? UNREAD_WHY[scan.unread] : s.headline;
  const passing = scan.checks.filter((c) => c.status === "PASS").length;
  const delta = scan.previousHealthScore !== null && scan.healthScore !== null ? scan.healthScore - scan.previousHealthScore : 0;
  const link = scan.inputUrl && /^https?:\/\//.test(scan.inputUrl) ? scan.inputUrl : null;
  const source = scan.inputUrl ?? githubRepoLabel(scan.inputGithubRepo) ?? null;
  const facts = [
    subject,
    llm?.projectClassification ? llm.projectClassification.type : null,
    heroDated,
    scan.scoringChanged ? "scoring has changed since the last scan" : null,
    delta !== 0 ? `${delta > 0 ? "up" : "down"} ${Math.abs(delta)} since the last scan` : null,
  ].filter(Boolean);

  const openFindings = (view: "open" | "unchecked") => () => { v.setChecksView("findings"); v.setFindingsView(view); setActiveTab("checks"); };
  const openPassing = () => { v.setChecksView("all"); v.setCheckStatusFilter("PASS"); setActiveTab("checks"); };
  const counts: { label: string; value: number; tone: string; open: () => void }[] = [
    { label: TIER_WORDS.P1.title, value: issueTiers.P1, tone: issueTiers.P1 > 0 ? "text-[var(--danger-500)]" : "text-[var(--text-1)]", open: openFindings("open") },
    { label: TIER_WORDS.P2.title, value: issueTiers.P2, tone: issueTiers.P2 > 0 ? "text-[var(--warning-text)]" : "text-[var(--text-1)]", open: openFindings("open") },
    { label: TIER_WORDS.P3.title, value: issueTiers.P3, tone: "text-[var(--text-1)]", open: openFindings("open") },
    { label: STATUS_WORDS.PASS, value: passing, tone: "text-[var(--success-text)]", open: openPassing },
    { label: STATUS_WORDS.INCONCLUSIVE, value: issueCounts.unchecked, tone: "text-[var(--text-1)]", open: openFindings("unchecked") },
  ];

  return (
    <section aria-label="Scan result" className="widget-card">
      <div className="flex items-start gap-4 p-4 sm:gap-6 sm:p-5">
        {scan.healthScore !== null ? <ScoreDial score={scan.healthScore} /> : scan.unread ? <NoScore unread={scan.unread} /> : null}
        <div className="min-w-0 flex-1">
          <input
            aria-label="Project name"
            value={scanTitle}
            onChange={(e) => handleTitleChange(e.target.value)}
            className="-mx-1 w-full truncate rounded-[4px] bg-transparent px-1 font-serif text-2xl leading-tight text-[var(--text-1)] outline-none hover:bg-[var(--surface-1)] focus-visible:ring-2 focus-visible:ring-[var(--brand-500)] sm:text-[28px]"
          />
          <p className="mt-1 break-words text-xs leading-5 text-[var(--text-3)]">
            {source && (link
              ? <a href={link} target="_blank" rel="noopener noreferrer" className="text-[var(--brand-600)] hover:underline">{source.replace(/^https?:\/\//, "").replace(/\/$/, "")}</a>
              : <span>{source}</span>)}
            {scan.inputUrl && scan.inputGithubRepo && <span> with {githubRepoLabel(scan.inputGithubRepo)}</span>}
            {facts.length > 0 && `${source ? " · " : ""}${facts.join(" · ")}`}
          </p>
          <div className="mt-3 hidden sm:block">{verdict(headline, v)}</div>
        </div>
      </div>
      <div className="px-4 pb-4 sm:hidden">{verdict(headline, v)}</div>
      {scan.healthScore !== null && (
        <div className="grid grid-cols-3 border-t border-[var(--border-2)] sm:grid-cols-5">
          {counts.map((c) => (
            <button
              key={c.label}
              type="button"
              onClick={c.open}
              className="px-4 py-3 text-left transition hover:bg-[var(--surface-1)]"
            >
              <span className={cn("block font-serif text-xl leading-none tabular-nums", c.tone)}>{c.value}</span>
              <span className="mt-1 block text-xs text-[var(--text-3)]">{c.label}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

const GATE_TONE: Record<ReleaseDecisionState, string> = {
  BLOCKED: "border-[var(--danger-500)]/30 bg-[var(--danger-50)] text-[var(--danger-500)]",
  CONDITIONAL: "border-[var(--warning-500)]/30 bg-[var(--warning-50)] text-[var(--warning-text)]",
  READY: "border-[var(--success-500)]/30 bg-[var(--success-50)] text-[var(--success-text)]",
  // Neutral: "we could not see enough" is not a finding about the product.
  INCONCLUSIVE: "border-[var(--border-1)] bg-[var(--surface-1)] text-[var(--text-2)]",
};

function verdict(headline: string, v: ScanView) {
  const { gate } = v;
  // Nothing was read, so nothing was decided: "Blocked" would be about Pulse, not the product.
  if (!gate || v.scan.unread) return <p className="text-sm font-medium leading-6 text-[var(--text-1)]">{headline}</p>;
  const reasons = gate.decision === "BLOCKED" ? gate.blocking
    : gate.decision === "INCONCLUSIVE" ? gate.unverified
      : gate.conditional;
  const unverified = gate.decision === "INCONCLUSIVE" ? [] : gate.unverified;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <span className={cn("rounded-[4px] border px-2 py-0.5 text-[11px] font-semibold uppercase", GATE_TONE[gate.decision])}>{GATE_LABEL[gate.decision]}</span>
        <p className="text-sm font-medium leading-6 text-[var(--text-1)]">{headline}</p>
      </div>
      {/* Open when it is blocked: what stops a release is the one thing nobody should have to click for. */}
      <details open={gate.decision === "BLOCKED"} className="group mt-1.5">
        <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-xs text-[var(--text-3)] hover:text-[var(--text-1)] [&::-webkit-details-marker]:hidden">
          <ChevronRightIcon aria-hidden className="h-3.5 w-3.5 transition group-open:rotate-90" />
          How this was decided
        </summary>
        <ul className="mt-1.5 space-y-1 text-xs leading-5 text-[var(--text-2)]">
          {reasons.map((r) => <li key={r.code}>{r.summary}</li>)}
          {unverified.map((r) => <li key={r.code} className="text-[var(--text-3)]">{r.summary}</li>)}
          <li className="text-[var(--text-3)]">
            {gate.policy.label}: health {gate.metrics.health}, coverage {gate.metrics.coverage}%. Decided from the checks alone; no AI is used.
          </li>
        </ul>
      </details>
    </div>
  );
}

/** Where the dial would be. A site nobody could open has no score, and 0 would read as a bad one. */
function NoScore({ unread }: { unread: Unread }) {
  return (
    <p className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border-[6px] border-[var(--surface-2)] p-1 text-center text-[10px] font-medium leading-3 text-[var(--text-2)] sm:h-20 sm:w-20 sm:text-[11px] sm:leading-[14px]">
      {UNREAD_WORDS[unread]}
    </p>
  );
}

function ScoreDial({ score }: { score: number }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  const tone = score >= 75 ? "var(--success-500)" : score >= 50 ? "var(--warning-500)" : "var(--danger-500)";
  return (
    <svg role="img" aria-label={`Health score ${score} out of 100`} viewBox="0 0 80 80" className="h-16 w-16 shrink-0 sm:h-20 sm:w-20">
      <circle cx="40" cy="40" r={r} fill="none" stroke="var(--surface-2)" strokeWidth="6" />
      <circle cx="40" cy="40" r={r} fill="none" stroke={tone} strokeWidth="6" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} transform="rotate(-90 40 40)" />
      <text x="40" y="48" textAnchor="middle" fontSize="24" fill="var(--text-1)" className="font-serif">{score}</text>
    </svg>
  );
}
