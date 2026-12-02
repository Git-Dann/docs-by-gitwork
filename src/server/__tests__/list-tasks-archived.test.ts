/**
 * Three archive views of the same query (§177): the default is active only, `archived` is the
 * Archived tab's archived-only, and `includeArchived` (the MCP's flag) returns both.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const seen: { where: Record<string, unknown> | null } = { where: null };

vi.mock("@/lib/prisma", () => ({
  prisma: {
    task: {
      findMany: vi.fn(async (args: { where: Record<string, unknown> }) => {
        seen.where = args.where;
        return [];
      }),
    },
    clientAssignment: { findMany: vi.fn(async () => []) },
  },
}));
vi.mock("@/server/bootstrap", () => ({ ensureBaseRecords: vi.fn(async () => ({})) }));
vi.mock("@/server/client-assignments", () => ({ placementClientIds: vi.fn(async () => []) }));
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));
vi.mock("@/server/auth/effective-user", () => ({
  ForbiddenError: class ForbiddenError extends Error {},
  canSeeAllClients: (u: { role: string; permissions: string[] }) =>
    u.role === "SUPER_ADMIN" || u.permissions.includes("seeAllClients"),
}));

import { listTasks } from "../tasks";

const admin = { id: "u2", workspaceId: "w1", role: "SUPER_ADMIN", permissions: [] } as never;

beforeEach(() => {
  seen.where = null;
});

describe("listTasks — archived", () => {
  it("by default returns active tasks only", async () => {
    await listTasks(admin, {});
    expect(seen.where!.archivedAt).toBeNull();
  });

  it("archived: true is the Archived tab — archived only", async () => {
    await listTasks(admin, { archived: true });
    expect(seen.where!.archivedAt).toEqual({ not: null });
  });

  it("includeArchived returns active and archived together", async () => {
    await listTasks(admin, { includeArchived: true });
    expect(seen.where).not.toHaveProperty("archivedAt");
  });

  it("includeArchived wins over archived", async () => {
    await listTasks(admin, { archived: true, includeArchived: true });
    expect(seen.where).not.toHaveProperty("archivedAt");
  });
});
