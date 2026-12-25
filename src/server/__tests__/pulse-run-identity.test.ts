// Three Pulse server fixes, each driven through the real function with a faked database:
//  1. Cancel → Retry: the cancelled run, still working in the background, wrote its checks
//     into the retried scan and marked it COMPLETED. Each run is now identified by the scan's
//     `startedAt` when it began, and its writes only land while that is still current.
//  2. The Pulse overview keyed monitors by the raw lower-cased URL but scans by `targetKey`,
//     so every entry's monitor was null.
//  3. The previous score matched the raw URL exactly, so `Example.com/` had no previous score
//     after a scan of `example.com`.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  scan: {} as Record<string, unknown>,
  checks: [] as unknown[],
  scans: [] as Array<Record<string, unknown>>,
  monitors: [] as Array<Record<string, unknown>>,
  created: null as null | Record<string, unknown>,
}));
const lite = vi.hoisted(() => ({ during: null as null | (() => void) }));

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (v === undefined) return true;
    if (v instanceof Date) return row[k] instanceof Date && (row[k] as Date).getTime() === v.getTime();
    return row[k] === v;
  });
}

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    // The stored score breakdowns (pulse-score-facts.ts): all scored by the current rules.
    $queryRaw: vi.fn(async () => db.scans.map((s) => ({ id: s.id, healthScore: s.healthScore, inputType: "URL", scoreVersion: computeScoreBreakdown([]).scoreVersion, capsApplied: [] }))),
    pulseScan: {
      findUnique: vi.fn(async () => db.scan),
      findFirst: vi.fn(async ({ where }: { where: Row }) => (matches(db.scan, where) ? db.scan : null)),
      count: vi.fn(async ({ where }: { where: Row }) => (matches(db.scan, where) ? 1 : 0)),
      update: vi.fn(async ({ data }: { data: Row }) => Object.assign(db.scan, data)),
      updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
        if (!matches(db.scan, where)) return { count: 0 };
        Object.assign(db.scan, data);
        return { count: 1 };
      }),
      findMany: vi.fn(async () => db.scans),
      create: vi.fn(async ({ data }: { data: Row }) => {
        db.created = data;
        // Only the written row matters here; stop before serialising it.
        throw new Error("stop-after-create");
      }),
    },
    pulseScanCheck: { createMany: vi.fn(async ({ data }: { data: unknown[] }) => { db.checks.push(...data); }) },
    pulseMonitor: { findMany: vi.fn(async () => db.monitors) },
    workspace: {
      findFirst: vi.fn(async () => ({ id: "ws1", aiProvider: "ANTHROPIC" })),
      findUniqueOrThrow: vi.fn(async () => ({ id: "ws1", aiProvider: "ANTHROPIC" })),
      // isGitworkWorkspace (§430: only Gitwork's scans use the env Vercel token).
      findUnique: vi.fn(async () => null),
    },
  },
}));
vi.mock("@/server/github-scope", () => ({ withWorkspaceGithub: (_w: unknown, fn: () => unknown) => fn() }));
vi.mock("@/server/check-config", () => ({ loadCheckPolicy: vi.fn(async () => undefined) }));
vi.mock("@/server/pulse-findings", () => ({ countOpenFindingsForScans: vi.fn(async () => new Map()) }));
vi.mock("@/server/outbound-url", () => ({ assertSafeAiBaseUrl: vi.fn(async () => undefined) }));
vi.mock("@/server/pulse-lite/run-lite-scan", () => ({
  runLiteScan: vi.fn(async (opts: { onChecks: (b: unknown[]) => Promise<void> }) => {
    lite.during?.();
    await opts.onChecks([{ checkKey: "stale_check", category: "Security", label: "x", status: "FAIL" }]);
    return { checks: [], techStack: [], codeInsights: null, codeHealth: null, deployInsights: null, browserInsights: null, collectorExecutions: [] };
  }),
}));

import { createPulseScanRecord, getPulsePortfolio, runAnalysis } from "@/server/pulse";
import { computeScoreBreakdown } from "@/server/pulse-checks/score-breakdown";

beforeEach(() => {
  db.checks = [];
  db.scans = [];
  db.monitors = [];
  db.created = null;
  lite.during = null;
});

describe("a cancelled run cannot write into the retried scan", () => {
  it("drops the old run's checks and leaves the retried scan RUNNING", async () => {
    const firstStart = new Date();
    db.scan = { id: "s1", workspaceId: "ws1", status: "RUNNING", startedAt: firstStart, targetMarkets: null, projectName: "P" };
    // Mid-scan: the user cancels, then retries. Retry stamps a fresh startedAt.
    lite.during = () => {
      db.scan.status = "RUNNING";
      db.scan.startedAt = new Date(firstStart.getTime() + 60_000);
    };
    await runAnalysis("s1", { inputType: "URL", inputUrl: "https://example.com", projectName: "P" }, {
      provider: "ANTHROPIC", apiKey: null, model: "m", baseUrl: null,
    });
    expect(db.checks).toEqual([]);
    expect(db.scan.status).toBe("RUNNING");
    expect(db.scan.checksCompletedAt).toBeUndefined();
  });
});

describe("Pulse overview", () => {
  it("finds the monitor watching an entry's target", async () => {
    db.scans = [{
      id: "s1", clientId: null, client: null, projectName: "Site", status: "COMPLETED", healthScore: 80,
      inputUrl: "https://www.Example.com/", inputGithubRepo: null, createdAt: new Date(),
    }];
    db.monitors = [{ inputUrl: "https://example.com", inputGithubRepo: null, isActive: true, lastHealthScore: 40, alertThreshold: 10 }];
    const [entry] = await getPulsePortfolio("ws1");
    expect(entry.monitor).toEqual({ active: true, alerting: true });
  });
});

describe("an address with tracking tags", () => {
  const tagged = "https://example.com/p?id=12&utm_source=ad&srsltid=x";
  it("is stored and scanned without them, whoever starts the scan", async () => {
    await expect(createPulseScanRecord({ projectName: "E", inputType: "URL", inputUrl: tagged, workspaceId: "ws1" })).rejects.toThrow("stop-after-create");
    expect(db.created?.inputUrl).toBe("https://example.com/p?id=12");

    const { runLiteScan } = await import("@/server/pulse-lite/run-lite-scan");
    vi.mocked(runLiteScan).mockClear();
    db.scan = { id: "s1", workspaceId: "ws1", status: "RUNNING", startedAt: new Date(), targetMarkets: null, projectName: "P" };
    await runAnalysis("s1", { inputType: "URL", inputUrl: tagged, projectName: "P" }, { provider: "ANTHROPIC", apiKey: null, model: "m", baseUrl: null });
    expect(vi.mocked(runLiteScan).mock.calls[0][0]).toMatchObject({ url: "https://example.com/p?id=12" });
  });
});

describe("previous score", () => {
  it("is found for the same target written differently", async () => {
    db.scans = [
      { healthScore: 12, inputUrl: "https://other.com", inputGithubRepo: null, projectName: "o" },
      { healthScore: 64, inputUrl: "https://WWW.example.com/", inputGithubRepo: null, projectName: "e" },
    ];
    await expect(
      createPulseScanRecord({ projectName: "E", inputType: "URL", inputUrl: "https://example.com", workspaceId: "ws1" } as never),
    ).rejects.toThrow("stop-after-create");
    expect(db.created?.previousHealthScore).toBe(64);
  });
});
