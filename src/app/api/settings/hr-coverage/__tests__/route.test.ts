import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GET /api/settings/hr-coverage names who counts as an employee today (§387): active members
 * among the Staff records that say Employee or Director, in name order. Archived members, and
 * anyone without a name, are handled rather than shown as blanks.
 */

const state = vi.hoisted(() => ({ ids: [] as string[], where: null as unknown }));

vi.mock("@/server/auth/effective-user", () => ({
  requireAuthedUser: vi.fn(async () => ({ id: "u-admin", role: "SUPER_ADMIN", workspaceId: "ws1" })),
  assertSuperAdmin: vi.fn(),
}));
vi.mock("@/server/backstage-people", () => ({
  hrCoversEveryone: vi.fn(async () => false),
  gitworkUserIds: vi.fn(async () => state.ids),
}));
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspaceMember: {
      findMany: vi.fn(async (args: { where: unknown }) => {
        state.where = args.where;
        return [
          { userId: "u3", user: { name: "Siân", email: "sian@example.com" } },
          { userId: "u2", user: { name: null, email: "harry@example.com" } },
          { userId: "u1", user: { name: "Dan", email: "dan@example.com" } },
        ];
      }),
    },
  },
}));

import { GET } from "@/app/api/settings/hr-coverage/route";

beforeEach(() => {
  state.ids = [];
  state.where = null;
});

describe("GET /api/settings/hr-coverage", () => {
  it("lists today's employees by name, active members only", async () => {
    state.ids = ["u1", "u2", "u3"];
    const res = await GET(new Request("http://x/api/settings/hr-coverage"));
    const body = await res.json();
    const data = body.data ?? body;
    expect(data.everyone).toBe(false);
    expect(data.employees.map((e: { name: string }) => e.name)).toEqual(["Dan", "harry@example.com", "Siân"]);
    expect(state.where).toMatchObject({ workspaceId: "ws1", userId: { in: ["u1", "u2", "u3"] }, archivedAt: null });
  });

  it("returns an empty list without a query when nobody's record says Employee or Director", async () => {
    const res = await GET(new Request("http://x/api/settings/hr-coverage"));
    const body = await res.json();
    expect((body.data ?? body).employees).toEqual([]);
    expect(state.where).toBeNull();
  });
});
