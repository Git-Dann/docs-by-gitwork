/**
 * The rest of Backstage over MCP (§406): absences and cover, expenses, staffing alerts, who
 * approves leave, the morning availability post, the client delivery timeline, Google calendar
 * overlays and public holidays. Leave itself and the team calendar are in people-tools.ts.
 *
 * Every tool runs as the person calling it, through the server functions the Backstage page
 * uses, with the same checks the page's routes add on top (Admin for the timeline, the digest
 * channel and approvers; Expenses access for expenses). Guests are refused every tool.
 *
 * Not here, on purpose: Commitments (its to-dos are My work, which never goes to an AI, §291),
 * the Desk's mail, and receipt images (a file, not something to send through a chat).
 */

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { ForbiddenError, assertAtLeastAdmin } from "@/server/auth/effective-user";
import {
  createExpense,
  deleteExpense,
  getExpense,
  getLeaveRequest,
  getStaffingAlerts,
  listExpenses,
  reviewExpense,
  setBackstageApprover,
  updateExpense,
} from "@/server/backstage";
import {
  deleteAbsence,
  endAbsenceCover,
  listAbsencesForMonth,
  listActiveCoversForClient,
  listCoverableClients,
  listTodayAbsences,
  markAbsence,
} from "@/server/absences";
import { getAvailabilitySettings, setAvailabilityDigestChannel } from "@/server/availability-settings";
import { getCalendarTimeline } from "@/server/backstage-timeline";
import { getTeamCalendarEvents, listCalendarConnections } from "@/server/backstage-gcal";
import { getHolidaysForCountry } from "@/server/backstage-holidays";
import type { AbsenceDTO, ExpenseDTO } from "@/types/backstage";
import type { ToolDef } from "@/server/mcp/tool-kit";
import {
  assertInternal,
  isoDay,
  pickOne,
  resolveMemberUserId,
  type PeopleToolDeps,
  type ResolveClient,
} from "@/server/mcp/people-shared";

const ABSENCE_KINDS = ["AWAY", "ILL", "WFH", "APPOINTMENT"] as const;
const EXPENSE_CATEGORIES = ["TRAVEL", "EQUIPMENT", "SOFTWARE", "MEALS", "ACCOMMODATION", "OTHER"] as const;
const EXPENSE_STATUSES = ["SUBMITTED", "APPROVED", "REJECTED", "REIMBURSED"] as const;
const PERSON = { type: "string", description: "Who: a name, an email, or \"me\". Leave out for yourself." };

const day = (iso: string | null) => (iso ? iso.slice(0, 10) : null);

function absenceOut(a: AbsenceDTO) {
  return {
    id: a.id,
    person: a.userName,
    kind: a.kind,
    from: day(a.date),
    ...(a.endDate && day(a.endDate) !== day(a.date) ? { to: day(a.endDate) } : {}),
    ...(a.note ? { note: a.note } : {}),
    ...(a.coverUserName ? { cover: { person: a.coverUserName, client: a.coverClientName, active: a.coverActive } } : {}),
    ...(a.createdByName ? { markedBy: a.createdByName } : {}),
  };
}

function expenseOut(e: ExpenseDTO) {
  return {
    id: e.id,
    person: e.user.name,
    amount: e.amount,
    currency: e.currency,
    category: e.category,
    ...(e.vendor ? { vendor: e.vendor } : {}),
    date: day(e.occurredOn),
    ...(e.notes ? { notes: e.notes } : {}),
    status: e.status,
    receipt: e.hasReceipt,
    ...(e.reviewedBy ? { reviewedBy: e.reviewedBy.name, reviewedAt: day(e.reviewedAt) } : {}),
    ...(e.reviewNote ? { reviewNote: e.reviewNote } : {}),
  };
}

const money = (e: ExpenseDTO) => `${e.currency} ${e.amount.toFixed(2)}`;

function monthOf(p: { year?: number; month?: number }) {
  const now = new Date();
  return { year: p.year ?? now.getUTCFullYear(), month: p.month ?? now.getUTCMonth() + 1 };
}

// ── Schemas ────────────────────────────────────────────────────────────────

const yearMonth = { year: z.number().int().min(2000).max(2100).optional(), month: z.number().int().min(1).max(12).optional() };
const idOnly = z.object({ id: z.string().min(1).max(64) }).strict();

const listAbsencesSchema = z
  .object({ ...yearMonth, person: z.string().min(1).max(200).optional(), kind: z.enum(ABSENCE_KINDS).optional() })
  .strict();

