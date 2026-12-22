import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The every-minute monitor cron and its two companions (the watchdog and the expiry checks):
 *   - a suspended business (§368) gets no "checks have stopped" or expiry alerts;
 *   - two overlapping runs can't both check one monitor (the claim on lastCheckedAt).
 */

const db = vi.hoisted(() => ({
  wikiMonitor: { findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn(), findUnique: vi.fn() },
  wikiMonitorCheck: { findMany: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
  wikiMonitorIncident: { findFirst: vi.fn() },
  $transaction: vi.fn(async () => []),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const runProbe = vi.hoisted(() => vi.fn());
vi.mock("@/server/wiki-monitors/index", () => ({ runProbe }));
vi.mock("@/server/wiki-monitors/remote", () => ({ remoteProbe: vi.fn(async () => null) }));
vi.mock("@/server/wiki-monitors/http", () => ({ monitorHeaders: vi.fn() }));
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));
vi.mock("@/server/workspaces/home", () => ({ allMonitorsPath: vi.fn(async () => "/app/monitors") }));
vi.mock("@/server/stored-secret", () => ({ storeSecret: vi.fn() }));
vi.mock("@/server/pulse-checks/tls-certificate", () => ({ readCertificate: vi.fn() }));

import { checkMonitorsWatchdog, runDueMonitors } from "@/server/wiki-monitors";
import { checkMonitorExpiries } from "@/server/wiki-monitor-expiry";

const ACTIVE = { wiki: { client: { workspace: { suspendedAt: null } } } };

function monitor(id: string) {
  return {
    id,
    wikiId: "w1",
    name: id,
    environment: "production",
    type: "HTTP",
    target: "https://example.com",
    enabled: true,
    intervalMinutes: 5,
    lastStatus: "UP",
    lastCheckedAt: null as Date | null,
    failStreak: 0,
    downSince: null,
    alertedDownAt: null,
    alertKind: null,
    alertClearedAt: null,
    streakSince: null,
    maintenanceUntil: null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  db.wikiMonitor.findMany.mockResolvedValue([]);
  db.wikiMonitorCheck.findMany.mockResolvedValue([]);
  runProbe.mockResolvedValue({ status: "UP", latencyMs: 10, statusCode: 200, error: null });
});

describe("a suspended business's monitors are left alone", () => {
  it("the watchdog only looks at active businesses", async () => {
    await checkMonitorsWatchdog(new Date());
    expect(db.wikiMonitor.findMany.mock.calls[0][0].where).toMatchObject(ACTIVE);
  });

  it("certificate and domain expiry only look at active businesses", async () => {
    await checkMonitorExpiries(new Date());
    expect(db.wikiMonitor.findMany).toHaveBeenCalledTimes(2);
    for (const [args] of db.wikiMonitor.findMany.mock.calls) expect(args.where).toMatchObject(ACTIVE);
  });
});

describe("runDueMonitors claims a monitor before checking it", () => {
  it("skips a monitor another run has already claimed", async () => {
    db.wikiMonitor.findMany.mockResolvedValue([monitor("a"), monitor("b")]);
    // "a" is ours; "b" was claimed by an overlapping run a moment ago.
    db.wikiMonitor.updateMany.mockImplementation(async ({ where }: { where: { id: string } }) => ({ count: where.id === "a" ? 1 : 0 }));

    const result = await runDueMonitors({ prune: false });

    expect(result.checked).toBe(1);
    expect(runProbe).toHaveBeenCalledTimes(1);
    expect(runProbe.mock.calls[0][0].id).toBe("a");
    // The claim is conditional on the lastCheckedAt this run read.
    expect(db.wikiMonitor.updateMany.mock.calls[0][0].where).toEqual({ id: "a", lastCheckedAt: null });
  });

  it("puts lastCheckedAt back when the check throws, so the watchdog can still see it", async () => {
    db.wikiMonitor.findMany.mockResolvedValue([monitor("a")]);
    db.wikiMonitor.updateMany.mockResolvedValue({ count: 1 });
    runProbe.mockRejectedValue(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    await runDueMonitors({ prune: false });

    expect(db.wikiMonitor.updateMany).toHaveBeenCalledTimes(2);
    const release = db.wikiMonitor.updateMany.mock.calls[1][0];
    expect(release.data).toEqual({ lastCheckedAt: null });
    expect(release.where.id).toBe("a");
    expect(release.where.lastCheckedAt).toBeInstanceOf(Date);
  });
});

describe("pruning old checks (§430)", () => {
  it("prunes at most once an hour, not on every minute's run", async () => {
    const { resetPruneClockForTest, pruneDue } = await import("@/server/wiki-monitors");
    resetPruneClockForTest();
    db.wikiMonitor.findMany.mockResolvedValue([]);
    db.wikiMonitorCheck.deleteMany.mockResolvedValue({ count: 3 });
    expect((await runDueMonitors()).pruned).toBe(3);
    expect((await runDueMonitors()).pruned).toBe(0);
    expect(db.wikiMonitorCheck.deleteMany).toHaveBeenCalledTimes(1);
    expect(pruneDue(Date.now() + 61 * 60 * 1000)).toBe(true);
  });
});
