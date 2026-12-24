"use client";

import { TileHeader } from "@/components/dashboard/tile-header";
import { CountUp } from "@/components/dashboard/count-up";

import { useLeaveRequests, useStaffingAlerts } from "@/hooks/use-backstage";
import { formatDateRange } from "@/components/backstage/format";
import { LoadFailed } from "@/components/dashboard/tile-parts";
import { SkeletonWidget } from "@/components/ui/motion/skeleton";

/**
 * `NN // TEAM LEAVE` on Foundry HQ, for leave approvers: what's waiting on them and who's
 * off next. The server scopes both, so a staff-only approver (People & office) sees Gitwork
 * staff here and never developers.
 */
export default function TeamLeaveWidget({ index }: { index: number }) {
  const leave = useLeaveRequests("team", "PENDING");
  const alerts = useStaffingAlerts();

  if (leave.isPending || alerts.isPending) return <SkeletonWidget />;

  if (!leave.data) {
    return (
      <div className="flex h-full flex-col">
        <TileHeader index={index} label="TEAM LEAVE" href="/app/backstage?area=approvals" hrefLabel="Approvals" />
        <LoadFailed what="leave requests" onRetry={() => void leave.refetch()} retrying={leave.isFetching} />
      </div>
    );
  }

  // Leave only: expenses have their own tile (ExpensesWidget).
  const waiting = Array.isArray(leave.data) ? leave.data.length : 0;
  const nextOff = (alerts.data?.alerts ?? [])
    .flatMap((a) => (a.kind === "leave" ? [a] : []))
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .slice(0, 3);

  return (
    <div className="flex h-full flex-col">
      <TileHeader index={index} label="TEAM LEAVE" href="/app/backstage?area=approvals" hrefLabel="Approvals" />
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
        <p className="flex items-baseline gap-1.5">
          <span className="text-[34px] leading-none text-[var(--text-1)]" style={{ fontFamily: "var(--font-display)" }}>
            <CountUp value={waiting} />
          </span>
          <span className="text-xs text-[var(--text-3)]" style={{ fontFamily: "var(--font-mono)" }}>
            {waiting === 1 ? "leave request to approve" : "leave requests to approve"}
          </span>
        </p>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <p className="widget-data-label text-[var(--text-4)]">Off next</p>
          {!alerts.data ? (
            <p className="mt-1 text-xs text-[var(--text-3)]">Couldn&apos;t load who&apos;s away just now.</p>
          ) : nextOff.length === 0 ? (
            <p className="mt-1 text-xs text-[var(--text-3)]">Nobody booked in the next 30 days.</p>
          ) : (
            <ul className="mt-1 space-y-1">
              {nextOff.map((a) => (
                <li key={`${a.user.id}:${a.startDate}`} className="flex items-baseline justify-between gap-3 text-xs">
                  <span className="min-w-0 truncate text-[var(--text-1)]" title={a.user.name}>
                    {a.user.name}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-[var(--text-3)]">{formatDateRange(a.startDate, a.endDate)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
