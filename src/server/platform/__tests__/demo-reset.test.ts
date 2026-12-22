import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Resetting Demo Co (§430) goes through the business-deletion planner, so models that hold a bare
 * `workspaceId` (no relation, so no cascade) are emptied too, and the Workspace row itself is
 * deleted only under the demo's own slug-and-isDemo guard.
 */

const calls = vi.hoisted(() => ({ order: [] as string[], deletedRows: [] as { id: string; except?: readonly string[] }[] }));
const state = vi.hoisted(() => ({ demoExists: true }));

const tx = vi.hoisted(() => ({
  workspace: {
    findFirst: vi.fn(async () => ({ id: "demo-1" })),
    deleteMany: vi.fn(async (args: unknown) => {
      calls.order.push(`workspace.deleteMany:${JSON.stringify(args)}`);
      return { count: 1 };
    }),
  },
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    workspace: {
      findFirst: vi.fn(async () => (state.demoExists ? { id: "demo-1" } : null)),
      findUnique: vi.fn(async () => null),
      create: vi.fn(async () => ({ id: "demo-2" })),
      deleteMany: vi.fn(async () => {
        calls.order.push("prisma.workspace.deleteMany");
        return { count: 1 };
      }),
    },
    workspaceMember: { upsert: vi.fn(async () => ({})) },
    workspaceClient: { findMany: vi.fn(async () => []) },
  },
}));
vi.mock("@/server/platform/workspace-data", () => ({
  deleteWorkspaceRows: vi.fn(async (_tx: unknown, id: string, opts: { except?: readonly string[] } = {}) => {
    calls.order.push("deleteWorkspaceRows");
    calls.deletedRows.push({ id, except: opts.except });
    state.demoExists = false;
    return { Commitment: 2 };
  }),
}));
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: vi.fn(async () => {}) }));
vi.mock("@/server/demo-seeds/pulse", () => ({ seedPulseDemo: vi.fn(async () => {}) }));
vi.mock("@/server/demo-seeds/study", () => ({ seedStudyDemo: vi.fn(async () => {}) }));
vi.mock("@/server/devsignal/seed-demo", () => ({ seedDevSignalDemo: vi.fn(async () => {}) }));
vi.mock("@/lib/demo-workspace-data", async (orig) => ({
  ...(await orig<typeof import("@/lib/demo-workspace-data")>()),
  DEMO_CLIENTS: [],
  DEMO_LEADS: [],
  DEMO_MEETINGS: [],
  DEMO_COMMITMENTS: [],
}));

import { resetDemoWorkspace } from "../demo-workspace";
import { DEMO_WORKSPACE_SLUG } from "@/lib/demo-workspace-data";

describe("resetDemoWorkspace", () => {
  beforeEach(() => {
    calls.order.length = 0;
    calls.deletedRows.length = 0;
    state.demoExists = true;
  });

  it("empties every table of the demo through the deletion planner, then deletes the guarded Workspace row", async () => {
    const res = await resetDemoWorkspace("u-1");
    expect(calls.deletedRows).toEqual([{ id: "demo-1", except: ["Workspace"] }]);
    expect(calls.order[0]).toBe("deleteWorkspaceRows");
    expect(calls.order[1]).toContain("workspace.deleteMany");
    expect(calls.order[1]).toContain(`"slug":"${DEMO_WORKSPACE_SLUG}"`);
    expect(calls.order[1]).toContain(`"isDemo":true`);
    expect(calls.order).not.toContain("prisma.workspace.deleteMany");
    expect(res).toEqual({ id: "demo-2" });
  });

  it("deletes nothing when the row is no longer the demo", async () => {
    tx.workspace.findFirst.mockResolvedValueOnce(null as never);
    await resetDemoWorkspace("u-1");
    expect(calls.deletedRows).toEqual([]);
  });
});
