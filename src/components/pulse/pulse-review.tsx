"use client";

/**
 * The AI code review of a repository scan: started here, watched here, read here.
 *
 * It is a second opinion beside the checks, not one of them, so it says "AI" wherever it says
 * anything, and it never claims a project is safe: with nothing found it says what was read.
 */

import { useState } from "react";
import { ChevronDownIcon } from "@heroicons/react/20/solid";
import { Button } from "@/components/ui/button";
import { CopyPromptButton } from "@/components/pulse/copy-prompt-button";
import { usePulseReview, useStartPulseReview } from "@/hooks/use-pulse";
import { cn, formatRelative } from "@/lib/format";
import { reviewFixPrompt } from "@/lib/pulse-review-prompt";
import type { PulseReview as Review, PulseReviewArea, PulseReviewFinding, PulseReviewProgress, PulseReviewSeverity } from "@/types/pulse";

const BADGE = "inline-flex shrink-0 items-center rounded-[4px] border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide";

const SEVERITY: Record<PulseReviewSeverity, { word: string; tone: string }> = {
  CRITICAL: { word: "Critical", tone: "border-red-200 bg-red-50 text-red-700" },
  HIGH: { word: "High", tone: "border-amber-200 bg-amber-50 text-amber-700" },
  MEDIUM: { word: "Medium", tone: "border-blue-200 bg-blue-50 text-blue-700" },
};

const AREA: Record<PulseReviewArea, string> = {
  auth: "Sign-in and access",
  payments: "Payments",
  webhooks: "Webhooks",
  database: "Database rules",
  uploads: "Files",
  admin: "Admin",
  ai: "AI features",
  api: "API routes",
  data: "Data",
  config: "Settings",
  client: "Screens",
};

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

function progressLine(p: PulseReviewProgress | null): string {
  if (!p || p.step === "downloading") return "Downloading the repository";
  if (p.step === "choosing") return "Choosing the files that matter most";
  if (p.step === "reading") return `Reading the code, part ${Math.min(p.done + 1, p.total)} of ${p.total}`;
  return `Checking each finding a second time, ${Math.min(p.done + 1, p.total)} of ${p.total}`;
}

/** Reading is most of the work, so it gets most of the bar. */
function progressShare(p: PulseReviewProgress | null): number {
  if (!p || p.step === "downloading") return 4;
  if (p.step === "choosing") return 8;
  const part = p.total ? p.done / p.total : 0;
  return p.step === "reading" ? 10 + part * 60 : 70 + part * 28;
}

export interface PulseReviewScan {
  id: string;
  projectName: string;
  inputGithubRepo: string | null;
  status: string;
}

export function PulseReview({ scan, canRun, num }: {
  scan: PulseReviewScan;
  /** May manage Pulse and use AI. Without it the results are still readable. */
  canRun: boolean;
  num: string;
}) {
  const hasRepo = Boolean(scan.inputGithubRepo) && scan.status === "COMPLETED";
  const { data, isPending, error } = usePulseReview(scan.id, hasRepo);
  const start = useStartPulseReview(scan.id);
  const review = data?.review ?? null;
  // Nothing to offer on a website scan, or to someone who can neither run one nor read one.
  if (!hasRepo || (!canRun && !isPending && !error && !review && !data?.note)) return null;

  const run = () => start.mutate();
  const startError = start.error ? (start.error as Error).message : null;

  return (
    <section className="widget-card" aria-label="AI code review">
      <div className="widget-header">
        <span className="widget-header-label">{`${num} // AI CODE REVIEW`}</span>
        <span className="widget-header-right">
          {review?.status === "COMPLETED" && review.completedAt ? `Run ${formatRelative(review.completedAt)}` : "Not part of the score"}
        </span>
      </div>
      <div className="widget-body space-y-4">
        {isPending ? (
          <div className="h-16 animate-pulse rounded-[8px] bg-[var(--surface-1)]" aria-label="Loading" />
        ) : error ? (
          <p role="alert" className="text-sm text-[var(--danger-500)]">{(error as Error).message}</p>
        ) : data?.note ? (
          <p className="text-sm text-[var(--text-3)]">{data.note}</p>
        ) : !review ? (
          <NotRun onRun={run} starting={start.isPending} />
        ) : review.status === "RUNNING" ? (
          <Running review={review} />
        ) : review.status === "FAILED" ? (
          <Failed review={review} canRun={canRun} onRun={run} starting={start.isPending} />
        ) : (
          <Results review={review} scan={scan} canRun={canRun} onRun={run} starting={start.isPending} />
        )}
        {startError && <p role="alert" className="text-xs text-[var(--danger-500)]">{startError}</p>}
      </div>
    </section>
  );
}

