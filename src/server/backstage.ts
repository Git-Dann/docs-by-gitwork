import { prisma } from "@/lib/prisma";
import { bytesForPrisma } from "@/lib/prisma-bytes";
import { dispatchNotification } from "@/server/notifications";
import type { Prisma } from "@prisma/client";
import {
  type EffectiveUser,
  ForbiddenError,
  canApproveBackstage,
  canManageExpenses,
  canManageHr,
  canReviewExpenses,
} from "@/server/auth/effective-user";
import { isAtLeast, normalizeOverrides } from "@/types/auth";
import { recomputeMember } from "@/server/permissions";
import { seedAccountUserWhere, isSeedAccount } from "@/server/seed-accounts";
import { isNonWorkingDay, getHolidaysForCountry } from "@/server/backstage-holidays";
import {
  sendWorkspaceEmail,
  listExpenseReviewerEmails,
  escapeHtml,
} from "@/server/email";
import type {
  LeaveRequestDTO,
  ExpenseDTO,
  LeaveAllowanceDTO,
  StaffingAlert,
  StaffingAlertsResponse,
  BackstageMember,
  CalendarMonth,
  CalendarDay,
  CalendarLeaveBar,
  LeaveType,
  LeaveStatus,
  ExpenseStatus,
  ExpenseCategory,
} from "@/types/backstage";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import {
  assertLooksAfterLeaveOf,
  gitworkUserFilter,
  isGitworkUser,
  leaveApproverUserIds,
  staffFactsByUser,
  staffOnlyView,
} from "@/server/backstage-people";
import { leaveYearFor } from "@/lib/leave-year";
import { currentPlacementWhere } from "@/lib/staff";
import { COUNTS_TO_ALLOWANCE_WHERE, countsToAllowance, defaultCountsToAllowance } from "@/lib/leave-allowance";

// ─── Helpers ─────────────────────────────────────────────────────────────

type LeaveRow = Prisma.LeaveRequestGetPayload<{
  include: {
    user: { select: { id: true; name: true; email: true; avatarUrl: true } };
    approvedBy: { select: { id: true; name: true; email: true } };
  };
}>;

type ExpenseRow = Prisma.ExpenseGetPayload<{
  include: {
    user: { select: { id: true; name: true; email: true; avatarUrl: true } };
    reviewedBy: { select: { id: true; name: true; email: true } };
  };
}>;

function toIsoDate(d: Date): string {
  return d.toISOString();
}

// Iterate every UTC-midnight day in [start, end] inclusive.
function eachDay(start: Date, end: Date): Date[] {
  const out: Date[] = [];
  const cur = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
  const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()));
  while (cur <= last) {
    out.push(new Date(cur));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

// Working days in a leave request: excludes weekends + bank holidays of the
// user's country. Half-day starts/ends each subtract 0.5 day.
function computeWorkingDays(
  startDate: Date,
  endDate: Date,
  halfDayStart: boolean,
  halfDayEnd: boolean,
  countryCode: string,
): number {
  const days = eachDay(startDate, endDate);
  const working = days.map((d) => !isNonWorkingDay(d, countryCode));
  let count = working.filter(Boolean).length;
  if (count === 0) return 0;
  if (days.length === 1) {
    // One day: either half flag makes it a half day. Both flags on one day still means half a
    // day, not none; and halfDayEnd alone used to be ignored here, counting a full day.
    if (halfDayStart || halfDayEnd) count -= 0.5;
    return Math.max(0, count);
  }
  // A half day only comes off a day that was counted (§430): a "half day" on a Saturday start
  // or a bank-holiday end used to take half a day from the next working day's allowance.
  if (halfDayStart && working[0]) count -= 0.5;
  if (halfDayEnd && working[working.length - 1]) count -= 0.5;
  return Math.max(0, count);
}

/** Exported only so the half-day arithmetic can be unit-tested. */
export const computeWorkingDaysForTest = computeWorkingDays;

/** A leave edit that makes no sense (the end before the start). `fromError` sends `status`. */
export class LeaveInputError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = "LeaveInputError";
  }
}

function displayName(u: { name: string | null; email: string }): string {
  return u.name?.trim() ? u.name : u.email;
}

// Workspace-wide holiday countries (ISO-3166-1 alpha-2). These drive which
// countries' public/religious holidays appear on the team calendar + staffing
// alerts FOR EVERYONE — independent of where each member is based. Defaults to
// UK + Pakistan when unset or malformed.
const DEFAULT_HOLIDAY_COUNTRIES = ["GB", "PK"];

function parseHolidayCountries(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    const codes = raw
      .filter((x): x is string => typeof x === "string" && x.trim().length === 2)
      .map((s) => s.trim().toUpperCase());
    if (codes.length > 0) return Array.from(new Set(codes));
  }
  return DEFAULT_HOLIDAY_COUNTRIES;
}

async function getWorkspaceHolidayCountries(workspaceId: string): Promise<string[]> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { holidayCountries: true },
  });
  return parseHolidayCountries(ws?.holidayCountries);
}

function leaveRowToDTO(row: LeaveRow, countryCode: string): LeaveRequestDTO {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    user: {
      id: row.user.id,
      name: displayName(row.user),
      avatarUrl: row.user.avatarUrl,
    },
    type: row.type as LeaveType,
    startDate: toIsoDate(row.startDate),
    endDate: toIsoDate(row.endDate),
    halfDayStart: row.halfDayStart,
    halfDayEnd: row.halfDayEnd,
    countsToAllowance: countsToAllowance(row),
    workingDays: computeWorkingDays(
      row.startDate,
      row.endDate,
      row.halfDayStart,
      row.halfDayEnd,
      countryCode,
    ),
    reason: row.reason,
    status: row.status as LeaveStatus,
    approvedBy: row.approvedBy
      ? { id: row.approvedBy.id, name: displayName(row.approvedBy) }
      : null,
    approvedAt: row.approvedAt ? toIsoDate(row.approvedAt) : null,
    rejectionNote: row.rejectionNote,
    createdAt: toIsoDate(row.createdAt),
    updatedAt: toIsoDate(row.updatedAt),
  };
}

// The DTO only needs to know whether each receipt column holds bytes, so a list can pass
// booleans instead of the bytes themselves (§430).
type ExpenseDTOSource = Omit<ExpenseRow, "receiptImage" | "receiptThumb"> & {
  receiptImage: unknown;
  receiptThumb: unknown;
};

/** Every Expense column except the two receipt byte columns (§430). */
const EXPENSE_FIELDS_WITHOUT_BYTES = {
  id: true,
  workspaceId: true,
  userId: true,
  amount: true,
  currency: true,
  category: true,
  vendor: true,
  occurredOn: true,
  notes: true,
  receiptMime: true,
  status: true,
  reviewedById: true,
  reviewedAt: true,
  reviewNote: true,
  createdAt: true,
  updatedAt: true,
  user: { select: { id: true, name: true, email: true, avatarUrl: true } },
  reviewedBy: { select: { id: true, name: true, email: true } },
} satisfies Prisma.ExpenseSelect;

