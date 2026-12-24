"use client";

import { useState } from "react";
import { formatLeaveYear } from "@/lib/leave-year";
import { CalendarDaysIcon, PlusIcon } from "@heroicons/react/24/outline";
import {
  useApproveLeaveRequest,
  useCancelLeaveRequest,
  useLeaveAllowance,
  useLeaveRequests,
  useRejectLeaveRequest,
} from "@/hooks/use-backstage";
import { LeaveRequestForm } from "@/components/backstage/leave-request-form";
import { StatusPill } from "@/components/backstage/status-pill";
import { BackstagePanel, LoadFailed, PanelAction } from "@/components/backstage/panel";
import { ScopeToggle } from "@/components/backstage/scope-toggle";
import { Stat } from "@/components/backstage/stat";
import { useBackstageAccess } from "@/components/backstage/access";
import { formatDateRange, formatRelative } from "@/components/backstage/format";
import { useToast } from "@/components/ui/toast";
import type { LeaveRequestDTO } from "@/types/backstage";

/** Leave that has started can still be cancelled, but the days already taken come back too. */
export function cancelQuestion(r: Pick<LeaveRequestDTO, "startDate" | "countsToAllowance">, now: Date = new Date()): string {
  if (r.startDate.slice(0, 10) > now.toISOString().slice(0, 10)) return "Cancel this approved leave?";
  return r.countsToAllowance
    ? "This leave has already started. Cancelling it gives back every day of it, including any already taken. Cancel it?"
    : "This leave has already started. Cancel all of it?";
}