function NotRun({ onRun, starting }: { onRun: () => void; starting: boolean }) {
  return (
    <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="max-w-[44rem] space-y-1">
        <p className="text-sm leading-6 text-[var(--text-1)]">
          AI reads the code that decides who can do what, and looks for mistakes the checks cannot see, such as a page that never asks whose record it is.
        </p>
        <p className="text-xs leading-5 text-[var(--text-3)]">
          It reads the riskiest files first: routes, sign-in, payments, webhooks, database rules, uploads and admin. The code goes to the AI provider in your settings, with secrets removed. It usually takes a few minutes and uses your AI budget.
        </p>
      </div>
      <Button variant="primary" onClick={onRun} loading={starting}>Run AI review</Button>
    </div>
  );
}

function Running({ review }: { review: Review }) {
  const share = Math.round(progressShare(review.progress));
  return (
    <div className="space-y-2">
      <p aria-live="polite" className="text-sm text-[var(--text-1)]">{progressLine(review.progress)}</p>
      <div role="progressbar" aria-label="AI code review" aria-valuenow={share} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]">
        <div className="h-full rounded-full bg-[var(--brand-600)] transition-[width] duration-700" style={{ width: `${share}%` }} />
      </div>
      <p className="text-xs text-[var(--text-3)]">Started {formatRelative(review.startedAt)}. You can leave this page and come back.{review.previous && " The last results are kept until this one finishes."}</p>
    </div>
  );
}

function Failed({ review, canRun, onRun, starting }: { review: Review; canRun: boolean; onRun: () => void; starting: boolean }) {
  return (
    <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="space-y-1">
        <p className="text-sm font-medium text-[var(--text-1)]">The AI review did not finish</p>
        <p className="text-sm leading-6 text-[var(--text-2)]">{review.error ?? "Something went wrong on our side."}</p>
      </div>
      {canRun && <Button onClick={onRun} loading={starting}>Try again</Button>}
    </div>
  );
}

