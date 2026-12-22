/**
 * The in-app grouping lookup is scoped to the workspace (§430). A person in two businesses
 * must get a separate unread row per business, never one business's event merged into the
 * other's row.
 */
import { describe, expect, it, vi } from "vitest";

const findFirst = vi.hoisted(() => vi.fn(async (_args: unknown) => null));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: { findUnique: vi.fn(async () => null) },
    workspaceMember: {
      findMany: vi.fn(async () => [{ userId: "u-1", role: "STAFF", permissions: [] }]),
    },
    notificationPreference: { findUnique: vi.fn(async () => null) },
    notification: { findFirst, update: vi.fn(), create: vi.fn(async ({ data }: { data: unknown }) => data) },
  },
}));
vi.mock("@/server/web-push", () => ({ isWebPushEnabled: () => false, sendWebPushToUser: vi.fn() }));
vi.mock("@/server/push/notifications", () => ({ sendFoundryNotificationPush: vi.fn() }));
vi.mock("@/server/slack/client", () => ({ getSlackBotToken: () => null, postMessage: vi.fn() }));

import { dispatchNotification } from "../notifications";

describe("persistInApp grouping", () => {
  it("looks for an existing unread row only in the same workspace", async () => {
    dispatchNotification({
      workspaceId: "ws-b",
      event: "tasks.assigned",
      groupKey: "task:t1",
      title: "You were assigned a task",
      target: { kind: "users", userIds: ["u-1"] },
    });
    await vi.waitFor(() => expect(findFirst).toHaveBeenCalled());
    const where = (findFirst.mock.calls[0][0] as { where: Record<string, unknown> }).where;
    expect(where.workspaceId).toBe("ws-b");
    expect(where.userId).toBe("u-1");
  });
});
