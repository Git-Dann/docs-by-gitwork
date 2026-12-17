/**
 * The rest of Backstage over MCP (§406): absences and cover, expenses, staffing alerts,
 * approvers, the morning post, the delivery timeline, calendars and holidays. These pin what is
 * the MCP's own: guests refused, the Admin checks the page's routes add, names resolved to the
 * right people and clients, the module map, and Commitments (My work) never reachable.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
const members = vi.hoisted(() => [
  { user: { id: "u-dan", name: "Dan Lindsay", email: "dan@x.test" } },
  { user: { id: "u-hamza", name: "Hamza Ahmad", email: "hamza@x.test" } },
  { user: { id: "u-waqar", name: "Waqar Khan", email: "waqar@x.test" } },
]);
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspaceMember: {
      findMany: vi.fn(async (q: { distinct?: string[] }) => (q?.distinct ? [{ countryCode: "GB" }, { countryCode: "PK" }] : members)),
    },
  },
}));
const backstage = vi.hoisted(() => ({
  createExpense: vi.fn(),
  deleteExpense: vi.fn(),
  getExpense: vi.fn(),
  getLeaveRequest: vi.fn(),
  getStaffingAlerts: vi.fn(),
  listExpenses: vi.fn(),
  reviewExpense: vi.fn(),
  setBackstageApprover: vi.fn(),
  updateExpense: vi.fn(),
}));
vi.mock("@/server/backstage", () => backstage);
const absences = vi.hoisted(() => ({
  deleteAbsence: vi.fn(),
  endAbsenceCover: vi.fn(),
  listAbsencesForMonth: vi.fn(),
  listActiveCoversForClient: vi.fn(),
  listCoverableClients: vi.fn(),
  listTodayAbsences: vi.fn(),
  markAbsence: vi.fn(),
}));
vi.mock("@/server/absences", () => absences);
const settings = vi.hoisted(() => ({ getAvailabilitySettings: vi.fn(), setAvailabilityDigestChannel: vi.fn() }));
vi.mock("@/server/availability-settings", () => settings);
const timeline = vi.hoisted(() => ({ getCalendarTimeline: vi.fn() }));
vi.mock("@/server/backstage-timeline", () => timeline);
const gcal = vi.hoisted(() => ({ getTeamCalendarEvents: vi.fn(), listCalendarConnections: vi.fn() }));
vi.mock("@/server/backstage-gcal", () => gcal);
vi.mock("@/server/backstage-holidays", () => ({
  getHolidaysForCountry: vi.fn((c: string) => [{ date: c === "GB" ? "2026-12-25" : "2026-12-25", name: "Christmas Day", type: "public", country: c }]),
}));
vi.mock("@/server/staff", () => ({ getOwnStaffRecordId: vi.fn(), listStaff: vi.fn() }));

import type { EffectiveUser } from "@/server/auth/effective-user";
import { textResult } from "@/server/mcp/tool-kit";
import { buildBackstageTools } from "@/server/mcp/backstage-tools";
import { mcpToolModule, mcpToolUse } from "@/server/mcp/tool-modules";
import { areaOf } from "@/components/settings/mcp/tool-areas";

const resolveClient = vi.fn(async (_u: EffectiveUser, input: string) => ({ id: "c-wedge", slug: "big-wedge", name: input === "wedge" ? "Big Wedge" : input }));
const tools = buildBackstageTools({ textResult, resolveClient });
const tool = (name: string) => tools.find((t) => t.name === name)!;
const person = (role: string, permissions: string[] = []) =>
  ({ id: "u-dan", name: "Dan", email: "dan@x.test", role, permissions, workspaceId: "ws1", membershipId: "m1" }) as unknown as EffectiveUser;
const staff = person("STAFF");
const admin = person("ADMIN", ["backstage.approve", "expenses"]);
const body = (out: { content: Array<{ text: string }> }) => JSON.parse(out.content[0].text.split("\n\n").slice(1).join("\n\n") || out.content[0].text);

/** Arguments each tool accepts, so the guest test is refused by the guest check, not the schema. */
const VALID: Record<string, Record<string, unknown>> = {
  get_leave_request: { id: "l1" },
  list_absences: {},
  mark_absence: { kind: "WFH" },
  end_absence_cover: { id: "a1" },
  delete_absence: { id: "a1" },
  list_cover_options: { person: "Hamza" },
  list_client_covers: { client: "wedge" },
  list_expenses: {},
  get_expense: { id: "e1" },
  submit_expense: { amount: 10, category: "TRAVEL", occurredOn: "2026-12-17" },
  update_expense: { id: "e1", amount: 12 },
  delete_expense: { id: "e1" },
  review_expense: { id: "e1", decision: "APPROVED" },
  get_staffing_alerts: {},
  set_leave_approver: { person: "Hamza", canApprove: true },
  get_availability_digest: {},
  set_availability_digest: { channelId: null },
  get_delivery_timeline: {},
  list_calendar_connections: {},
  get_calendar_events: { people: ["Hamza"] },
  get_public_holidays: {},
};

