/**
 * Pulse monitor re-scans used to borrow the Gitwork workspace's settings whoever owned the
 * monitor. They must use the workspace that owns it.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  workspaces: {
    a: { id: "a", aiProvider: "ANTHROPIC", anthropicApiKey: "key-a", platformAiKeysAllowed: false },
    b: { id: "b", aiProvider: "ANTHROPIC", anthropicApiKey: "key-b", platformAiKeysAllowed: false },
  } as Record<string, Record<string, unknown>>,
  lastScanWhere: null as unknown,
  scanRows: [] as Array<Record<string, unknown>>,
  monitorUpdates: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: {
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => db.workspaces[where.id]),
      // The suspension check (§368): a suspended business is not found.
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) => {
        const ws = db.workspaces[where.id];
        return ws && !ws.suspendedAt ? { id: ws.id } : null;
      }),
    },
    pulseMonitor: {
      // The run claim (§435): this monitor hasn't run inside the gap, so the claim wins.
      updateMany: vi.fn(async () => ({ count: 1 })),
      findUnique: vi.fn(async () => ({
        id: "mon-b",
        workspaceId: "b",
        isActive: true,
        projectName: "B site",
        inputType: "URL",
        inputUrl: "https://b.test",
        inputGithubRepo: null,
        clientId: null,
      })),
      update: vi.fn(async (args: { data: Record<string, unknown> }) => {
        db.monitorUpdates.push(args.data);
      }),
    },
    pulseScan: {
      findMany: vi.fn(async (args: { where: unknown }) => {
        db.lastScanWhere = args.where;
        return db.scanRows;
      }),
      findUnique: vi.fn(async () => ({ status: "FAILED", healthScore: null, checks: [] })),
    },
  },
}));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
// GitHub reads run as the monitor's own business (§353, §428).
const githubScopes: unknown[] = [];
vi.mock("@/server/github-scope", () => ({
  withWorkspaceGithub: vi.fn(async (workspaceId: unknown, fn: () => Promise<unknown>) => {
    githubScopes.push(workspaceId);
    return fn();
  }),
}));

const createPulseScanRecord = vi.fn(async () => ({ scan: { id: "scan-1" } }));
const runAnalysis = vi.fn(async () => undefined);
vi.mock("@/server/pulse", () => ({ createPulseScanRecord, runAnalysis }));
vi.mock("@/server/bootstrap", () => ({
  ensureBaseRecords: vi.fn(async () => {
    throw new Error("a scheduled monitor must not fall back to the Gitwork workspace");
  }),
}));
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));
vi.mock("@/server/email", () => ({ sendWorkspaceEmail: vi.fn(), listAdminEmails: vi.fn(), escapeHtml: (s: string) => s }));
vi.mock("@/server/pulse-agents/monitor-digest", () => ({ MAX_DIGEST_RECIPIENTS: 10, maybeSendWeeklyDigest: vi.fn(), parseDigestEmails: () => [] }));

// The module's first import is slow (it pulls in the AI, email and Slack layers). Done once
// here with room to spare, so a loaded machine doesn't time the first test out.
beforeAll(async () => {
  await import("@/server/pulse-agents/monitor");
}, 60_000);

beforeEach(() => {
  createPulseScanRecord.mockClear();
  runAnalysis.mockClear();
  githubScopes.length = 0;
  delete db.workspaces.b.suspendedAt;
  db.scanRows = [];
  db.monitorUpdates = [];
});

describe("triggerMonitorScan", () => {
  it("scans on the monitor's own workspace's AI key and saves the scan there", async () => {
    const { triggerMonitorScan } = await import("@/server/pulse-agents/monitor");
    await triggerMonitorScan("mon-b");

    expect(createPulseScanRecord).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: "b" }));
    const aiConfig = (runAnalysis.mock.calls[0] as unknown[])[2] as { apiKey: string };
    expect(aiConfig.apiKey).toBe("key-b");
    // The platform it last ran as is looked up within the same workspace only.
    expect(db.lastScanWhere).toMatchObject({ workspaceId: "b" });
  });

  it("runs GitHub as the monitor's business, not on Gitwork's token", async () => {
    const { triggerMonitorScan } = await import("@/server/pulse-agents/monitor");
    await triggerMonitorScan("mon-b");
    expect(githubScopes).toEqual(["b"]);
  });

  it("does nothing for a suspended business, whoever pushed", async () => {
    db.workspaces.b.suspendedAt = new Date();
    const { triggerMonitorScan } = await import("@/server/pulse-agents/monitor");
    await triggerMonitorScan("mon-b");
    expect(createPulseScanRecord).not.toHaveBeenCalled();
    expect(runAnalysis).not.toHaveBeenCalled();
  });
});

describe("a monitor run", () => {
  it("stamps lastRunAt before anything can throw, so a broken monitor does not hog the cron", async () => {
    runAnalysis.mockImplementationOnce(async () => {
      throw new Error("scan crashed");
    });
    const { triggerMonitorScan } = await import("@/server/pulse-agents/monitor");
    await expect(triggerMonitorScan("mon-b")).rejects.toThrow("scan crashed");
    expect(db.monitorUpdates[0]).toMatchObject({ lastRunAt: expect.any(Date) });
  });

  it("finds the last platform by target, not by the exact URL string", async () => {
    db.scanRows = [
      { platform: "WEB_APP", inputUrl: "https://other.test", inputGithubRepo: null, projectName: "x" },
      { platform: "IOS_APP", inputUrl: "https://WWW.B.test/", inputGithubRepo: null, projectName: "y" },
    ];
    const { triggerMonitorScan } = await import("@/server/pulse-agents/monitor");
    await triggerMonitorScan("mon-b");
    expect(createPulseScanRecord).toHaveBeenCalledWith(expect.objectContaining({ platform: "IOS_APP" }));
  });
});
