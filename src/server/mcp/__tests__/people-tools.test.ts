/**
 * People over MCP (§405): leave, the team calendar and HR's employee records, through the same
 * server functions the Backstage and Staff pages use. These pin the parts that are the MCP's own:
 * who a name means, guests refused, the personal tier never reachable, and the module map.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
const members = vi.hoisted(() => [
  { user: { id: "u-dan", name: "Dan Lindsay", email: "dan@x.test" } },
  { user: { id: "u-harry", name: "Harry Brown", email: "harry@x.test" } },
  { user: { id: "u-hamza", name: "Hamza Ahmad", email: "hamza@x.test" } },
]);
vi.mock("@/lib/prisma", () => ({ prisma: { workspaceMember: { findMany: vi.fn(async () => members) } } }));

const backstage = vi.hoisted(() => ({
  approveLeaveRequest: vi.fn(),
  cancelLeaveRequest: vi.fn(),
  createLeaveRequest: vi.fn(),
  getCalendarMonth: vi.fn(),
  getLeaveAllowance: vi.fn(),
  listLeaveRequests: vi.fn(),
  rejectLeaveRequest: vi.fn(),
  setLeaveAllowanceDays: vi.fn(),
  updateLeaveRequest: vi.fn(),
}));
vi.mock("@/server/backstage", () => backstage);
vi.mock("@/server/staff", () => ({ getOwnStaffRecordId: vi.fn(), listStaff: vi.fn(), updateStaffDetails: vi.fn() }));
vi.mock("@/server/hr/profile", () => ({ getStaffProfile: vi.fn(), updateEmployment: vi.fn() }));
vi.mock("@/server/hr/documents", () => ({ listDocuments: vi.fn(), requestDocument: vi.fn() }));
vi.mock("@/server/hr/activity", () => ({ getHrOverview: vi.fn() }));

import type { EffectiveUser } from "@/server/auth/effective-user";
import { textResult } from "@/server/mcp/tool-kit";
import { buildPeopleTools, pickOne } from "@/server/mcp/people-tools";
import { mcpToolModule, mcpToolUse } from "@/server/mcp/tool-modules";
import { areaOf } from "@/components/settings/mcp/tool-areas";

const tools = buildPeopleTools({ textResult });
const tool = (name: string) => tools.find((t) => t.name === name)!;
const person = (role: string, permissions: string[] = []) =>
  ({ id: "u-dan", name: "Dan", email: "dan@x.test", role, permissions, workspaceId: "ws1", membershipId: "m1" }) as unknown as EffectiveUser;
const admin = person("SUPER_ADMIN", ["backstage.approve"]);

const leave = (over: Record<string, unknown> = {}) => ({
  id: "l1",
  workspaceId: "ws1",
  user: { id: "u-harry", name: "Harry Brown", avatarUrl: null },
  type: "ANNUAL",
  startDate: "2026-12-29T00:00:00.000Z",
  endDate: "2026-12-31T00:00:00.000Z",
  halfDayStart: false,
  halfDayEnd: false,
  countsToAllowance: true,
  workingDays: 3,
  reason: null,
  status: "PENDING",
  approvedBy: null,
  approvedAt: null,
  rejectionNote: null,
  createdAt: "",
  updatedAt: "",
  ...over,
});

beforeEach(() => vi.clearAllMocks());

describe("who a name means", () => {
  const keys = (m: (typeof members)[number]) => ({ id: m.user.id, name: m.user.name, email: m.user.email });
  it("an exact name, an email or an id", () => {
    expect(pickOne("harry brown", members, keys, "x").user.id).toBe("u-harry");
    expect(pickOne("HAMZA@x.test", members, keys, "x").user.id).toBe("u-hamza");
    expect(pickOne("u-dan", members, keys, "x").user.id).toBe("u-dan");
  });
  it("a unique part of a name", () => {
    expect(pickOne("Harry", members, keys, "x").user.id).toBe("u-harry");
  });
  it("asks rather than guesses when it could be two people", () => {
    // "ha" is in Harry and in Hamza: filing leave against the wrong one is worse than a question.
    expect(() => pickOne("Ha", members, keys, "x")).toThrow(/Harry Brown, Hamza Ahmad/);
    expect(() => pickOne("Nobody", members, keys, "team member")).toThrow(/No team member/);
  });
});

describe("leave", () => {
  it("guests get nothing", async () => {
    for (const t of tools) {
      const args = t.name === "request_leave" ? { type: "ANNUAL", startDate: "2026-12-24", endDate: "2026-12-24" } : {};
      await expect(t.handler(person("GUEST"), args)).rejects.toThrow();
    }
    expect(backstage.listLeaveRequests).not.toHaveBeenCalled();
    expect(backstage.createLeaveRequest).not.toHaveBeenCalled();
  });

  it("books for someone else by name, and approves in the same step for an approver", async () => {
    backstage.createLeaveRequest.mockResolvedValue(leave());
    backstage.approveLeaveRequest.mockResolvedValue(leave({ status: "APPROVED", approvedBy: { id: "u-dan", name: "Dan" } }));
    const out = await tool("request_leave").handler(admin, {
      type: "ANNUAL",
      startDate: "2026-12-29",
      endDate: "2026-12-31",
      person: "Harry",
      approve: true,
    });
    expect(backstage.createLeaveRequest.mock.calls[0][1]).toMatchObject({ userId: "u-harry", startDate: "2026-12-29" });
    expect(backstage.approveLeaveRequest).toHaveBeenCalledWith(admin, "l1");
    expect(out.content[0].text).toMatch(/Harry Brown: annual leave, 2026-12-29 to 2026-12-31 \(3 working days\), approved/);
  });

  it("your own leave files without a userId, and only an approver can approve", async () => {
    backstage.createLeaveRequest.mockResolvedValue(leave());
    await expect(
      tool("request_leave").handler(person("STAFF"), { type: "ANNUAL", startDate: "2026-12-24", endDate: "2026-12-24", approve: true }),
    ).rejects.toThrow(/approver/);
    expect(backstage.createLeaveRequest).not.toHaveBeenCalled();
    await tool("request_leave").handler(person("STAFF"), { type: "ANNUAL", startDate: "2026-12-24", endDate: "2026-12-24" });
    expect(backstage.createLeaveRequest.mock.calls[0][1].userId).toBeUndefined();
  });

  it("an end before the start is refused before anything is written", async () => {
    await expect(
      tool("request_leave").handler(admin, { type: "ANNUAL", startDate: "2026-12-31", endDate: "2026-12-29" }),
    ).rejects.toThrow();
    expect(backstage.createLeaveRequest).not.toHaveBeenCalled();
  });

  it("someone else's leave asks the server for the team view, then narrows to them and the dates", async () => {
    backstage.listLeaveRequests.mockResolvedValue([
      leave(),
      leave({ id: "l2", startDate: "2026-07-20T00:00:00.000Z", endDate: "2026-07-24T00:00:00.000Z" }),
      leave({ id: "l3", user: { id: "u-dan", name: "Dan Lindsay", avatarUrl: null } }),
    ]);
    const out = await tool("list_leave").handler(admin, { person: "harry", from: "2026-12-01" });
    expect(backstage.listLeaveRequests.mock.calls[0][1]).toMatchObject({ scope: "team" });
    const body = JSON.parse(out.content[0].text.split("\n\n").slice(1).join("\n\n"));
    expect(body.leave.map((l: { id: string }) => l.id)).toEqual(["l1"]);
  });
});

describe("the team calendar", () => {
  it("lists only the month's days with someone off or a holiday", async () => {
    const day = (date: string, over: Record<string, unknown> = {}) => ({
      date,
      isCurrentMonth: true,
      isToday: false,
      isWeekend: false,
      holidays: [],
      leave: [],
      ...over,
    });
    backstage.getCalendarMonth.mockResolvedValue({
      year: 2026,
      month: 12,
      holidayCountries: ["GB"],
      members: [],
      weeks: [
        [
          day("2026-11-30", { isCurrentMonth: false, leave: [{ userName: "Spill", type: "ANNUAL", isHalfDayHere: false }] }),
          day("2026-12-24", { leave: [{ userName: "Dan Lindsay", type: "ANNUAL", isHalfDayHere: false }] }),
          day("2026-12-25", { holidays: [{ date: "2026-12-25", name: "Christmas Day", type: "public", country: "GB" }] }),
          day("2026-12-26"),
        ],
      ],
    });
    const out = await tool("get_team_calendar").handler(admin, { year: 2026, month: 12 });
    const body = JSON.parse(out.content[0].text.split("\n\n").slice(1).join("\n\n"));
    expect(body.days.map((d: { date: string }) => d.date)).toEqual(["2026-12-24", "2026-12-25"]);
    expect(body.days[0]).toMatchObject({ weekday: "Thu", off: [{ person: "Dan Lindsay", type: "ANNUAL" }] });
    expect(body.days[1].holidays).toEqual([{ country: "GB", name: "Christmas Day" }]);
  });
});

describe("wiring", () => {
  it("leave and the calendar are Backstage's, records are Staff's; list_/get_ are reads", () => {
    for (const t of tools) {
      const mod = mcpToolModule(t.name);
      expect(["backstage", "codeclear"], t.name).toContain(mod);
      expect(mcpToolUse(t.name), t.name).toBe(/^(list|get)_/.test(t.name) ? "read" : "write");
      expect(areaOf(t.name).id, t.name).toBe(mcpToolModule(t.name) === "backstage" ? "backstage" : "people");
    }
    expect(mcpToolModule("get_team_calendar")).toBe("backstage");
    expect(mcpToolModule("list_staff_documents")).toBe("codeclear");
  });

  it("never reaches the personal tier, and every tool refuses a guest first", () => {
    const src = readFileSync(join(process.cwd(), "src/server/mcp/people-tools.ts"), "utf8").replace(/^\s*(\*|\/\/).*$/gm, "");
    expect(src).not.toMatch(/getSensitive|updateSensitive|staffSensitive/);
    expect((src.match(/assertInternal\(user\);/g) ?? []).length).toBe(tools.length);
  });
});