export function LeaveTab() {
  const { canApprove } = useBackstageAccess();
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<LeaveRequestDTO | null>(null);
  // Approvers (admin/HR) can switch to the whole team to view + edit anyone's leave.
  const [scope, setScope] = useState<"me" | "all">("me");
  const requests = useLeaveRequests(canApprove ? scope : "me");
  const allowance = useLeaveAllowance();
  const cancelMut = useCancelLeaveRequest();
  const approveMut = useApproveLeaveRequest();
  const rejectMut = useRejectLeaveRequest();

  const toast = useToast();
  const failed = { onError: (e: Error) => toast.error("That didn't go through", e.message) };

  function closeForm() {
    setShowForm(false);
    setEditing(null);
  }

  return (
    <div className="space-y-6">
      <BackstagePanel number="01" title="MY ALLOWANCE">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="Allocated" value={allowance.data?.allocated ?? "—"} suffix="days/yr" />
          <Stat label="Used" value={allowance.data?.used ?? "—"} suffix="days" />
          <Stat label="Pending" value={allowance.data?.pending ?? "—"} suffix="days" />
          <Stat label="Remaining" value={allowance.data?.remaining ?? "—"} suffix="days" accent />
        </div>
        {allowance.data?.periodStart ? (
          <p className="mt-3 font-mono text-[11px] text-[var(--text-3)]">
            Holiday year {formatLeaveYear({ start: allowance.data.periodStart, end: allowance.data.periodEnd })}
            {allowance.data.fromStartDate ? " · from your start date" : ""}
          </p>
        ) : null}
      </BackstagePanel>

      {showForm || editing ? (
        <LeaveRequestForm
          editing={editing ?? undefined}
          onSubmitted={closeForm}
          onCancel={closeForm}
        />
      ) : null}

      {/* Requests list */}
      <BackstagePanel
        number="02"
        title={canApprove && scope === "all" ? "TEAM LEAVE" : "MY LEAVE"}
        bodyClassName="p-0"
        action={
          <>
            {canApprove ? <ScopeToggle value={scope} onChange={setScope} /> : null}
            <PanelAction
              leadingIcon={<PlusIcon className="h-3.5 w-3.5" />}
              onClick={() => {
                setEditing(null);
                setShowForm(true);
              }}
            >
              Request leave
            </PanelAction>
          </>
        }
      >
        {requests.isLoading ? (
          <div className="p-6 text-sm text-[var(--text-3)]">Loading…</div>
        ) : requests.isError ? (
          <LoadFailed what="leave" message={requests.error.message} />
        ) : (requests.data ?? []).length === 0 ? (
          <div className="flex flex-col items-center gap-2 p-10 text-center">
            <CalendarDaysIcon className="h-8 w-8 text-[var(--text-4)]" />
            <p className="text-sm text-[var(--text-3)]">No leave booked yet.</p>
          </div>
        ) : (
          <ul className="divide-y divide-[var(--border-2)]">
            {(requests.data ?? []).map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-4 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--text-1)]">
                    {canApprove && scope === "all" ? (
                      <span className="text-[var(--text-1)]">{r.user.name} · </span>
                    ) : null}
                    {formatDateRange(r.startDate, r.endDate, {
                      halfDayStart: r.halfDayStart,
                      halfDayEnd: r.halfDayEnd,
                    })}{" "}
                    <span className="font-normal text-[var(--text-3)]">
                      · {r.workingDays} {r.workingDays === 1 ? "day" : "days"} · {r.type.toLowerCase()}
                      {r.type === "ANNUAL" && !r.countsToAllowance ? " · not from allowance" : null}
                      {r.type !== "ANNUAL" && r.countsToAllowance ? " · from allowance" : null}
                    </span>
                  </p>
                  {r.reason ? (
                    <p className="mt-0.5 text-xs text-[var(--text-3)]">{r.reason}</p>
                  ) : null}
                  {r.rejectionNote ? (
                    <p className="mt-0.5 text-xs text-[var(--text-3)]">Note: {r.rejectionNote}</p>
                  ) : null}
                  <p className="mt-0.5 text-xs text-[var(--text-4)]">
                    Filed {formatRelative(r.createdAt)}
                    {r.approvedBy && r.status !== "PENDING"
                      ? ` · ${r.status === "REJECTED" ? "rejected" : "approved"} by ${r.approvedBy.name}`
                      : null}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusPill status={r.status} />
                  {canApprove && r.status === "PENDING" ? (
                    <>
                      <button
                        type="button"
                        onClick={() => approveMut.mutate({ id: r.id }, failed)}
                        disabled={approveMut.isPending || rejectMut.isPending}
                        className="rounded-[6px] border border-[var(--brand-300)] bg-[var(--brand-50)] px-2.5 py-1 text-xs font-medium text-[var(--brand-700)] transition hover:bg-[var(--brand-100)] disabled:opacity-60"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => rejectMut.mutate({ id: r.id }, failed)}
                        disabled={approveMut.isPending || rejectMut.isPending}
                        className="rounded-[6px] border border-[var(--border-2)] px-2.5 py-1 text-xs font-medium text-[var(--text-2)] transition hover:bg-[var(--surface-1)] disabled:opacity-60"
                      >
                        Reject
                      </button>
                    </>
                  ) : null}
                  {canApprove || r.status === "PENDING" ? (
                    <button
                      type="button"
                      onClick={() => {
                        setShowForm(false);
                        setEditing(r);
                      }}
                      className="rounded-[6px] border border-[var(--border-2)] px-2.5 py-1 text-xs font-medium text-[var(--text-2)] transition hover:bg-[var(--surface-1)]"
                    >
                      Edit
                    </button>
                  ) : null}
                  {r.status === "PENDING" || r.status === "APPROVED" ? (
                    <button
                      type="button"
                      onClick={() => {
                        // Approved leave can't be un-cancelled, so ask first.
                        if (r.status === "APPROVED" && !window.confirm(cancelQuestion(r))) return;
                        cancelMut.mutate(r.id, failed);
                      }}
                      disabled={cancelMut.isPending}
                      className="rounded-[6px] border border-[var(--border-2)] px-2.5 py-1 text-xs font-medium text-[var(--text-2)] transition hover:bg-[var(--surface-1)] disabled:opacity-60"
                    >
                      Cancel
                    </button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </BackstagePanel>
    </div>
  );
}