const absence = (over: Record<string, unknown> = {}) => ({
  id: "a1",
  userId: "u-hamza",
  userName: "Hamza Ahmad",
  userAvatarUrl: null,
  date: "2026-12-17T00:00:00.000Z",
  endDate: null,
  kind: "ILL",
  note: null,
  createdById: "u-dan",
  createdByName: "Dan Lindsay",
  slackChannelName: null,
  slackPosted: false,
  coverUserId: null,
  coverUserName: null,
  coverClientId: null,
  coverClientName: null,
  coverActive: false,
  createdAt: "",
  ...over,
});

const expense = (over: Record<string, unknown> = {}) => ({
  id: "e1",
  workspaceId: "ws1",
  user: { id: "u-hamza", name: "Hamza Ahmad", avatarUrl: null },
  amount: 42.5,
  currency: "GBP",
  category: "TRAVEL",
  vendor: null,
  occurredOn: "2026-12-17T00:00:00.000Z",
  notes: null,
  hasReceipt: false,
  receiptResolved: false,
  status: "SUBMITTED",
  reviewedBy: null,
  reviewedAt: null,
  reviewNote: null,
  createdAt: "",
  updatedAt: "",
  ...over,
});

beforeEach(() => vi.clearAllMocks());

describe("everyone", () => {
  it("has valid arguments listed for every tool", () => {
    expect(Object.keys(VALID).sort()).toEqual(tools.map((t) => t.name).sort());
  });

  it("guests are refused every tool before anything is read or written", async () => {
    for (const t of tools) {
      await expect(t.handler(person("GUEST"), VALID[t.name]), t.name).rejects.toThrow(/team only/);
    }
    for (const fn of [...Object.values(backstage), ...Object.values(absences), ...Object.values(settings), ...Object.values(gcal)]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });
});

describe("absences", () => {
  it("marks someone ill with cover, resolving both people and the client by name", async () => {
    absences.markAbsence.mockResolvedValue(absence({ coverUserId: "u-waqar", coverUserName: "Waqar Khan", coverClientId: "c-wedge", coverClientName: "Big Wedge", coverActive: true }));
    const out = await tool("mark_absence").handler(staff, { person: "Hamza", kind: "ILL", coverPerson: "Waqar", coverClient: "wedge" });
    expect(absences.markAbsence).toHaveBeenCalledWith(staff, expect.objectContaining({ userId: "u-hamza", kind: "ILL", coverUserId: "u-waqar", coverClientId: "c-wedge" }));
    expect(out.content[0].text).toContain("Waqar Khan covering Big Wedge");
  });

  it("a cover needs a client, and is refused before anything is written", async () => {
    await expect(tool("mark_absence").handler(staff, { kind: "AWAY", coverPerson: "Waqar" })).rejects.toThrow();
    expect(absences.markAbsence).not.toHaveBeenCalled();
  });

  it("today by default, a month when asked, narrowed to one person", async () => {
    absences.listTodayAbsences.mockResolvedValue([absence(), absence({ id: "a2", userId: "u-waqar", userName: "Waqar Khan", kind: "WFH" })]);
    const today = body(await tool("list_absences").handler(staff, { person: "Hamza" }));
    expect(absences.listAbsencesForMonth).not.toHaveBeenCalled();
    expect(today.absences.map((a: { person: string }) => a.person)).toEqual(["Hamza Ahmad"]);
    absences.listAbsencesForMonth.mockResolvedValue([]);
    await tool("list_absences").handler(staff, { year: 2026, month: 11 });
    expect(absences.listAbsencesForMonth).toHaveBeenCalledWith(staff, 2026, 11);
  });
});

describe("expenses", () => {
  it("someone else's claims ask for everyone's, then narrow to them, with totals", async () => {
    backstage.listExpenses.mockResolvedValue([expense(), expense({ id: "e2", user: { id: "u-waqar", name: "Waqar Khan", avatarUrl: null }, amount: 9 })]);
    const out = body(await tool("list_expenses").handler(admin, { person: "Hamza" }));
    expect(backstage.listExpenses).toHaveBeenCalledWith(admin, expect.objectContaining({ scope: "all" }));
    expect(out.expenses).toHaveLength(1);
    expect(out.totals).toEqual({ GBP: 42.5 });
  });

  it("your own claim files without a userId, in GBP unless you say", async () => {
    backstage.createExpense.mockResolvedValue(expense({ user: { id: "u-dan", name: "Dan", avatarUrl: null } }));
    await tool("submit_expense").handler(staff, { amount: 42.5, category: "TRAVEL", occurredOn: "2026-12-17" });
    const input = backstage.createExpense.mock.calls[0][1];
    expect(input.currency).toBe("GBP");
    expect(input).not.toHaveProperty("userId");
  });
});

describe("Admin-only, as the page's routes are", () => {
  it("the delivery timeline and the morning post channel refuse anyone below Admin", async () => {
    await expect(tool("get_delivery_timeline").handler(staff, {})).rejects.toThrow(/Admin/);
    await expect(tool("set_availability_digest").handler(staff, { channelId: "C1" })).rejects.toThrow(/Admin/);
    expect(timeline.getCalendarTimeline).not.toHaveBeenCalled();
    expect(settings.setAvailabilityDigestChannel).not.toHaveBeenCalled();
  });
});

describe("calendars and holidays", () => {
  it("calendar events only for people who have connected Google", async () => {
    gcal.listCalendarConnections.mockResolvedValue({ selfConnected: true, members: [{ id: "u-hamza", name: "Hamza Ahmad", isSelf: false, isEmployee: false }] });
    gcal.getTeamCalendarEvents.mockResolvedValue([]);
    await tool("get_calendar_events").handler(staff, { people: ["Hamza"], year: 2026, month: 12 });
    expect(gcal.getTeamCalendarEvents).toHaveBeenCalledWith(staff, ["u-hamza"], 2026, 12);
    await expect(tool("get_calendar_events").handler(staff, { people: ["Waqar"] })).rejects.toThrow(/No connected calendar/);
  });

  it("holidays default to the countries the team is in", async () => {
    const out = body(await tool("get_public_holidays").handler(staff, { year: 2026 }));
    expect(out.countries).toEqual(["GB", "PK"]);
  });
});

describe("wiring", () => {
  it("every tool is Backstage's and sits in its area; list_/get_ are reads", () => {
    for (const t of tools) {
      expect(mcpToolModule(t.name), t.name).toBe("backstage");
      expect(areaOf(t.name).id, t.name).toBe("backstage");
      expect(mcpToolUse(t.name), t.name).toBe(/^(list|get)_/.test(t.name) ? "read" : "write");
    }
  });

  it("every tool refuses a guest first, and Commitments (My work) is never reached", () => {
    const src = readFileSync(join(process.cwd(), "src/server/mcp/backstage-tools.ts"), "utf8").replace(/^\s*(\*|\/\/).*$/gm, "");
    expect((src.match(/assertInternal\(user\);/g) ?? []).length).toBe(tools.length);
    expect(src).not.toMatch(/commitments|my-work|myWork/i);
  });
});
