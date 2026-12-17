/**
 * People over MCP (§405): leave, the team calendar, and HR's employee records.
 *
 * Every tool runs as the person calling it and goes through the same server functions the
 * Backstage and Staff pages use, so it can do exactly what they can there and nothing more:
 *   - leave (src/server/backstage.ts): your own for everyone; other people's for approvers and
 *     HR, limited to whose leave they look after (an HR approver who isn't an Admin handles
 *     employees, not developers, unless the business says otherwise, §380);
 *   - the team calendar: approved leave and public holidays, for anyone inside the business;
 *   - Staff records (src/server/staff.ts, src/server/hr/*): the directory for whoever has Staff,
 *     employment details and documents for HR, every change logged as it is on the page.
 *
 * ⚠️ The personal tier (date of birth, home address, NI and ID numbers, emergency contacts) is
 * deliberately NOT reachable here. It is encrypted, logged on every read, and has no business
 * going to an AI; a person opens it on the Staff page. No tool here reads `getSensitive`, and a
 * test fails if one does. Guests are refused every tool.
 */

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { isExternalRole } from "@/types/auth";
import {
  ForbiddenError,
  assertCan,
  canApproveBackstage,
  canEditStaffDirectory,
  canViewStaff,
  type EffectiveUser,
} from "@/server/auth/effective-user";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import {
  approveLeaveRequest,
  cancelLeaveRequest,
  createLeaveRequest,
  getCalendarMonth,
  getLeaveAllowance,
  listLeaveRequests,
  rejectLeaveRequest,
  setLeaveAllowanceDays,
  updateLeaveRequest,
} from "@/server/backstage";
import { getOwnStaffRecordId, listStaff, updateStaffDetails } from "@/server/staff";
import { getStaffProfile, updateEmployment } from "@/server/hr/profile";
import { listDocuments, requestDocument } from "@/server/hr/documents";
import { getHrOverview } from "@/server/hr/activity";
import { EMPLOYMENT_TYPES } from "@/lib/staff";
import { STAFF_DOCUMENT_LABEL, STAFF_DOCUMENT_TYPES } from "@/lib/hr-documents";
import type { LeaveRequestDTO } from "@/types/backstage";
import type { ToolDef } from "@/server/mcp/tool-kit";

type Result = Awaited<ReturnType<ToolDef["handler"]>>;

export interface PeopleToolDeps {
  textResult: (payload: unknown, summary?: string) => Result;
}

const LEAVE_TYPES = ["ANNUAL", "SICK", "UNPAID", "OTHER"] as const;
const LEAVE_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"] as const;
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

/** Guests (client users, candidates) never reach leave or people records. */
function assertInternal(user: EffectiveUser): void {
  if (isExternalRole(user.role)) throw new ForbiddenError("Leave and people records are for the team only.");
}

// ── Who someone means ──────────────────────────────────────────────────────

function norm(s: string | null | undefined): string {
  return (s ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
}

/**
 * Pick one of `items` by what a person typed: an id, an email, or a name (exact first, then a
 * unique partial match). Ambiguity is an error naming the candidates, never a guess: a leave
 * request filed against the wrong person is worse than a question.
 */
export function pickOne<T>(
  input: string,
  items: T[],
  keys: (t: T) => { id: string; name: string; email?: string | null; alt?: string | null },
  noun: string,
): T {
  const q = norm(input);
  const exact = items.filter((t) => {
    const k = keys(t);
    return k.id === input.trim() || norm(k.email) === q || norm(k.name) === q || (k.alt ? norm(k.alt) === q : false);
  });
  if (exact.length === 1) return exact[0];
  const pool = exact.length > 1 ? exact : items.filter((t) => {
    const k = keys(t);
    return norm(k.name).includes(q) || (k.alt ? norm(k.alt).includes(q) : false) || norm(k.email).startsWith(q);
  });
  if (pool.length === 1) return pool[0];
  if (pool.length === 0) throw new ForbiddenError(`No ${noun} matches "${input}".`);
  const names = pool.slice(0, 8).map((t) => keys(t).name).join(", ");
  throw new ForbiddenError(`"${input}" could be ${names}. Say which one.`);
}

/** An active member's user id, from "me", an id, an email or a name. */
async function resolveMemberUserId(user: EffectiveUser, input: string | undefined): Promise<string> {
  if (!input || norm(input) === "me") return user.id;
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId: user.workspaceId, ...ACTIVE_MEMBER },
    select: { user: { select: { id: true, name: true, email: true } } },
  });
  return pickOne(input, members, (m) => ({ id: m.user.id, name: m.user.name ?? m.user.email, email: m.user.email }), "team member").user.id;
}

