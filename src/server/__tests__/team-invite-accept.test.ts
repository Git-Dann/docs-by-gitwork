import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Accepting an invite (§430): the invite is claimed with a conditional update on PENDING,
 * in the same transaction as the membership, so a double accept or an accept racing a revoke
 * can't both go through; an archived member is refused rather than silently "joined"; and the
 * sign-in auto-accept only takes an invite addressed to that email, or one whose label is
 * exactly their name.
 */

type Invite = {
  id: string;
  token: string;
  workspaceId: string;
  status: string;
  expiresAt: Date | null;
  email: string | null;
  label: string | null;
  role: string | null;
  isDeveloper: boolean;
  acceptedById?: string | null;
  workspace?: { slug: string };
};

const db = vi.hoisted(() => ({
  invites: [] as Invite[],
  member: null as null | { id: string; archivedAt: Date | null },
  user: { email: "harry@gitwork.co.uk" } as null | { email: string },
  existingUserByEmail: null as null | { id: string },
  upserts: 0,
  usersCreated: 0,
}));

vi.mock("@/lib/prisma", () => {
  const workspaceInvite = {
    findUnique: vi.fn(async ({ where }: { where: { token?: string; id?: string } }) => {
      const inv = db.invites.find((i) => (where.token ? i.token === where.token : i.id === where.id));
      return inv ? { ...inv, workspace: inv.workspace ?? { slug: "acme" } } : null;
    }),
    findMany: vi.fn(async () => db.invites.filter((i) => i.status === "PENDING").map((i) => ({ ...i }))),
    updateMany: vi.fn(async ({ where, data }: { where: { id: string; status: string }; data: Partial<Invite> }) => {
      const inv = db.invites.find((i) => i.id === where.id && i.status === where.status);
      if (!inv) return { count: 0 };
      Object.assign(inv, data);
      return { count: 1 };
    }),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<Invite> }) => {
      const inv = db.invites.find((i) => i.id === where.id)!;
      Object.assign(inv, data);
      return { ...inv };
    }),
  };
  const workspaceMember = {
    findUnique: vi.fn(async () => db.member),
    upsert: vi.fn(async () => {
      db.upserts += 1;
      return { id: db.member?.id ?? "new-member" };
    }),
  };
  const user = {
    findUnique: vi.fn(async ({ where }: { where: { id?: string; email?: string } }) =>
      where.email ? db.existingUserByEmail : db.user,
    ),
    create: vi.fn(async ({ data }: { data: { email: string } }) => {
      db.usersCreated += 1;
      return { id: `u${db.usersCreated}`, email: data.email, memberships: [{ id: "m-new" }] };
    }),
  };
  const client = { workspaceInvite, workspaceMember, user, workspace: { findUniqueOrThrow: vi.fn(async () => ({ id: "ws" })) } };
  return {
    prisma: { ...client, $transaction: vi.fn(async (fn: (tx: typeof client) => unknown) => fn(client)) },
  };
});
vi.mock("@/server/auth/effective-user", () => ({ ForbiddenError: class extends Error {} }));
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));
vi.mock("@/server/proposals", () => ({ DEFAULT_WORKSPACE_SLUG: "gitwork" }));
vi.mock("@/server/permissions", () => ({ recomputeMember: vi.fn(async () => []), getRoleSettings: vi.fn() }));
vi.mock("@/server/billing/seats", () => ({ assertSeatAvailable: vi.fn(async () => undefined), seatRefusal: vi.fn(async () => null) }));
vi.mock("@/server/billing/workspace-billing", () => ({ queueSeatSync: vi.fn() }));
vi.mock("@/server/staff", () => ({ applyInviteDeveloperFlag: vi.fn(async () => undefined) }));
vi.mock("@/server/seed-accounts", () => ({ seedAccountUserWhere: () => ({}), isSeedAccount: () => false }));
vi.mock("bcryptjs", () => ({ default: { hash: vi.fn(async () => "hash") } }));

import { acceptInvite, acceptInviteWithPassword, autoAcceptMatchingInvite } from "../team";

function invite(over: Partial<Invite> = {}): Invite {
  return {
    id: "i1",
    token: "t1",
    workspaceId: "ws",
    status: "PENDING",
    expiresAt: null,
    email: null,
    label: null,
    role: null,
    isDeveloper: false,
    ...over,
  };
}

