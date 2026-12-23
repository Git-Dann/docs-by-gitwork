"use client";

import { useState } from "react";
import {
  useBackstageTeam,
  useCreateLeaveRequest,
  useUpdateLeaveRequest,
} from "@/hooks/use-backstage";
import { DatePicker } from "@/components/ui/date-picker";
import { useBackstageAccess } from "@/components/backstage/access";
import { BackstageModal } from "@/components/backstage/modal";
import { Button } from "@/components/ui/button";
import type { LeaveRequestDTO, LeaveType } from "@/types/backstage";
import { defaultCountsToAllowance } from "@/lib/leave-allowance";
import { localToday } from "@/lib/my-work/views";

const FORM_ID = "backstage-leave-form";

const LEAVE_TYPES: Array<{ value: LeaveType; label: string }> = [
  { value: "ANNUAL", label: "Annual leave" },
  { value: "SICK", label: "Sick leave" },
  { value: "UNPAID", label: "Unpaid leave" },
  { value: "OTHER", label: "Other" },
];

function todayISO(): string {
  // §430: the person's own calendar day, not UTC's (which is yesterday before 1am in BST).
  return localToday();
}

export function LeaveRequestForm({
  editing,
  onSubmitted,
  onCancel,
}: {
  editing?: LeaveRequestDTO;
  onSubmitted: () => void;
  onCancel: () => void;
}) {
  const create = useCreateLeaveRequest();
  const update = useUpdateLeaveRequest();
  const { canApprove, userId } = useBackstageAccess();
  const team = useBackstageTeam();

  const isEdit = Boolean(editing);
  const [forUserId, setForUserId] = useState<string>(editing?.user.id ?? userId ?? "");
  const [type, setType] = useState<LeaveType>(editing?.type ?? "ANNUAL");
  const [startDate, setStartDate] = useState(editing?.startDate.slice(0, 10) ?? todayISO());
  const [endDate, setEndDate] = useState(editing?.endDate.slice(0, 10) ?? todayISO());
  const [halfDayStart, setHalfDayStart] = useState(editing?.halfDayStart ?? false);
  const [halfDayEnd, setHalfDayEnd] = useState(editing?.halfDayEnd ?? false);
  const [reason, setReason] = useState(editing?.reason ?? "");
  const [counts, setCounts] = useState(editing?.countsToAllowance ?? defaultCountsToAllowance(editing?.type ?? "ANNUAL"));
  // Follows the type until someone ticks or unticks it themselves.
  const [countsTouched, setCountsTouched] = useState(Boolean(editing));
  const [error, setError] = useState<string | null>(null);

  const pending = create.isPending || update.isPending;
  // The "For" picker only matters when an approver files a NEW request for someone else.
  const showMemberPicker = canApprove && !isEdit;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (new Date(endDate) < new Date(startDate)) {
      setError("End date must be on or after start date.");
      return;
    }
    try {
      if (isEdit && editing) {
        await update.mutateAsync({
          id: editing.id,
          input: {
            type,
            startDate,
            endDate,
            halfDayStart,
            halfDayEnd,
            // "" clears it: leaving it out would keep the old reason.
            reason: reason.trim(),
            countsToAllowance: counts,
          },
        });
      } else {
        await create.mutateAsync({
          type,
          startDate,
          endDate,
          halfDayStart,
          halfDayEnd,
          reason: reason.trim() || undefined,
          countsToAllowance: counts,
          // Only send userId when filing on behalf of someone else.
          userId: forUserId && forUserId !== userId ? forUserId : undefined,
        });
      }
      onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit");
    }
  }

  return (
    <BackstageModal
      eyebrow="Backstage"
      title={isEdit ? "Edit leave" : "New leave request"}
      onClose={onCancel}
      // Pinned below the fields. It used to sit inside the scroller, so in the fixed-height
      // dialog it floated wherever the fields ended with empty space under it (Nov 2026).
      footer={
        <div className="flex items-center justify-end gap-3">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form={FORM_ID} variant="primary" loading={pending}>
            {isEdit ? "Save changes" : "Submit request"}
          </Button>
        </div>
      }
    >
      <form id={FORM_ID} onSubmit={handleSubmit}>
        <div className="grid grid-cols-1 gap-4 px-6 py-5 sm:grid-cols-2">
          {showMemberPicker ? (
            <label className="block sm:col-span-2">
              <span className="text-sm font-medium text-[var(--text-2)]">For</span>
              <select
                value={forUserId}
                onChange={(e) => setForUserId(e.target.value)}
                className="app-input mt-1 block w-full"
              >
                {(team.data ?? []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {m.id === userId ? " (me)" : ""}
                  </option>
                ))}
              </select>
              <span className="mt-1 block text-xs text-[var(--text-4)]">
                As an approver you can file leave on behalf of any team member.
              </span>
            </label>
          ) : isEdit && editing ? (
            <p className="text-sm text-[var(--text-3)] sm:col-span-2">
              Editing leave for <span className="font-medium text-[var(--text-1)]">{editing.user.name}</span>
            </p>
          ) : null}

          <label className="block">
            <span className="text-sm font-medium text-[var(--text-2)]">Type</span>
            <select
              value={type}
              onChange={(e) => {
                const next = e.target.value as LeaveType;
                setType(next);
                if (!countsTouched) setCounts(defaultCountsToAllowance(next));
              }}
              className="app-input mt-1 block w-full"
            >
              {LEAVE_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-sm font-medium text-[var(--text-2)]">Start</span>
              <DatePicker
                value={startDate}
                onChange={setStartDate}
                required
                className="mt-1 w-full"
              />
              <label className="mt-1 flex items-center gap-1.5 text-xs text-[var(--text-3)]">
                <input
                  type="checkbox"
                  checked={halfDayStart}
                  onChange={(e) => setHalfDayStart(e.target.checked)}
                />
                Half day
              </label>
            </label>
            <label className="block">
              <span className="text-sm font-medium text-[var(--text-2)]">End</span>
              <DatePicker
                value={endDate}
                onChange={setEndDate}
                required
                min={startDate || undefined}
                className="mt-1 w-full"
              />
              <label className="mt-1 flex items-center gap-1.5 text-xs text-[var(--text-3)]">
                <input
                  type="checkbox"
                  checked={halfDayEnd}
                  onChange={(e) => setHalfDayEnd(e.target.checked)}
                />
                Half day
              </label>
            </label>
          </div>
          <label className="block sm:col-span-2">
            <span className="text-sm font-medium text-[var(--text-2)]">
              Reason <span className="text-[var(--text-4)]">(optional)</span>
            </span>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              maxLength={500}
              className="app-input mt-1 block w-full"
              placeholder="Family commitment, conference, etc."
            />
          </label>

          <label className="flex items-start gap-2.5 rounded-[8px] border border-[var(--border-2)] px-3 py-2.5 sm:col-span-2">
            <input
              type="checkbox"
              checked={counts}
              onChange={(e) => {
                setCounts(e.target.checked);
                setCountsTouched(true);
              }}
              className="mt-0.5"
            />
            <span>
              <span className="block text-sm font-medium text-[var(--text-1)]">Counts towards holiday allowance</span>
              <span className="block text-xs text-[var(--text-3)]">
                Untick for a funeral, compassionate leave, or anything agreed outside the allowance.
              </span>
            </span>
          </label>

          {error ? <p className="text-sm text-red-600 sm:col-span-2">{error}</p> : null}
        </div>
      </form>
    </BackstageModal>
  );
}
