/**
 * §430: the delivery timeline's release and done-task queries. A release due today or overdue
 * with open work is still the next release; the client's copy skips releases hidden from the
 * Timeline; both lists are ordered before they are capped.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Args = { where: Record<string, unknown>; orderBy?: unknown; take?: number };
const calls = vi.hoisted(() => ({ release: null as Args | null, tasks: [] as Args[] }));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspaceClient: {
      findFirst: vi.fn(async () => ({ name: "Wedge", slug: "wedge", primaryContactName: null, primaryContactEmail: null, wiki: null })),
    },
    task: {
      findMany: vi.fn(async (args: Args) => {
        calls.tasks.push(args);
        return [];
      }),
    },
    meeting: { findMany: vi.fn(async () => []) },
    document: { findMany: vi.fn(async () => []) },
    clientRelease: {
      findMany: vi.fn(async (args: Args) => {
        calls.release = args;
        return [];
      }),
    },
  },
}));

import { loadDeliveryTimeline } from "../client-delivery-timeline";

const now = new Date("2026-12-22T15:00:00Z");

beforeEach(() => {
  calls.release = null;
  calls.tasks = [];
});

describe("loadDeliveryTimeline queries", () => {
  it("doesn't drop a release whose date (UTC midnight) is today or past while work is open", async () => {
    await loadDeliveryTimeline("ws", "c1", { now });
    const where = calls.release!.where;
    expect(JSON.stringify(where)).not.toContain("endDate");
    expect(where.tasks).toEqual({ some: { archivedAt: null, parentId: null, status: { not: "DONE" } } });
    expect(calls.release!.orderBy).toEqual([{ endDate: { sort: "asc", nulls: "last" } }]);
  });

  it("the client's copy skips releases hidden from the Timeline; the team's doesn't", async () => {
    await loadDeliveryTimeline("ws", "c1", { now, audience: "client" });
    expect(calls.release!.where.timelineHiddenAt).toBeNull();
    await loadDeliveryTimeline("ws", "c1", { now });
    expect(calls.release!.where).not.toHaveProperty("timelineHiddenAt");
  });

  it("done tasks are newest first before the cap", async () => {
    await loadDeliveryTimeline("ws", "c1", { now });
    const done = calls.tasks.find((a) => "completedAt" in a.where)!;
    expect(done.orderBy).toEqual({ completedAt: "desc" });
  });
});
