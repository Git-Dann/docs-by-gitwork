// @vitest-environment node
/**
 * §430: Staff records and Backstage's team views are not for everyone with a session.
 *  - GET /api/codeclear/candidates(/[id]) need the Staff module (`codeclear`), the /app/staff rule;
 *  - adding a note and applying a GitHub analysis need `code.manage`, like every other candidate write;
 *  - Backstage's calendar, team, alerts, absences and team-events refuse an external role;
 *  - on the calendar and staffing alerts, a leave's kind is shown only to the person, HR and approvers.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EffectiveUser } from "@/server/auth/effective-user";

const s = vi.hoisted(() => ({ user: null as unknown, serializeOpts: [] as unknown[] }));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => {
  const model = () =>
    new Proxy({}, { get: () => async () => null });
  return { prisma: new Proxy({}, { get: (_t, name: string) => (name === "then" ? undefined : model()) }) };
});
vi.mock("@/server/auth/effective-user", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/effective-user")>()),
  getEffectiveUserOrNull: vi.fn(async () => s.user),
  requireAuthedUser: vi.fn(async () => s.user),
}));
vi.mock("@/server/workspaces/scope", () => ({
  requestActor: vi.fn(async () => ({ workspace: { id: "ws" }, user: { name: "U", email: "u@x" } })),
  workspaceIdForRequest: vi.fn(async () => "ws"),
}));
vi.mock("@/server/codeclear", () => ({
  buildCodeClearListInclude: () => ({}),
  serializeCandidateListItem: (c: unknown) => c,
  codeClearDetailInclude: {},
  serializeCandidateDetails: (c: unknown, opts?: unknown) => (s.serializeOpts.push(opts), c),
  clampScore: (n: number) => n,
  computeOverallScore: () => 0,
  normalizeGitHubAnalysisRun: (r: unknown) => r,
}));
vi.mock("@/server/codeclear-archived", () => ({ MISSING_DEVELOPER_DETAILS: {}, archivedTeamEmails: async () => [] }));
vi.mock("@/server/backstage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/backstage")>()),
  getCalendarMonth: vi.fn(async () => ({ weeks: [] })),
  listWorkspaceMembers: vi.fn(async () => []),
  getStaffingAlerts: vi.fn(async () => ({ alerts: [] })),
}));
vi.mock("@/server/absences", () => ({
  listTodayAbsences: vi.fn(async () => []),
  listAbsencesForMonth: vi.fn(async () => []),
  markAbsence: vi.fn(),
}));
vi.mock("@/server/backstage-gcal", () => ({ getTeamCalendarEvents: vi.fn(async () => []) }));

import { GET as listCandidates } from "../candidates/route";
import { GET as getCandidate } from "../candidates/[id]/route";
import { POST as addNote } from "../candidates/[id]/notes/route";
import { POST as applyRun } from "../candidates/[id]/github-analysis/runs/[runId]/apply/route";
import { GET as calendar } from "@/app/api/backstage/calendar/route";
import { GET as team } from "@/app/api/backstage/team/route";
import { GET as alerts } from "@/app/api/backstage/alerts/route";
import { GET as absences } from "@/app/api/backstage/absences/route";
import { GET as teamEvents } from "@/app/api/backstage/calendar/team-events/route";
import { visibleLeaveType } from "@/server/backstage";

const person = (role: string, permissions: string[], id = "me"): EffectiveUser =>
  ({ id, email: `${id}@x`, name: id, avatarUrl: null, role, permissions, workspaceId: "ws", membershipId: "m" }) as EffectiveUser;

const req = (path: string, init?: RequestInit) => new Request(`http://x${path}`, init) as never;
const idParams = { params: Promise.resolve({ id: "c1" }) };

beforeEach(() => {
  s.user = null;
  s.serializeOpts = [];
});

describe("Staff records (§430)", () => {
  it("a guest can't list or open Staff records", async () => {
    s.user = person("GUEST", ["pulse"]);
    expect((await listCandidates(req("/api/codeclear/candidates"))).status).toBe(403);
    expect((await getCandidate(req("/api/codeclear/candidates/c1"), idParams)).status).toBe(403);
  });
  it("someone with the Staff module (HR, Siân's People & office) gets past the gate", async () => {
    s.user = person("STAFF", ["codeclear", "hr.manage"]);
    expect((await listCandidates(req("/api/codeclear/candidates"))).status).not.toBe(403);
    // No such candidate in the fake DB: a 404, not a 403.
    expect((await getCandidate(req("/api/codeclear/candidates/c1"), idParams)).status).toBe(404);
  });
  it("adding a note or applying an analysis needs code.manage", async () => {
    s.user = person("STAFF", ["codeclear"]);
    const note = await addNote(req("/x", { method: "POST", body: JSON.stringify({ body: "hi" }) }), idParams);
    expect(note.status).toBe(403);
    const apply = await applyRun(req("/x", { method: "POST" }), { params: Promise.resolve({ id: "c1", runId: "r1" }) });
    expect(apply.status).toBe(403);

    s.user = person("STAFF", ["codeclear", "code.manage"]);
    const allowed = await applyRun(req("/x", { method: "POST" }), { params: Promise.resolve({ id: "c1", runId: "r1" }) });
    expect(allowed.status).toBe(404); // past the gate, then no candidate
  });
});

describe("Backstage team views (§430)", () => {
  const routes: [string, () => Promise<Response>][] = [
    ["calendar", () => calendar(req("/api/backstage/calendar"))],
    ["team", () => team(req("/api/backstage/team"))],
    ["alerts", () => alerts(req("/api/backstage/alerts"))],
    ["absences", () => absences(req("/api/backstage/absences"))],
    ["team-events", () => teamEvents(req("/api/backstage/calendar/team-events?userIds=a"))],
  ];
  it.each(routes)("%s refuses a guest and serves a colleague", async (_name, call) => {
    s.user = person("GUEST", ["pulse"]);
    expect((await call()).status).toBe(403);
    s.user = person("STAFF", ["backstage"]);
    expect((await call()).status).toBe(200);
  });

  it("a leave's kind is the person's, HR's and an approver's; everyone else sees plain leave", () => {
    expect(visibleLeaveType(person("STAFF", []), "other", "SICK")).toBe("OTHER");
    expect(visibleLeaveType(person("STAFF", [], "owner"), "owner", "SICK")).toBe("SICK");
    expect(visibleLeaveType(person("STAFF", ["hr.manage"]), "other", "SICK")).toBe("SICK");
    expect(visibleLeaveType(person("STAFF", ["backstage.approve"]), "other", "UNPAID")).toBe("UNPAID");
    expect(visibleLeaveType(person("SUPER_ADMIN", []), "other", "SICK")).toBe("SICK");
  });
});
