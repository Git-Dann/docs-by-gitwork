import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * §430: a wiki's monitors read their uptime windows and average latency in one groupBy per
 * window for every monitor, where each monitor used to run six counts and an aggregate.
 * The figures must be exactly what the per-monitor queries gave. `reference` below is the
 * old per-monitor arithmetic, run against the same fixture checks.
 */

type Check = { monitorId: string; status: string; latencyMs: number | null; checkedAt: Date };

const state = vi.hoisted(() => ({ checks: [] as Check[] }));

type Where = {
  monitorId?: string | { in: string[] };
  checkedAt?: { gte: Date };
  status?: string | { not: string };
  latencyMs?: { not: null };
};

function matches(c: Check, w: Where): boolean {
  if (typeof w.monitorId === "string" && c.monitorId !== w.monitorId) return false;
  if (w.monitorId && typeof w.monitorId === "object" && !w.monitorId.in.includes(c.monitorId)) return false;
  if (w.checkedAt && c.checkedAt < w.checkedAt.gte) return false;
  if (typeof w.status === "string" && c.status !== w.status) return false;
  if (w.status && typeof w.status === "object" && c.status === w.status.not) return false;
  if (w.latencyMs && c.latencyMs === null) return false;
  return true;
}

const db = vi.hoisted(() => ({
  clientWiki: { findUnique: vi.fn() },
  wikiMonitorIncident: { findMany: vi.fn(async () => []) },
  wikiMonitorCheck: {
    count: vi.fn(),
    aggregate: vi.fn(),
    groupBy: vi.fn(),
    findMany: vi.fn(),
  },
}));

db.wikiMonitorCheck.count.mockImplementation(async ({ where }: { where: Where }) =>
  state.checks.filter((c) => matches(c, where)).length,
);
db.wikiMonitorCheck.aggregate.mockImplementation(async ({ where }: { where: Where }) => {
  const rows = state.checks.filter((c) => matches(c, where));
  return { _avg: { latencyMs: rows.length ? rows.reduce((n, c) => n + (c.latencyMs ?? 0), 0) / rows.length : null } };
});
db.wikiMonitorCheck.groupBy.mockImplementation(
  async ({ by, where, _avg }: { by: Array<"monitorId" | "status">; where: Where; _avg?: unknown }) => {
    const groups = new Map<string, Check[]>();
    for (const c of state.checks.filter((c) => matches(c, where))) {
      const key = by.map((k) => c[k]).join("|");
      groups.set(key, [...(groups.get(key) ?? []), c]);
    }
    return [...groups.values()].map((rows) => {
      const out: Record<string, unknown> = {};
      for (const k of by) out[k] = rows[0][k];
      if (_avg) out._avg = { latencyMs: rows.reduce((n, c) => n + (c.latencyMs ?? 0), 0) / rows.length };
      else out._count = { _all: rows.length };
      return out;
    });
  },
);
db.wikiMonitorCheck.findMany.mockImplementation(
  async ({ where, take }: { where: Where; take: number }) =>
    state.checks
      .filter((c) => matches(c, where))
      .sort((a, b) => b.checkedAt.getTime() - a.checkedAt.getTime())
      .slice(0, take)
      .map(({ status, latencyMs, checkedAt }) => ({ status, latencyMs, checkedAt })),
);

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/server/wiki-monitors/index", () => ({ runProbe: vi.fn() }));
vi.mock("@/server/wiki-monitors/remote", () => ({ remoteProbe: vi.fn(async () => null) }));
vi.mock("@/server/wiki-monitors/http", () => ({ monitorHeaders: vi.fn(() => ({})) }));
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));
vi.mock("@/server/workspaces/home", () => ({ allMonitorsPath: vi.fn(async () => "/app/monitors") }));
vi.mock("@/server/stored-secret", () => ({ storeSecret: vi.fn() }));
vi.mock("@/server/pulse-checks/tls-certificate", () => ({ readCertificate: vi.fn() }));

import { loadWikiMonitors } from "@/server/wiki-monitors";

const HOUR = 60 * 60 * 1000;
const hoursAgo = (h: number) => new Date(Date.now() - h * HOUR);