/** A Staff record's id, from "me", an id, an email or a name, among the records this person can see. */
async function resolveStaffRecordId(user: EffectiveUser, input: string): Promise<string> {
  if (norm(input) === "me") {
    // The oldest linked record, the one Backstage → Me and the Staff profile open (§401).
    const own = await getOwnStaffRecordId(user.workspaceId, user.membershipId);
    if (!own) throw new ForbiddenError("You don't have a Staff record yet.");
    return own;
  }
  const [active, archived] = await Promise.all([listStaff(user.workspaceId, "active"), listStaff(user.workspaceId, "archived")]);
  const people = [...active.people, ...archived.people].filter((p) => p.recordId);
  const hit = pickOne(input, people, (p) => ({ id: p.recordId!, name: p.name, email: p.email, alt: p.preferredName }), "Staff record");
  return hit.recordId!;
}

// ── Shapes Claude reads ────────────────────────────────────────────────────

function leaveOut(r: LeaveRequestDTO) {
  return {
    id: r.id,
    person: r.user.name,
    type: r.type,
    start: r.startDate.slice(0, 10),
    end: r.endDate.slice(0, 10),
    ...(r.halfDayStart ? { halfDayStart: true } : {}),
    ...(r.halfDayEnd ? { halfDayEnd: true } : {}),
    workingDays: r.workingDays,
    countsToAllowance: r.countsToAllowance,
    status: r.status,
    ...(r.reason ? { reason: r.reason } : {}),
    ...(r.approvedBy ? { decidedBy: r.approvedBy.name } : {}),
    ...(r.rejectionNote ? { note: r.rejectionNote } : {}),
  };
}

function leaveLine(r: LeaveRequestDTO): string {
  const dates = r.startDate.slice(0, 10) === r.endDate.slice(0, 10) ? r.startDate.slice(0, 10) : `${r.startDate.slice(0, 10)} to ${r.endDate.slice(0, 10)}`;
  return `${r.user.name}: ${r.type.toLowerCase()} leave, ${dates} (${r.workingDays} working day${r.workingDays === 1 ? "" : "s"}), ${r.status.toLowerCase()}`;
}

// ── Schemas ────────────────────────────────────────────────────────────────

const listLeaveSchema = z
  .object({
    person: z.string().min(1).max(200).optional(),
    everyone: z.boolean().optional(),
    status: z.enum(LEAVE_STATUSES).optional(),
    from: isoDay.optional(),
    to: isoDay.optional(),
    limit: z.number().int().min(1).max(200).optional(),
  })
  .strict();

const allowanceSchema = z.object({ person: z.string().min(1).max(200).optional() }).strict();

const requestLeaveSchema = z
  .object({
    type: z.enum(LEAVE_TYPES),
    startDate: isoDay,
    endDate: isoDay,
    halfDayStart: z.boolean().optional(),
    halfDayEnd: z.boolean().optional(),
    reason: z.string().max(500).optional(),
    countsToAllowance: z.boolean().optional(),
    person: z.string().min(1).max(200).optional(),
    approve: z.boolean().optional(),
  })
  .strict()
  .refine((v) => v.endDate >= v.startDate, { message: "endDate must be on or after startDate", path: ["endDate"] });

const updateLeaveSchema = z
  .object({
    id: z.string().min(1).max(64),
    type: z.enum(LEAVE_TYPES).optional(),
    startDate: isoDay.optional(),
    endDate: isoDay.optional(),
    halfDayStart: z.boolean().optional(),
    halfDayEnd: z.boolean().optional(),
    reason: z.string().max(500).optional(),
    countsToAllowance: z.boolean().optional(),
  })
  .strict();

