/**
 * A notification addressed to named people only reaches members of the workspace it is
 * for (§355). The ids come from request bodies (task assignees, mentions), so an id from
 * another business must not get a notification row.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const members = vi.hoisted(() => ({ rows: [] as { workspaceId: string; userId: string }[] }));
const created = vi.hoisted(() => [] as { userId: string; workspaceId: string }[]);
const memberQuery = vi.hoisted(() => vi.fn());

vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: { findUnique: vi.fn(async () => null) },
    workspaceMember: {
      findMany: memberQuery.mockImplementation(
        async ({ where }: { where: { workspaceId: string; userId?: { in: string[] } } }) =>
          members.rows
            .filter((m) => m.workspaceId === where.workspaceId)
            .filter((m) => !where.userId || where.userId.in.includes(m.userId))
            .map((m) => ({ userId: m.userId, role: "STAFF", permissions: [] })),
      ),
    },
    notificationPreference: { findUnique: vi.fn(async () => null) },
    notification: {
      findFirst: vi.fn(async () => null),
      update: vi.fn(),
      create: vi.fn(async ({ data }: { data: { userId: string; workspaceId: string } }) => {
        created.push({ userId: data.userId, workspaceId: data.workspaceId });
        return data;
      }),
    },
  },
}));
vi.mock("@/server/web-push", () => ({ isWebPushEnabled: () => false, sendWebPushToUser: vi.fn() }));
vi.mock("@/server/push/notifications", () => ({ sendFoundryNotificationPush: vi.fn() }));
vi.mock("@/server/slack/client", () => ({ getSlackBotToken: () => null, postMessage: vi.fn() }));

import { dispatchNotification } from "../notifications";

beforeEach(() => {
  created.length = 0;
  memberQuery.mockClear();
  members.rows = [
    { workspaceId: "ws-a", userId: "u-alice" },
    { workspaceId: "ws-b", userId: "u-bob" },
  ];
});

describe("dispatchNotification — named recipients", () => {
  it("notifies only the named people who belong to this workspace", async () => {
    dispatchNotification({
      workspaceId: "ws-a",
      event: "tasks.assigned",
      groupKey: "task:t1",
      title: "You were assigned a task",
      target: { kind: "users", userIds: ["u-alice", "u-bob"] },
    });

    await vi.waitFor(() => expect(created.length).toBeGreaterThan(0));
    // Give the other recipient's write a chance to land if it was ever going to.
    await new Promise((r) => setTimeout(r, 20));
    expect(created).toEqual([{ userId: "u-alice", workspaceId: "ws-a" }]);
    expect(memberQuery.mock.calls[0][0].where).toMatchObject({ workspaceId: "ws-a" });
  });

  it("sends nothing when none of the named people are members", async () => {
    dispatchNotification({
      workspaceId: "ws-a",
      event: "tasks.assigned",
      groupKey: "task:t1",
      title: "You were assigned a task",
      target: { kind: "users", userIds: ["u-bob"] },
    });

    await vi.waitFor(() => expect(memberQuery).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(created).toEqual([]);
  });
});
