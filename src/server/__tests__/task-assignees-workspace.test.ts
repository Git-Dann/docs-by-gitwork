/**
 * §355: a task's assignees must be members of its workspace. Create, update and batch used to
 * take any user id, so one business could assign (and notify) a person in another.
 */
import { describe, expect, it, vi } from "vitest";

const members = new Set(["ws-a:u1", "ws-a:u2", "ws-b:u9"]);
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspaceMember: {
      findMany: vi.fn(async ({ where }: { where: { workspaceId: string; userId: { in: string[] } } }) =>
        where.userId.in.filter((id) => members.has(`${where.workspaceId}:${id}`)).map((userId) => ({ userId })),
      ),
    },
  },
}));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));

import { AssigneeNotMemberError, assertAssigneesInWorkspace } from "@/server/tasks";

describe("assertAssigneesInWorkspace", () => {
  it("accepts members of the workspace, and an empty list", async () => {
    await expect(assertAssigneesInWorkspace("ws-a", ["u1", "u2", "u1"])).resolves.toBeUndefined();
    await expect(assertAssigneesInWorkspace("ws-a", [])).resolves.toBeUndefined();
    await expect(assertAssigneesInWorkspace("ws-a", undefined)).resolves.toBeUndefined();
  });

  it("refuses a person from another workspace, with a 400", async () => {
    const err = await assertAssigneesInWorkspace("ws-a", ["u1", "u9"]).catch((e) => e);
    expect(err).toBeInstanceOf(AssigneeNotMemberError);
    expect(err.status).toBe(400);
  });

  it("is wired into create, update and batch", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/server/tasks.ts", "utf8");
    expect(src).toContain("await assertAssigneesInWorkspace(user.workspaceId, effectiveAssigneeIds);");
    expect(src).toContain("await assertAssigneesInWorkspace(user.workspaceId, input.assigneeIds);");
    expect(src).toContain("await assertAssigneesInWorkspace(user.workspaceId, patch.assigneeIds);");
  });
});
