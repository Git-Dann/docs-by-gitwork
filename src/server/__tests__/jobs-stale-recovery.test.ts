/**
 * §353: a job left RUNNING by a process that died (a deploy restart) is put back, so its dedupe
 * key stops blocking every later run of the same agent.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.fn();
const updateMany = vi.fn();
vi.mock("@/lib/prisma", () => ({ prisma: { backgroundJob: { findMany: (...a: unknown[]) => findMany(...a), updateMany: (...a: unknown[]) => updateMany(...a) } } }));
vi.mock("@/server/jobs/handlers", () => ({ getJobHandler: () => null }));

import { recoverStaleJobs, STALE_RUNNING_MS } from "@/server/jobs/runner";

describe("recoverStaleJobs", () => {
  beforeEach(() => {
    findMany.mockReset();
    updateMany.mockReset().mockResolvedValue({ count: 1 });
  });

  it("looks only at RUNNING jobs started before the cutoff", async () => {
    findMany.mockResolvedValue([]);
    const now = new Date("2026-12-15T12:00:00Z");
    await recoverStaleJobs(now);
    const where = findMany.mock.calls[0][0].where;
    expect(where.status).toBe("RUNNING");
    expect(where.OR[0].startedAt.lt.getTime()).toBe(now.getTime() - STALE_RUNNING_MS);
  });

  it("requeues a job with attempts left and fails one without", async () => {
    findMany.mockResolvedValue([
      { id: "a", attempts: 1, maxAttempts: 5 },
      { id: "b", attempts: 5, maxAttempts: 5 },
    ]);
    const out = await recoverStaleJobs(new Date());
    expect(out).toEqual({ requeued: 1, failed: 1 });
    expect(updateMany.mock.calls[0][0]).toMatchObject({ where: { id: "a", status: "RUNNING" }, data: { status: "PENDING" } });
    expect(updateMany.mock.calls[1][0]).toMatchObject({ where: { id: "b", status: "RUNNING" }, data: { status: "FAILED" } });
  });

  it("leaves a job that finished in the meantime alone", async () => {
    findMany.mockResolvedValue([{ id: "a", attempts: 1, maxAttempts: 5 }]);
    updateMany.mockResolvedValue({ count: 0 });
    expect(await recoverStaleJobs(new Date())).toEqual({ requeued: 0, failed: 0 });
  });
});
