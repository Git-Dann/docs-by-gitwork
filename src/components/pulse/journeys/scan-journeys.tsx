"use client";

import Link from "next/link";
import { useScanJourneys } from "@/hooks/use-pulse-journeys";
import { successRate, type JourneyRecord } from "@/lib/pulse-journeys/steps";
import { JourneyBadge, RunStrip, when } from "./journey-bits";

/** On a scan: what a real browser last managed to do on the same product. Nothing when there are none. */
export function ScanJourneys({ scanId, projectSlug }: { scanId: string; projectSlug: string }) {
  const { data } = useScanJourneys(scanId);
  const ran = (data?.journeys ?? []).filter((j): j is JourneyRecord => j.lastStatus !== null);
  if (ran.length === 0) return null;
  const broken = ran.filter((j) => j.lastStatus === "FAILED").length;
  const unsure = ran.filter((j) => j.lastStatus === "COULD_NOT_RUN").length;
  const working = ran.length - broken - unsure;
  return (
    <div className="widget-card">
      {/* No number: it arrives after the page has counted its sections. */}
      <div className="widget-header">
        <span className="widget-header-label">JOURNEYS</span>
        <span className="widget-header-right">{[broken && `${broken} broken`, working && `${working} working`, unsure && `${unsure} couldn't check`].filter(Boolean).join(", ")}</span>
      </div>
      <div className="widget-body space-y-3">
        <ul className="divide-y divide-[var(--border-2)]">
          {ran.map((j) => {
            const last = j.runs.find((r) => r.status !== "RUNNING");
            const rate = successRate(j.runs);
            return (
              <li key={j.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1 basis-[240px]">
                  <div className="flex flex-wrap items-center gap-2"><Link href={`/app/pulse/projects/${projectSlug}?journey=${j.id}`} className="text-sm font-medium text-[var(--brand-600)] hover:underline">{j.name}</Link><JourneyBadge status={j.lastStatus} /></div>
                  <p className="text-xs leading-5 text-[var(--text-4)] [overflow-wrap:anywhere]">{j.lastStatus === "PASSED" ? `Every step worked ${when(j.lastRunAt)}.` : `${last?.message ?? ""} ${when(j.lastRunAt)}.`}</p>
                </div>
                <div className="flex items-center gap-2"><RunStrip runs={j.runs} max={12} />{rate.percent !== null && <span className="text-xs tabular-nums text-[var(--text-4)]">{rate.percent}%</span>}</div>
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-[var(--text-4)]">Walked in a real browser, separately from this scan. They don&apos;t change its score.</p>
      </div>
    </div>
  );
}
