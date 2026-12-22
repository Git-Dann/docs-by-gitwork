/**
 * The job worker's archive reconcile (§430): a client whose archive finished in the last day
 * (succeeded, skipped for want of a backup account, or failed) is not queued again every
 * minute, and the rest are taken in a fixed order so later clients are reached.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  backgroundJob: { findMany: vi.fn() },
  workspaceClient: { findMany: vi.fn(async () => [{ id: "c3" }]) },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const { clientsDueForArchive, ARCHIVE_RETRY_AFTER_MS } = await import("../archive-reconcile");

const now = new Date("2026-12-22T10:00:00Z");

beforeEach(() => vi.clearAllMocks());

describe("clientsDueForArchive", () => {
  it("leaves out clients whose archive job finished in the last day, and orders the rest", async () => {
    db.backgroundJob.findMany.mockResolvedValue([
      { dedupeKey: "client-archive:c1" },
      { dedupeKey: "client-archive:c2" },
      { dedupeKey: "client-archive:c1" },
      { dedupeKey: null },
    ]);
    expect(await clientsDueForArchive("ws1", 25, now)).toEqual([{ id: "c3" }]);

    const jobWhere = db.backgroundJob.findMany.mock.calls[0][0].where;
    expect(jobWhere).toEqual({
      workspaceId: "ws1",
      type: "CLIENT_ARCHIVE",
      finishedAt: { gte: new Date(now.getTime() - ARCHIVE_RETRY_AFTER_MS) },
    });
    const args = (db.workspaceClient.findMany.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(args.where).toMatchObject({ workspaceId: "ws1", archivedToDriveAt: null, id: { notIn: ["c1", "c2"] } });
    expect(args.orderBy).toEqual([{ updatedAt: "asc" }, { id: "asc" }]);
    expect(args.take).toBe(25);
  });

  it("with nothing finished recently, every unarchived client is a candidate", async () => {
    db.backgroundJob.findMany.mockResolvedValue([]);
    await clientsDueForArchive("ws1", 25, now);
    const args = (db.workspaceClient.findMany.mock.calls[0] as unknown as [{ where: Record<string, unknown> }])[0];
    expect(args.where.id).toBeUndefined();
  });
});
