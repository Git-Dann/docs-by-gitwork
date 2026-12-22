/**
 * §402: HR (`hr.manage`) runs employee records without needing `code.manage`, the developer
 * hiring permission: adding someone, editing their details, and setting their holiday days.
 * The developer side (the switch, removing a GitHub handle) stays `code.manage`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ user: null as unknown, updated: null as unknown, created: null as unknown }));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/server/auth/effective-user", async (orig) => ({
  ...(await orig<typeof import("@/server/auth/effective-user")>()),
  requireAuthedUser: vi.fn(async () => state.user),
}));
vi.mock("@/server/staff", () => ({
  updateStaffDetails: vi.fn(async (_w: string, _id: string, input: unknown) => {
    state.updated = input;
  }),
  createStaffRecord: vi.fn(async (_w: string, input: unknown) => {
    state.created = input;
    return { recordId: "r-new" };
  }),
  listStaff: vi.fn(async () => ({ people: [] })),
  // Tested on its own in staff-appoint-manager.test.ts.
  assertMayAppointManager: vi.fn(async () => undefined),
}));
vi.mock("@/server/hr/profile", () => ({ deleteRecord: vi.fn(), getStaffProfile: vi.fn() }));
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: vi.fn() }));
vi.mock("@/server/backstage-people", () => ({ assertLooksAfterLeaveOf: vi.fn(async () => undefined) }));

import { PATCH } from "@/app/api/staff/[id]/route";
import { POST } from "@/app/api/staff/route";
import { canSetLeaveAllowance } from "@/server/backstage";
import type { EffectiveUser } from "@/server/auth/effective-user";

const person = (permissions: string[], role = "STAFF") =>
  ({ id: "u-hr", workspaceId: "w1", membershipId: "m-hr", role, permissions, name: "HR", email: "hr@example.com" }) as unknown as EffectiveUser;
const HR = person(["codeclear", "hr.manage", "hr.viewSensitive", "backstage"]);
const ROSTER = person(["codeclear", "code.manage"]);
const NEITHER = person(["codeclear", "backstage"]);

const patch = (body: unknown) =>
  PATCH(new Request("http://x/api/staff/r1", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "r1" }) });
const post = (body: unknown) => POST(new Request("http://x/api/staff", { method: "POST", body: JSON.stringify(body) }));

describe("HR runs employee records (§402)", () => {
  beforeEach(() => {
    state.updated = null;
    state.created = null;
  });

  it("edits a person's details; the developer switch the form sends is left as it was", async () => {
    state.user = HR;
    const res = await patch({ jobTitle: "Office manager", startDate: "2026-09-29", isDeveloper: true });
    expect(res.status).toBe(200);
    expect(state.updated).toEqual({ jobTitle: "Office manager", startDate: "2026-09-29" });
  });

  it("can't remove a GitHub handle: that's the developer side", async () => {
    state.user = HR;
    const res = await patch({ removeGithubHandle: true });
    expect(res.status).toBe(403);
    expect(state.updated).toBeNull();
  });

  it("whoever manages the roster still sets the developer switch", async () => {
    state.user = ROSTER;
    await patch({ jobTitle: "Engineer", isDeveloper: true });
    expect(state.updated).toEqual({ jobTitle: "Engineer", isDeveloper: true });
  });

  it("adds someone, but not as a developer", async () => {
    state.user = HR;
    expect((await post({ name: "New Starter", jobTitle: "Assistant" })).status).toBe(201);
    expect(state.created).toMatchObject({ name: "New Starter" });
    state.created = null;
    expect((await post({ name: "Dev", isDeveloper: true })).status).toBe(403);
    expect(state.created).toBeNull();
  });

  it("someone with neither permission can do neither", async () => {
    state.user = NEITHER;
    expect((await patch({ jobTitle: "x" })).status).toBe(403);
    expect((await post({ name: "x" })).status).toBe(403);
  });

  it("sets holiday days for the people HR looks after, as an approver can", async () => {
    expect(await canSetLeaveAllowance(HR, "u-someone")).toBe(true);
    expect(await canSetLeaveAllowance(person(["backstage", "backstage.approve"]), "u-someone")).toBe(true);
    expect(await canSetLeaveAllowance(NEITHER, "u-someone")).toBe(false);
    // Never their own, unless an Admin.
    expect(await canSetLeaveAllowance(HR, "u-hr")).toBe(false);
  });
});
