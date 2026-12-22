import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Being someone's manager opens their profile and documents to you, so the right to edit Staff
 * details must not let you name YOURSELF a colleague's manager (§428). HR and Super Admins may.
 */

const db = vi.hoisted(() => ({
  records: [] as Array<{ id: string; workspaceId: string; memberId: string | null; managerId: string | null }>,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    candidate: {
      findFirst: vi.fn(async (args: { where: { id: string; workspaceId: string; memberId?: string } }) => {
        const w = args.where;
        return (
          db.records.find(
            (r) => r.id === w.id && r.workspaceId === w.workspaceId && (w.memberId === undefined || r.memberId === w.memberId),
          ) ?? null
        );
      }),
    },
  },
}));

import { assertMayAppointManager } from "@/server/staff";

const staffEditor = { workspaceId: "w1", membershipId: "m-me", role: "STAFF", permissions: ["code.manage"] };

beforeEach(() => {
  db.records = [
    { id: "r-me", workspaceId: "w1", memberId: "m-me", managerId: null },
    { id: "r-colleague", workspaceId: "w1", memberId: "m-other", managerId: null },
    { id: "r-boss", workspaceId: "w1", memberId: "m-boss", managerId: null },
    { id: "r-report", workspaceId: "w1", memberId: "m-report", managerId: "r-me" },
  ];
});

describe("assertMayAppointManager", () => {
  it("refuses naming yourself a colleague's manager", async () => {
    await expect(assertMayAppointManager(staffEditor, "r-me", "r-colleague")).rejects.toMatchObject({ status: 403 });
  });

  it("allows naming someone else", async () => {
    await expect(assertMayAppointManager(staffEditor, "r-boss", "r-colleague")).resolves.toBeUndefined();
  });

  it("allows re-saving a manager HR already set, unchanged", async () => {
    await expect(assertMayAppointManager(staffEditor, "r-me", "r-report")).resolves.toBeUndefined();
  });

  it("refuses it on a new record too", async () => {
    await expect(assertMayAppointManager(staffEditor, "r-me")).rejects.toMatchObject({ status: 403 });
  });

  it("lets HR and Super Admins appoint themselves", async () => {
    await expect(assertMayAppointManager({ ...staffEditor, permissions: ["hr.manage"] }, "r-me", "r-colleague")).resolves.toBeUndefined();
    await expect(assertMayAppointManager({ ...staffEditor, role: "SUPER_ADMIN", permissions: [] }, "r-me", "r-colleague")).resolves.toBeUndefined();
  });

  it("does nothing when no manager is named", async () => {
    await expect(assertMayAppointManager(staffEditor, null, "r-colleague")).resolves.toBeUndefined();
  });
});
