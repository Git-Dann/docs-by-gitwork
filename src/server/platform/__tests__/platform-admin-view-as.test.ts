import { beforeEach, describe, expect, it, vi } from "vitest";

// §430: "view as" swaps the effective user's id and email to the target's. A workspace Super
// Admin previewing as a platform admin must not inherit the Platform console.
const requireAuthedUser = vi.fn();
const findUnique = vi.fn();
vi.mock("@/server/auth/effective-user", () => ({
  ForbiddenError: class ForbiddenError extends Error {},
  requireAuthedUser: (...args: unknown[]) => requireAuthedUser(...args),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { user: { findUnique: (...a: unknown[]) => findUnique(...a) } } }));

import { requirePlatformAdmin } from "@/server/platform/admin";

const req = new Request("https://foundry.test/api/platform/workspaces");

describe("requirePlatformAdmin", () => {
  beforeEach(() => {
    requireAuthedUser.mockReset();
    findUnique.mockReset();
    findUnique.mockResolvedValue({ email: "dan@gitwork.co.uk", isPlatformAdmin: true });
  });

  it("lets a platform admin in as themselves", async () => {
    requireAuthedUser.mockResolvedValue({ id: "dan", email: "dan@gitwork.co.uk" });
    await expect(requirePlatformAdmin(req)).resolves.toMatchObject({ id: "dan" });
  });

  it("refuses a Super Admin who is previewing as a platform admin", async () => {
    requireAuthedUser.mockResolvedValue({ id: "dan", email: "dan@gitwork.co.uk", previewedBy: "owner-of-acme" });
    await expect(requirePlatformAdmin(req)).rejects.toThrow(/previewing/);
    expect(findUnique).not.toHaveBeenCalled();
  });
});
