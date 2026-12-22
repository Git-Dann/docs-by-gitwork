import { beforeEach, describe, expect, it, vi } from "vitest";

// A Pulse scan push with no one who started it goes to the people who may see Pulse (§430):
// not a guest, and not a member whose role doesn't hold the `pulse` module.
const prismaMock = {
  workspaceMember: { findMany: vi.fn() },
  deviceToken: { findMany: vi.fn() },
};
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

const { listPulseDeviceTokensForWorkspace } = await import("../devices");

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.workspaceMember.findMany.mockResolvedValue([
    { userId: "super", role: "SUPER_ADMIN", permissions: [] },
    { userId: "dev-pulse", role: "DEVELOPER", permissions: ["pulse", "tasks"] },
    { userId: "dev-no-pulse", role: "DEVELOPER", permissions: ["tasks"] },
    { userId: "guest", role: "GUEST", permissions: ["pulse"] },
  ]);
  prismaMock.deviceToken.findMany.mockResolvedValue([]);
});

describe("listPulseDeviceTokensForWorkspace (§430)", () => {
  it("reads active members only", async () => {
    await listPulseDeviceTokensForWorkspace("w1");
    expect(prismaMock.workspaceMember.findMany.mock.calls[0][0].where).toEqual({ workspaceId: "w1", archivedAt: null });
  });

  it("targets internal members holding pulse, and Super Admins", async () => {
    await listPulseDeviceTokensForWorkspace("w1");
    const where = prismaMock.deviceToken.findMany.mock.calls[0][0].where;
    expect(where.userId.in.sort()).toEqual(["dev-pulse", "super"]);
  });

  it("sends nothing when nobody may see Pulse", async () => {
    prismaMock.workspaceMember.findMany.mockResolvedValue([{ userId: "guest", role: "GUEST", permissions: ["pulse"] }]);
    expect(await listPulseDeviceTokensForWorkspace("w1")).toEqual([]);
    expect(prismaMock.deviceToken.findMany).not.toHaveBeenCalled();
  });
});
