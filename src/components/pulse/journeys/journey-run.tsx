"use client";

import { CheckIcon, MinusIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { useJourneyRun } from "@/hooks/use-pulse-journeys";
import { cn } from "@/lib/format";
import type { JourneyRunDetail, JourneyStepResult } from "@/lib/pulse-journeys/steps";
import { JourneyBadge, seconds, when } from "./journey-bits";

const TRIGGER = { MANUAL: "run by hand", SCHEDULE: "on schedule", RETRY: "tried again at once" } as const;

/** One run: each step ticked as it happens, and what was on the screen when one broke. */
export function JourneyRun({ journeyId, runId }: { journeyId: string; runId: string }) {
  const { data, error } = useJourneyRun(journeyId, runId);
  if (error) return <p className="text-sm text-[var(--danger-500)]">This run could not be loaded.</p>;
  if (!data) return <p className="text-sm text-[var(--text-3)]">Loading the run…</p>;
  const { run } = data;
  const which = run.hasFailureShot ? "failure" : run.hasEndShot ? "end" : null;
  const src = `/api/pulse/journeys/${journeyId}/runs/${runId}/screenshot?which=${which}`;
  const live = run.status === "RUNNING";
  return (
    <div className="space-y-4" aria-live="polite">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-3)]">
        <JourneyBadge status={run.status} />
        <span>{when(run.startedAt)}, {TRIGGER[run.trigger]}{run.durationMs !== null && `, took ${seconds(run.durationMs)}`}, as a {run.viewport === "PHONE" ? "phone" : "computer"}</span>
      </div>
      {run.message && (
        <p className={cn("max-w-[72ch] text-sm leading-6 [overflow-wrap:anywhere]", run.status === "FAILED" ? "text-[var(--danger-500)]" : "text-[var(--text-2)]")}>{run.message}</p>
      )}
      <div className={cn("grid gap-5", which && "lg:grid-cols-2")}>
        <div className="min-w-0 space-y-4">
          {run.steps.length > 0 ? (
            <ol className="space-y-2">{run.steps.map((s) => <StepLine key={s.id} step={s} couldNot={run.status === "COULD_NOT_RUN"} />)}</ol>
          ) : live ? <p className="text-sm text-[var(--text-3)]">Waiting for the browser…</p> : null}
          <Problems run={run} />
        </div>
        {which && (
          <figure className="min-w-0">
            <a href={src} target="_blank" rel="noreferrer" className={cn("block min-h-40 overflow-hidden rounded-[8px] border bg-[var(--surface-1)] border-[var(--border-2)]", run.viewport === "PHONE" && "max-w-[280px]")}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt={which === "failure" ? `The screen when step ${run.failedStep} stopped` : "The screen at the end of the journey"} className="block w-full" />
            </a>
            <figcaption className="mt-1.5 text-xs text-[var(--text-4)]">
              {which === "failure" ? `The screen when step ${run.failedStep} stopped.` : "The screen at the end."} Saved secrets are blanked out.
              {run.finalUrl && <span className="block truncate" title={run.finalUrl}>{run.finalUrl}</span>}
            </figcaption>
          </figure>
        )}
      </div>
    </div>
  );
}

function StepLine({ step, couldNot }: { step: JourneyStepResult; couldNot: boolean }) {
  const s = step.status;
  const idle = s === "waiting" || s === "not_reached";
  return (
    <li className="flex gap-2.5 text-sm leading-6">
      <span className={cn("mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
        s === "passed" ? "border-[var(--success-500)] text-[var(--success-text)]" : s === "failed" && !couldNot ? "border-[var(--danger-500)] text-[var(--danger-500)]" : s === "running" ? "animate-pulse border-[var(--brand-600)]" : "border-[var(--border-1)] text-[var(--text-4)]")}>
        {s === "passed" ? <CheckIcon className="h-3 w-3" /> : s === "failed" && !couldNot ? <XMarkIcon className="h-3 w-3" /> : s === "failed" ? <MinusIcon className="h-3 w-3" /> : null}
      </span>
      <div className="min-w-0 flex-1">
        <p className={cn("[overflow-wrap:anywhere]", idle ? "text-[var(--text-4)]" : "text-[var(--text-1)]")}>
          <span className="sr-only">{{ passed: "Done: ", failed: couldNot ? "Couldn't check: " : "Broke: ", running: "Under way: ", waiting: "Waiting: ", not_reached: "Not reached: " }[s]}</span>
          {step.label}
          {step.ms !== null && <span className="ml-2 text-xs tabular-nums text-[var(--text-4)]">{seconds(step.ms)}</span>}
        </p>
        {step.note && <p className="text-xs leading-5 text-[var(--text-4)] [overflow-wrap:anywhere]">{step.note}</p>}
      </div>
    </li>
  );
}

function Problems({ run }: { run: JourneyRunDetail }) {
  if (run.consoleErrors.length === 0 && run.failedRequests.length === 0) return null;
  return (
    <details className="rounded-[8px] border border-[var(--border-2)] px-3 py-2" open={run.status === "FAILED"}>
      <summary className="cursor-pointer text-xs font-medium text-[var(--text-2)]">
        {[run.failedRequests.length && `${run.failedRequests.length} failed ${run.failedRequests.length === 1 ? "request" : "requests"}`, run.consoleErrors.length && `${run.consoleErrors.length} script ${run.consoleErrors.length === 1 ? "error" : "errors"}`].filter(Boolean).join(", ")} along the way
      </summary>
      <ul className="mt-2 max-h-60 space-y-1.5 overflow-y-auto text-xs leading-5 text-[var(--text-3)] [overflow-wrap:anywhere]">
        {run.failedRequests.map((r, i) => <li key={`r${i}`}>Step {r.step}: <span className="font-mono">{r.method} {r.url}</span> {r.reason}</li>)}
        {run.consoleErrors.map((e, i) => <li key={`c${i}`}>Step {e.step}: <span className="font-mono">{e.text}</span></li>)}
      </ul>
    </details>
  );
}
