"use client";

import Link from "next/link";
import { ArrowPathIcon } from "@heroicons/react/20/solid";
import { Button } from "@/components/ui/button";
import { usePulseRecheck, useStartPulseRecheck } from "@/hooks/use-pulse";
import { formatRelative } from "@/lib/format";
import { recheckOfIssue } from "@/lib/pulse-recheck";
import type { PulseIssue } from "@/lib/pulse-issues";
import type { RecheckOutcome } from "@/types/pulse-recheck";

/**
 * "Check again" (§476): after a fix, ask the live product whether the problem has gone, without
 * a new scan. The answer sits beside the finding; the scan's own record and score never change.
 */

const WORDS: Record<RecheckOutcome, { short: string; tone: string }> = {
  PASSES: { short: "Fixed when checked again", tone: "text-[var(--success-text)]" },
  STILL_THERE: { short: "Still there when checked again", tone: "text-[var(--danger-500)]" },
  COULD_NOT_TELL: { short: "Couldn't tell when checked again", tone: "text-[var(--text-3)]" },
};

/** One phrase for the row, or nothing when it has not been checked again. */
export function RecheckNote({ scanId, checkKeys }: { scanId: string; checkKeys: string[] }) {
  const { data } = usePulseRecheck(scanId);
  const answer = recheckOfIssue(checkKeys, data?.recheck);
  if (!answer) return null;
  return <> · <span className={WORDS[answer.outcome].tone}>{WORDS[answer.outcome].short}</span></>;
}

export function CheckAgain({ scanId, checkKeys }: { scanId: string; checkKeys: string[] }) {
  const { data } = usePulseRecheck(scanId);
  const start = useStartPulseRecheck(scanId);
  const recheck = data?.recheck ?? null;
  const running = start.isPending || recheck?.status === "RUNNING";
  const answer = recheckOfIssue(checkKeys, recheck);
  const problem = start.error instanceof Error ? start.error.message : recheck?.status === "FAILED" ? recheck.error : null;
  return (
    <div className="space-y-1.5">
      <Button size="xs" variant="secondary" disabled={running} onClick={() => start.mutate(checkKeys)}>
        <ArrowPathIcon aria-hidden className={running ? "h-3.5 w-3.5 animate-spin motion-reduce:animate-none" : "h-3.5 w-3.5"} />
        {running ? "Checking…" : "Check again"}
      </Button>
      <p role="status" className="text-xs leading-5 text-[var(--text-3)]">
        {running
          ? "Looking at the live product again. This takes about a minute."
          : problem
            ? <span className="text-[var(--danger-500)]">{problem}</span>
            : answer && (
              <>
                <span className={WORDS[answer.outcome].tone}>{WORDS[answer.outcome].short}</span>, {formatRelative(answer.checkedAt)}.
                {answer.outcome !== "PASSES" && answer.detail ? ` ${answer.detail}` : ""}
              </>
            )}
      </p>
    </div>
  );
}

/** What checking again has settled across the list, and the one step that makes it count. */
export function RecheckSummary({ scanId, issues, scanAgain }: { scanId: string; issues: PulseIssue[]; scanAgain?: string | null }) {
  const { data } = usePulseRecheck(scanId);
  const fixed = issues.filter((i) => recheckOfIssue(i.checkKeys, data?.recheck)?.outcome === "PASSES").length;
  if (fixed === 0) return null;
  return (
    <p className="rounded-[8px] border border-[var(--success-500)]/30 bg-[var(--success-50)] px-3 py-2 text-xs leading-5 text-[var(--text-2)]">
      <span className="font-semibold text-[var(--text-1)]">{fixed === 1 ? "1 problem is" : `${fixed} problems are`} fixed</span> since this scan.{" "}
      {scanAgain ? <><Link href={scanAgain} className="text-[var(--brand-600)] hover:underline">Scan again</Link> to update the score and the report.</> : "The score updates on the next scan."}
    </p>
  );
}