const idSchema = z.object({ id: z.string().min(1).max(64) }).strict();

const decideSchema = z
  .object({ id: z.string().min(1).max(64), decision: z.enum(["approve", "reject"]), note: z.string().max(500).optional() })
  .strict();

const setAllowanceSchema = z
  .object({ person: z.string().min(1).max(200), days: z.number().min(0).max(366).nullable() })
  .strict();

const calendarSchema = z
  .object({
    year: z.number().int().min(2000).max(2100).optional(),
    month: z.number().int().min(1).max(12).optional(),
    date: isoDay.optional(),
  })
  .strict();

const listStaffSchema = z
  .object({ archived: z.boolean().optional(), group: z.enum(["employees", "others", "all"]).optional() })
  .strict();

const personSchema = z.object({ person: z.string().min(1).max(200) }).strict();

const updateStaffSchema = z
  .object({
    person: z.string().min(1).max(200),
    preferredName: z.string().max(200).nullable().optional(),
    pronouns: z.string().max(100).nullable().optional(),
    jobTitle: z.string().max(200).nullable().optional(),
    department: z.string().max(200).nullable().optional(),
    employmentType: z.enum(EMPLOYMENT_TYPES).nullable().optional(),
    startDate: isoDay.nullable().optional(),
    manager: z.string().max(200).nullable().optional(),
  })
  .strict();

const updateEmploymentSchema = z
  .object({
    person: z.string().min(1).max(200),
    endDate: isoDay.nullable().optional(),
    probationEndsOn: isoDay.nullable().optional(),
    noticePeriodWeeks: z.number().int().min(0).max(52).nullable().optional(),
    daysPerWeek: z.number().min(0).max(7).nullable().optional(),
  })
  .strict();

const requestDocSchema = z
  .object({ person: z.string().min(1).max(200), type: z.enum(STAFF_DOCUMENT_TYPES), note: z.string().max(300).optional() })
  .strict();

const PERSON_PROP = { type: "string", description: "Who: a name, an email, or \"me\". Leave out for yourself." };

