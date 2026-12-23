import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Deleting a business with 30 days' grace (CLAUDE.md §420), against an in-memory database:
 * asking suspends and schedules it, restoring clears it, the purge only takes what is due, Gitwork
 * and Demo Co are refused, and the purge removes the people left with no business, never anyone
 * who still belongs to one.
 */

type Ws = {
  id: string;
  name: string;
  slug: string;
  isDemo: boolean;
  suspendedAt: Date | null;
  deletionRequestedAt: Date | null;
  deletionScheduledFor: Date | null;
  deletionRequestedById: string | null;
  stripeSubscriptionId: string | null;
  ownerUserId: string | null;
  billingStatus: string;
  trialEndsAt: Date | null;
};

const db = vi.hoisted(() => ({
  workspaces: [] as Ws[],
  members: [] as { workspaceId: string; userId: string; role: string; createdAt: Date; archivedAt: Date | null }[],
  users: [] as { id: string; email: string; isPlatformAdmin: boolean }[],
  deletedWorkspaces: [] as string[],
  deletedUsers: [] as string[],
  audits: [] as { action: string; workspaceId: string }[],
  suspensions: [] as { workspaceId: string; suspend: boolean }[],
  billing: [] as { workspaceId: string; input: unknown }[],
  cancelled: [] as string[],
  emails: [] as { to: string; text?: string }[],
}));

vi.mock("@/server/audit-log", () => ({
  recordAuditEntry: vi.fn(async (e: { action: string; workspaceId: string }) => {
    db.audits.push({ action: e.action, workspaceId: e.workspaceId });
  }),
}));
vi.mock("@/server/platform/suspension", () => ({
  setWorkspaceSuspension: vi.fn(async (_actor: string, workspaceId: string, input: { suspend: boolean }) => {
    db.suspensions.push({ workspaceId, suspend: input.suspend });
    const ws = db.workspaces.find((w) => w.id === workspaceId)!;
    ws.suspendedAt = input.suspend ? new Date() : null;
  }),
}));
vi.mock("@/server/platform/workspaces", () => ({
  appUrl: () => "https://foundry.test",
  getPlatformWorkspace: vi.fn(async (id: string) => ({ id })),
  updatePlatformWorkspaceBilling: vi.fn(async (_a: string, workspaceId: string, input: unknown) => {
    db.billing.push({ workspaceId, input });
  }),
}));
vi.mock("@/server/platform/workspace-data", () => ({
  deletePlatformWorkspace: vi.fn(async (_actor: string | null, workspaceId: string, slug: string, opts: { scheduled?: boolean }) => {
    const ws = db.workspaces.find((w) => w.id === workspaceId);
    // The real one refuses these too; the purge must never ask.
    if (!ws || ws.slug === "gitwork" || ws.isDemo || ws.slug !== slug || !opts.scheduled) throw new Error("refused");
    db.deletedWorkspaces.push(workspaceId);
    db.workspaces = db.workspaces.filter((w) => w.id !== workspaceId);
    db.members = db.members.filter((m) => m.workspaceId !== workspaceId);
    return { workspace: ws, deleted: {} };
  }),
}));
vi.mock("@/server/billing/config", () => ({ billingConfigured: () => true }));
vi.mock("@/server/billing/stripe", () => ({
  cancelSubscription: vi.fn(async (id: string) => {
    db.cancelled.push(id);
    return "canceled";
  }),
}));
vi.mock("@/server/email", () => ({
  escapeHtml: (s: string) => s,
  sendWorkspaceEmail: vi.fn(async (m: { to: string; text?: string }) => {
    db.emails.push(m);
    return { ok: true };
  }),
}));
vi.mock("@/lib/prisma", () => {
  const pick = <T extends Record<string, unknown>>(row: T | undefined) => (row ? { ...row } : null);
  const tx = async (ops: Promise<unknown>[]) => Promise.all(ops);
  return {
    prisma: {
      $transaction: vi.fn(tx),
      workspace: {
        findUnique: vi.fn(async ({ where }: { where: { id?: string; slug?: string } }) =>
          pick(db.workspaces.find((w) => (where.id ? w.id === where.id : w.slug === where.slug))),
        ),
        updateMany: vi.fn(async ({ where, data }: { where: { id: string; deletionRequestedAt: null }; data: Partial<Ws> }) => {
          const ws = db.workspaces.find((w) => w.id === where.id && w.deletionRequestedAt === null);
          if (!ws) return { count: 0 };
          Object.assign(ws, data);
          return { count: 1 };
        }),
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<Ws> }) => {
          Object.assign(db.workspaces.find((w) => w.id === where.id)!, data);
        }),
        findMany: vi.fn(async ({ where }: { where: { deletionScheduledFor: { lte: Date }; isDemo: boolean; slug: { not: string } } }) =>
          db.workspaces.filter(
            (w) =>
              w.deletionRequestedAt &&
              w.deletionScheduledFor &&
              w.deletionScheduledFor.getTime() <= where.deletionScheduledFor.lte.getTime() &&
              w.isDemo === where.isDemo &&
              w.slug !== where.slug.not,
          ),
        ),
      },
      workspaceMember: {
        findMany: vi.fn(async ({ where }: { where: { workspaceId: string; archivedAt?: null } }) =>
          db.members
            .filter((m) => m.workspaceId === where.workspaceId && (where.archivedAt === undefined || m.archivedAt === null))
            .map((m) => ({ ...m, user: { name: null, email: db.users.find((u) => u.id === m.userId)?.email ?? "" } })),
        ),
      },
      user: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
          const u = db.users.find((x) => x.id === where.id);
          return u ? { ...u, _count: { memberships: db.members.filter((m) => m.userId === u.id).length } } : null;
        }),
        delete: vi.fn(async ({ where }: { where: { id: string } }) => {
          db.deletedUsers.push(where.id);
          db.users = db.users.filter((u) => u.id !== where.id);
        }),
      },
      webPushSubscription: { deleteMany: vi.fn(async () => ({ count: 0 })) },
      deviceToken: { deleteMany: vi.fn(async () => ({ count: 0 })) },
      notificationPreference: { deleteMany: vi.fn(async () => ({ count: 0 })) },
      passwordResetToken: { deleteMany: vi.fn(async () => ({ count: 0 })) },
      webSessionCode: { deleteMany: vi.fn(async () => ({ count: 0 })) },
      oAuthAuthCode: { deleteMany: vi.fn(async () => ({ count: 0 })) },
      oAuthToken: { deleteMany: vi.fn(async () => ({ count: 0 })) },
      signupVerification: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    },
  };
});

