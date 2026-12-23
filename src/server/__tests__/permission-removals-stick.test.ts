/** Unticking a permission for every role survives the next deploy (§467). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ALL_PERMISSION_IDS, DEFAULT_ROLE_PERMISSIONS, type RoleMatrix } from "@/types/auth";

const db = vi.hoisted(() => ({ ws: { rolePermissions: null as unknown, roleSettings: null as unknown } }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: { findUnique: async () => db.ws, update: async ({ data }: { data: Record<string, unknown> }) => Object.assign(db.ws, data) },
    workspaceMember: { findMany: async () => [], update: vi.fn() },
  },
}));

import { getRoleMatrix, migratePermissionModel, setRoleMatrix } from "@/server/permissions";

const ID = "clients.viewFinancials";
const without = (): RoleMatrix => ({ ...DEFAULT_ROLE_PERMISSIONS, ADMIN: DEFAULT_ROLE_PERMISSIONS.ADMIN.filter((p) => p !== ID) });

beforeEach(() => {
  db.ws = { rolePermissions: null, roleSettings: null };
});

describe("permissions at start-up", () => {
  it("keeps one that was unticked for every role", async () => {
    expect(DEFAULT_ROLE_PERMISSIONS.ADMIN).toContain(ID);
    await setRoleMatrix("w", without());
    await migratePermissionModel("w");
    expect((await getRoleMatrix("w")).ADMIN).not.toContain(ID);
  });
  it("still gives out one that is new to this version", async () => {
    db.ws.rolePermissions = { ...without(), _known: ALL_PERMISSION_IDS.filter((p) => p !== ID) };
    await migratePermissionModel("w");
    expect((await getRoleMatrix("w")).ADMIN).toContain(ID);
  });
  it("records what a business has seen when nothing recorded it before", async () => {
    db.ws.rolePermissions = { ...DEFAULT_ROLE_PERMISSIONS };
    await migratePermissionModel("w");
    expect(db.ws.rolePermissions).toMatchObject({ _known: ALL_PERMISSION_IDS });
  });
});
