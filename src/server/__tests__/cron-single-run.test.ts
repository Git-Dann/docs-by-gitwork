import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ $transaction: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { runOnce } from "@/server/cron-single-run";

const tx = (locked: boolean) => ({ $queryRaw: vi.fn(async () => [{ locked }]) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("runOnce", () => {
  it("returns the job's result when the lock's transaction expired after the job finished", async () => {
    // Prisma's behaviour when the callback outlasts `timeout`: the callback still completes,
    // then the commit throws P2028. That used to turn a successful slow backup into a 500.
    db.$transaction.mockImplementation(async (cb: (t: unknown) => Promise<unknown>) => {
      await cb(tx(true));
      throw Object.assign(new Error("Transaction already closed"), { code: "P2028" });
    });
    await expect(runOnce("db-backup", async () => ({ ok: true }), 1_000)).resolves.toEqual({ ok: true });
  });

  it("still throws the job's own error", async () => {
    db.$transaction.mockImplementation(async (cb: (t: unknown) => Promise<unknown>) => cb(tx(true)));
    await expect(runOnce("x", async () => { throw new Error("job failed"); })).rejects.toThrow("job failed");
  });

  it("still throws when the transaction fails before the job finished", async () => {
    db.$transaction.mockRejectedValue(new Error("pool timeout"));
    await expect(runOnce("x", async () => 1)).rejects.toThrow("pool timeout");
  });

  it("returns null when another process holds the lock", async () => {
    db.$transaction.mockImplementation(async (cb: (t: unknown) => Promise<unknown>) => cb(tx(false)));
    const fn = vi.fn(async () => 1);
    await expect(runOnce("x", fn)).resolves.toBeNull();
    expect(fn).not.toHaveBeenCalled();
  });

  it("gives the lock's transaction head-room beyond the job's own limit", async () => {
    db.$transaction.mockImplementation(async (cb: (t: unknown) => Promise<unknown>) => cb(tx(true)));
    await runOnce("db-backup", async () => 1, 290_000);
    expect(db.$transaction.mock.calls[0][1].timeout).toBeGreaterThan(290_000);
  });
});
