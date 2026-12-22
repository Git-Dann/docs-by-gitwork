// Leave arithmetic and the races around deciding leave: half days on a single day and across the
// holiday-year boundary, an edit can't put the end before the start, two approvers can't both
// decide one request, and weekends aren't staffing conflicts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const leaveRequest = {
  findFirst: vi.fn(),
  findFirstOrThrow: vi.fn(),
  findMany: vi.fn(),
  update: vi.fn(),
  updateMany: vi.fn(),
};
const workspaceMember = { findFirst: vi.fn(), findMany: vi.fn() };
const workspace = { findUnique: vi.fn() };
const dispatchNotification = vi.fn();

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({ prisma: { leaveRequest, workspaceMember, workspace } }));
vi.mock("@/server/notifications", () => ({ dispatchNotification }));
vi.mock("@/server/email", () => ({ sendWorkspaceEmail: vi.fn(), listExpenseReviewerEmails: vi.fn(), escapeHtml: (s: string) => s }));
vi.mock("@/server/auth/effective-user", () => ({
  ForbiddenError: class extends Error {
    status = 403;
  },
  canApproveBackstage: () => true,
  canManageExpenses: () => true,
  canManageHr: () => true,
  canReviewExpenses: () => true,
}));
vi.mock("@/server/backstage-people", () => ({
  isGitworkUser: vi.fn(async () => true),
  leaveApproverUserIds: vi.fn(async () => []),
  assertLooksAfterLeaveOf: vi.fn(async () => undefined),
  gitworkUserFilter: vi.fn(async () => ({})),
  staffFactsByUser: vi.fn(async () => new Map()),
  staffOnlyView: vi.fn(async () => false),
}));

const backstage = await import("@/server/backstage");

const ADMIN = { id: "u-admin", role: "ADMIN", workspaceId: "w1" } as unknown as Parameters<typeof backstage.updateLeaveRequest>[0];
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const ROW_INCLUDES = { user: { id: "u1", name: "One", email: "one@x", avatarUrl: null }, approvedBy: null };

beforeEach(() => {
  vi.clearAllMocks();
  workspaceMember.findFirst.mockResolvedValue({ countryCode: "GB", annualLeaveDays: 25 });
  workspace.findUnique.mockResolvedValue({ defaultAnnualLeaveDays: 25, holidayCountries: ["GB"] });
});
afterEach(() => vi.useRealTimers());

describe("working days", () => {
  it("a one-day request with only the end half-day flag is half a day", () => {
    // Tuesday 15 Dec 2026, an ordinary working day in GB.
    expect(backstage.computeWorkingDaysForTest(d("2026-12-15"), d("2026-12-15"), false, true, "GB")).toBe(0.5);
    expect(backstage.computeWorkingDaysForTest(d("2026-12-15"), d("2026-12-15"), true, false, "GB")).toBe(0.5);
    expect(backstage.computeWorkingDaysForTest(d("2026-12-15"), d("2026-12-15"), false, false, "GB")).toBe(1);
    // Mon-Tue with both halves is one day.
    expect(backstage.computeWorkingDaysForTest(d("2026-12-14"), d("2026-12-15"), true, true, "GB")).toBe(1);
  });

  it("a half day on a day that isn't counted takes nothing off (§430)", () => {
    // Sat 12 Dec - Tue 15 Dec 2026: Mon + Tue count; the Saturday "half" start is not a working day.
    expect(backstage.computeWorkingDaysForTest(d("2026-12-12"), d("2026-12-15"), true, false, "GB")).toBe(2);
    // Thu 24 - Fri 25 Dec: Christmas Day is the end, so its half flag takes nothing off.
    expect(backstage.computeWorkingDaysForTest(d("2026-12-24"), d("2026-12-25"), false, true, "GB")).toBe(1);
  });

  it("GB includes England's August bank holiday (§430)", () => {
    // Mon 31 Aug 2026 is the Summer bank holiday in England & Wales.
    expect(backstage.computeWorkingDaysForTest(d("2026-08-31"), d("2026-09-01"), false, false, "GB")).toBe(1);
  });

  it("every day of a multi-day holiday is off, not only the first (§430)", () => {
    // Pakistan's Eid al-Adha 2026 runs Wed 27 - Fri 29 May.
    expect(backstage.computeWorkingDaysForTest(d("2026-05-25"), d("2026-05-29"), false, false, "PK")).toBe(2);
  });
});