export function buildPeopleTools({ textResult }: PeopleToolDeps): ToolDef[] {
  return [
    // ── Leave ──
    {
      name: "list_leave",
      description:
        "List leave requests: your own by default, one person's, or everyone's whose leave you look after (approvers and HR). " +
        "Filter by status and by dates (any request overlapping from–to). Each has its id, type, dates, working days, " +
        "whether it counts towards the holiday allowance, and its status. Read-only.",
      inputSchema: {
        type: "object",
        properties: {
          person: PERSON_PROP,
          everyone: { type: "boolean", description: "Everyone's leave you look after. Approvers and HR only." },
          status: { type: "string", enum: [...LEAVE_STATUSES] },
          from: { type: "string", description: "YYYY-MM-DD: only leave ending on or after this day." },
          to: { type: "string", description: "YYYY-MM-DD: only leave starting on or before this day." },
          limit: { type: "integer", description: "Most to return (default 50, at most 200)." },
        },
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = listLeaveSchema.parse(args);
        assertInternal(user);
        const target = p.person ? await resolveMemberUserId(user, p.person) : null;
        const team = p.everyone || (target !== null && target !== user.id);
        const rows = await listLeaveRequests(user, { scope: team ? "team" : "me", status: p.status, limit: 200 });
        const picked = rows
          .filter((r) => !target || r.user.id === target)
          .filter((r) => !p.from || r.endDate.slice(0, 10) >= p.from)
          .filter((r) => !p.to || r.startDate.slice(0, 10) <= p.to)
          .slice(0, p.limit ?? 50);
        return textResult(
          { leave: picked.map(leaveOut) },
          picked.length ? `${picked.length} leave request${picked.length === 1 ? "" : "s"}, latest first.` : "No leave matches.",
        );
      },
    },
    {
      name: "get_leave_allowance",
      description:
        "Someone's holiday allowance for their current holiday year: days allocated, used (approved leave that counts), " +
        "pending, and left, with the year's dates. Yours by default; someone else's for approvers and HR. Read-only.",
      inputSchema: { type: "object", properties: { person: PERSON_PROP }, additionalProperties: false },
      handler: async (user, args) => {
        const p = allowanceSchema.parse(args);
        assertInternal(user);
        const userId = await resolveMemberUserId(user, p.person);
        const a = await getLeaveAllowance(user, userId);
        return textResult(
          a,
          `${a.allocated} days a year, ${a.used} used, ${a.pending} pending, ${a.remaining} left (holiday year ${a.periodStart} to ${a.periodEnd}).`,
        );
      },
    },
    {
      name: "request_leave",
      description:
        "Book leave: annual, sick, unpaid or other, from startDate to endDate inclusive (YYYY-MM-DD), with optional half days at " +
        "either end and a reason. Weekends and public holidays don't count as days. It's filed as pending and the approvers are told. " +
        "An approver can file it for someone else (person) and approve it in the same step (approve: true); an Admin can approve their own.",
      inputSchema: {
        type: "object",
        properties: {
          type: { type: "string", enum: [...LEAVE_TYPES] },
          startDate: { type: "string", description: "YYYY-MM-DD" },
          endDate: { type: "string", description: "YYYY-MM-DD, the last day off (inclusive)." },
          halfDayStart: { type: "boolean", description: "The first day is a half day." },
          halfDayEnd: { type: "boolean", description: "The last day is a half day." },
          reason: { type: "string" },
          countsToAllowance: { type: "boolean", description: "Uses holiday allowance. Defaults by type (annual does)." },
          person: { type: "string", description: "Who it's for. Leave out for yourself. Approvers only for someone else." },
          approve: { type: "boolean", description: "Approve it straight away. Approvers only." },
        },
        required: ["type", "startDate", "endDate"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = requestLeaveSchema.parse(args);
        assertInternal(user);
        const userId = await resolveMemberUserId(user, p.person);
        if (p.approve && !canApproveBackstage(user)) throw new ForbiddenError("Only an approver can approve leave.");
        let row = await createLeaveRequest(user, {
          type: p.type,
          startDate: p.startDate,
          endDate: p.endDate,
          halfDayStart: p.halfDayStart,
          halfDayEnd: p.halfDayEnd,
          reason: p.reason,
          countsToAllowance: p.countsToAllowance,
          userId: userId === user.id ? undefined : userId,
        });
        if (p.approve) row = await approveLeaveRequest(user, row.id);
        return textResult(leaveOut(row), `Filed: ${leaveLine(row)}.`);
      },
    },
    {
      name: "update_leave",
      description:
        "Change a leave request's type, dates, half days, reason or whether it counts towards the allowance. Your own while " +
        "it's pending; approvers and HR can change anyone's they look after, even once approved. Find the id with list_leave.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          type: { type: "string", enum: [...LEAVE_TYPES] },
          startDate: { type: "string", description: "YYYY-MM-DD" },
          endDate: { type: "string", description: "YYYY-MM-DD" },
          halfDayStart: { type: "boolean" },
          halfDayEnd: { type: "boolean" },
          reason: { type: "string" },
          countsToAllowance: { type: "boolean" },
        },
        required: ["id"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const { id, ...fields } = updateLeaveSchema.parse(args);
        assertInternal(user);
        if (fields.startDate && fields.endDate && fields.endDate < fields.startDate) {
          throw new ForbiddenError("endDate must be on or after startDate.");
        }
        const row = await updateLeaveRequest(user, id, fields);
        return textResult(leaveOut(row), `Updated: ${leaveLine(row)}.`);
      },
    },
    {
      name: "cancel_leave",
      description:
        "Cancel a leave request, pending or approved: the days go back to the allowance and it comes off the calendar. " +
        "Your own, or anyone's you look after as an approver. Find the id with list_leave.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
      handler: async (user, args) => {
        const { id } = idSchema.parse(args);
        assertInternal(user);
        const row = await cancelLeaveRequest(user, id);
        return textResult(leaveOut(row), `Cancelled: ${leaveLine(row)}.`);
      },
    },
    {
      name: "decide_leave",
      description:
        "Approve or reject a pending leave request, with an optional note. Approvers only, for people whose leave they look after; " +
        "the person is told. Admins may approve their own; nobody rejects their own.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          decision: { type: "string", enum: ["approve", "reject"] },
          note: { type: "string" },
        },
        required: ["id", "decision"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = decideSchema.parse(args);
        assertInternal(user);
        const row = p.decision === "approve" ? await approveLeaveRequest(user, p.id, p.note) : await rejectLeaveRequest(user, p.id, p.note);
        return textResult(leaveOut(row), `${p.decision === "approve" ? "Approved" : "Rejected"}: ${leaveLine(row)}.`);
      },
    },
    {
      name: "set_leave_allowance",
      description:
        "Set how many days of holiday someone gets a year, or null to put them back on the business's default. " +
        "Approvers and HR, for people whose leave they look after; your own only if you're an Admin.",
      inputSchema: {
        type: "object",
        properties: {
          person: { type: "string", description: "Who: a name, an email, or \"me\"." },
          days: { type: ["number", "null"], description: "Days per holiday year, or null for the default." },
        },
        required: ["person", "days"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = setAllowanceSchema.parse(args);
        assertInternal(user);
        const userId = await resolveMemberUserId(user, p.person);
        const a = await setLeaveAllowanceDays(user, userId, p.days === null ? null : Math.round(p.days));
        return textResult(a, `Now ${a.allocated} days a year${a.isDefaultAllowance ? " (the default)" : ""}: ${a.used} used, ${a.remaining} left.`);
      },
    },
    {
      name: "get_team_calendar",
      description:
        "The team calendar for a month (default this month), or one day with date: who is off (approved leave, with type and " +
        "half days) and which public holidays fall where. Only days with something on them are listed. Use it for " +
        "\"who's off on Friday?\" or \"is anyone away the week of the launch?\". Read-only.",
      inputSchema: {
        type: "object",
        properties: {
          year: { type: "integer" },
          month: { type: "integer", description: "1–12" },
          date: { type: "string", description: "YYYY-MM-DD: just this day." },
        },
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = calendarSchema.parse(args);
        assertInternal(user);
        const now = new Date();
        const year = p.date ? Number(p.date.slice(0, 4)) : (p.year ?? now.getUTCFullYear());
        const month = p.date ? Number(p.date.slice(5, 7)) : (p.month ?? now.getUTCMonth() + 1);
        const cal = await getCalendarMonth(user, year, month);
        const days = cal.weeks
          .flat()
          .filter((d) => (p.date ? d.date === p.date : d.isCurrentMonth))
          .filter((d) => p.date || d.leave.length || d.holidays.length)
          .map((d) => ({
            date: d.date,
            weekday: new Date(`${d.date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" }),
            ...(d.holidays.length ? { holidays: d.holidays.map((h) => ({ country: h.country, name: h.name })) } : {}),
            off: d.leave.map((l) => ({ person: l.userName, type: l.type, ...(l.isHalfDayHere ? { halfDay: true } : {}) })),
          }));
        const label = p.date ?? `${year}-${String(month).padStart(2, "0")}`;
        const offCount = new Set(days.flatMap((d) => d.off.map((o) => o.person))).size;
        return textResult(
          { period: label, holidayCountries: cal.holidayCountries, days },
          p.date
            ? `${days[0]?.off.length ?? 0} off on ${p.date}.`
            : `${label}: ${offCount} ${offCount === 1 ? "person" : "people"} off on ${days.filter((d) => d.off.length).length} day(s).`,
        );
      },
    },

    // ── Staff records (HR) ──
    {
      name: "list_staff",
      description:
        "The people roster: everyone on Staff with their job title, department, employment type, start date, manager, " +
        "current clients and whether they're a developer. group \"employees\" lists only employees and directors who aren't " +
        "developers; \"others\" the rest (contractors, freelancers, developers). Needs Staff. Personal details are never included. Read-only.",
      inputSchema: {
        type: "object",
        properties: {
          archived: { type: "boolean", description: "People who have left, instead." },
          group: { type: "string", enum: ["employees", "others", "all"] },
        },
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = listStaffSchema.parse(args);
        assertInternal(user);
        assertCan(user, canViewStaff, "view Staff");
        const roster = await listStaff(user.workspaceId, p.archived ? "archived" : "active");
        const employee = (x: { employmentType: string | null; isDeveloper: boolean }) =>
          !x.isDeveloper && (x.employmentType === "EMPLOYEE" || x.employmentType === "DIRECTOR");
        const people = roster.people
          .filter((x) => (p.group === "employees" ? employee(x) : p.group === "others" ? !employee(x) : true))
          .map((x) => ({
            recordId: x.recordId,
            name: x.name,
            ...(x.preferredName ? { preferredName: x.preferredName } : {}),
            email: x.email,
            jobTitle: x.jobTitle,
            department: x.department,
            employmentType: x.employmentType,
            startDate: x.startDate,
            manager: x.managerName,
            developer: x.isDeveloper,
            hasLogin: Boolean(x.memberId),
            clients: x.currentClients.map((c) => c.name),
          }));
        return textResult({ people }, `${people.length} ${people.length === 1 ? "person" : "people"}.`);
      },
    },
    {
      name: "get_staff_record",
      description:
        "One person's Staff record: directory details, and for HR their employment details (contract end, probation, notice, " +
        "days a week, supplier). Their date of birth, address, NI and ID numbers and emergency contacts are never sent here; " +
        "open their Staff page for those. Read-only.",
      inputSchema: { type: "object", properties: { person: { type: "string", description: "A name, an email, a record id, or \"me\"." } }, required: ["person"], additionalProperties: false },
      handler: async (user, args) => {
        const p = personSchema.parse(args);
        assertInternal(user);
        const recordId = await resolveStaffRecordId(user, p.person);
        const r = await getStaffProfile(user, recordId);
        return textResult({
          recordId: r.recordId,
          name: r.name,
          preferredName: r.preferredName,
          pronouns: r.pronouns,
          email: r.email,
          role: r.role,
          jobTitle: r.jobTitle,
          department: r.department,
          employmentType: r.employmentType,
          startDate: r.startDate,
          manager: r.managerName,
          developer: r.isDeveloper,
          clients: r.currentClients.map((c) => c.name),
          ...(r.employment ? { employment: r.employment } : {}),
        });
      },
    },
    {
      name: "update_staff_record",
      description:
        "Change someone's directory details on Staff: preferred name, pronouns, job title, department, employment type " +
        "(EMPLOYEE, DIRECTOR, CONTRACTOR, FREELANCER), start date (it sets their holiday year) or manager (a name). " +
        "Send null to clear a field. HR or whoever edits staff records.",
      inputSchema: {
        type: "object",
        properties: {
          person: { type: "string", description: "A name, an email, a record id, or \"me\"." },
          preferredName: { type: ["string", "null"] },
          pronouns: { type: ["string", "null"] },
          jobTitle: { type: ["string", "null"] },
          department: { type: ["string", "null"] },
          employmentType: { type: ["string", "null"], enum: [...EMPLOYMENT_TYPES, null] },
          startDate: { type: ["string", "null"], description: "YYYY-MM-DD" },
          manager: { type: ["string", "null"], description: "Their manager's name or email, or null for none." },
        },
        required: ["person"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const { person, manager, ...fields } = updateStaffSchema.parse(args);
        assertInternal(user);
        assertCan(user, canEditStaffDirectory, "edit staff details");
        const recordId = await resolveStaffRecordId(user, person);
        const managerRecordId = manager === undefined ? undefined : manager === null ? null : await resolveStaffRecordId(user, manager);
        await updateStaffDetails(user.workspaceId, recordId, { ...fields, ...(managerRecordId !== undefined ? { managerRecordId } : {}) });
        const r = await getStaffProfile(user, recordId);
        return textResult(
          { recordId, jobTitle: r.jobTitle, department: r.department, employmentType: r.employmentType, startDate: r.startDate, manager: r.managerName },
          `Updated ${r.name}'s Staff record.`,
        );
      },
    },
    {
      name: "update_employment",
      description:
        "Change someone's employment details: contract end date, probation end, notice period in weeks, days a week. " +
        "null clears a field. HR only; the change is written to their HR access log.",
      inputSchema: {
        type: "object",
        properties: {
          person: { type: "string", description: "A name, an email, a record id, or \"me\"." },
          endDate: { type: ["string", "null"], description: "YYYY-MM-DD" },
          probationEndsOn: { type: ["string", "null"], description: "YYYY-MM-DD" },
          noticePeriodWeeks: { type: ["integer", "null"] },
          daysPerWeek: { type: ["number", "null"] },
        },
        required: ["person"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const { person, ...fields } = updateEmploymentSchema.parse(args);
        assertInternal(user);
        const recordId = await resolveStaffRecordId(user, person);
        await updateEmployment(user, recordId, fields);
        const r = await getStaffProfile(user, recordId);
        return textResult({ recordId, employment: r.employment }, `Updated ${r.name}'s employment details.`);
      },
    },
    {
      name: "list_staff_documents",
      description:
        "Someone's HR documents (contract, NDA, right to work, starter checklist and the rest): what's on file, what's been " +
        "asked for, what's required and missing, and expiry dates. Titles and dates only; files open on the Staff page. " +
        "Yours, or anyone's for HR. Read-only.",
      inputSchema: { type: "object", properties: { person: { type: "string", description: "A name, an email, a record id, or \"me\"." } }, required: ["person"], additionalProperties: false },
      handler: async (user, args) => {
        const p = personSchema.parse(args);
        assertInternal(user);
        const recordId = await resolveStaffRecordId(user, p.person);
        const v = await listDocuments(user, recordId);
        return textResult({
          required: v.required.map((r) => ({ type: r.type, label: STAFF_DOCUMENT_LABEL[r.type], state: r.state })),
          documents: v.documents.map((d) => ({
            id: d.id,
            type: d.type,
            title: d.title,
            status: d.status,
            ...(d.expiresOn ? { expiresOn: d.expiresOn } : {}),
            ...(d.note ? { note: d.note } : {}),
            added: d.createdAt.slice(0, 10),
            ...(d.history ? { version: d.history.version } : {}),
          })),
        });
      },
    },
    {
      name: "request_staff_document",
      description:
        "Ask someone for an HR document (CONTRACT, NDA, RIGHT_TO_WORK, PHOTO_ID, STARTER_CHECKLIST, FIT_NOTE, CERTIFICATE, " +
        "PAYSLIP, OTHER), with an optional note. It shows on their profile and in Backstage → Me until they add it. HR only.",
      inputSchema: {
        type: "object",
        properties: {
          person: { type: "string", description: "A name, an email or a record id." },
          type: { type: "string", enum: [...STAFF_DOCUMENT_TYPES] },
          note: { type: "string" },
        },
        required: ["person", "type"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = requestDocSchema.parse(args);
        assertInternal(user);
        const recordId = await resolveStaffRecordId(user, p.person);
        const d = await requestDocument(user, recordId, { type: p.type, note: p.note });
        return textResult({ id: d.id, type: d.type, status: d.status }, `Asked for: ${STAFF_DOCUMENT_LABEL[d.type]}.`);
      },
    },
    {
      name: "get_hr_overview",
      description:
        "HR's reminders: what's coming up in the next 60 days (contracts ending, probations, supplier renewals, right to work) " +
        "and which records are missing details. HR only, for the people HR looks after. Read-only.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      handler: async (user, args) => {
        z.object({}).strict().parse(args ?? {});
        assertInternal(user);
        // getHrOverview checks HR itself, and limits it to the people HR looks after.
        const o = await getHrOverview(user);
        return textResult(
          {
            comingUp: o.comingUp.map((c) => ({ kind: c.kind, date: c.date, name: c.name })),
            missing: o.missing.map((m) => ({ name: m.name, missing: m.missing })),
          },
          `${o.comingUp.length} coming up, ${o.missing.length} record${o.missing.length === 1 ? "" : "s"} missing details.`,
        );
      },
    },
  ];
}