import {
  exportLinkFor,
  purgeDueBusinesses,
  purgeOrphanUsers,
  requestWorkspaceDeletion,
  restoreWorkspace,
  workspaceForExportToken,
} from "@/server/platform/deletion";

const DAY = 24 * 60 * 60 * 1000;
const ws = (over: Partial<Ws>): Ws => ({
  id: "w-acme",
  name: "Acme",
  slug: "acme",
  isDemo: false,
  suspendedAt: null,
  deletionRequestedAt: null,
  deletionScheduledFor: null,
  deletionRequestedById: null,
  stripeSubscriptionId: "sub_1",
  ownerUserId: null,
  billingStatus: "ACTIVE",
  trialEndsAt: null,
  ...over,
});

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "test-secret-for-deletion");
  db.workspaces = [
    ws({}),
    ws({ id: "w-gitwork", name: "Gitwork", slug: "gitwork", stripeSubscriptionId: null }),
    ws({ id: "w-demo", name: "Demo Co", slug: "demo-co", isDemo: true, stripeSubscriptionId: null }),
    ws({ id: "w-other", name: "Other", slug: "other", stripeSubscriptionId: null }),
  ];
  db.users = [
    { id: "u-owner", email: "owner@acme.test", isPlatformAdmin: false },
    { id: "u-both", email: "both@acme.test", isPlatformAdmin: false },
  ];
  db.members = [
    { workspaceId: "w-acme", userId: "u-owner", role: "SUPER_ADMIN", createdAt: new Date(0), archivedAt: null },
    { workspaceId: "w-acme", userId: "u-both", role: "STAFF", createdAt: new Date(1), archivedAt: null },
    { workspaceId: "w-other", userId: "u-both", role: "STAFF", createdAt: new Date(1), archivedAt: null },
  ];
  db.deletedWorkspaces = [];
  db.deletedUsers = [];
  db.audits = [];
  db.suspensions = [];
  db.billing = [];
  db.cancelled = [];
  db.emails = [];
});

