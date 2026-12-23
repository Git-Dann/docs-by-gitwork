/**
 * The every-minute Commitments read skips a suspended business's people (§368, §430).
 */
import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  workspace: { findMany: vi.fn(async () => [{ id: "suspended-ws" }]) },
  commitmentSettings: { findMany: vi.fn(async () => []) },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
// next-auth's ESM entry can't load in Node.
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));

const { syncDueCommitments } = await import("@/server/commitments");

describe("syncDueCommitments", () => {
  it("leaves out suspended workspaces", async () => {
    await syncDueCommitments();
    expect(db.workspace.findMany).toHaveBeenCalledWith({ where: { NOT: { suspendedAt: null } }, select: { id: true } });
    const where = (db.commitmentSettings.findMany.mock.calls[0] as unknown as [{ where: Record<string, unknown> }])[0].where;
    expect(where.workspaceId).toEqual({ notIn: ["suspended-ws"] });
  });
});
