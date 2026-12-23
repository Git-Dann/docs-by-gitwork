import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: vi.fn() }));

import { deleteWorkspaceRows } from "../workspace-data";

/** The planner Demo Co's reset now shares with a business deletion (§430). */
describe("deleteWorkspaceRows", () => {
  it("reaches models with a bare workspaceId, and leaves out what `except` names", async () => {
    const deleted: string[] = [];
    const tx = new Proxy(
      {},
      {
        get: (_t, model: string) => ({
          findMany: async () => [],
          deleteMany: async () => {
            deleted.push(model);
            return { count: 1 };
          },
        }),
      },
    );
    const counts = await deleteWorkspaceRows(tx as never, "w-1", { except: ["Workspace"] });
    for (const m of ["commitment", "notification", "knowledgeChunk", "workspaceApiKey"]) expect(deleted).toContain(m);
    expect(deleted).not.toContain("workspace");
    expect(counts.Commitment).toBe(1);
  });
});