function monitor(id: string) {
  return {
    id,
    wikiId: "w1",
    name: id,
    type: "HTTP",
    target: "https://example.com",
    method: "GET",
    expectedStatus: 200,
    keyword: null,
    degradedMs: 2000,
    enabled: true,
    intervalMinutes: 5,
    environment: "production",
    lastStatus: "UP",
    lastCheckedAt: null,
    lastLatencyMs: null,
    lastStatusCode: null,
    lastError: null,
    heartbeatToken: null,
    lastPingAt: null,
    lastPingOk: null,
    graceMinutes: 0,
    maintenanceUntil: null,
    maintenanceNote: null,
    sslCheckedAt: null,
    domain: null,
    domainCheckedAt: null,
    requestHeaders: null,
    requestBody: null,
    lastRemoteNote: null,
    createdAt: hoursAgo(24 * 40),
  };
}

/** The per-monitor queries the DTO used to run, against the same fixture. */
async function reference(id: string) {
  const window = async (days: number) => {
    const since = new Date(Date.now() - days * 24 * HOUR);
    const total = await db.wikiMonitorCheck.count({ where: { monitorId: id, checkedAt: { gte: since }, status: { not: "UNKNOWN" } } });
    const down = await db.wikiMonitorCheck.count({ where: { monitorId: id, checkedAt: { gte: since }, status: "DOWN" } });
    return total === 0 ? null : Math.round(((total - down) / total) * 1000) / 10;
  };
  const agg = await db.wikiMonitorCheck.aggregate({
    where: { monitorId: id, checkedAt: { gte: new Date(Date.now() - 24 * HOUR) }, latencyMs: { not: null } },
  });
  return {
    uptime: { d1: await window(1), d7: await window(7), d30: await window(30) },
    avgLatencyMs: agg._avg.latencyMs != null ? Math.round(agg._avg.latencyMs) : null,
  };
}

beforeEach(() => {
  const statuses = ["UP", "UP", "DOWN", "DEGRADED", "UNKNOWN", "UP", "DOWN"];
  state.checks = [];
  // m1: checks across a month, some with no latency; m2: only old checks; m3: none at all.
  for (let h = 1; h < 24 * 31; h += 7) {
    state.checks.push({
      monitorId: "m1",
      status: statuses[h % statuses.length],
      latencyMs: h % 5 === 0 ? null : 100 + (h % 37),
      checkedAt: hoursAgo(h),
    });
  }
  for (let h = 24 * 8; h < 24 * 20; h += 13) {
    state.checks.push({ monitorId: "m2", status: h % 2 ? "DOWN" : "UP", latencyMs: 50, checkedAt: hoursAgo(h) });
  }
  db.clientWiki.findUnique.mockResolvedValue({
    id: "w1",
    monitorsEnabled: true,
    monitors: [monitor("m1"), monitor("m2"), monitor("m3")],
  });
});

describe("a wiki's monitors are read in one go (§430)", () => {
  it("gives every monitor the uptime and latency the per-monitor queries gave", async () => {
    const section = await loadWikiMonitors("c1");
    expect(section.monitors.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
    for (const m of section.monitors) {
      const want = await reference(m.id);
      expect({ uptime: m.uptime, avgLatencyMs: m.avgLatencyMs }, m.id).toEqual(want);
    }
    // The fixture exercises each case: a full month, only old checks, and none at all.
    expect(section.monitors[0].uptime.d1).not.toBeNull();
    expect(section.monitors[1].uptime).toEqual({ d1: null, d7: null, d30: expect.any(Number) });
    expect(section.monitors[2]).toMatchObject({ uptime: { d1: null, d7: null, d30: null }, avgLatencyMs: null, history: [] });
  });

  it("keeps each monitor's last checks, oldest first", async () => {
    const section = await loadWikiMonitors("c1");
    const history = section.monitors[0].history;
    expect(history).toHaveLength(45);
    expect(history.map((h) => h.checkedAt)).toEqual([...history.map((h) => h.checkedAt)].sort());
  });

  it("asks once per window for all the monitors, not once per monitor", async () => {
    db.wikiMonitorCheck.groupBy.mockClear();
    db.wikiMonitorCheck.count.mockClear();
    await loadWikiMonitors("c1");
    expect(db.wikiMonitorCheck.groupBy).toHaveBeenCalledTimes(4);
    expect(db.wikiMonitorCheck.count).not.toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ monitorId: "m1" }) }));
  });
});