/**
 * Load expenses without their receipt bytes (§430): a list of 50 used to carry every full
 * receipt image. Which rows hold an image or a thumb is asked separately, by id only.
 */
async function findExpensesWithoutBytes(
  args: Omit<Prisma.ExpenseFindManyArgs, "select" | "include">,
): Promise<ExpenseDTOSource[]> {
  const rows = await prisma.expense.findMany({ ...args, select: EXPENSE_FIELDS_WITHOUT_BYTES });
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [withImage, withThumb] = await Promise.all([
    prisma.expense.findMany({ where: { id: { in: ids }, receiptImage: { not: null } }, select: { id: true } }),
    prisma.expense.findMany({ where: { id: { in: ids }, receiptThumb: { not: null } }, select: { id: true } }),
  ]);
  const imageIds = new Set(withImage.map((r) => r.id));
  const thumbIds = new Set(withThumb.map((r) => r.id));
  return rows.map((r) => ({ ...r, receiptImage: imageIds.has(r.id), receiptThumb: thumbIds.has(r.id) }));
}

function expenseRowToDTO(row: ExpenseDTOSource): ExpenseDTO {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    user: {
      id: row.user.id,
      name: displayName(row.user),
      avatarUrl: row.user.avatarUrl,
    },
    amount: Number(row.amount),
    currency: row.currency,
    category: row.category as ExpenseCategory,
    vendor: row.vendor,
    occurredOn: toIsoDate(row.occurredOn),
    notes: row.notes,
    hasReceipt: Boolean(row.receiptImage || row.receiptThumb),
    receiptResolved: !row.receiptImage && Boolean(row.receiptThumb),
    status: row.status as ExpenseStatus,
    reviewedBy: row.reviewedBy
      ? { id: row.reviewedBy.id, name: displayName(row.reviewedBy) }
      : null,
    reviewedAt: row.reviewedAt ? toIsoDate(row.reviewedAt) : null,
    reviewNote: row.reviewNote,
    createdAt: toIsoDate(row.createdAt),
    updatedAt: toIsoDate(row.updatedAt),
  };
}

// ─── Leave ───────────────────────────────────────────────────────────────

export async function listLeaveRequests(
  user: EffectiveUser,
  opts: {
    scope?: "me" | "team" | "all";
    status?: LeaveStatus;
    limit?: number;
    cursor?: string;
  } = {},
): Promise<LeaveRequestDTO[]> {
  const scope = opts.scope ?? "me";
  // Team/all visibility is admins + approvers only. This used to throw for
  // `all` but fall THROUGH for `team` — and because a non-"me" scope drops the
  // userId filter entirely, any authenticated member could call
  // `GET /api/backstage/leave?scope=team` and read every teammate's leave dates,
  // type and notes. Both non-me scopes are now gated, which is what the comment
  // always claimed.
  if (scope !== "me" && !canApproveBackstage(user)) {
    throw new ForbiddenError("Cannot view other people's leave requests");
  }

  const where: Prisma.LeaveRequestWhereInput = { workspaceId: user.workspaceId };
  if (scope === "me") where.userId = user.id;
  // A staff-only approver (People & office) sees Gitwork staff's leave, not developers'.
  else if (await staffOnlyView(user)) Object.assign(where, await gitworkUserFilter(user));
  if (opts.status) where.status = opts.status;

  const rows = await prisma.leaveRequest.findMany({
    where,
    orderBy: [{ startDate: "desc" }, { createdAt: "desc" }],
    take: opts.limit ?? 50,
    include: {
      user: { select: { id: true, name: true, email: true, avatarUrl: true } },
      approvedBy: { select: { id: true, name: true, email: true } },
    },
  });

  // Look up country codes per user in one batch — small workspace, simple query.
  const userIds = Array.from(new Set(rows.map((r) => r.userId)));
  // includes-archived: resolving the country for EXISTING leave rows, which are history. A
  // leaver's past leave must still render with the right holidays.
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId: user.workspaceId, userId: { in: userIds } },
    select: { userId: true, countryCode: true },
  });
  const countryByUser = new Map(members.map((m) => [m.userId, m.countryCode]));

  return rows.map((r) => leaveRowToDTO(r, countryByUser.get(r.userId) ?? "GB"));
}

export async function getLeaveRequest(
  user: EffectiveUser,
  id: string,
): Promise<LeaveRequestDTO> {
  const row = await prisma.leaveRequest.findFirst({
    where: { id, workspaceId: user.workspaceId },
    include: {
      user: { select: { id: true, name: true, email: true, avatarUrl: true } },
      approvedBy: { select: { id: true, name: true, email: true } },
    },
  });
  if (!row) throw new ForbiddenError("Leave request not found");

  // Staff can only fetch their own; approvers/admins can fetch anyone.
  if (row.userId !== user.id && !canApproveBackstage(user)) {
    throw new ForbiddenError("Cannot view another user's leave");
  }
  await assertLooksAfterLeaveOf(user, row.userId);

  const member = await prisma.workspaceMember.findFirst({
    where: { workspaceId: user.workspaceId, userId: row.userId },
    select: { countryCode: true },
  });
  return leaveRowToDTO(row, member?.countryCode ?? "GB");
}

export async function createLeaveRequest(
  user: EffectiveUser,
  input: {
    type: LeaveType;
    startDate: string;
    endDate: string;
    halfDayStart?: boolean;
    halfDayEnd?: boolean;
    reason?: string;
    countsToAllowance?: boolean;
    userId?: string; // admin-only: file on behalf of another user
  },
): Promise<LeaveRequestDTO> {
  const targetUserId =
    input.userId && input.userId !== user.id
      ? (canApproveBackstage(user)
          ? input.userId
          : (() => {
              throw new ForbiddenError("Cannot file leave for another user");
            })())
      : user.id;
  await assertLooksAfterLeaveOf(user, targetUserId);

  const row = await prisma.leaveRequest.create({
    data: {
      workspaceId: user.workspaceId,
      userId: targetUserId,
      type: input.type,
      startDate: new Date(input.startDate),
      endDate: new Date(input.endDate),
      halfDayStart: input.halfDayStart ?? false,
      countsToAllowance: input.countsToAllowance ?? defaultCountsToAllowance(input.type),
      halfDayEnd: input.halfDayEnd ?? false,
      reason: input.reason,
      status: "PENDING",
    },
    include: {
      user: { select: { id: true, name: true, email: true, avatarUrl: true } },
      approvedBy: { select: { id: true, name: true, email: true } },
    },
  });

  const member = await prisma.workspaceMember.findFirst({
    where: { workspaceId: user.workspaceId, userId: targetUserId },
    select: { countryCode: true },
  });
  const dto = leaveRowToDTO(row, member?.countryCode ?? "GB");
  // Fire-and-forget notification to approvers. Don't block the request on email failures.
  void notifyLeaveSubmitted(user.workspaceId, dto, targetUserId).catch((err: unknown) =>
    console.error("[backstage] notifyLeaveSubmitted failed", err),
  );
  // Admins always; a staff-only approver only for a non-developer's leave.
  const approverIds = await leaveApproverUserIds(user.workspaceId, targetUserId);
  dispatchNotification({
    event: "backstage.leave_submitted",
    workspaceId: user.workspaceId,
    actorId: user.id,
    target: { kind: "users", userIds: approverIds },
    title: `${dto.user.name ?? "A teammate"} requested leave`,
    titleForCount: (n) =>
      n === 1
        ? `${dto.user.name ?? "A teammate"} requested leave`
        : `${n} leave requests awaiting approval`,
    // Straight to the queue — this notice is only sent to approvers, and landing
    // them on the Backstage overview left the request with nowhere to be actioned.
    actionUrl: "/app/backstage?area=approvals",
    groupKey: "backstage.leave_submitted",
  });
  return dto;
}