afterEach(() => vi.unstubAllEnvs());

describe("asking for deletion", () => {
  it("suspends it, schedules it 30 days out, cancels Stripe and emails the owner an export link", async () => {
    const now = new Date("2027-01-01T09:00:00Z");
    const res = await requestWorkspaceDeletion({ id: "u-owner" }, "w-acme", "acme", "business", now);
    const acme = db.workspaces.find((w) => w.id === "w-acme")!;
    expect(acme.deletionRequestedAt).toEqual(now);
    expect(acme.deletionScheduledFor!.getTime()).toBe(now.getTime() + 30 * DAY);
    expect(acme.suspendedAt).not.toBeNull();
    expect(db.cancelled).toEqual(["sub_1"]);
    expect(db.emails[0].to).toBe("owner@acme.test");
    expect(db.emails[0].text).toContain(res.exportUrl);
    expect(res.stripe).toBe("canceled");
    expect(db.audits).toContainEqual({ action: "platform.workspace.deletion_requested", workspaceId: "w-acme" });
  });

  it("refuses Gitwork, Demo Co, a wrong address and a second request", async () => {
    await expect(requestWorkspaceDeletion({ id: "u" }, "w-gitwork", "gitwork", "platform")).rejects.toThrow(/Gitwork/);
    await expect(requestWorkspaceDeletion({ id: "u" }, "w-demo", "demo-co", "platform")).rejects.toThrow(/Demo Co/);
    await expect(requestWorkspaceDeletion({ id: "u" }, "w-acme", "acmee", "platform")).rejects.toThrow(/Type acme/);
    expect(db.suspensions).toEqual([]);
    await requestWorkspaceDeletion({ id: "u" }, "w-acme", "acme", "platform");
    await expect(requestWorkspaceDeletion({ id: "u" }, "w-acme", "acme", "platform")).rejects.toThrow(/already/);
  });
});