const markAbsenceSchema = z
  .object({
    person: z.string().min(1).max(200).optional(),
    kind: z.enum(ABSENCE_KINDS),
    date: isoDay.optional(),
    endDate: isoDay.optional(),
    note: z.string().max(500).optional(),
    coverPerson: z.string().min(1).max(200).optional(),
    coverClient: z.string().min(1).max(200).optional(),
  })
  .strict()
  .refine((v) => !v.coverPerson || Boolean(v.coverClient), { message: "Name the client the cover picks up (coverClient).", path: ["coverClient"] })
  .refine((v) => !v.endDate || !v.date || v.endDate >= v.date, { message: "endDate must be on or after date", path: ["endDate"] });

const listExpensesSchema = z
  .object({
    everyone: z.boolean().optional(),
    person: z.string().min(1).max(200).optional(),
    status: z.enum(EXPENSE_STATUSES).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  })
  .strict();

const expenseFields = {
  amount: z.number().positive().max(1_000_000),
  currency: z.string().length(3).regex(/^[A-Za-z]{3}$/),
  category: z.enum(EXPENSE_CATEGORIES),
  vendor: z.string().max(120),
  occurredOn: isoDay,
  notes: z.string().max(1000),
};

const submitExpenseSchema = z
  .object({
    amount: expenseFields.amount,
    currency: expenseFields.currency.optional(),
    category: expenseFields.category,
    vendor: expenseFields.vendor.optional(),
    occurredOn: expenseFields.occurredOn,
    notes: expenseFields.notes.optional(),
    person: z.string().min(1).max(200).optional(),
  })
  .strict();

const updateExpenseSchema = z
  .object({
    id: z.string().min(1).max(64),
    amount: expenseFields.amount.optional(),
    currency: expenseFields.currency.optional(),
    category: expenseFields.category.optional(),
    vendor: expenseFields.vendor.optional(),
    occurredOn: expenseFields.occurredOn.optional(),
    notes: expenseFields.notes.optional(),
  })
  .strict();

const reviewExpenseSchema = z
  .object({ id: z.string().min(1).max(64), decision: z.enum(["APPROVED", "REJECTED", "REIMBURSED"]), note: z.string().max(1000).optional() })
  .strict();

const alertsSchema = z.object({ days: z.number().int().min(1).max(180).optional() }).strict();
const approverSchema = z.object({ person: z.string().min(1).max(200), canApprove: z.boolean() }).strict();
const digestSchema = z
  .object({ channelId: z.string().min(1).max(64).nullable(), channelName: z.string().max(200).optional() })
  .strict();
const monthSchema = z.object(yearMonth).strict();
const eventsSchema = z.object({ ...yearMonth, people: z.array(z.string().min(1).max(200)).min(1).max(20) }).strict();
const holidaysSchema = z
  .object({ country: z.string().regex(/^[A-Za-z]{2}$/).optional(), year: z.number().int().min(2000).max(2100).optional(), from: isoDay.optional(), to: isoDay.optional() })
  .strict();
const coverOptionsSchema = z.object({ person: z.string().min(1).max(200) }).strict();
const clientSchema = z.object({ client: z.string().min(1).max(200) }).strict();
const empty = z.object({}).strict();