/**
 * Where an approver acts on a request. Absolute, because a relative href in an email goes
 * nowhere; it opens the approvals tab, and sign-in brings them back to it.
 */
export function approvalsUrl(): string {
  return `${(process.env.NEXT_PUBLIC_APP_URL ?? "https://foundry.gitwork.co.uk").replace(/\/+$/, "")}/app/backstage?area=approvals`;
}

export async function notifyLeaveSubmitted(
  workspaceId: string,
  lr: LeaveRequestDTO,
  excludeUserId: string,
): Promise<void> {
  // Email only for Gitwork staff's leave. A developer's request still reaches the approvals
  // queue and the bell; it just doesn't fill the approvers' inboxes (§410).
  if (!(await isGitworkUser(workspaceId, excludeUserId))) return;
  const ids = await leaveApproverUserIds(workspaceId, excludeUserId);
  if (ids.length === 0) return;
  const approvers = (
    await prisma.user.findMany({ where: { id: { in: ids } }, select: { email: true } })
  ).map((u) => u.email);
  const requester = escapeHtml(lr.user.name ?? "A teammate");
  const dates = `${lr.startDate.slice(0, 10)} → ${lr.endDate.slice(0, 10)}`;
  const reason = lr.reason ? `<p>${escapeHtml(lr.reason)}</p>` : "";
  await sendWorkspaceEmail({
    workspaceId,
    to: approvers,
    subject: `Leave request from ${requester}`,
    html: `
      <p>${requester} requested leave.</p>
      <p><strong>${dates}</strong> · ${lr.workingDays} working ${lr.workingDays === 1 ? "day" : "days"} · ${lr.type.toLowerCase()}</p>
      ${reason}
      <p><a href="${approvalsUrl()}">Open Backstage approvals →</a></p>
    `,
  });
}

export async function updateLeaveRequest(
  user: EffectiveUser,
  id: string,
  input: {
    type?: LeaveType;
    startDate?: string;
    endDate?: string;
    halfDayStart?: boolean;
    halfDayEnd?: boolean;
    reason?: string;
    countsToAllowance?: boolean;
  },
): Promise<LeaveRequestDTO> {
  const existing = await prisma.leaveRequest.findFirst({
    where: { id, workspaceId: user.workspaceId },
  });
  if (!existing) throw new ForbiddenError("Leave request not found");
  if (existing.userId !== user.id && !canApproveBackstage(user)) {
    throw new ForbiddenError("Cannot edit another user's leave");
  }
  await assertLooksAfterLeaveOf(user, existing.userId);
  // Owners can only edit a request while it's pending; approvers (admin/HR) can
  // amend anyone's leave at any point — e.g. fixing dates on already-approved leave.
  if (existing.status !== "PENDING" && !canApproveBackstage(user)) {
    throw new ForbiddenError("Cannot edit a resolved leave request");
  }
  // Amending resolved leave is an approver's power over OTHER people's leave. Used on your
  // own approved leave it would extend it without anyone signing the new dates off. The same
  // line as approving: Admins may (often nobody sits above them), other approvers may not.
  if (existing.status !== "PENDING" && existing.userId === user.id && !isAtLeast(user.role, "ADMIN")) {
    throw new ForbiddenError("Cannot change your own leave once it has been decided");
  }

  // Check the dates as they'll be after the edit, not only what was sent: a PATCH of just
  // the end date can otherwise put it before the existing start, and the request then counts
  // as zero days.
  const nextStart = input.startDate !== undefined ? new Date(input.startDate) : existing.startDate;
  const nextEnd = input.endDate !== undefined ? new Date(input.endDate) : existing.endDate;
  if (nextEnd.getTime() < nextStart.getTime()) {
    throw new LeaveInputError("The end date can't be before the start date.");
  }

  const row = await prisma.leaveRequest.update({
    where: { id },
    data: {
      ...(input.type !== undefined ? { type: input.type } : {}),
      ...(input.startDate !== undefined ? { startDate: new Date(input.startDate) } : {}),
      ...(input.endDate !== undefined ? { endDate: new Date(input.endDate) } : {}),
      ...(input.halfDayStart !== undefined ? { halfDayStart: input.halfDayStart } : {}),
      ...(input.countsToAllowance !== undefined ? { countsToAllowance: input.countsToAllowance } : {}),
      ...(input.halfDayEnd !== undefined ? { halfDayEnd: input.halfDayEnd } : {}),
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
    },
    include: {
      user: { select: { id: true, name: true, email: true, avatarUrl: true } },
      approvedBy: { select: { id: true, name: true, email: true } },
    },
  });

  const member = await prisma.workspaceMember.findFirst({
    where: { workspaceId: user.workspaceId, userId: row.userId },
    select: { countryCode: true },
  });
  return leaveRowToDTO(row, member?.countryCode ?? "GB");
}

export async function cancelLeaveRequest(user: EffectiveUser, id: string): Promise<LeaveRequestDTO> {
  const existing = await prisma.leaveRequest.findFirst({
    where: { id, workspaceId: user.workspaceId },
  });
  if (!existing) throw new ForbiddenError("Leave request not found");
  if (existing.userId !== user.id && !canApproveBackstage(user)) {
    throw new ForbiddenError("Cannot cancel another user's leave");
  }
  await assertLooksAfterLeaveOf(user, existing.userId);
  if (existing.status === "REJECTED" || existing.status === "CANCELLED") {
    throw new ForbiddenError("Already cancelled or rejected");
  }
  return prisma.leaveRequest
    .update({
      where: { id },
      data: { status: "CANCELLED" },
      include: {
        user: { select: { id: true, name: true, email: true, avatarUrl: true } },
        approvedBy: { select: { id: true, name: true, email: true } },
      },
    })
    .then(async (row) => {
      const member = await prisma.workspaceMember.findFirst({
        where: { workspaceId: user.workspaceId, userId: row.userId },
        select: { countryCode: true },
      });
      return leaveRowToDTO(row, member?.countryCode ?? "GB");
    });
}