describe("editing leave", () => {
  it("refuses an end date before the start the request already has", async () => {
    leaveRequest.findFirst.mockResolvedValue({ id: "l1", userId: "u1", status: "PENDING", startDate: d("2026-12-15"), endDate: d("2026-12-16") });
    await expect(backstage.updateLeaveRequest(ADMIN, "l1", { endDate: "2026-12-10" })).rejects.toMatchObject({ status: 400 });
    expect(leaveRequest.update).not.toHaveBeenCalled();
  });
});

describe("deciding leave", () => {
  it("a second approver deciding at the same moment is refused, and nobody is told twice", async () => {
    leaveRequest.findFirst.mockResolvedValue({ id: "l1", userId: "u1", status: "PENDING", startDate: d("2026-12-15"), endDate: d("2026-12-15") });
    leaveRequest.updateMany.mockResolvedValue({ count: 0 });
    await expect(backstage.approveLeaveRequest(ADMIN, "l1")).rejects.toThrow(/already been decided/);
    await expect(backstage.rejectLeaveRequest(ADMIN, "l1")).rejects.toThrow(/already been decided/);
    expect(leaveRequest.updateMany.mock.calls[0][0].where).toMatchObject({ id: "l1", workspaceId: "w1", status: "PENDING" });
    expect(dispatchNotification).not.toHaveBeenCalled();
  });

  it("the winning decision still returns the request", async () => {
    leaveRequest.findFirst.mockResolvedValue({ id: "l1", userId: "u1", status: "PENDING", startDate: d("2026-12-15"), endDate: d("2026-12-15") });
    leaveRequest.updateMany.mockResolvedValue({ count: 1 });
    leaveRequest.findFirstOrThrow.mockResolvedValue({
      id: "l1", userId: "u1", type: "ANNUAL", status: "APPROVED", startDate: d("2026-12-15"), endDate: d("2026-12-15"),
      halfDayStart: false, halfDayEnd: false, reason: null, approvedAt: new Date(), rejectionNote: null,
      createdAt: new Date(), updatedAt: new Date(), countsToAllowance: null, ...ROW_INCLUDES,
    });
    const dto = await backstage.approveLeaveRequest(ADMIN, "l1");
    expect(dto.status).toBe("APPROVED");
    expect(dispatchNotification).toHaveBeenCalledTimes(1);
  });
});

describe("allowance across the holiday-year boundary", () => {
  it("a half day at the start that falls in last year doesn't come off this year", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-06-01T12:00:00.000Z"));
    // Tue 29 Dec 2025 (half day) to Mon 5 Jan 2026. In 2026: Fri 2 Jan and Mon 5 Jan (1 Jan is a bank holiday).
    leaveRequest.findMany.mockResolvedValue([
      { startDate: d("2025-12-29"), endDate: d("2026-01-05"), halfDayStart: true, halfDayEnd: false, status: "APPROVED" },
    ]);
    const a = await backstage.getLeaveAllowance(ADMIN, "u1");
    expect(a.used).toBe(2);
  });
});

describe("staffing conflicts", () => {
  it("two people off over a weekend only is not a conflict", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-06-01T12:00:00.000Z")); // a Monday
    workspaceMember.findMany.mockResolvedValue([
      { userId: "a", countryCode: "GB", user: { id: "a", name: "A", email: "a@x" } },
      { userId: "b", countryCode: "GB", user: { id: "b", name: "B", email: "b@x" } },
    ]);
    const leave = (userId: string, start: string, end: string) => ({
      userId, type: "ANNUAL", startDate: d(start), endDate: d(end), user: { id: userId, name: userId.toUpperCase() },
    });
    leaveRequest.findMany.mockResolvedValue([leave("a", "2026-06-06", "2026-06-07"), leave("b", "2026-06-06", "2026-06-08")]);
    const { alerts } = await backstage.getStaffingAlerts(ADMIN);
    const conflicts = alerts.filter((x) => x.kind === "conflict");
    // Sat 6 and Sun 7 are weekend; Mon 8 only B is off.
    expect(conflicts).toHaveLength(0);
  });
});