export function buildBackstageTools({ textResult, resolveClient }: PeopleToolDeps & { resolveClient: ResolveClient }): ToolDef[] {
  return [
    // ── Leave, one request ──
    {
      name: "get_leave_request",
      description: "One leave request in full, by id (from list_leave): type, dates, working days, status, reason and who decided it. Read-only.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
      handler: async (user, args) => {
        const { id } = idOnly.parse(args);
        assertInternal(user);
        const r = await getLeaveRequest(user, id);
        return textResult({
          id: r.id,
          person: r.user.name,
          type: r.type,
          start: day(r.startDate),
          end: day(r.endDate),
          halfDayStart: r.halfDayStart,
          halfDayEnd: r.halfDayEnd,
          workingDays: r.workingDays,
          countsToAllowance: r.countsToAllowance,
          status: r.status,
          reason: r.reason,
          decidedBy: r.approvedBy?.name ?? null,
          note: r.rejectionNote,
          requested: day(r.createdAt),
        });
      },
    },

    // ── Absences: out today, ill, working from home, an appointment ──
    {
      name: "list_absences",
      description:
        "Who's out: absences are the same-day statuses (AWAY, ILL, WFH, APPOINTMENT), separate from booked leave. With no " +
        "month it's everyone out today; with year/month it's that month. Filter by person or kind. Shows any cover arranged " +
        "(a stand-in developer on one client). Read-only.",
      inputSchema: {
        type: "object",
        properties: {
          year: { type: "integer" },
          month: { type: "integer", description: "1–12. Leave out year and month for today." },
          person: PERSON,
          kind: { type: "string", enum: [...ABSENCE_KINDS] },
        },
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = listAbsencesSchema.parse(args);
        assertInternal(user);
        const rows = p.year || p.month ? await listAbsencesForMonth(user, monthOf(p).year, monthOf(p).month) : await listTodayAbsences(user);
        const who = p.person ? await resolveMemberUserId(user, p.person) : null;
        const picked = rows.filter((a) => (!who || a.userId === who) && (!p.kind || a.kind === p.kind));
        return textResult(
          { absences: picked.map(absenceOut) },
          picked.length ? `${picked.length} absence${picked.length === 1 ? "" : "s"}.` : p.year || p.month ? "No absences that month." : "Nobody is marked out today.",
        );
      },
    },
    {
      name: "mark_absence",
      description:
        "Mark someone out: AWAY, ILL, WFH (working from home) or APPOINTMENT, for today or from date to endDate, with a note. " +
        "Optionally arrange cover: coverPerson picks up the absent person's open tasks on coverClient until they're back " +
        "(list_cover_options shows which clients they have work on). Anyone on the team can mark an absence, as on the page.",
      inputSchema: {
        type: "object",
        properties: {
          person: PERSON,
          kind: { type: "string", enum: [...ABSENCE_KINDS] },
          date: { type: "string", description: "YYYY-MM-DD, the first day. Today if left out." },
          endDate: { type: "string", description: "YYYY-MM-DD, the last day. Leave out for one day." },
          note: { type: "string" },
          coverPerson: { type: "string", description: "The developer covering: a name or email." },
          coverClient: { type: "string", description: "The client they cover on: a name or slug." },
        },
        required: ["kind"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = markAbsenceSchema.parse(args);
        assertInternal(user);
        const userId = await resolveMemberUserId(user, p.person);
        const coverUserId = p.coverPerson ? await resolveMemberUserId(user, p.coverPerson) : undefined;
        const coverClientId = p.coverClient ? (await resolveClient(user, p.coverClient)).id : undefined;
        const a = await markAbsence(user, { userId, kind: p.kind, date: p.date, endDate: p.endDate, note: p.note, coverUserId, coverClientId });
        return textResult(absenceOut(a), `Marked ${a.userName} ${a.kind.toLowerCase()}${a.coverUserName ? `, ${a.coverUserName} covering ${a.coverClientName}` : ""}.`);
      },
    },
    {
      name: "end_absence_cover",
      description: "End a cover now: the covering developer's tasks go back to the person who was out. The absence stays. Find the id with list_absences.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
      handler: async (user, args) => {
        const { id } = idOnly.parse(args);
        assertInternal(user);
        const a = await endAbsenceCover(user, id);
        return textResult(absenceOut(a), `Cover ended for ${a.userName}.`);
      },
    },
    {
      name: "delete_absence",
      description: "Remove an absence marked by mistake. Any cover is undone first, so nobody is left holding the tasks. Find the id with list_absences.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
      handler: async (user, args) => {
        const { id } = idOnly.parse(args);
        assertInternal(user);
        await deleteAbsence(user, id);
        return textResult({ deleted: id }, "Absence removed.");
      },
    },
    {
      name: "list_cover_options",
      description: "The clients someone has open tasks on, so you can arrange cover while they're out, and who's already on each. Read-only.",
      inputSchema: { type: "object", properties: { person: { type: "string", description: "The person who's out." } }, required: ["person"], additionalProperties: false },
      handler: async (user, args) => {
        const p = coverOptionsSchema.parse(args);
        assertInternal(user);
        const userId = await resolveMemberUserId(user, p.person);
        const rows = await listCoverableClients(user, userId);
        return textResult({ clients: rows.map((c) => ({ client: c.clientName, openTasks: c.taskCount })) }, `${rows.length} client${rows.length === 1 ? "" : "s"} with open work.`);
      },
    },
    {
      name: "list_client_covers",
      description: "Covers running now on one client: who's out and who's covering, until when. Read-only.",
      inputSchema: { type: "object", properties: { client: { type: "string", description: "A client's name or slug." } }, required: ["client"], additionalProperties: false },
      handler: async (user, args) => {
        const p = clientSchema.parse(args);
        assertInternal(user);
        const c = await resolveClient(user, p.client);
        const rows = await listActiveCoversForClient(user, c.id);
        return textResult(
          { client: c.name, covers: rows.map((r) => ({ absenceId: r.absenceId, out: r.absentUserName, covering: r.coverUserName, until: day(r.endDate) })) },
          rows.length ? `${rows.length} cover${rows.length === 1 ? "" : "s"} on ${c.name}.` : `No cover running on ${c.name}.`,
        );
      },
    },

    // ── Expenses ──
    {
      name: "list_expenses",
      description:
        "Expense claims: your own by default, or everyone's (everyone: true, for whoever reviews expenses), optionally one " +
        "person's. Filter by status (SUBMITTED, APPROVED, REJECTED, REIMBURSED). Newest first. Needs Expenses. Read-only.",
      inputSchema: {
        type: "object",
        properties: {
          everyone: { type: "boolean" },
          person: { type: "string", description: "Only this person's (needs everyone's)." },
          status: { type: "string", enum: [...EXPENSE_STATUSES] },
          limit: { type: "integer", description: "Most to return (default 50, at most 200)." },
        },
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = listExpensesSchema.parse(args);
        assertInternal(user);
        const who = p.person ? await resolveMemberUserId(user, p.person) : null;
        const all = p.everyone || (who !== null && who !== user.id);
        const rows = await listExpenses(user, { scope: all ? "all" : "me", status: p.status, limit: who ? 200 : (p.limit ?? 50) });
        const picked = rows.filter((e) => !who || e.user.id === who).slice(0, p.limit ?? 50);
        const totals: Record<string, number> = {};
        for (const e of picked) totals[e.currency] = (totals[e.currency] ?? 0) + e.amount;
        return textResult(
          { expenses: picked.map(expenseOut), totals },
          picked.length ? `${picked.length} expense${picked.length === 1 ? "" : "s"}: ${Object.entries(totals).map(([c, n]) => `${c} ${n.toFixed(2)}`).join(", ")}.` : "No expenses match.",
        );
      },
    },
    {
      name: "get_expense",
      description: "One expense claim in full, by id. Your own, or anyone's if you review expenses. Read-only.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
      handler: async (user, args) => {
        const { id } = idOnly.parse(args);
        assertInternal(user);
        return textResult(expenseOut(await getExpense(user, id)));
      },
    },
    {
      name: "submit_expense",
      description:
        "Claim an expense: amount, currency (GBP if left out), category (TRAVEL, EQUIPMENT, SOFTWARE, MEALS, ACCOMMODATION, " +
        "OTHER), the date it was spent, and optionally the vendor and notes. It goes in as SUBMITTED for review. Someone who " +
        "reviews expenses can file one for another person. Add the receipt on the Backstage page.",
      inputSchema: {
        type: "object",
        properties: {
          amount: { type: "number" },
          currency: { type: "string", description: "Three letters, e.g. GBP, EUR, USD." },
          category: { type: "string", enum: [...EXPENSE_CATEGORIES] },
          vendor: { type: "string" },
          occurredOn: { type: "string", description: "YYYY-MM-DD" },
          notes: { type: "string" },
          person: { type: "string", description: "Who it's for. Leave out for yourself." },
        },
        required: ["amount", "category", "occurredOn"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const { person, ...p } = submitExpenseSchema.parse(args);
        assertInternal(user);
        const userId = person ? await resolveMemberUserId(user, person) : user.id;
        const e = await createExpense(user, {
          ...p,
          currency: (p.currency ?? "GBP").toUpperCase(),
          ...(userId !== user.id ? { userId } : {}),
        });
        return textResult(expenseOut(e), `Submitted ${money(e)} (${e.category.toLowerCase()}) for ${e.user.name}.`);
      },
    },
    {
      name: "update_expense",
      description: "Change an expense claim's amount, currency, category, vendor, date or notes, while it's waiting for review: your own, or anyone's if you review expenses. Find the id with list_expenses.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          amount: { type: "number" },
          currency: { type: "string" },
          category: { type: "string", enum: [...EXPENSE_CATEGORIES] },
          vendor: { type: "string" },
          occurredOn: { type: "string", description: "YYYY-MM-DD" },
          notes: { type: "string" },
        },
        required: ["id"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const { id, ...fields } = updateExpenseSchema.parse(args);
        assertInternal(user);
        const e = await updateExpense(user, id, { ...fields, ...(fields.currency ? { currency: fields.currency.toUpperCase() } : {}) });
        return textResult(expenseOut(e), `Updated: ${money(e)} for ${e.user.name}.`);
      },
    },
    {
      name: "delete_expense",
      description: "Withdraw an expense claim, with its receipt, while it's waiting for review: your own, or anyone's if you review expenses. Find the id with list_expenses.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
      handler: async (user, args) => {
        const { id } = idOnly.parse(args);
        assertInternal(user);
        await deleteExpense(user, id);
        return textResult({ deleted: id }, "Expense withdrawn.");
      },
    },
    {
      name: "review_expense",
      description: "Approve, reject or mark as reimbursed an expense claim, with an optional note. For whoever reviews expenses; the person is told.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          decision: { type: "string", enum: ["APPROVED", "REJECTED", "REIMBURSED"] },
          note: { type: "string" },
        },
        required: ["id", "decision"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = reviewExpenseSchema.parse(args);
        assertInternal(user);
        const e = await reviewExpense(user, p.id, p.decision, p.note);
        return textResult(expenseOut(e), `${e.status.charAt(0)}${e.status.slice(1).toLowerCase()}: ${money(e)} for ${e.user.name}.`);
      },
    },

    // ── Staffing ──
    {
      name: "get_staffing_alerts",
      description:
        "Staffing alerts for the next few weeks (30 days unless you say): approved leave coming up, public holidays and who " +
        "they affect, and days when more than one person is off at once. The same list as Backstage and HQ. Read-only.",
      inputSchema: { type: "object", properties: { days: { type: "integer", description: "How far ahead, 1–180." } }, additionalProperties: false },
      handler: async (user, args) => {
        const p = alertsSchema.parse(args);
        assertInternal(user);
        const r = await getStaffingAlerts(user, { windowDays: p.days });
        const alerts = r.alerts.map((a) =>
          a.kind === "leave"
            ? { kind: a.kind, person: a.user.name, type: a.type, from: day(a.startDate), to: day(a.endDate) }
            : a.kind === "holiday"
              ? { kind: a.kind, date: day(a.date), name: a.name, country: a.country, affects: a.affectedMembers.map((m) => m.name) }
              : { kind: a.kind, date: day(a.date), off: a.users.map((u) => u.name) },
        );
        return textResult({ days: r.windowDays, alerts }, `${alerts.length} alert${alerts.length === 1 ? "" : "s"} in the next ${r.windowDays} days.`);
      },
    },
    {
      name: "set_leave_approver",
      description:
        "Let someone approve leave, or take that away. It overrides what their role gives them, either way. Admins only; " +
        "the same switch as on Backstage.",
      inputSchema: {
        type: "object",
        properties: { person: { type: "string", description: "A name or email." }, canApprove: { type: "boolean" } },
        required: ["person", "canApprove"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = approverSchema.parse(args);
        assertInternal(user);
        const userId = await resolveMemberUserId(user, p.person);
        await setBackstageApprover(user, userId, p.canApprove);
        return textResult({ person: p.person, canApprove: p.canApprove }, p.canApprove ? "They can now approve leave." : "They can no longer approve leave.");
      },
    },
    {
      name: "get_availability_digest",
      description: "Which Slack channel gets the morning post of who's off and out today. Read-only.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      handler: async (user, args) => {
        empty.parse(args ?? {});
        assertInternal(user);
        const s = await getAvailabilitySettings(user);
        return textResult(s, s.digestChannelId ? `Posts to #${s.digestChannelName ?? s.digestChannelId}.` : "No channel set, so nothing is posted.");
      },
    },
    {
      name: "set_availability_digest",
      description: "Choose the Slack channel for the morning post of who's off and out today (its id, and its name for display), or null to stop it. Admins only.",
      inputSchema: {
        type: "object",
        properties: { channelId: { type: ["string", "null"] }, channelName: { type: "string" } },
        required: ["channelId"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = digestSchema.parse(args);
        assertInternal(user);
        assertAtLeastAdmin(user);
        const s = await setAvailabilityDigestChannel(user, p.channelId, p.channelName ?? null);
        return textResult(s, s.digestChannelId ? `The morning post goes to #${s.digestChannelName ?? s.digestChannelId}.` : "The morning post is off.");
      },
    },
    {
      name: "get_delivery_timeline",
      description:
        "What each client is working on across a month (this month by default): their dated feature blocks with progress, " +
        "and milestones, as shown on the Backstage calendar. Admins only. Read-only.",
      inputSchema: { type: "object", properties: { year: { type: "integer" }, month: { type: "integer", description: "1–12" } }, additionalProperties: false },
      handler: async (user, args) => {
        const p = monthSchema.parse(args);
        assertInternal(user);
        assertAtLeastAdmin(user);
        const { year, month } = monthOf(p);
        const t = await getCalendarTimeline(user, year, month);
        return textResult(
          {
            blocks: t.blocks.map((b) => ({ client: b.clientName, name: b.name, from: day(b.startDate), to: day(b.endDate), progress: b.progress })),
            milestones: t.milestones.map((m) => ({ client: m.clientName, name: m.name, date: day(m.date) })),
          },
          `${t.blocks.length} block${t.blocks.length === 1 ? "" : "s"} and ${t.milestones.length} milestone${t.milestones.length === 1 ? "" : "s"}.`,
        );
      },
    },

    // ── Google calendars on the team calendar ──
    {
      name: "list_calendar_connections",
      description: "Whose Google Calendar can be shown on the team calendar (they've connected Google), employees marked. Read-only.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      handler: async (user, args) => {
        empty.parse(args ?? {});
        assertInternal(user);
        const c = await listCalendarConnections(user);
        return textResult(
          { youAreConnected: c.selfConnected, people: c.members.map((m) => ({ name: m.name, employee: m.isEmployee, ...(m.isSelf ? { you: true } : {}) })) },
          `${c.members.length} connected.`,
        );
      },
    },
    {
      name: "get_calendar_events",
      description:
        "Events from connected Google Calendars (list_calendar_connections) for a month: what each named person has on, " +
        "with all-day and out-of-office marked. The same events the team calendar overlays. Read-only.",
      inputSchema: {
        type: "object",
        properties: {
          people: { type: "array", items: { type: "string" }, description: "Names or emails, up to 20." },
          year: { type: "integer" },
          month: { type: "integer", description: "1–12" },
        },
        required: ["people"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = eventsSchema.parse(args);
        assertInternal(user);
        const conns = await listCalendarConnections(user);
        const ids = p.people.map((name) => pickOne(name, conns.members, (m) => ({ id: m.id, name: m.name }), "connected calendar").id);
        const { year, month } = monthOf(p);
        const events = await getTeamCalendarEvents(user, ids, year, month);
        return textResult(
          {
            events: events.map((e) => ({
              person: e.userName,
              title: e.summary,
              start: e.start,
              end: e.end,
              ...(e.allDay ? { allDay: true } : {}),
              ...(e.outOfOffice ? { outOfOffice: true } : {}),
            })),
          },
          `${events.length} event${events.length === 1 ? "" : "s"}.`,
        );
      },
    },
    {
      name: "get_public_holidays",
      description:
        "Public and religious holidays for a country (a two-letter code, e.g. GB, PK, IN) over a year or between two dates. " +
        "Left out, the countries the team is in. These are the days leave doesn't count. Read-only.",
      inputSchema: {
        type: "object",
        properties: {
          country: { type: "string", description: "ISO code, e.g. GB." },
          year: { type: "integer" },
          from: { type: "string", description: "YYYY-MM-DD" },
          to: { type: "string", description: "YYYY-MM-DD" },
        },
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = holidaysSchema.parse(args);
        assertInternal(user);
        const year = p.year ?? new Date().getUTCFullYear();
        const from = new Date(`${p.from ?? `${year}-01-01`}T00:00:00Z`);
        const to = new Date(`${p.to ?? `${year}-12-31`}T00:00:00Z`);
        if (to < from) throw new ForbiddenError("to must be on or after from.");
        let countries = p.country ? [p.country.toUpperCase()] : [];
        if (!countries.length) {
          const rows = await prisma.workspaceMember.findMany({ where: { workspaceId: user.workspaceId, ...ACTIVE_MEMBER }, select: { countryCode: true }, distinct: ["countryCode"] });
          countries = rows.map((r) => r.countryCode).filter(Boolean).sort();
          if (!countries.length) countries = ["GB"];
        }
        const holidays = countries.flatMap((c) => getHolidaysForCountry(c, from, to)).map((h) => ({ date: day(h.date), name: h.name, country: h.country, type: h.type }));
        holidays.sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
        return textResult({ countries, holidays }, `${holidays.length} holiday${holidays.length === 1 ? "" : "s"} (${countries.join(", ")}).`);
      },
    },
  ];
}