export async function approveLeaveRequest(
  user: EffectiveUser,
  id: string,
  note?: string,
): Promise<LeaveRequestDTO> {
  if (!canApproveBackstage(user)) throw new ForbiddenError("Approval permission required");
  const existing = await prisma.leaveRequest.findFirst({
    where: { id, workspaceId: user.workspaceId },
  });
  if (!existing) throw new ForbiddenError("Leave request not found");
  await assertLooksAfterLeaveOf(user, existing.userId);
  // Admins / super-admins may approve their own leave (there's often no one above
  // the founder to sign it off). Non-admin approvers still can't self-approve.
  if (existing.userId === user.id && !isAtLeast(user.role, "ADMIN")) {
    throw new ForbiddenError("Cannot approve your own leave");
  }
  if (existing.status !== "PENDING") {
    throw new ForbiddenError("Only pending requests can be approved");
  }

  // Only while it's still pending: two approvers deciding at once both pass the check above,
  // and without this the second silently overwrites the first decision (and notifies twice).
  const decided = await prisma.leaveRequest.updateMany({
    where: { id, workspaceId: user.workspaceId, status: "PENDING" },
    data: {
      status: "APPROVED",
      approvedById: user.id,
      approvedAt: new Date(),
      rejectionNote: note ?? null,
    },
  });
  if (decided.count === 0) {
    throw new ForbiddenError("This request has already been decided");
  }
  const row = await prisma.leaveRequest.findFirstOrThrow({
    where: { id, workspaceId: user.workspaceId },
    include: {
      user: { select: { id: true, name: true, email: true, avatarUrl: true } },
      approvedBy: { select: { id: true, name: true, email: true } },
    },
  });
  const member = await prisma.workspaceMember.findFirst({
    where: { workspaceId: user.workspaceId, userId: row.userId },
    select: { countryCode: true },
  });
  dispatchNotification({
    event: "backstage.leave_decided",
    workspaceId: user.workspaceId,
    actorId: user.id,
    target: { kind: "users", userIds: [row.userId] },
    title: "Your leave request was approved",
    actionUrl: "/app/backstage",
    groupKey: `backstage.leave_decided:${row.id}`,
  });
  return leaveRowToDTO(row, member?.countryCode ?? "GB");
}

export async function rejectLeaveRequest(
  user: EffectiveUser,
  id: string,
  note?: string,
): Promise<LeaveRequestDTO> {
  if (!canApproveBackstage(user)) throw new ForbiddenError("Approval permission required");
  const existing = await prisma.leaveRequest.findFirst({
    where: { id, workspaceId: user.workspaceId },
  });
  if (!existing) throw new ForbiddenError("Leave request not found");
  await assertLooksAfterLeaveOf(user, existing.userId);
  if (existing.userId === user.id) {
    throw new ForbiddenError("Cannot reject your own leave");
  }
  if (existing.status !== "PENDING") {
    throw new ForbiddenError("Only pending requests can be rejected");
  }

  // Only while it's still pending: two approvers deciding at once both pass the check above,
  // and without this the second silently overwrites the first decision (and notifies twice).
  const decided = await prisma.leaveRequest.updateMany({
    where: { id, workspaceId: user.workspaceId, status: "PENDING" },
    data: {
      status: "REJECTED",
      approvedById: user.id,
      approvedAt: new Date(),
      rejectionNote: note ?? null,
    },
  });
  if (decided.count === 0) {
    throw new ForbiddenError("This request has already been decided");
  }
  const row = await prisma.leaveRequest.findFirstOrThrow({
    where: { id, workspaceId: user.workspaceId },
    include: {
      user: { select: { id: true, name: true, email: true, avatarUrl: true } },
      approvedBy: { select: { id: true, name: true, email: true } },
    },
  });
  const member = await prisma.workspaceMember.findFirst({
    where: { workspaceId: user.workspaceId, userId: row.userId },
    select: { countryCode: true },
  });
  dispatchNotification({
    event: "backstage.leave_decided",
    workspaceId: user.workspaceId,
    actorId: user.id,
    target: { kind: "users", userIds: [row.userId] },
    title: "Your leave request was rejected",
    actionUrl: "/app/backstage",
    groupKey: `backstage.leave_decided:${row.id}`,
  });
  return leaveRowToDTO(row, member?.countryCode ?? "GB");
}

// Annual leave entitlement minus approved days used in the person's current holiday
// year: from the anniversary of their Staff-record start date, or the calendar year
// when there's no start date (src/lib/leave-year.ts). Pending days are reported
// separately and not pre-deducted — a rejection mustn't lock up days.
export async function getLeaveAllowance(
  user: EffectiveUser,
  targetUserId?: string,
): Promise<LeaveAllowanceDTO> {
  const userId = targetUserId ?? user.id;
  // An approver, or HR (§402), sees someone else's allowance.
  if (userId !== user.id && !canApproveBackstage(user) && !canManageHr(user)) {
    throw new ForbiddenError("Cannot view another user's allowance");
  }
  await assertLooksAfterLeaveOf(user, userId);

  const facts = await staffFactsByUser(user.workspaceId, [userId]);
  const leaveYear = leaveYearFor(facts.get(userId)?.startDate ?? null);
  const yearStart = leaveYear.start;
  // The whole of the last day, so leave ending on it counts.
  const yearEnd = new Date(leaveYear.end.getTime() + 24 * 60 * 60 * 1000 - 1000);

  const [workspace, member, requests] = await Promise.all([
    prisma.workspace.findUnique({
      where: { id: user.workspaceId },
      select: { defaultAnnualLeaveDays: true },
    }),
    prisma.workspaceMember.findFirst({
      where: { workspaceId: user.workspaceId, userId },
      select: { annualLeaveDays: true, countryCode: true },
    }),
    prisma.leaveRequest.findMany({
      where: {
        workspaceId: user.workspaceId,
        userId,
        // Leave that uses up allowance: Annual by default, or whatever the request says.
        ...COUNTS_TO_ALLOWANCE_WHERE,
        status: { in: ["APPROVED", "PENDING"] },
        startDate: { lte: yearEnd },
        endDate: { gte: yearStart },
      },
      select: {
        startDate: true,
        endDate: true,
        halfDayStart: true,
        halfDayEnd: true,
        status: true,
      },
    }),
  ]);

  const allocated = member?.annualLeaveDays ?? workspace?.defaultAnnualLeaveDays ?? 25;
  const isDefaultAllowance = member?.annualLeaveDays == null;
  const country = member?.countryCode ?? "GB";

  let used = 0;
  let pending = 0;
  for (const r of requests) {
    // Clamp to the holiday year
    const start = r.startDate < yearStart ? yearStart : r.startDate;
    const end = r.endDate > yearEnd ? yearEnd : r.endDate;
    // A half day belongs to the end it's on: once that end is clamped off into the other
    // holiday year, its half day is that year's, not this one's.
    const days = computeWorkingDays(
      start,
      end,
      r.halfDayStart && r.startDate >= yearStart,
      r.halfDayEnd && r.endDate <= yearEnd,
      country,
    );
    if (r.status === "APPROVED") used += days;
    else if (r.status === "PENDING") pending += days;
  }

  return {
    year: yearStart.getUTCFullYear(),
    periodStart: yearStart.toISOString().slice(0, 10),
    periodEnd: leaveYear.end.toISOString().slice(0, 10),
    fromStartDate: leaveYear.fromStartDate,
    isDefaultAllowance,
    allocated,
    used,
    pending,
    remaining: Math.max(0, allocated - used),
  };
}

/**
 * Whether `user` may change `targetUserId`'s holiday allowance: someone who handles their
 * leave (an approver who looks after them), never their own unless they're an Admin.
 */
