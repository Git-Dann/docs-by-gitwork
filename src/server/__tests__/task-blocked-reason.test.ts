/**
 * Editing a blocked task's reason. Re-saving the same reason must not move blockedAt (the task
 * would look blocked since just now), and a changed question drops the client's answer to the
 * old one, since that answer no longer fits.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const BLOCKED_AT = new Date("2026-12-01T09:00:00Z");
const db = vi.hoisted(() => ({
  task: {} as Record<string, unknown>,
  updates: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspaceClient: { findFirst: vi.fn(async () => ({ id: "c" })) },
    task: {
      findFirst: vi.fn(async () => db.task),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        db.updates.push(data);
        throw new Error("stop after update");
      }),
    },
  },
}));
vi.mock("@/server/bootstrap", () => ({ ensureBaseRecords: vi.fn(async () => ({})) }));
vi.mock("@/server/client-assignments", () => ({ placementClientIds: vi.fn(async () => []) }));
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));
vi.mock("@/server/auth/effective-user", () => ({
  ForbiddenError: class ForbiddenError extends Error {},
  canSeeAllClients: () => true,
}));

import { updateTask } from "../tasks";

const admin = { id: "u1", workspaceId: "w1", role: "SUPER_ADMIN", permissions: [] } as never;

function task(over: Record<string, unknown> = {}) {
  return { clientId: "c1", status: "TODO", startedAt: null, assigneeId: null, assignees: [], blockedReason: null, blockedAt: null, ...over };
}

async function save(reason: string | null) {
  await expect(updateTask(admin, "t1", { blockedReason: reason })).rejects.toThrow("stop after update");
  return db.updates[0];
}

beforeEach(() => {
  db.updates = [];
  db.task = task();
});

describe("a task's blocked reason", () => {
  it("stamps blockedAt when a task is newly blocked", async () => {
    const data = await save("Need the API key");
    expect(data.blockedAt).toBeInstanceOf(Date);
  });

  it("keeps blockedAt and the client's answer when the same reason is saved again", async () => {
    db.task = task({ blockedReason: "Need the API key", blockedAt: BLOCKED_AT });
    const data = await save("Need the API key ");
    expect(data).not.toHaveProperty("blockedAt");
    expect(data).not.toHaveProperty("blockedResponse");
  });

  it("clears the client's answer when the question changes, but keeps blockedAt", async () => {
    db.task = task({ blockedReason: "Need the API key", blockedAt: BLOCKED_AT });
    const data = await save("Need the staging login");
    expect(data).toMatchObject({ blockedReason: "Need the staging login", blockedResponse: null, blockedResponseAt: null });
    expect(data).not.toHaveProperty("blockedAt");
  });

  it("clearing the reason clears the block and the answer", async () => {
    db.task = task({ blockedReason: "Need the API key", blockedAt: BLOCKED_AT });
    const data = await save(null);
    expect(data).toMatchObject({ blockedReason: null, blockedAt: null, blockedResponse: null, blockedResponseAt: null });
  });
});
