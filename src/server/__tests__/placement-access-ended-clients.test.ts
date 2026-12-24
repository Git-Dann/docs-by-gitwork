import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ placement: { findMany: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { placementClientIds } from "@/server/client-assignments";
import type { EffectiveUser } from "@/server/auth/effective-user";

/** §487: a placement with an end date set ahead counts until that day is over. */
describe("access through a placement", () => {
  beforeEach(() => db.placement.findMany.mockReset().mockResolvedValue([]));

  it("⚠️ never reaches a paused, archived or deleted client, whatever the end date says", async () => {
    await placementClientIds({ id: "u1", email: "dev@example.test", workspaceId: "w1" } as EffectiveUser);
    const { where } = db.placement.findMany.mock.calls[0][0];
    expect(where.client).toEqual({ hidden: false, status: { notIn: ["ARCHIVED", "INACTIVE"] } });
    expect(where.candidate.workspaceId).toBe("w1");
    expect(where.OR).toHaveLength(3);
  });

  it("offers someone for a client's tasks on their last day too, by the same rule", () => {
    const source = readFileSync("src/server/backstage.ts", "utf8");
    const members = source.slice(source.indexOf("export async function listWorkspaceMembers"));
    expect(members.slice(0, 1600)).toContain("...currentPlacementWhere(now)");
  });
});
