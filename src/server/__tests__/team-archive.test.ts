import { beforeEach, describe, expect, it, vi } from "vitest";

const DAY = 24 * 60 * 60 * 1000;

const db = vi.hoisted(() => ({
  member: null as null | Record<string, unknown>,
  activeSuperAdminsOther: 1,
  updates: [] as unknown[],
  deleteManyWhere: null as unknown,
  user: null as unknown,
  created: null as unknown,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspaceMember: {
      findUnique: vi.fn(async () => db.member),
      // Honours the workspace filter, so a member of another business reads as not found.
      findFirst: vi.fn(async (args: { where: { id?: string; workspaceId?: string } }) =>
        db.member && (!args.where.workspaceId || db.member.workspaceId === args.where.workspaceId) ? db.member : null,
      ),
      update: vi.fn(async (args: { data: Record<string, unknown> }) => {
        db.updates.push(args.data);
        return { ...(db.member ?? {}), ...args.data };
      }),
      count: vi.fn(async (args: { where: Record<string, unknown> }) => {
        // The guard must count ACTIVE super admins. If the archived filter is
        // missing, report one archived "other" so the bug is observable.
        return "archivedAt" in args.where ? db.activeSuperAdminsOther : db.activeSuperAdminsOther + 1;
      }),
      deleteMany: vi.fn(async (args: { where: unknown }) => {
        db.deleteManyWhere = args.where;
        return { count: 2 };
      }),
      create: vi.fn(async (args: { data: unknown }) => {
        db.created = args.data;
        return { id: "new-member" };
      }),
    },
    workspace: { findUniqueOrThrow: vi.fn(async () => ({ id: "w1" })) },
    user: { findUnique: vi.fn(async () => db.user) },
  },
}));
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));
vi.mock("@/server/proposals", () => ({ DEFAULT_WORKSPACE_SLUG: "gitwork" }));
vi.mock("@/server/permissions", () => ({
  recomputeMember: vi.fn(async () => []),
  getRoleSettings: vi.fn(async () => ({
    labels: {},
    custom: [
      { key: "c_live", label: "Live", level: "STAFF", permissions: [], archivedAt: null },
      { key: "c_gone", label: "Gone", level: "STAFF", permissions: [], archivedAt: "2026-12-01T00:00:00Z" },
    ],
  })),
}));
// Seat limits are tested in src/server/billing/__tests__/seats.test.ts and against a real
// database in tests/isolation/workspace-gate.test.ts (§368); here every seat is free.
vi.mock("@/server/billing/seats", () => ({ assertSeatAvailable: vi.fn(async () => undefined), seatRefusal: vi.fn(async () => null) }));
vi.mock("@/server/seed-accounts", () => ({
  seedAccountUserWhere: () => ({}),
  isSeedAccount: () => false,
}));
vi.mock("@/server/auth/effective-user", () => ({
  ForbiddenError: class ForbiddenError extends Error {
    status = 403;
  },
}));

import { archiveMember, purgeExpiredMembers, reinstateMemberByEmail, restoreMember } from "../team";

const SA = { id: "dan", role: "SUPER_ADMIN", workspaceId: "w1" };
const ADMIN = { id: "harry", role: "ADMIN", workspaceId: "w1" };
const OTHER_BUSINESS_SA = { id: "eve", role: "SUPER_ADMIN", workspaceId: "w2" };

beforeEach(() => {
  db.member = { id: "m1", workspaceId: "w1", role: "STAFF", userId: "leaver", archivedAt: null };
  db.activeSuperAdminsOther = 1;
  db.updates = [];
  db.deleteManyWhere = null;
  db.user = null;
  db.created = null;
});

describe("archiveMember", () => {
  it("stamps archivedAt and who did it — and changes nothing else", async () => {
    await archiveMember("m1", SA);
    expect(db.updates).toHaveLength(1);
    const data = db.updates[0] as Record<string, unknown>;
    expect(Object.keys(data).sort()).toEqual(["archivedAt", "archivedById"]);
    expect(data.archivedById).toBe("dan");
    expect(data.archivedAt).toBeInstanceOf(Date);
  });

  it("refuses to archive yourself", async () => {
    db.member = { ...db.member!, userId: "dan" };
    await expect(archiveMember("m1", SA)).rejects.toThrow("archive yourself");
  });

  it("an Admin cannot archive another Admin", async () => {
    db.member = { ...db.member!, role: "ADMIN" };
    await expect(archiveMember("m1", ADMIN)).rejects.toThrow("at or above your own role");
  });

  it("an Admin can archive Staff", async () => {
    await archiveMember("m1", ADMIN);
    expect(db.updates).toHaveLength(1);
  });

  it("refuses to archive the last ACTIVE Super Admin", async () => {
    db.member = { ...db.member!, role: "SUPER_ADMIN", userId: "other-sa" };
    db.activeSuperAdminsOther = 0;
    await expect(archiveMember("m1", SA)).rejects.toThrow("last active Super Admin");
    // A 400 for every route's fromError, not a 500 (§430).
    await expect(archiveMember("m1", SA)).rejects.toMatchObject({ status: 400 });
  });

  it("is idempotent — archiving twice does not move the clock", async () => {
    db.member = { ...db.member!, archivedAt: new Date() };
    await archiveMember("m1", SA);
    expect(db.updates).toHaveLength(0);
  });
});