export async function canSetLeaveAllowance(user: EffectiveUser, targetUserId: string): Promise<boolean> {
  // HR sets holiday days as well as approvers (§402): it's part of the employee record.
  if (!canApproveBackstage(user) && !canManageHr(user)) return false;
  if (targetUserId === user.id) return isAtLeast(user.role, "ADMIN");
  try {
    await assertLooksAfterLeaveOf(user, targetUserId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Set someone's days per holiday year. `null` puts them back on the workspace default.
 * There was a column for this from the start and no way to write it, so until Nov 2026
 * everyone had the workspace's 25.
 */
export async function setLeaveAllowanceDays(
  user: EffectiveUser,
  targetUserId: string,
  annualLeaveDays: number | null,
): Promise<LeaveAllowanceDTO> {
  if (!(await canSetLeaveAllowance(user, targetUserId))) {
    throw new ForbiddenError("You can't change this person's holiday allowance");
  }
  const member = await prisma.workspaceMember.findFirst({
    where: { workspaceId: user.workspaceId, userId: targetUserId, ...ACTIVE_MEMBER },
    select: { id: true },
  });
  if (!member) throw new ForbiddenError("Member not found");
  await prisma.workspaceMember.update({ where: { id: member.id }, data: { annualLeaveDays } });
  return getLeaveAllowance(user, targetUserId);
}

// ─── Expenses ────────────────────────────────────────────────────────────

export async function listExpenses(
  user: EffectiveUser,
  opts: {
    scope?: "me" | "team" | "all";
    status?: ExpenseStatus;
    limit?: number;
  } = {},
): Promise<ExpenseDTO[]> {
  if (!canManageExpenses(user)) throw new ForbiddenError("Expenses access required");
  const scope = opts.scope ?? "me";
  if (scope === "all" && !canReviewExpenses(user)) {
    throw new ForbiddenError("Cannot view all expenses");
  }

  const where: Prisma.ExpenseWhereInput = { workspaceId: user.workspaceId };
  if (scope === "me") where.userId = user.id;
  if (opts.status) where.status = opts.status;

  const rows = await findExpensesWithoutBytes({
    where,
    orderBy: [{ occurredOn: "desc" }, { createdAt: "desc" }],
    take: opts.limit ?? 50,
  });

  return rows.map(expenseRowToDTO);
}

export async function getExpense(user: EffectiveUser, id: string): Promise<ExpenseDTO> {
  if (!canManageExpenses(user)) throw new ForbiddenError("Expenses access required");
  const [row] = await findExpensesWithoutBytes({ where: { id, workspaceId: user.workspaceId }, take: 1 });
  if (!row) throw new ForbiddenError("Expense not found");
  if (row.userId !== user.id && !canReviewExpenses(user)) {
    throw new ForbiddenError("Cannot view another user's expense");
  }
  return expenseRowToDTO(row);
}

export async function createExpense(
  user: EffectiveUser,
  input: {
    amount: number;
    currency: string;
    category: ExpenseCategory;
    vendor?: string;
    occurredOn: string;
    notes?: string;
    userId?: string;
  },
): Promise<ExpenseDTO> {
  if (!canManageExpenses(user)) throw new ForbiddenError("Expenses access required");
  const targetUserId =
    input.userId && input.userId !== user.id
      ? (canReviewExpenses(user)
          ? input.userId
          : (() => {
              throw new ForbiddenError("Cannot file expenses for another user");
            })())
      : user.id;

  const row = await prisma.expense.create({
    data: {
      workspaceId: user.workspaceId,
      userId: targetUserId,
      amount: input.amount,
      currency: input.currency,
      category: input.category,
      vendor: input.vendor,
      occurredOn: new Date(input.occurredOn),
      notes: input.notes,
      status: "SUBMITTED",
    },
    include: {
      user: { select: { id: true, name: true, email: true, avatarUrl: true } },
      reviewedBy: { select: { id: true, name: true, email: true } },
    },
  });
  const dto = expenseRowToDTO(row);
  void notifyExpenseSubmitted(user.workspaceId, dto, targetUserId).catch((err) =>
    console.error("[backstage] notifyExpenseSubmitted failed", err),
  );
  dispatchNotification({
    event: "backstage.expense_submitted",
    workspaceId: user.workspaceId,
    actorId: user.id,
    // Only the people who can open the ledger. Leave approvers who can't would land on a
    // queue that 403s.
    target: { kind: "permission", permission: "backstage.expenses" },
    title: `${dto.user.name ?? "A teammate"} submitted an expense`,
    titleForCount: (n) =>
      n === 1
        ? `${dto.user.name ?? "A teammate"} submitted an expense`
        : `${n} expenses awaiting approval`,
    // Approver-targeted, so it lands on the queue rather than the overview.
    actionUrl: "/app/backstage?area=approvals",
    groupKey: "backstage.expense_submitted",
  });
  return dto;
}

export async function notifyExpenseSubmitted(
  workspaceId: string,
  ex: ExpenseDTO,
  excludeUserId: string,
): Promise<void> {
  // As with leave (§410): email only for Gitwork staff's expenses. A developer's still reaches
  // the approvals queue and the bell.
  if (!(await isGitworkUser(workspaceId, excludeUserId))) return;
  const approvers = await listExpenseReviewerEmails(workspaceId, excludeUserId);
  if (approvers.length === 0) return;
  const claimant = escapeHtml(ex.user.name ?? "A teammate");
  const vendor = ex.vendor ? ` · ${escapeHtml(ex.vendor)}` : "";
  const notes = ex.notes ? `<p>${escapeHtml(ex.notes)}</p>` : "";
  await sendWorkspaceEmail({
    workspaceId,
    to: approvers,
    subject: `Expense from ${claimant}: ${ex.currency} ${ex.amount.toFixed(2)}`,
    html: `
      <p>${claimant} submitted an expense.</p>
      <p><strong>${ex.currency} ${ex.amount.toFixed(2)}</strong> · ${ex.category.toLowerCase()}${vendor}</p>
      <p>Date: ${ex.occurredOn.slice(0, 10)}</p>
      ${notes}
      <p><a href="${approvalsUrl()}">Open Backstage approvals →</a></p>
    `,
  });
}

export async function updateExpense(
  user: EffectiveUser,
  id: string,
  input: Partial<{
    amount: number;
    currency: string;
    category: ExpenseCategory;
    vendor: string;
    occurredOn: string;
    notes: string;
  }>,
): Promise<ExpenseDTO> {
  if (!canManageExpenses(user)) throw new ForbiddenError("Expenses access required");
  const existing = await prisma.expense.findFirst({
    where: { id, workspaceId: user.workspaceId },
    select: { userId: true, status: true }, // never the receipt bytes (§430)
  });
  if (!existing) throw new ForbiddenError("Expense not found");
  if (existing.userId !== user.id && !canReviewExpenses(user)) {
    throw new ForbiddenError("Cannot edit another user's expense");
  }
  if (existing.status !== "SUBMITTED") {
    throw new ForbiddenError("Cannot edit a reviewed expense");
  }

  const row = await prisma.expense.update({
    where: { id },
    data: {
      ...(input.amount !== undefined ? { amount: input.amount } : {}),
      ...(input.currency !== undefined ? { currency: input.currency } : {}),
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.vendor !== undefined ? { vendor: input.vendor } : {}),
      ...(input.occurredOn !== undefined ? { occurredOn: new Date(input.occurredOn) } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
    },
    include: {
      user: { select: { id: true, name: true, email: true, avatarUrl: true } },
      reviewedBy: { select: { id: true, name: true, email: true } },
    },
  });
  return expenseRowToDTO(row);
}

export async function deleteExpense(user: EffectiveUser, id: string): Promise<void> {
  if (!canManageExpenses(user)) throw new ForbiddenError("Expenses access required");
  const existing = await prisma.expense.findFirst({
    where: { id, workspaceId: user.workspaceId },
    select: { userId: true, status: true }, // never the receipt bytes (§430)
  });
  if (!existing) throw new ForbiddenError("Expense not found");
  if (existing.userId !== user.id && !canReviewExpenses(user)) {
    throw new ForbiddenError("Cannot delete another user's expense");
  }
  if (existing.status !== "SUBMITTED") {
    throw new ForbiddenError("Cannot delete a reviewed expense");
  }
  await prisma.expense.delete({ where: { id } });
}

// Attach (or replace) a receipt image on an expense. Bytes are pre-compressed
// by the client (browser-image-compression on web, native compression on iOS).
// Server transcodes HEIC → JPEG via sharp for cross-platform display.
export async function attachReceipt(
  user: EffectiveUser,
  expenseId: string,
  bytes: Buffer,
  mime: string,
): Promise<ExpenseDTO> {
  if (!canManageExpenses(user)) throw new ForbiddenError("Expenses access required");
  const existing = await prisma.expense.findFirst({
    where: { id: expenseId, workspaceId: user.workspaceId },
    select: { userId: true, status: true }, // never the receipt bytes (§430)
  });
  if (!existing) throw new ForbiddenError("Expense not found");
  if (existing.userId !== user.id && !canReviewExpenses(user)) {
    throw new ForbiddenError("Cannot attach receipt to another user's expense");
  }
  // §430: the receipt is the evidence a decision was made on. Once an expense is reviewed it
  // can't be swapped (the same rule as editing or deleting it); 409, not a server error.
  if (existing.status !== "SUBMITTED") {
    throw Object.assign(new Error("This expense has been reviewed, so its receipt can no longer be changed."), {
      status: 409,
    });
  }

  let storedBytes = bytes;
  let storedMime = mime;

  // Transcode HEIC → JPEG. iOS often uploads as image/heic; browsers can't render it.
  if (mime === "image/heic" || mime === "image/heif") {
    const sharp = (await import("sharp")).default;
    storedBytes = await sharp(bytes)
      .rotate()
      .jpeg({ quality: 85 })
      .toBuffer();
    storedMime = "image/jpeg";
  }

  const row = await prisma.expense.update({
    where: { id: expenseId },
    data: {
      receiptImage: bytesForPrisma(storedBytes),
      receiptMime: storedMime,
      // Clear any stale thumb so the lifecycle is unambiguous.
      receiptThumb: null,
    },
    include: {
      user: { select: { id: true, name: true, email: true, avatarUrl: true } },
      reviewedBy: { select: { id: true, name: true, email: true } },
    },
  });
  return expenseRowToDTO(row);
}

// Serve receipt bytes. Returns the full image while unresolved, the thumb
// afterwards. Auth: claimant + approvers.
export async function getReceiptBytes(
  user: EffectiveUser,
  expenseId: string,
): Promise<{ bytes: Buffer; mime: string } | null> {
  if (!canManageExpenses(user)) throw new ForbiddenError("Expenses access required");
  const row = await prisma.expense.findFirst({
    where: { id: expenseId, workspaceId: user.workspaceId },
    select: {
      userId: true,
      receiptImage: true,
      receiptThumb: true,
      receiptMime: true,
    },
  });
  if (!row) throw new ForbiddenError("Expense not found");
  if (row.userId !== user.id && !canReviewExpenses(user)) {
    throw new ForbiddenError("Cannot view another user's receipt");
  }
  const bytes = row.receiptImage ?? row.receiptThumb;
  if (!bytes) return null;
  return {
    bytes: Buffer.from(bytes),
    mime: row.receiptMime ?? "image/jpeg",
  };
}

// Review an expense (APPROVED / REJECTED / REIMBURSED). On resolve, if a full
// receipt image is present, generate a small thumb for audit and drop the
// full bytes to keep DB size manageable.
export async function reviewExpense(
  user: EffectiveUser,
  id: string,
  decision: "APPROVED" | "REJECTED" | "REIMBURSED",
  note?: string,
): Promise<ExpenseDTO> {
  if (!canManageExpenses(user)) throw new ForbiddenError("Expenses access required");
  if (!canReviewExpenses(user)) throw new ForbiddenError("Expense review permission required");
  const existing = await prisma.expense.findFirst({
    where: { id, workspaceId: user.workspaceId },
  });
  if (!existing) throw new ForbiddenError("Expense not found");
  if (existing.userId === user.id) {
    throw new ForbiddenError("Cannot review your own expense");
  }
  if (existing.status === decision) {
    throw new ForbiddenError("Already in that state");
  }

  let thumbBytes: Buffer | null = null;
  if (existing.receiptImage) {
    const sharp = (await import("sharp")).default;
    thumbBytes = await sharp(Buffer.from(existing.receiptImage))
      .resize({ width: 200, height: 200, fit: "inside" })
      .jpeg({ quality: 70 })
      .toBuffer();
  }

  const row = await prisma.expense.update({
    where: { id },
    data: {
      status: decision,
      reviewedById: user.id,
      reviewedAt: new Date(),
      reviewNote: note ?? null,
      ...(thumbBytes
        ? { receiptImage: null, receiptThumb: bytesForPrisma(thumbBytes), receiptMime: "image/jpeg" }
        : {}),
    },
    include: {
      user: { select: { id: true, name: true, email: true, avatarUrl: true } },
      reviewedBy: { select: { id: true, name: true, email: true } },
    },
  });
  dispatchNotification({
    event: "backstage.expense_decided",
    workspaceId: user.workspaceId,
    actorId: user.id,
    target: { kind: "users", userIds: [row.userId] },
    title: `Your expense was ${decision.toLowerCase()}`,
    actionUrl: "/app/backstage",
    groupKey: `backstage.expense_decided:${row.id}`,
  });
  return expenseRowToDTO(row);
}

// ─── Team directory ──────────────────────────────────────────────────────

export async function listWorkspaceMembers(user: EffectiveUser): Promise<BackstageMember[]> {
  const now = new Date();
  const members = await prisma.workspaceMember.findMany({
    where: {
      ...ACTIVE_MEMBER,
      workspaceId: user.workspaceId,
      user: seedAccountUserWhere(),
    },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          avatarUrl: true,
          clientAssignments: {
            where: { workspaceId: user.workspaceId },
            select: { clientId: true },
          },
        },
      },
    },
    orderBy: { user: { name: "asc" } },
  });

  const memberEmails = new Set(members.map((m) => m.user.email.toLowerCase()));
  const placements = await prisma.placement.findMany({
    where: {
      clientId: { not: null },
      ...currentPlacementWhere(now),
      candidate: {
        workspaceId: user.workspaceId,
        email: { not: null },
      },
    },
    select: {
      clientId: true,
      candidate: { select: { email: true } },
    },
  });

  const placementClientIdsByEmail = new Map<string, Set<string>>();
  for (const placement of placements) {
    const email = placement.candidate.email?.toLowerCase();
    if (!email || !memberEmails.has(email) || !placement.clientId) continue;
    const ids = placementClientIdsByEmail.get(email) ?? new Set<string>();
    ids.add(placement.clientId);
    placementClientIdsByEmail.set(email, ids);
  }

  return members
    .filter((m) => !isSeedAccount({ email: m.user.email, name: m.user.name }))
    .map((m) => ({
    id: m.user.id,
    name: m.user.name ?? m.user.email,
    email: m.user.email,
    avatarUrl: m.user.avatarUrl,
    role: m.role,
    countryCode: m.countryCode,
    assignedClientIds: [
      ...new Set([
        ...m.user.clientAssignments.map((assignment) => assignment.clientId),
        ...(placementClientIdsByEmail.get(m.user.email.toLowerCase()) ?? []),
      ]),
    ],
  }));
}