function Results({ review, scan, canRun, onRun, starting }: { review: Review; scan: PulseReviewScan; canRun: boolean; onRun: () => void; starting: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const c = review.coverage;
  const n = review.findings.length;
  const read = c ? c.filesRead + c.filesPartlyRead : 0;
  return (
    <>
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:justify-between sm:gap-6">
        <div className="max-w-[46rem] space-y-1">
          <p className="text-sm font-medium text-[var(--text-1)]">
            {n ? `AI found ${plural(n, "problem")}` : "AI found nothing to report in the code it read"}
          </p>
          <p className="text-xs leading-5 text-[var(--text-3)]">
            {c && <>Read {read.toLocaleString("en-GB")} of {plural(c.sourceFiles, "source file")}{c.filesPartlyRead > 0 && `, ${c.filesPartlyRead.toLocaleString("en-GB")} of them in part`}. </>}
            {n
              ? "Written by AI and checked by a second AI read. It can still be wrong, so confirm a finding before you act on it."
              : "That is not proof the project is safe: it covers only those files, and AI can miss things."}
          </p>
          {review.error && <p className="text-xs leading-5 text-[var(--warning-text)]">{review.error}</p>}
          {review.notes.map((note) => (
            <p key={note} className="text-xs leading-5 text-[var(--warning-text)]">{note}</p>
          ))}
        </div>
        {canRun && <Button size="xs" onClick={onRun} loading={starting}>Run again</Button>}
      </div>

      {n > 0 && (
        <ul className="divide-y divide-[var(--border-2)] rounded-[8px] border border-[var(--border-2)]">
          {review.findings.map((f) => (
            <FindingRow key={f.id} finding={f} expanded={open === f.id} onToggle={() => setOpen(open === f.id ? null : f.id)} project={{ name: scan.projectName, repo: review.repo }} />
          ))}
        </ul>
      )}

      {c && <Coverage review={review} />}
    </>
  );
}

function FindingRow({ finding: f, expanded, onToggle, project }: { finding: PulseReviewFinding; expanded: boolean; onToggle: () => void; project: { name: string; repo: string } }) {
  const s = SEVERITY[f.severity];
  return (
    <li className="px-3 py-3">
      <button type="button" onClick={onToggle} aria-expanded={expanded} className="flex w-full items-start gap-3 text-left">
        <span className="flex min-w-0 flex-1 flex-col items-start gap-1.5 sm:flex-row sm:gap-3">
        <span className={cn(BADGE, s.tone)}>{s.word}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium leading-5 text-[var(--text-1)]">{f.title}</span>
          <span className="mt-1 block text-xs leading-4 text-[var(--text-3)]">
            <span className="break-all font-mono">{f.file}:{f.line}</span> · {AREA[f.area]}
            {f.confidence === "LIKELY" && " · Likely, not certain"}
          </span>
          {!expanded && <span className="mt-1 line-clamp-2 block text-xs leading-5 text-[var(--text-2)]">{f.scenario}</span>}
        </span>
        </span>
        <ChevronDownIcon aria-hidden className={cn("mt-0.5 h-4 w-4 shrink-0 text-[var(--text-4)] transition", expanded && "rotate-180")} />
      </button>
      {expanded && (
        <div className="mt-3 max-w-[46rem] space-y-3 text-sm leading-6 text-[var(--text-2)]">
          <Part label="What can happen">{f.scenario}</Part>
          <Part label="Why">{f.why}</Part>
          <pre className="overflow-x-auto rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] p-3 font-mono text-xs leading-5 text-[var(--text-1)]"><code>{f.quote}</code></pre>
          <Part label="How to fix it">{f.fix}</Part>
          <Part label={f.confidence === "CONFIRMED" ? "What the second read found" : "What is not certain"}>{f.verification}</Part>
          {f.alsoIn.length > 0 && (
            <Part label="Also look at"><span className="break-all font-mono text-xs">{f.alsoIn.join(", ")}</span></Part>
          )}
          <CopyPromptButton build={() => reviewFixPrompt(f, project)} />
        </div>
      )}
    </li>
  );
}

function Part({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="widget-data-label">{label}</p>
      <p className="mt-1">{children}</p>
    </div>
  );
}

const SUMMARY = "cursor-pointer text-xs text-[var(--text-3)] hover:text-[var(--text-1)]";

/** What was read, what was not and why, and what the second read threw out. */
function Coverage({ review }: { review: Review }) {
  const c = review.coverage!;
  return (
    <div className="space-y-2">
      <details>
        <summary className={SUMMARY}>What it read, and what it did not</summary>
        <div className="mt-2 space-y-3 text-xs leading-5 text-[var(--text-2)]">
          {c.areas.length > 0 && <p>Read: {c.areas.map((a) => `${AREA[a.area]} ${a.files}`).join(", ")}.</p>}
          <ul className="space-y-1.5">
            {c.notRead.map((g) => (
              <li key={g.reason}>
                {g.reason}: {g.count.toLocaleString("en-GB")}
                <span className="block break-all font-mono text-[11px] text-[var(--text-3)]">{g.examples.slice(0, 4).join(", ")}{g.count > 4 && " and more"}</span>
              </li>
            ))}
          </ul>
          <details>
            <summary className={SUMMARY}>Every file it read</summary>
            <p className="mt-1 break-all font-mono text-[11px] text-[var(--text-3)]">{[...c.readFiles, ...c.partlyReadFiles.map((p) => `${p} (in part)`)].join(", ")}</p>
          </details>
          {review.model && (
            <p className="text-[var(--text-3)]">
              Model: {review.model}.{review.commit && ` Commit ${review.commit.slice(0, 7)}.`}{review.usage && review.usage.costUsd > 0 && ` Cost about $${review.usage.costUsd.toFixed(2)}.`}
            </p>
          )}
        </div>
      </details>
      {review.ruledOut.length > 0 && (
        <details>
          <summary className={SUMMARY}>{plural(review.ruledOut.length, "possible problem")} looked at and ruled out</summary>
          <ul className="mt-2 space-y-2 text-xs leading-5 text-[var(--text-2)]">
            {review.ruledOut.map((r, i) => (
              <li key={i}>
                <span className="text-[var(--text-1)]">{r.title}</span> <span className="break-all font-mono text-[11px] text-[var(--text-3)]">{r.file}{r.line ? `:${r.line}` : ""}</span>
                <span className="block text-[var(--text-3)]">{r.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