describe("restoreMember", () => {
  it("clears the archive stamp within the window", async () => {
    db.member = { ...db.member!, archivedAt: new Date(Date.now() - 3 * DAY) };
    await restoreMember("m1", SA);
    expect(db.updates[0]).toEqual({ archivedAt: null, archivedById: null });
  });

  it("drops a custom role that was archived while they were away (§430)", async () => {
    db.member = { ...db.member!, customRole: "c_gone", archivedAt: new Date(Date.now() - 3 * DAY) };
    await restoreMember("m1", SA);
    expect(db.updates[0]).toEqual({ archivedAt: null, archivedById: null, customRole: null });
  });

  it("keeps a custom role that is still live", async () => {
    db.member = { ...db.member!, customRole: "c_live", archivedAt: new Date(Date.now() - 3 * DAY) };
    await restoreMember("m1", SA);
    expect(db.updates[0]).toEqual({ archivedAt: null, archivedById: null });
  });

  it("refuses once the 30-day window has passed, even if the row still exists", async () => {
    db.member = { ...db.member!, archivedAt: new Date(Date.now() - 31 * DAY) };
    await expect(restoreMember("m1", SA)).rejects.toThrow("can no longer be restored");
  });

  it("an Admin cannot restore an Admin", async () => {
    db.member = { ...db.member!, role: "ADMIN", archivedAt: new Date() };
    await expect(restoreMember("m1", ADMIN)).rejects.toThrow("at or above your own role");
  });
});

describe("purgeExpiredMembers", () => {
  it("deletes MEMBERSHIPS archived before the cutoff — never Users", async () => {
    const now = new Date("2026-10-01T00:00:00Z");
    const result = await purgeExpiredMembers(now);
    expect(result.purged).toBe(2);
    const where = db.deleteManyWhere as { archivedAt: { not: null; lt: Date } };
    expect(where.archivedAt.not).toBeNull();
    expect(where.archivedAt.lt.getTime()).toBe(now.getTime() - 30 * DAY);
  });
});

describe("reinstateMemberByEmail", () => {
  it("creates a membership for someone with a User row and no membership", async () => {
    db.user = { id: "returner", memberships: [], _count: { memberships: 0 } };
    const r = await reinstateMemberByEmail("Returner@Gitwork.co.uk", "STAFF", SA);
    expect(r.status).toBe("reinstated");
    expect(db.created).toMatchObject({ workspaceId: "w1", userId: "returner", role: "STAFF" });
  });

  it("never pulls in someone who belongs to another business: they get an invite", async () => {
    db.user = { id: "elsewhere", memberships: [], _count: { memberships: 1 } };
    const r = await reinstateMemberByEmail("owner@other-business.com", "DEVELOPER", SA);
    expect(r.status).toBe("not-found");
    expect(db.created).toBeNull();
  });

  it("points at Restore rather than creating a second membership for an archived one", async () => {
    db.user = { id: "u", memberships: [{ id: "m9", archivedAt: new Date() }] };
    const r = await reinstateMemberByEmail("u@gitwork.co.uk", "STAFF", SA);
    expect(r.status).toBe("archived");
    expect(db.created).toBeNull();
  });

  it("reinstates someone archived past the window who hasn't been purged yet", async () => {
    // Restore refuses them (window passed), so reinstate is the only way back.
    db.user = { id: "u", memberships: [{ id: "m9", archivedAt: new Date(Date.now() - 32 * DAY) }] };
    const r = await reinstateMemberByEmail("u@gitwork.co.uk", "DEVELOPER", SA);
    expect(r).toEqual({ status: "reinstated", memberId: "m9" });
    expect(db.created).toBeNull(); // the old row is reused, never a second membership
    expect(db.updates.at(-1)).toMatchObject({
      archivedAt: null,
      role: "DEVELOPER",
      customRole: null, // §430: an old custom role would override the role chosen now
      permissionOverrides: { grant: [], revoke: [] },
    });
  });

  it("refuses to reinstate into a role above the actor's", async () => {
    db.user = { id: "u", memberships: [] };
    await expect(reinstateMemberByEmail("u@gitwork.co.uk", "SUPER_ADMIN", ADMIN)).rejects.toThrow();
  });
});

describe("a member of another workspace", () => {
  it("can't be archived or restored from it", async () => {
    expect(await archiveMember("m1", OTHER_BUSINESS_SA)).toBeNull();
    db.member = { id: "m1", workspaceId: "w1", role: "STAFF", userId: "leaver", archivedAt: new Date() };
    expect(await restoreMember("m1", OTHER_BUSINESS_SA)).toBeNull();
    expect(db.updates).toEqual([]);
  });
});
