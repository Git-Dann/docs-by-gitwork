// The free scan's progress writer runs on a 1.5s interval. A flush that started just before
// the scan finished could commit AFTER the final COMPLETED write and overwrite the full result
// with a partial list of checks. The final write must win.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const row = vi.hoisted(() => ({ status: "RUNNING", checks: [] as unknown[], healthScore: undefined as number | null | undefined }));
const gate = vi.hoisted(() => ({ release: null as null | (() => void) }));
const lite = vi.hoisted(() => ({ finish: null as null | ((v: unknown) => void), onChecks: null as null | ((b: unknown[]) => void) }));

// A write is applied when its promise settles, like a real round trip to the database.
function slowWrite(apply: () => number) {
  return new Promise<{ count: number }>((resolve) => {
    gate.release = () => resolve({ count: apply() });
  });
}

vi.mock("@/lib/prisma", () => ({
  prisma: {
    pulseLiteScan: {
      // The interval flush (fixed code): conditional on RUNNING, and held open until released.
      updateMany: vi.fn(({ where, data }: { where: { status?: string }; data: { checks: unknown[] } }) => {
        const snapshot = [...data.checks];
        return slowWrite(() => {
          if (where.status && row.status !== where.status) return 0;
          row.checks = snapshot;
          return 1;
        });
      }),
      // The final write, and (in the old code) the interval flush too.
      update: vi.fn(({ data }: { data: { status?: string; checks: unknown[]; healthScore?: number | null } }) => {
        const snapshot = [...data.checks];
        if (data.status) {
          row.healthScore = data.healthScore;
          row.status = data.status;
          row.checks = snapshot;
          return Promise.resolve({ leadId: null });
        }
        return slowWrite(() => {
          row.checks = snapshot;
          return 1;
        });
      }),
    },
  },
}));
vi.mock("../run-lite-scan", () => ({
  runLiteScan: vi.fn((opts: { onChecks: (b: unknown[]) => void }) => {
    lite.onChecks = opts.onChecks;
    return new Promise((resolve) => { lite.finish = resolve; });
  }),
}));
vi.mock("../leads", () => ({ notifyLeadOfScanResult: vi.fn(async () => undefined) }));
vi.mock("../corpus", () => ({ recordScanInCorpus: vi.fn(async () => undefined) }));
vi.mock("@/server/pulse-lite/free-score", () => ({ freeScanScore: () => ({ score: 70 }) }));

import { runPublicLiteScan } from "../public-scan";

describe("runPublicLiteScan", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    row.status = "RUNNING";
    row.checks = [];
  });
  afterEach(() => vi.useRealTimers());

  it("stores no score for a site that never opened, and keeps it out of the averages", async () => {
    const { recordScanInCorpus } = await import("../corpus");
    const finish = async (status: string) => {
      const run = runPublicLiteScan("lite1", "https://example.com");
      await vi.advanceTimersByTimeAsync(0);
      lite.finish!({ checks: [{ checkKey: "target_content_accessible", status }], techStack: [], healthScore: 0 });
      await run;
    };
    await finish("FAIL");
    expect(row.healthScore).toBeNull();
    expect(recordScanInCorpus).not.toHaveBeenCalled();
    await finish("PASS");
    expect(row.healthScore).toBe(70);
  });

  it("keeps the full result when a progress flush lands after the scan finished", async () => {
    const run = runPublicLiteScan("lite1", "https://example.com");
    await vi.advanceTimersByTimeAsync(0);
    lite.onChecks!([{ checkKey: "partial" }]);
    await vi.advanceTimersByTimeAsync(1_600); // the interval flush starts and is held open

    const full = [{ checkKey: "partial" }, { checkKey: "a" }, { checkKey: "b" }];
    lite.finish!({ checks: full, techStack: [], healthScore: 70 });
    await vi.advanceTimersByTimeAsync(0);
    gate.release!(); // the stale flush commits now
    await vi.advanceTimersByTimeAsync(0);
    await run;

    expect(row.status).toBe("COMPLETED");
    expect(row.checks).toEqual(full);
  });
});
