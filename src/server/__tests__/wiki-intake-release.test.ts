/**
 * A request's release (§238): the team can give a request one of THIS client's releases, never
 * another client's, and a promoted request's task moves with it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  release: null as { id: string } | null,
  updates: [] as { where: unknown; data: Record<string, unknown> }[],
  taskUpdates: [] as { where: unknown; data: Record<string, unknown> }[],
}));

const ROW = {
  id: "i1",
  wikiId: "w1",
  type: "BUG",
  title: "Scores don't save",
  description: null,
  priority: "MEDIUM",
  status: "PROMOTED",
  requestedBy: null,
  externalRef: null,
  label: null,
  categoryId: null,
  externalUrl: null,
  attachmentUrls: [],
  source: "wiki",
  taskId: "t1",
  releaseId: null,
  imageData: null,
  imageMime: null,
  imageFilename: null,
  device: null,
  osVersion: null,
  createdAt: new Date("2026-12-01T10:00:00Z"),
  updatedAt: new Date("2026-12-01T10:00:00Z"),
};

vi.mock("@/lib/prisma", () => ({
  prisma: {
    clientWikiIntakeItem: {
      findUnique: vi.fn(async () => ({ wikiId: "w1" })),
      update: vi.fn(async (args: { where: unknown; data: Record<string, unknown> }) => {
        db.updates.push(args);
        return { ...ROW, ...args.data };
      }),
    },
    clientWiki: { findUnique: vi.fn(async () => ({ clientId: "acme" })) },
    clientRelease: {
      findFirst: vi.fn(async (args: { where: { id: string; clientId: string } }) =>
        db.release && args.where.clientId === "acme" ? db.release : null,
      ),
    },
    task: {
      updateMany: vi.fn(async (args: { where: unknown; data: Record<string, unknown> }) => {
        db.taskUpdates.push(args);
        return { count: 1 };
      }),
    },
  },
}));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("../wiki-intake-webhook", () => ({ deliverIntakeWebhook: vi.fn(async () => undefined) }));

import { updateWikiIntakeItem } from "../wiki";

beforeEach(() => {
  db.release = null;
  db.updates = [];
  db.taskUpdates = [];
});

describe("giving a request a release", () => {
  it("refuses a release that isn't on this client's plan, and changes nothing", async () => {
    await expect(updateWikiIntakeItem("i1", { releaseId: "someone-elses" })).rejects.toMatchObject({ status: 400 });
    expect(db.updates).toHaveLength(0);
    expect(db.taskUpdates).toHaveLength(0);
  });

  it("saves this client's release, and moves the promoted request's task with it", async () => {
    db.release = { id: "r1" };
    const saved = await updateWikiIntakeItem("i1", { releaseId: "r1" });
    expect(saved.releaseId).toBe("r1");
    expect(db.updates[0].data).toMatchObject({ releaseId: "r1" });
    expect(db.taskUpdates[0]).toEqual({ where: { id: "t1", clientId: "acme" }, data: { releaseId: "r1" } });
  });

  it("clears it with null, without checking a release", async () => {
    const saved = await updateWikiIntakeItem("i1", { releaseId: null });
    expect(saved.releaseId).toBeNull();
    expect(db.taskUpdates[0].data).toEqual({ releaseId: null });
  });
});