describe("restoring", () => {
  it("clears the schedule, lifts the suspension and bills it as chosen", async () => {
    const now = new Date("2027-01-01T09:00:00Z");
    await requestWorkspaceDeletion({ id: "u-owner" }, "w-acme", "acme", "business", now);
    await restoreWorkspace("u-admin", "w-acme", { mode: "trial", trialEndsAt: "2027-02-01" }, new Date(now.getTime() + DAY));
    const acme = db.workspaces.find((w) => w.id === "w-acme")!;
    expect(acme.deletionRequestedAt).toBeNull();
    expect(acme.deletionScheduledFor).toBeNull();
    expect(acme.suspendedAt).toBeNull();
    expect(acme.billingStatus).toBe("TRIALING");
    expect(acme.trialEndsAt!.toISOString()).toBe("2027-02-01T23:59:59.999Z");
    expect(db.audits).toContainEqual({ action: "platform.workspace.restored", workspaceId: "w-acme" });
  });

  it("puts a CANCELED business on a trial, whole, and drops its dead subscription", async () => {
    // A deletion request cancels the subscription, and Stripe's webhook then marks it CANCELED.
    // The ordinary Billing save refuses a trial end on that, and the restore used to throw after
    // it had already lifted the suspension and cleared the schedule.
    const now = new Date("2027-01-01T09:00:00Z");
    await requestWorkspaceDeletion({ id: "u-owner" }, "w-acme", "acme", "business", now);
    const acme = db.workspaces.find((w) => w.id === "w-acme")!;
    acme.billingStatus = "CANCELED";
    await restoreWorkspace("u-admin", "w-acme", { mode: "trial", trialEndsAt: "2027-02-01" }, new Date(now.getTime() + DAY));
    expect(acme.billingStatus).toBe("TRIALING");
    expect(acme.stripeSubscriptionId).toBeNull();
    expect(acme.deletionRequestedAt).toBeNull();
    expect(acme.suspendedAt).toBeNull();
  });

  it("writes nothing when the trial end is refused", async () => {
    const now = new Date("2027-01-01T09:00:00Z");
    await requestWorkspaceDeletion({ id: "u-owner" }, "w-acme", "acme", "business", now);
    const acme = db.workspaces.find((w) => w.id === "w-acme")!;
    await expect(restoreWorkspace("u-admin", "w-acme", { mode: "trial", trialEndsAt: "2026-12-01" }, now)).rejects.toThrow(/future/);
    expect(acme.deletionRequestedAt).toEqual(now);
    expect(acme.suspendedAt).not.toBeNull();
    expect(acme.stripeSubscriptionId).toBe("sub_1");
  });

  it("is refused once its day has passed, for Gitwork, and for a business that isn't waiting", async () => {
    const now = new Date("2027-01-01T09:00:00Z");
    await expect(restoreWorkspace("u", "w-acme", { mode: "complimentary" }, now)).rejects.toThrow(/isn't waiting/);
    await expect(restoreWorkspace("u", "w-gitwork", { mode: "complimentary" }, now)).rejects.toThrow(/Gitwork/);
    await requestWorkspaceDeletion({ id: "u" }, "w-acme", "acme", "platform", now);
    await expect(restoreWorkspace("u", "w-acme", { mode: "complimentary" }, new Date(now.getTime() + 31 * DAY))).rejects.toThrow(/passed/);
  });
});

describe("the export link", () => {
  it("opens the business until its day, and stops when it is restored or asked again", async () => {
    const now = new Date();
    await requestWorkspaceDeletion({ id: "u" }, "w-acme", "acme", "platform", now);
    const acme = db.workspaces.find((w) => w.id === "w-acme")!;
    const link = exportLinkFor({ id: "w-acme", deletionRequestedAt: acme.deletionRequestedAt! });
    const token = link.split("/").pop()!;
    expect(await workspaceForExportToken(token)).toMatchObject({ id: "w-acme" });
    expect(await workspaceForExportToken(token, new Date(now.getTime() + 31 * DAY))).toBeNull();
    expect(await workspaceForExportToken(token.slice(0, -3) + "xyz")).toBeNull();
    expect(await workspaceForExportToken("iso-not-a-real-export-token")).toBeNull();
    await restoreWorkspace("u", "w-acme", { mode: "complimentary" }, now);
    expect(await workspaceForExportToken(token)).toBeNull();
  });
});

describe("the purge", () => {
  it("deletes only businesses whose day has passed, then people left with no business", async () => {
    const asked = new Date("2027-01-01T09:00:00Z");
    await requestWorkspaceDeletion({ id: "u" }, "w-acme", "acme", "platform", asked);

    const early = await purgeDueBusinesses(new Date(asked.getTime() + 29 * DAY));
    expect(early.purged).toEqual([]);
    expect(db.deletedWorkspaces).toEqual([]);

    const due = await purgeDueBusinesses(new Date(asked.getTime() + 30 * DAY + 1000));
    expect(due.purged.map((p) => p.slug)).toEqual(["acme"]);
    // The owner belonged only to Acme; "both" still belongs to Other.
    expect(db.deletedUsers).toEqual(["u-owner"]);
    expect(due.users).toEqual({ deleted: 1, kept: 1, failed: 0 });
  });

  it("never takes Gitwork or Demo Co, even with a past date set on them", async () => {
    const past = new Date("2026-01-01");
    Object.assign(db.workspaces.find((w) => w.id === "w-gitwork")!, { deletionRequestedAt: past, deletionScheduledFor: past });
    Object.assign(db.workspaces.find((w) => w.id === "w-demo")!, { deletionRequestedAt: past, deletionScheduledFor: past });
    const run = await purgeDueBusinesses(new Date());
    expect(run.purged).toEqual([]);
    expect(db.deletedWorkspaces).toEqual([]);
  });

  it("keeps platform admins and anyone with a membership anywhere", async () => {
    db.users.push({ id: "u-admin", email: "a@gitwork.co.uk", isPlatformAdmin: true });
    const res = await purgeOrphanUsers(["u-admin", "u-both", "u-missing"]);
    expect(res).toEqual({ deleted: 0, kept: 2, failed: 0 });
    expect(db.deletedUsers).toEqual([]);
  });
});
