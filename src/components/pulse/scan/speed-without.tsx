"use client";

import { ArrowPathIcon } from "@heroicons/react/20/solid";
import { Button } from "@/components/ui/button";
import { usePulseSpeedWithout, useStartPulseSpeedWithout } from "@/hooks/use-pulse";
import { formatRelative } from "@/lib/format";
import { companiesToTry, sayChanges, sayOutage } from "@/server/pulse-speed/without";
import type { SpeedLab } from "@/types/pulse-speed";
import type { WithoutCompany } from "@/types/pulse-speed-without";

/** What each company on the page costs, found by loading the page without it. */
export function SpeedWithoutCompanies({ scanId, lab }: { scanId: string; lab: SpeedLab }) {
  const companies = companiesToTry(lab.thirdParties);
  const { data, isError, isPending } = usePulseSpeedWithout(scanId, companies.length > 0);
  const start = useStartPulseSpeedWithout(scanId);
  if (companies.length === 0) return null;
  const saved = data?.without ?? null;
  const running = start.isPending || saved?.status === "RUNNING";
  const problem = start.error instanceof Error ? start.error.message : saved?.status === "FAILED" ? saved.error : isError && !data ? "Pulse couldn't load the last test." : null;
  const names = companies.map((c) => c.name);
  const left = saved?.results.length ? names.filter((n) => !saved.results.some((r) => r.name === n)) : [];
  return (
    <div className="space-y-3">
      {saved && saved.results.length > 0
        ? <ul className="space-y-2.5">{saved.results.map((r) => <Row key={r.name} r={r} />)}</ul>
        : <p className="max-w-[46rem] text-sm leading-6 text-[var(--text-2)]">Pulse can load the page without {names.join(", then without ")}, to see what each one costs and whether the page still works if it breaks.</p>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button size="sm" variant="secondary" disabled={running} onClick={() => start.mutate()}>
          <ArrowPathIcon aria-hidden className={running ? "h-4 w-4 animate-spin motion-reduce:animate-none" : "h-4 w-4"} />
          {running ? "Testing…" : saved?.results.length ? "Test again" : "Test without them"}
        </Button>
        <p role="status" className="min-w-0 flex-1 basis-56 text-xs leading-5 text-[var(--text-3)]">
          {running ? "Loading the page several times over. This takes three or four minutes, and you can leave this page."
            : problem ? <span className="text-[var(--danger-500)]">{problem}</span>
            : saved?.measuredAt ? `Tested ${formatRelative(saved.measuredAt)}. The middle of ${saved.loads} loads each way. Differences under 300 ms, or no bigger than the page differs from itself, are left out.${left.length > 0 ? ` The page is slow to load, so there was no time to try ${left.join(" or ")}.` : ""}`
            : isPending ? "Looking for an earlier test."
            : null}
        </p>
      </div>
    </div>
  );
}

function Row({ r }: { r: WithoutCompany }) {
  const outage = sayOutage(r);
  const manager = r.purpose === "Tag manager" && r.changes !== null;
  const matters = (r.changes?.length ?? 0) > 0;
  return (
    <li className="max-w-[46rem] text-sm leading-6 text-[var(--text-2)]">
      <span className={matters ? "font-semibold text-[var(--text-1)]" : undefined}>{sayChanges(r)}</span>
      {manager && " That also takes out everything it loads."}
      {outage && <> <span className={r.outage === "BLANK" ? "font-semibold text-[var(--danger-500)]" : undefined}>{outage}</span></>}
    </li>
  );
}
