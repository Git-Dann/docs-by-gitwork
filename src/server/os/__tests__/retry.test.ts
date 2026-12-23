/** A summary that failed, or was cut off by a deploy, is written without anyone asking (§453). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ updateMany: vi.fn(async () => ({ count: 0 })), findMany: vi.fn(), analyse: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { meeting: { updateMany: m.updateMany, findMany: m.findMany } } }));
vi.mock("@/server/os/analysis", () => ({ analyseOsMeeting: m.analyse }));

import { retryOsAnalyses } from "@/server/os/worker";

const NOW = new Date("2026-12-23T12:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);
beforeEach(() => { vi.clearAllMocks(); m.analyse.mockResolvedValue({ ok: true }); m.findMany.mockResolvedValue([]); });

describe("retryOsAnalyses", () => {
  it("turns one left half written into a failed one, of ours and old enough only", async () => {
    await retryOsAnalyses(NOW);
    const [{ where, data }] = m.updateMany.mock.calls[0] as unknown as [{ where: object; data: object }];
    expect(where).toMatchObject({ source: "FOUNDRY_OS", status: "TRANSCRIBED", updatedAt: { lt: ago(20) } });
    expect(data).toMatchObject({ status: "ERROR", summaryAttempts: { increment: 1 } });
  });

  it("waits an hour after the first failure, and does no more than three at once", async () => {
    m.findMany.mockResolvedValue([
      { id: "soon", summaryAttempts: 1, summaryAttemptedAt: ago(59) },
      ...["a", "b", "c", "d"].map((id) => ({ id, summaryAttempts: 1, summaryAttemptedAt: ago(61) })),
    ]);
    expect(await retryOsAnalyses(NOW)).toEqual({ due: 3, analysed: 3 });
    expect(m.analyse.mock.calls.map(([id]) => id)).toEqual(["a", "b", "c"]);
  });

  it("never runs over itself, and recovers after one throws", async () => {
    m.findMany.mockResolvedValue([{ id: "a", summaryAttempts: 0, summaryAttemptedAt: null }]);
    let finish = (_: unknown) => {};
    m.analyse.mockReturnValueOnce(new Promise((r) => (finish = r)));
    const first = retryOsAnalyses(NOW);
    expect(await retryOsAnalyses(NOW)).toEqual({ due: 0, analysed: 0 });
    finish({ ok: true });
    expect(await first).toEqual({ due: 1, analysed: 1 });
    m.findMany.mockRejectedValueOnce(new Error("db"));
    await expect(retryOsAnalyses(NOW)).rejects.toThrow("db");
    expect(await retryOsAnalyses(NOW)).toEqual({ due: 1, analysed: 1 });
  });
});