// ─── Staffing alerts (Foundry HQ dashboard) ──────────────────────────────

// Combines approved leave + holiday lookups for the next N days into a single
// alert feed used by both the web dashboard card and the iOS widget.
export async function getStaffingAlerts(
  user: EffectiveUser,
  opts: { windowDays?: number } = {},
): Promise<StaffingAlertsResponse> {
  const windowDays = opts.windowDays ?? 30;
  const now = new Date();
  const fromDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const toDate = new Date(fromDate);
  toDate.setUTCDate(toDate.getUTCDate() + windowDays);

  // A staff-only approver (People & office) is shown Gitwork staff, not developers.
  const onlyGitwork = (await staffOnlyView(user)) ? await gitworkUserFilter(user) : {};
  const [members, approvedLeave] = await Promise.all([
    prisma.workspaceMember.findMany({
      where: {
        ...ACTIVE_MEMBER,
        workspaceId: user.workspaceId,
        user: seedAccountUserWhere(),
        ...onlyGitwork,
      },
      include: { user: { select: { id: true, name: true, email: true } } },
    }),
    prisma.leaveRequest.findMany({
      where: {
        workspaceId: user.workspaceId,
        status: "APPROVED",
        startDate: { lte: toDate },
        endDate: { gte: fromDate },
        // Archiving someone keeps their leave on file; they aren't "off" any more.
        user: { memberships: { some: { workspaceId: user.workspaceId, ...ACTIVE_MEMBER } } },
        ...onlyGitwork,
      },
      include: { user: { select: { id: true, name: true } } },
    }),
  ]);

  const alerts: StaffingAlert[] = [];

  // 1) Leave cards — one per upcoming approved leave.
  for (const lr of approvedLeave) {
    alerts.push({
      kind: "leave",
      startDate: toIsoDate(lr.startDate),
      endDate: toIsoDate(lr.endDate),
      type: visibleLeaveType(user, lr.user.id, lr.type as LeaveType), // §430
      user: { id: lr.user.id, name: lr.user.name ?? "Unknown" },
    });
  }

  // 2) Holiday cards — workspace-wide holiday countries (UK + PK by default), so
  // a Pakistan holiday surfaces as a client-comms prompt even when the whole team
  // is UK-based. Group by (date, country); list any members based in that country.
  const holidayCountries = await getWorkspaceHolidayCountries(user.workspaceId);
  const holidayBuckets = new Map<string, { date: string; name: string; country: string }>();
  for (const cc of holidayCountries) {
    const hols = getHolidaysForCountry(cc, fromDate, toDate);
    for (const h of hols) {
      if (h.type !== "public" && h.type !== "bank" && h.type !== "religious") continue;
      const key = `${h.date}__${h.country}`;
      if (!holidayBuckets.has(key)) {
        holidayBuckets.set(key, { date: h.date, name: h.name, country: h.country });
      }
    }
  }
  for (const h of holidayBuckets.values()) {
    const affected = members
      .filter((m) => m.countryCode === h.country && !isSeedAccount({ email: m.user.email, name: m.user.name }))
      .map((m) => ({ id: m.user.id, name: m.user.name ?? m.user.email }));
    alerts.push({
      kind: "holiday",
      date: new Date(`${h.date}T00:00:00Z`).toISOString(),
      name: h.name,
      country: h.country,
      affectedMembers: affected,
    });
  }

  // 3) Conflict cards — 2+ members off on the same working day.
  const dayToUsers = new Map<string, Array<{ id: string; name: string }>>();
  const countryByUser = new Map<string, string>(members.map((m) => [m.userId, m.countryCode] as const));
  for (const lr of approvedLeave) {
    const days = eachDay(lr.startDate, lr.endDate);
    for (const d of days) {
      if (d < fromDate || d > toDate) continue;
      // Weekends and the person's own bank holidays aren't days they'd otherwise be working,
      // so two people "off" on a Saturday is not a staffing conflict.
      if (isNonWorkingDay(d, countryByUser.get(lr.userId) ?? "GB")) continue;
      const key = d.toISOString().slice(0, 10);
      const list = dayToUsers.get(key) ?? [];
      if (!list.find((u) => u.id === lr.user.id)) {
        list.push({ id: lr.user.id, name: lr.user.name ?? "Unknown" });
      }
      dayToUsers.set(key, list);
    }
  }
  for (const [day, users] of dayToUsers.entries()) {
    if (users.length >= 2) {
      alerts.push({
        kind: "conflict",
        date: new Date(`${day}T00:00:00Z`).toISOString(),
        users,
      });
    }
  }

  // Sort: by primary date asc.
  alerts.sort((a, b) => {
    const da = a.kind === "leave" ? a.startDate : a.date;
    const db = b.kind === "leave" ? b.startDate : b.date;
    return da.localeCompare(db);
  });

  return {
    windowDays,
    generatedAt: now.toISOString(),
    alerts,
  };
}

