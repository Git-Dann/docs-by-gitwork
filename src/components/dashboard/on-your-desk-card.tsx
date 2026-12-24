"use client";

/**
 * `NN // ON YOUR DESK` on Foundry HQ: your tasks on the left; approvals, sign-offs and who's
 * away on the right.
 *
 * Sections render only when populated, and each is only asked for if the viewer can have it:
 * leave needs `backstage.approve`, expenses need `backstage.expenses` (§486: one flag used to
 * cover both, so an expenses reviewer never saw a claim here).
 */

import Link from "next/link";
import { ArrowRightIcon, CheckIcon, XMarkIcon } from "@heroicons/react/16/solid";
import { cn, formatCurrency, formatDate, taskRef } from "@/lib/format";
import {
  useApproveLeaveRequest,
  useExpenses,
  useLeaveRequests,
  useRejectLeaveRequest,
  useReviewExpense,
} from "@/hooks/use-backstage";
import { useTaskAttention, usePushDailyUpdate, useMyDay, useUpdateTask } from "@/hooks/use-tasks";
import { useToast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { PushConfirmModal } from "@/components/tasks/push-confirm-modal";
import { standupPreviewGroups, standupPushMessage } from "@/lib/standup-preview";
import { LoadFailed } from "@/components/dashboard/tile-parts";
import type { TaskDTO, TaskStatus } from "@/types/tasks";
import { pushTaskToSlack } from "@/lib/api";
import { useProposalList } from "@/hooks/use-proposals";
import { useStaffingAlerts } from "@/hooks/use-backstage";
import { usePermissions } from "@/hooks/use-permissions";
import type { LeaveType, StaffingAlert } from "@/types/backstage";
import { formatDateRange, formatDay } from "@/components/backstage/format";
import { CalendarDaysIcon, GlobeAltIcon } from "@heroicons/react/24/solid";
import { useEffect, useRef, useState } from "react";
import { SkeletonBlock } from "@/components/ui/motion/skeleton";
import { localToday } from "@/lib/my-work/views";

const LEAVE_LABEL: Record<LeaveType, string> = {
  ANNUAL: "Annual leave",
  SICK: "Sick",
  UNPAID: "Unpaid",
  OTHER: "Leave",
};

const SIGN_OFF = ["IN_REVIEW", "PRODUCT_SIGN_OFF", "TECH_SIGN_OFF"];
const SIGN_OFF_LABEL: Record<string, string> = {
  IN_REVIEW: "In review",
  PRODUCT_SIGN_OFF: "Sign-off",
  TECH_SIGN_OFF: "Tech sign-off",
};

const LEAVE_HREF = "/app/backstage?area=approvals";
const EXPENSES_HREF = "/app/backstage?area=expenses";

const APPROVALS_CAP = 4;
const TASKS_CAP = 6;
const SIGNOFF_CAP = 5;
/** Doing and Upcoming open this short; "Show more" takes both to `TASKS_CAP`. */
const SHORT_CAP = 3;
const DESK_EXPANDED_KEY = "foundry.hq.desk.expanded.v1";

interface OnYourDeskCardProps {
  canApproveLeave: boolean;
  canReviewExpenses: boolean;
  canSeeTasks: boolean;
  canSeeSignoff: boolean;
  /** Sequential dashboard number. */
  index: number;
}

export function OnYourDeskCard({ canApproveLeave, canReviewExpenses, canSeeTasks, canSeeSignoff: maySeeSignoff, index }: OnYourDeskCardProps) {
  // A business without Docs or Backstage is refused those reads for good: not a failure to retry.
  const { hasModule } = usePermissions();
  const canSeeSignoff = maySeeSignoff && hasModule("proposals");
  // Tasks — scoped to the current user's assignments. A super admin/admin doesn't
  // want the whole workspace's 242 overdue bleeding into their "On your desk"
  // (that's a Portal-level concern); they want what THEY own.
  const taskAttention = useTaskAttention({ mine: true, enabled: canSeeTasks });
  const overdueTasks = canSeeTasks ? taskAttention.data?.overdue ?? [] : [];
  const doingTasks = canSeeTasks ? taskAttention.data?.doing ?? [] : [];
  const doingCount = canSeeTasks ? taskAttention.data?.doingCount ?? 0 : 0;
  const dueSoonCount = canSeeTasks ? taskAttention.data?.dueSoonCount ?? 0 : 0;
  const overdueTotal = canSeeTasks ? taskAttention.data?.overdueCount ?? overdueTasks.length : 0;

  // Who's away soon.
  const staffingAlerts = useStaffingAlerts();
  const upcomingAlerts = (staffingAlerts.data?.alerts ?? []).filter((a) => {
    const startISO = a.kind === "conflict" ? a.date : a.kind === "holiday" ? a.date : a.startDate;
    return startISO.slice(0, 10) >= localToday(); // §430: local day, not UTC's
  });

  // Quick "Done" on an overdue row, with Undo: the commonest reason a task is overdue on
  // HQ is that it was finished and nobody moved it.
  const updateTask = useUpdateTask();
  const toast = useToast();
  function markDone(id: string, title: string, previous: TaskStatus) {
    updateTask.mutate(
      { id, input: { status: "DONE" } },
      {
        onSuccess: () =>
          toast.undo(`Marked done: ${title}`, async () => {
            await updateTask.mutateAsync({ id, input: { status: previous } });
          }),
      },
    );
  }
  // Doing and Upcoming open short; "Show more" opens both, and the choice is remembered in
  // this browser.
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    try {
      setExpanded(window.localStorage.getItem(DESK_EXPANDED_KEY) === "1");
    } catch {
      /* blocked storage: short lists */
    }
  }, []);
  function toggleExpanded() {
    setExpanded((v) => {
      try {
        window.localStorage.setItem(DESK_EXPANDED_KEY, v ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !v;
    });
  }
  const doingCap = expanded ? TASKS_CAP : SHORT_CAP;
  const upcomingCap = expanded ? TASKS_CAP : SHORT_CAP;

  // Your standup and a single task, to Slack. Both can land in a channel the client reads, so
  // both ask first (§486); the standup uses My Day's own preview.
  const myDay = useMyDay(undefined, { enabled: canSeeTasks });
  const pushUpdate = usePushDailyUpdate();
  const [confirmPhase, setConfirmPhase] = useState<"AM" | "PM" | null>(null);
  const [pushFeedback, setPushFeedback] = useState<{ text: string; ok: boolean } | null>(null);
  const [confirmTask, setConfirmTask] = useState<TaskDTO | null>(null);
  const [pushingTask, setPushingTask] = useState(false);
  // `disabled` only lands after a render, so a fast double-click could post twice.
  const pushing = useRef(false);
  const amPushed = Boolean(myDay.data?.update?.amPushedAt);
  const pmPushed = Boolean(myDay.data?.update?.pmPushedAt);

  async function sendStandup(phase: "AM" | "PM", clientIds?: string[]) {
    if (pushing.current) return;
    pushing.current = true;
    setConfirmPhase(null);
    setPushFeedback(null);
    try {
      const msg = standupPushMessage(phase, await pushUpdate.mutateAsync({ phase, clientIds }));
      setPushFeedback(msg);
      if (msg.ok) setTimeout(() => setPushFeedback((f) => (f === msg ? null : f)), 4000);
    } catch (err) {
      setPushFeedback({ text: err instanceof Error ? err.message : "Push failed", ok: false });
    } finally {
      pushing.current = false;
    }
  }

  async function sendTask(task: TaskDTO) {
    if (pushing.current) return;
    pushing.current = true;
    setPushingTask(true);
    try {
      await pushTaskToSlack(task.id);
      toast.success("Posted to Slack", task.title);
      setConfirmTask(null);
    } catch (err) {
      toast.error("Couldn't post to Slack", err instanceof Error ? err.message : undefined);
    } finally {
      pushing.current = false;
      setPushingTask(false);
    }
  }

  // Approvals — leave + expenses pending.
  // "team" is the scope HQ's own tiles ask with, so one request serves both.
  const leaveQuery = useLeaveRequests("team", "PENDING", { enabled: canApproveLeave });
  const expensesQuery = useExpenses("team", "SUBMITTED", { enabled: canReviewExpenses });
  const leave = canApproveLeave && Array.isArray(leaveQuery.data) ? leaveQuery.data : [];
  const expenses = canReviewExpenses && Array.isArray(expensesQuery.data) ? expensesQuery.data : [];
  const approveLeave = useApproveLeaveRequest();
  const rejectLeave = useRejectLeaveRequest();
  const reviewExpense = useReviewExpense();
  const failed = { onError: (e: Error) => toast.error("That didn't go through", e.message) };
  const approvalsBusy =
    approveLeave.isPending || rejectLeave.isPending || reviewExpense.isPending;

  // Sign-offs — proposals awaiting review / sign-off.
  const proposalQuery = useProposalList({}, { enabled: canSeeSignoff });
  const awaitingSignoff = canSeeSignoff
    ? (proposalQuery.data?.proposals ?? []).filter((p) => SIGN_OFF.includes(p.status))
    : [];

  const hasTasks = overdueTasks.length > 0 || doingTasks.length > 0 || dueSoonCount > 0;
  const hasApprovals = leave.length + expenses.length > 0;
  const hasSignoff = awaitingSignoff.length > 0;
  const hasUpcoming = upcomingAlerts.length > 0;
  const hasAnything = hasTasks || hasApprovals || hasSignoff || hasUpcoming;

  const sources = [
    { on: canSeeTasks, q: taskAttention, what: "your tasks" },
    { on: canApproveLeave, q: leaveQuery, what: "leave requests" },
    { on: canReviewExpenses, q: expensesQuery, what: "expenses" },
    { on: canSeeSignoff, q: proposalQuery, what: "sign-offs" },
    { on: hasModule("backstage"), q: staffingAlerts, what: "who's away" },
  ].filter((x) => x.on);
  const missing = sources.filter((x) => x.q.isError && !x.q.data);

  if (!hasAnything && sources.some((x) => x.q.isPending)) return <SkeletonBlock />;

  const failedNote =
    missing.length > 0 ? (
      <LoadFailed
        what={missing.length > 1 ? `${missing.slice(0, -1).map((x) => x.what).join(", ")} and ${missing[missing.length - 1].what}` : missing[0].what}
        retrying={missing.some((x) => x.q.isFetching)}
        onRetry={() => missing.forEach((x) => void x.q.refetch())}
      />
    ) : null;

  return (
    <section className="widget-card" data-hq-card="desk">
      <div className="widget-header">
        <span className="widget-header__label">
          <span className="widget-header__label--number">{String(index).padStart(2, "0")}</span>
          {" // ON YOUR DESK"}
        </span>
        <span
          className="widget-header__status"
          style={{ fontFamily: "var(--font-mono)" }}
        >
          {[
            hasTasks ? `${doingCount} doing` : null,
            hasTasks && overdueTotal > 0 ? `${overdueTotal} overdue` : null,
            hasApprovals ? `${leave.length + expenses.length} to approve` : null,
            hasSignoff ? `${awaitingSignoff.length} sign-off` : null,
            hasUpcoming ? `${upcomingAlerts.length} upcoming` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>

      {failedNote}
      {!hasAnything && !failedNote ? (
        <p className="widget-body text-sm text-[var(--text-3)]">
          Nothing waiting on you: no overdue tasks, approvals or sign-offs.
        </p>
      ) : null}

      {hasAnything ? (
      /* Two columns when there is something on both sides (§282): your tasks on the left,
          approvals, sign-offs and who's away on the right. Full-width, one column of rows
          stretched each task to 1,800px with its date at the far end. */
      <div
        className={cn(
          "widget-body grid min-h-0 flex-1 grid-cols-1 items-start gap-x-8 gap-y-5 overflow-y-auto",
          hasTasks && (hasApprovals || hasSignoff || hasUpcoming) && "lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]",
        )}
      >
        {/* ─── Tasks ──────────────────────────────────────────────────────── */}
        {/* One column for everything about your tasks: the header, then overdue, then doing. As
            separate grid children they used to spread across both columns. */}
        {hasTasks ? (
          <div className="min-w-0 space-y-4">
          <div>
            <SectionHeader title="Tasks" href="/app/portal" hrefLabel="Open Portal" />
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
              <span className="text-[var(--text-4)]">Your standup</span>
              {(["AM", "PM"] as const).map((phase) => (
                <button
                  key={phase}
                  type="button"
                  onClick={() => setConfirmPhase(phase)}
                  disabled={pushUpdate.isPending || !myDay.data}
                  className="rounded-[6px] border border-[var(--border-2)] bg-white px-2 py-0.5 font-medium text-[var(--text-2)] transition hover:bg-[var(--surface-1)] disabled:opacity-40"
                  title={phase === "AM" ? "Review and post what you're doing today to each client's Slack channel" : "Review and post what you did today to each client's Slack channel"}
                >
                  {pushUpdate.isPending && pushUpdate.variables?.phase === phase
                    ? "Posting…"
                    : `${(phase === "AM" ? amPushed : pmPushed) ? "Post again" : "Post"} ${phase}`}
                </button>
              ))}
              {pushFeedback ? (
                <span role="status" className={pushFeedback.ok ? "text-[var(--success-text)]" : "text-[var(--text-3)]"}>{pushFeedback.text}</span>
              ) : null}
            </div>
          </div>
        {overdueTasks.length === 0 && doingTasks.length === 0 ? (
          <p className="text-xs text-[var(--text-3)]">
            Nothing overdue or in progress. {dueSoonCount} {dueSoonCount === 1 ? "task" : "tasks"} due in the next 7 days.
          </p>
        ) : null}
        {overdueTasks.length > 0 ? (
          <div className="space-y-1.5">
            <p
              className="text-[10px] font-medium uppercase tracking-[0.8px] text-red-600"
              style={{ fontFamily: "var(--font-mono)" }}
            >
              Overdue ({overdueTotal})
            </p>
            {overdueTasks.slice(0, TASKS_CAP).map((t) => (
              <div
                key={t.id}
                className="flex items-center gap-2 rounded-[8px] border border-[var(--danger-100)] bg-red-50/50 px-3 py-2 transition hover:bg-red-50"
              >
                <TaskLink task={t} overdue />
                  <button
                    type="button"
                    onClick={() => markDone(t.id, t.title, t.status)}
                    disabled={updateTask.isPending}
                    title="Mark this task done"
                    aria-label={`Mark ${t.title} done`}
                    className="inline-flex shrink-0 items-center gap-1 rounded-[5px] border border-[var(--border-2)] bg-[var(--surface-0)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-2)] transition hover:border-[var(--success-500)] hover:text-[var(--success-text)] disabled:opacity-50"
                  >
                    <CheckIcon className="h-3 w-3" />
                    Done
                  </button>
              </div>
            ))}
            {overdueTotal > TASKS_CAP ? (
              <p className="text-center text-[11px] text-[var(--text-4)]">
                +{overdueTotal - TASKS_CAP} more overdue
              </p>
            ) : null}
          </div>
        ) : null}

        {doingTasks.length > 0 ? (
          <div className="space-y-1.5">
            <p
              className="text-[10px] font-medium uppercase tracking-[0.8px] text-[var(--text-4)]"
              style={{ fontFamily: "var(--font-mono)" }}
            >
              Doing ({doingCount})
            </p>
            {doingTasks.slice(0, doingCap).map((t) => (
                <div
                  key={t.id}
                  className="flex items-center gap-2 rounded-[8px] border border-[var(--border-2)] bg-white px-3 py-2 transition hover:bg-[var(--surface-1)]"
                >
                  <TaskLink task={t} />
                  <button
                    type="button"
                    onClick={() => setConfirmTask(t)}
                    title={`Post this task to ${t.client.name}'s Slack channel`}
                    aria-label={`Post ${t.title} to Slack`}
                    className="shrink-0 rounded-[6px] border border-[var(--border-2)] bg-white px-2 py-0.5 text-[10px] font-medium text-[var(--text-2)] transition hover:bg-[var(--surface-1)]"
                  >
                    To Slack
                  </button>
                </div>
            ))}
            <ShowMore total={doingCount} listed={doingTasks.length} expanded={expanded} onToggle={toggleExpanded} what="in progress" />
          </div>
        ) : null}
          </div>
        ) : null}

        {hasApprovals || hasSignoff || hasUpcoming ? (
        <div className="min-w-0 space-y-5">
        {/* ─── Approvals ──────────────────────────────────────────────────── */}
        {hasApprovals ? (
          <SectionHeader title="Approvals" href={leave.length > 0 ? LEAVE_HREF : EXPENSES_HREF} hrefLabel="Backstage" />
        ) : null}
        {leave.length > 0 ? (
          <div className="space-y-1.5">
            <p
              className="text-[10px] font-medium uppercase tracking-[0.8px] text-[var(--text-4)]"
              style={{ fontFamily: "var(--font-mono)" }}
            >
              Leave
            </p>
            {leave.slice(0, APPROVALS_CAP).map((l) => (
              <div
                key={l.id}
                className="flex items-center gap-2 rounded-[8px] border border-[var(--border-2)] bg-white px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-[var(--text-1)]">
                    {l.user.name}
                  </p>
                  <p className="truncate text-[11px] text-[var(--text-4)]">
                    {LEAVE_LABEL[l.type]} · {formatDate(l.startDate)}–{formatDate(l.endDate)} · {l.workingDays}d
                  </p>
                </div>
                <ActionBtns
                  what={`${l.user.name}'s leave`}
                  disabled={approvalsBusy}
                  onApprove={() => approveLeave.mutate({ id: l.id }, failed)}
                  onReject={() => rejectLeave.mutate({ id: l.id }, failed)}
                />
              </div>
            ))}
            <MoreLink n={leave.length - APPROVALS_CAP} what="to approve" href={LEAVE_HREF} />
          </div>
        ) : null}
        {expenses.length > 0 ? (
          <div className="space-y-1.5">
            <p
              className="text-[10px] font-medium uppercase tracking-[0.8px] text-[var(--text-4)]"
              style={{ fontFamily: "var(--font-mono)" }}
            >
              Expenses
            </p>
            {expenses.slice(0, APPROVALS_CAP).map((x) => (
              <div
                key={x.id}
                className="flex items-center gap-2 rounded-[8px] border border-[var(--border-2)] bg-white px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-[var(--text-1)]">
                    {x.user.name} · <span className="tabular-nums">{formatCurrency(x.amount, x.currency)}</span>
                  </p>
                  <p className="truncate text-[11px] text-[var(--text-4)]">
                    {x.vendor ? `${x.vendor} · ` : ""}
                    {x.category.toLowerCase()}
                  </p>
                </div>
                <ActionBtns
                  what={`${x.user.name}'s expense`}
                  disabled={approvalsBusy}
                  onApprove={() => reviewExpense.mutate({ id: x.id, status: "APPROVED" }, failed)}
                  onReject={() => reviewExpense.mutate({ id: x.id, status: "REJECTED" }, failed)}
                />
              </div>
            ))}
            <MoreLink n={expenses.length - APPROVALS_CAP} what="to review" href={EXPENSES_HREF} />
          </div>
        ) : null}

        {/* ─── Sign-offs ──────────────────────────────────────────────────── */}
        {hasSignoff ? (
          <SectionHeader title="Sign-offs" href="/app/docs" hrefLabel="Docs" />
        ) : null}
        {awaitingSignoff.length > 0 ? (
          <div className="space-y-1.5">
            {awaitingSignoff.slice(0, SIGNOFF_CAP).map((p) => (
              <Link
                key={p.id}
                href={`/app/docs/${p.id}`}
                className="flex items-center justify-between gap-2 rounded-[8px] border border-[var(--border-2)] bg-white px-3 py-2 transition hover:bg-[var(--surface-1)]"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[var(--text-1)]" title={p.title}>{p.title}</p>
                  {p.clientName ? (
                    <p className="truncate text-[11px] text-[var(--text-4)]">{p.clientName}</p>
                  ) : null}
                </div>
                <span className="shrink-0 rounded-[4px] bg-purple-50 px-1.5 py-0.5 text-[10px] font-medium text-purple-700">
                  {SIGN_OFF_LABEL[p.status] ?? p.status.replace(/_/g, " ")}
                </span>
              </Link>
            ))}
            <MoreLink n={awaitingSignoff.length - SIGNOFF_CAP} what="waiting" href="/app/docs" />
          </div>
        ) : null}

        {/* ─── Upcoming ── */}
        {hasUpcoming ? (
          <SectionHeader title="Upcoming" href="/app/backstage" hrefLabel="Backstage" />
        ) : null}
        {hasUpcoming ? (
          <ul className="space-y-1.5">
            {upcomingAlerts.slice(0, upcomingCap).map((a, i) => (
              <li key={i}>
                <UpcomingRow alert={a} />
              </li>
            ))}
          </ul>
        ) : null}
        {hasUpcoming ? (
          <ShowMore total={upcomingAlerts.length} listed={upcomingAlerts.length} expanded={expanded} onToggle={toggleExpanded} what="upcoming" />
        ) : null}
        </div>
        ) : null}
      </div>
      ) : null}

      <PushConfirmModal
        phase={confirmPhase}
        groups={myDay.data ? standupPreviewGroups(confirmPhase, myDay.data) : []}
        note=""
        weekPlan=""
        sending={pushUpdate.isPending}
        onCancel={() => setConfirmPhase(null)}
        onSend={(clientIds) => confirmPhase && void sendStandup(confirmPhase, clientIds)}
      />
      <Modal open={confirmTask !== null} onClose={() => setConfirmTask(null)} title="Post this task to Slack" panelClassName="w-full max-w-md">
        {confirmTask ? (
          <div className="p-5">
            <p className="text-sm leading-6 text-[var(--text-2)]">
              Posts <span className="font-medium text-[var(--text-1)]">{confirmTask.title}</span> as a card in{" "}
              {confirmTask.client.name}&rsquo;s Slack channel. If their only linked channel is shared with them, they&rsquo;ll see it.
            </p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Button type="button" variant="tertiary" onClick={() => setConfirmTask(null)} disabled={pushingTask}>
                Cancel
              </Button>
              <Button type="button" variant="primary" loading={pushingTask} onClick={() => void sendTask(confirmTask)}>
                Post to Slack
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </section>
  );
}

/** Compact row for a single staffing alert — leave / holiday / conflict. */
function UpcomingRow({ alert }: { alert: StaffingAlert }) {
  if (alert.kind === "leave") {
    return (
      <div className="flex items-start gap-2 rounded-[6px] border border-[var(--border-2)] bg-white px-2.5 py-1.5">
        <CalendarDaysIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
        <p className="text-xs text-[var(--text-1)]">
          <span className="font-medium">{alert.user.name}</span>{" "}
          <span className="text-[var(--text-4)]">
            on leave · {formatDateRange(alert.startDate, alert.endDate)}
          </span>
        </p>
      </div>
    );
  }
  if (alert.kind === "holiday") {
    return (
      <div className="flex items-start gap-2 rounded-[6px] border border-[var(--border-2)] bg-white px-2.5 py-1.5">
        <GlobeAltIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-500" />
        <div className="min-w-0 flex-1">
          <p className="text-xs text-[var(--text-1)]">
            <span className="font-medium">{alert.country} holiday</span>{" "}
            <span className="text-[var(--text-4)]">· {alert.name} · {formatDay(alert.date)}</span>
          </p>
          {alert.affectedMembers.length > 0 ? (
            <p className="truncate text-[10px] text-[var(--text-4)]">
              Affects: {alert.affectedMembers.map((m) => m.name).join(", ")}
            </p>
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-start gap-2 rounded-[6px] border border-red-200 bg-red-50 px-2.5 py-1.5">
      <CalendarDaysIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-500" />
      <p className="text-xs text-[var(--text-1)]">
        <span className="font-medium">Conflict</span>{" "}
        <span className="text-[var(--text-4)]">
          · {alert.users.map((u) => u.name).join(" + ")} off on {formatDay(alert.date)}
        </span>
      </p>
    </div>
  );
}

/**
 * A task on the Desk, opening on its board. On a phone the client and date go under the title:
 * on one line with the ID and a button they left the title no room at all (§486).
 */
function TaskLink({ task, overdue = false }: { task: TaskDTO; overdue?: boolean }) {
  return (
    <Link
      href={`/app/portal/${task.client.slug}/tasks?task=${encodeURIComponent(task.id)}`}
      className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-2"
    >
      <span
        className="hidden shrink-0 text-[10px] text-[var(--text-4)] sm:inline"
        style={{ fontFamily: "var(--font-mono)" }}
      >
        {taskRef(task.id)}
      </span>
      <span className="block truncate text-sm font-medium text-[var(--text-1)]" title={task.title}>
        {task.title}
      </span>
      <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-[var(--text-4)] sm:flex-1 sm:shrink-0 sm:basis-auto">
        <span className="truncate sm:max-w-40">{task.client.name}</span>
        {task.dueDate ? (
          <span className={cn("ml-auto shrink-0 tabular-nums", overdue && "font-medium text-red-600")}>{formatDate(task.dueDate)}</span>
        ) : null}
      </span>
    </Link>
  );
}

/**
 * The foot of a list that opens short: one line, never two. Short, it offers the rest; open, it
 * says what still isn't listed and closes again.
 */
function ShowMore({
  total,
  listed,
  expanded,
  onToggle,
  what,
}: {
  total: number;
  /** How many the page holds; the server sends the first few of a long list. */
  listed: number;
  expanded: boolean;
  onToggle: () => void;
  what: string;
}) {
  if (Math.min(total, listed) <= SHORT_CAP) {
    return total > listed ? <p className="text-center text-[11px] text-[var(--text-4)]">+{total - listed} more {what}</p> : null;
  }
  const beyond = total - Math.min(listed, TASKS_CAP);
  return (
    <p className="text-center text-[11px] text-[var(--text-4)]">
      {expanded && beyond > 0 ? `+${beyond} more ${what} · ` : null}
      <button type="button" onClick={onToggle} aria-expanded={expanded} className="text-[var(--brand-700)] hover:underline">
        {expanded ? "Show fewer" : `Show ${Math.min(listed, TASKS_CAP) - SHORT_CAP} more ${what}`}
      </button>
    </p>
  );
}

/** "+3 more to approve", linked to where the rest are. Nothing when the list is all there. */
function MoreLink({ n, what, href }: { n: number; what: string; href: string }) {
  if (n <= 0) return null;
  return (
    <Link href={href} className="block text-center text-[11px] text-[var(--brand-700)] hover:underline">
      +{n} more {what}
    </Link>
  );
}

function SectionHeader({
  title,
  href,
  hrefLabel,
}: {
  title: string;
  href: string;
  hrefLabel: string;
}) {
  return (
    <div className="flex items-baseline justify-between border-b border-[var(--border-3)] pb-1.5">
      <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--text-2)]">
        {title}
      </h2>
      <Link
        href={href}
        className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--text-4)] transition-colors hover:text-[var(--brand-700)]"
      >
        {hrefLabel} <ArrowRightIcon className="h-3 w-3" />
      </Link>
    </div>
  );
}

function ActionBtns({
  what,
  onApprove,
  onReject,
  disabled,
}: {
  /** Whose request, for a screen reader: "Alex Smith's leave". */
  what: string;
  onApprove: () => void;
  onReject: () => void;
  disabled: boolean;
}) {
  return (
    <div className="flex shrink-0 items-center gap-1">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onApprove();
        }}
        disabled={disabled}
        title="Approve"
        aria-label={`Approve ${what}`}
        className="flex h-6 w-6 items-center justify-center rounded-[6px] border border-emerald-300 bg-emerald-50 text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50"
      >
        <CheckIcon className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onReject();
        }}
        disabled={disabled}
        title="Reject"
        aria-label={`Reject ${what}`}
        className="flex h-6 w-6 items-center justify-center rounded-[6px] border border-red-200 bg-white text-red-600 transition hover:bg-red-50 disabled:opacity-50"
      >
        <XMarkIcon className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
