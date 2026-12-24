// A night a monitor can't open the site says nothing about the product: one message for the whole
// spell, and the last score and problems still stand for the first night it can.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({ monitor: {} as Record<string, unknown>, scan: {} as Record<string, unknown>, facts: [] as Record<string, unknown>[], n: 0 }));
const notify = vi.hoisted(() => vi.fn());

vi.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: async () => state.facts,
    pulseMonitor: {
      findUnique: async () => ({ ...state.monitor }),
      update: async ({ data }: { data: Row }) => Object.assign(state.monitor, data),
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        if ("blockedSince" in where && state.monitor.blockedSince !== null) return { count: 0 };
        Object.assign(state.monitor, data);
        return { count: 1 };
      },
    },
    pulseScan: { findMany: async () => [], findUnique: async () => state.scan },
    workspace: { findFirst: async () => ({ id: "w1" }), findUniqueOrThrow: async () => ({ id: "w1" }), findUnique: async () => null },
  },
}));
vi.mock("@/server/github-scope", () => ({ withWorkspaceGithub: (_w: string, fn: () => unknown) => fn() }));
vi.mock("@/server/outbound-url", () => ({ assertSafeAiBaseUrl: vi.fn() }));
vi.mock("@/server/notifications", () => ({ dispatchNotification: notify }));
vi.mock("@/server/pulse", () => ({ createPulseScanRecord: async () => ({ scan: { id: `scan${++state.n}` } }), runAnalysis: vi.fn() }));
vi.mock("@/server/email", () => ({ sendWorkspaceEmail: vi.fn(), listAdminEmails: async () => [], escapeHtml: (s: string) => s }));
vi.mock("@/server/slack/client", () => ({ getSlackBotToken: () => null }));
vi.mock("@/server/pulse-agents/monitor-digest", () => ({ MAX_DIGEST_RECIPIENTS: 10, maybeSendWeeklyDigest: vi.fn(async () => undefined), parseDigestEmails: vi.fn() }));

import { triggerMonitorScan } from "@/server/pulse-agents/monitor";

const V = "pulse-score-v4";
const blocked = { status: "COMPLETED", healthScore: null, errorCode: null, checks: [{ checkKey: "target_content_accessible", label: "Readable", status: "INCONCLUSIVE", trustBucket: null }] };
const read = (healthScore: number, keys: string[]) => ({ status: "COMPLETED", healthScore, errorCode: null, checks: keys.map((k) => ({ checkKey: k, label: k, status: "FAIL", trustBucket: "CONFIRMED" })) });
const night = async (scan: Row, scoreVersion = V) => {
  notify.mockClear();
  state.scan = scan;
  state.facts = [{ id: `scan${state.n + 1}`, healthScore: scan.healthScore, inputType: "URL", scoreVersion, capsApplied: [] }];
  await triggerMonitorScan("m1");
  return notify.mock.calls.map((c) => c[0].title as string);
};

beforeEach(() => {
  Object.assign(state, { n: 0, facts: [], monitor: {
    id: "m1", workspaceId: "w1", isActive: true, projectName: "Harbour", inputType: "URL", inputUrl: "https://harbour.test", inputGithubRepo: null, clientId: null,
    alertThreshold: 10, lastHealthScore: 82, lastCriticalKeys: ["csp_header"], lastScanId: "before", lastScoreVersion: V, blockedSince: null,
  } });
});

describe("a monitor that can't open the site", () => {
  it("says so once, keeps the last score, and picks up where it left off", async () => {
    expect(await night(blocked)).toEqual([expect.stringMatching(/couldn't open the site/)]);
    expect(await night(blocked)).toEqual([]);
    expect(await night(blocked)).toEqual([]);
    expect(state.monitor).toMatchObject({ lastHealthScore: 82, lastCriticalKeys: ["csp_header"], blockedSince: expect.any(Date), lastScanId: "scan3" });
    // Back, exactly as it was: no "dropped", no "new problem".
    expect(await night(read(82, ["csp_header"]))).toEqual([]);
    expect(state.monitor.blockedSince).toBeNull();
    // The next spell is a new one.
    expect(await night(blocked)).toHaveLength(1);
  });

  it("still alerts when it comes back worse than before it was blocked", async () => {
    await night(blocked);
    expect(await night(read(60, ["csp_header", "rls_off"]))).toEqual([expect.stringMatching(/dropped 22 points \(82 → 60\).*1 new confirmed problem: rls_off/)]);
  });

  it("does the same for a repository it has lost access to", async () => {
    const lost = { status: "FAILED", healthScore: null, errorCode: "REPO_UNREADABLE", checks: [] };
    expect(await night(lost)).toEqual([expect.stringMatching(/couldn't read the repository/)]);
    expect(await night(lost)).toEqual([]);
    expect(state.monitor.lastHealthScore).toBe(82);
  });
});

describe("a monitor whose last score was made by older rules", () => {
  it("takes the new score as its baseline without calling it a fall, and still reports a new problem", async () => {
    Object.assign(state.monitor, { lastScoreVersion: null, lastHealthScore: 95 });
    expect(await night(read(70, ["csp_header"]))).toEqual([]);
    expect(state.monitor).toMatchObject({ lastHealthScore: 70, lastScoreVersion: V });
    expect(await night(read(55, ["csp_header"]))).toEqual([expect.stringMatching(/dropped 15 points/)]);

    Object.assign(state.monitor, { lastScoreVersion: null, lastHealthScore: 95 });
    const [title] = await night(read(70, ["csp_header", "rls_off"]));
    expect(title).toMatch(/new confirmed problem/);
    expect(title).not.toMatch(/dropped/);
  });
});