beforeEach(() => {
  db.invites = [];
  db.member = null;
  db.user = { email: "harry@gitwork.co.uk" };
  db.existingUserByEmail = null;
  db.upserts = 0;
  db.usersCreated = 0;
});

describe("acceptInvite", () => {
  it("accepts a pending invite once; a second accept is refused", async () => {
    db.invites = [invite()];
    expect(await acceptInvite("t1", "u1")).toEqual({ ok: true, workspaceId: "ws" });
    expect(db.invites[0]).toMatchObject({ status: "ACCEPTED", acceptedById: "u1" });
    expect(await acceptInvite("t1", "u2")).toEqual({ ok: false, reason: "not_pending" });
  });

  it("refuses when the invite is revoked between the check and the write", async () => {
    db.invites = [invite()];
    const { prisma } = await import("@/lib/prisma");
    // The read sees PENDING; by the time the claim runs it has been revoked.
    (vi.mocked(prisma.workspaceMember.findUnique) as unknown as { mockImplementationOnce: (f: () => Promise<unknown>) => void }).mockImplementationOnce(async () => {
      db.invites[0].status = "REVOKED";
      return null;
    });
    expect(await acceptInvite("t1", "u1")).toEqual({ ok: false, reason: "not_pending" });
    expect(db.upserts).toBe(0);
  });

  it("refuses an archived member and leaves the invite pending", async () => {
    db.invites = [invite()];
    db.member = { id: "m1", archivedAt: new Date() };
    expect(await acceptInvite("t1", "u1")).toEqual({ ok: false, reason: "archived_member" });
    expect(db.invites[0].status).toBe("PENDING");
  });
});

describe("acceptInviteWithPassword", () => {
  const input = { token: "t1", name: "Jo", email: "jo@acme.test", password: "longenough" };

  it("makes one account; a second submit is refused", async () => {
    db.invites = [invite()];
    expect(await acceptInviteWithPassword(input)).toEqual({ ok: true, email: "jo@acme.test" });
    expect(db.invites[0]).toMatchObject({ status: "ACCEPTED", acceptedById: "u1" });
    const again = await acceptInviteWithPassword(input);
    expect(again.ok).toBe(false);
    expect(db.usersCreated).toBe(1);
  });

  it("makes no account when the invite is revoked between the check and the write", async () => {
    db.invites = [invite()];
    const { prisma } = await import("@/lib/prisma");
    (vi.mocked(prisma.user.findUnique) as unknown as { mockImplementationOnce: (f: () => Promise<unknown>) => void }).mockImplementationOnce(async () => {
      db.invites[0].status = "REVOKED";
      return null;
    });
    const r = await acceptInviteWithPassword(input);
    expect(r.ok).toBe(false);
    expect(db.usersCreated).toBe(0);
  });
});

describe("autoAcceptMatchingInvite", () => {
  it("never takes an invite addressed to someone else, whatever its label", async () => {
    db.invites = [invite({ label: "Harry", email: "harry.other@elsewhere.test" })];
    expect(await autoAcceptMatchingInvite("u1", "Harry Brown")).toBeNull();
    expect(db.invites[0].status).toBe("PENDING");
  });

  it("takes an invite addressed to their own email", async () => {
    db.invites = [invite({ email: "Harry@Gitwork.co.uk" })];
    expect(await autoAcceptMatchingInvite("u1", "Someone Else")).not.toBeNull();
    expect(db.invites[0]).toMatchObject({ status: "ACCEPTED", acceptedById: "u1" });
  });

  it("needs an exact name match on an unaddressed invite", async () => {
    db.invites = [invite({ label: "Harrison" }), invite({ id: "i2", token: "t2", label: "Har" })];
    expect(await autoAcceptMatchingInvite("u1", "Harry Brown")).toBeNull();
    db.invites = [invite({ label: "  harry   brown " })];
    expect(await autoAcceptMatchingInvite("u1", "Harry Brown")).not.toBeNull();
    db.invites = [invite({ label: "Harry" })];
    expect(await autoAcceptMatchingInvite("u1", "Harry Brown")).not.toBeNull();
  });
});