// ─── HR permission management ────────────────────────────────────────────

export async function setBackstageApprover(
  user: EffectiveUser,
  targetUserId: string,
  canApprove: boolean,
): Promise<void> {
  if (!isAtLeast(user.role, "ADMIN")) {
    throw new ForbiddenError("Only admins can change Backstage approver status");
  }
  const member = await prisma.workspaceMember.findFirst({
    where: { workspaceId: user.workspaceId, userId: targetUserId },
  });
  if (!member) throw new ForbiddenError("Member not found");

  // Force the desired state through the per-person override delta (grant wins it on,
  // revoke forces it off regardless of what the member's role grants), then refresh
  // the resolved permission cache.
  const overrides = normalizeOverrides(member.permissionOverrides);
  const grant = new Set(overrides.grant);
  const revoke = new Set(overrides.revoke);
  if (canApprove) {
    grant.add("backstage.approve");
    revoke.delete("backstage.approve");
  } else {
    revoke.add("backstage.approve");
    grant.delete("backstage.approve");
  }

  await prisma.workspaceMember.update({
    where: { id: member.id },
    data: {
      permissionOverrides: {
        grant: [...grant],
        revoke: [...revoke],
      } as unknown as Prisma.InputJsonValue,
    },
  });
  await recomputeMember(member.id);
}

