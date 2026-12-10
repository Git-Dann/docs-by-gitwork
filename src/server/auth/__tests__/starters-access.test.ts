import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/auth", () => ({ auth: vi.fn() }));

const { canEditStarters, canManageStarters, canUseStarters } = await import("../effective-user");

const user = (role: string, permissions: string[] = []) => ({
  id: "u",
  email: "u@example.com",
  name: null,
  avatarUrl: null,
  role,
  permissions,
  workspaceId: "w",
  membershipId: "m",
});

describe("Starters: everyone inside uses it, editing is granted (§289)", () => {
  it("everyone inside the business can open and download; a guest can't", () => {
    for (const role of ["SUPER_ADMIN", "ADMIN", "STAFF", "DEVELOPER"]) expect(canUseStarters(user(role))).toBe(true);
    expect(canUseStarters(user("GUEST"))).toBe(false);
  });

  it("editing is a Super Admin or the starters.manage grant", () => {
    expect(canEditStarters(user("SUPER_ADMIN"))).toBe(true);
    expect(canEditStarters(user("DEVELOPER"))).toBe(false);
    expect(canEditStarters(user("ADMIN"))).toBe(false);
    expect(canEditStarters(user("DEVELOPER", ["starters.manage"]))).toBe(true);
  });

  it("a guest can't edit even if the grant is on their record", () => {
    expect(canEditStarters(user("GUEST", ["starters.manage"]))).toBe(false);
  });

  it("the Curator's gate stays Super Admin only, whatever is granted", () => {
    expect(canManageStarters(user("ADMIN", ["starters.manage"]))).toBe(false);
    expect(canManageStarters(user("SUPER_ADMIN"))).toBe(true);
  });
});