// ─── Calendar (Timetastic-style month grid) ──────────────────────────────

/**
 * §430: the kind of someone's leave (sick, unpaid) is theirs, HR's and an approver's to know.
 * Everyone else on the calendar and the staffing alerts sees that they are off, not why:
 * the same rule as the profile's upcoming leave (src/server/hr/activity.ts), widened to
 * approvers, who decide the request and see its type there anyway. "OTHER" is the neutral
 * kind the UI already labels "Leave"/"Other", so no client needs a new value.
 */
export function visibleLeaveType(viewer: EffectiveUser, ownerId: string, type: LeaveType): LeaveType {
  if (viewer.id === ownerId || canManageHr(viewer) || canApproveBackstage(viewer)) return type;
  return "OTHER";
}

// Returns a fully-baked 6×7 grid for the given month, with approved-leave
// bars per cell and a deduplicated holiday list per cell (resolved from each
// workspace member's countryCode). One round-trip per month view — same
// payload will power a future iOS month widget.
export async function getCalendarMonth(
  user: EffectiveUser,
  year: number,
  month: number, // 1–12
): Promise<CalendarMonth> {

  if (!Number.isInteger(year) || year < 1900 || year > 2100) {
    throw new Error("year out of range");
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error("month out of range");
  }

  // Build a Monday-first 6-week grid (42 days) fully containing the target month.
  const firstOfMonth = new Date(Date.UTC(year, month - 1, 1));
  const dayOfWeek = firstOfMonth.getUTCDay(); // 0=Sun … 6=Sat
  const mondayOffset = (dayOfWeek + 6) % 7; // Mon=0, Tue=1, …, Sun=6
  const gridStart = new Date(firstOfMonth);
  gridStart.setUTCDate(firstOfMonth.getUTCDate() - mondayOffset);

  const gridEnd = new Date(gridStart);
  gridEnd.setUTCDate(gridStart.getUTCDate() + 6 * 7 - 1); // 42 days inclusive
  gridEnd.setUTCHours(23, 59, 59, 999);

  const now = new Date();
  const todayIso = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  )
    .toISOString()
    .slice(0, 10);

  const [members, leave, holidayCountries] = await Promise.all([
    prisma.workspaceMember.findMany({
      where: {
        ...ACTIVE_MEMBER,
        workspaceId: user.workspaceId,
        user: seedAccountUserWhere(),
      },
      include: {
        user: { select: { id: true, name: true, email: true, avatarUrl: true } },
      },
      orderBy: { user: { name: "asc" } },
    }),
    prisma.leaveRequest.findMany({
      where: {
        workspaceId: user.workspaceId,
        status: "APPROVED",
        startDate: { lte: gridEnd },
        endDate: { gte: gridStart },
      },
      include: { user: { select: { id: true, name: true, email: true } } },
    }),
    getWorkspaceHolidayCountries(user.workspaceId),
  ]);

  // Holidays: workspace-wide country set (UK + PK by default) so everyone sees the
  // same holidays regardless of where they're based. Compute once per country,
  // index by ISO date.
  const countries = holidayCountries;
  const holidayByDate = new Map<string, ReturnType<typeof getHolidaysForCountry>>();
  for (const cc of countries) {
    const hols = getHolidaysForCountry(cc, gridStart, gridEnd);
    for (const h of hols) {
      const list = holidayByDate.get(h.date) ?? [];
      if (!list.some((x) => x.country === h.country && x.name === h.name)) {
        list.push(h);
      }
      holidayByDate.set(h.date, list);
    }
  }

  // Build cells.
  const weeks: CalendarDay[][] = [];
  for (let w = 0; w < 6; w++) {
    const row: CalendarDay[] = [];
    for (let d = 0; d < 7; d++) {
      const cellDate = new Date(gridStart);
      cellDate.setUTCDate(gridStart.getUTCDate() + w * 7 + d);
      const iso = cellDate.toISOString().slice(0, 10);

      const cellLeave: CalendarLeaveBar[] = [];
      for (const lr of leave) {
        const lrStart = new Date(
          Date.UTC(
            lr.startDate.getUTCFullYear(),
            lr.startDate.getUTCMonth(),
            lr.startDate.getUTCDate(),
          ),
        );
        const lrEnd = new Date(
          Date.UTC(
            lr.endDate.getUTCFullYear(),
            lr.endDate.getUTCMonth(),
            lr.endDate.getUTCDate(),
          ),
        );
        if (cellDate < lrStart || cellDate > lrEnd) continue;

        const isStartOfLeave = cellDate.getTime() === lrStart.getTime();
        const isEndOfLeave = cellDate.getTime() === lrEnd.getTime();
        const isHalfDayHere =
          (isStartOfLeave && lr.halfDayStart) || (isEndOfLeave && lr.halfDayEnd);

        cellLeave.push({
          leaveRequestId: lr.id,
          userId: lr.user.id,
          userName: lr.user.name?.trim() ? lr.user.name : lr.user.email,
          type: visibleLeaveType(user, lr.user.id, lr.type as LeaveType),
          halfDayStart: lr.halfDayStart,
          halfDayEnd: lr.halfDayEnd,
          isStartOfLeave,
          isEndOfLeave,
          isHalfDayHere,
        });
      }
      cellLeave.sort((a, b) => a.userName.localeCompare(b.userName));

      const dow = cellDate.getUTCDay();
      row.push({
        date: iso,
        isCurrentMonth: cellDate.getUTCMonth() === month - 1,
        isToday: iso === todayIso,
        isWeekend: dow === 0 || dow === 6,
        holidays: holidayByDate.get(iso) ?? [],
        leave: cellLeave,
      });
    }
    weeks.push(row);
  }

  // Legend members: anyone with a leave bar this month. Fall back to ALL
  // workspace members when the month is empty so the legend isn't blank.
  const idsInMonth = new Set<string>();
  weeks
    .flat()
    .forEach((day) => day.leave.forEach((lb) => idsInMonth.add(lb.userId)));
  const legendSource =
    idsInMonth.size === 0
      ? members
      : members.filter((m) => idsInMonth.has(m.user.id));
  const legendMembers: BackstageMember[] = legendSource
    .filter((m) => !isSeedAccount({ email: m.user.email, name: m.user.name }))
    .map((m) => ({
    id: m.user.id,
    name: m.user.name?.trim() ? m.user.name : m.user.email,
    email: m.user.email,
    avatarUrl: m.user.avatarUrl,
    role: m.role,
    countryCode: m.countryCode,
    assignedClientIds: [],
  }));

  return {
    year,
    month,
    weeks,
    members: legendMembers,
    holidayCountries,
  };
}
