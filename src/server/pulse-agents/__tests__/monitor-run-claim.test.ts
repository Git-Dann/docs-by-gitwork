// §435: a GitHub redelivery, a burst of pushes or the cron landing at once start ONE monitor scan.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, withWorkspaceGithub } = vi.hoisted(() => ({
  prisma: {
    pulseMonitor: { findUnique: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
    workspace: { findFirst: vi.fn(), findUniqueOrThrow: vi.fn() },
  },
  withWorkspaceGithub: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma }));
vi.mock("@/server/github-scope", () => ({ withWorkspaceGithub }));
// The module's other imports reach next-auth; none of them run in these paths.
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));
vi.mock("@/server/pulse", () => ({ createPulseScanRecord: vi.fn(), runAnalysis: vi.fn() }));
vi.mock("@/server/email", () => ({ sendWorkspaceEmail: vi.fn(), listAdminEmails: vi.fn(), escapeHtml: (s: string) => s }));
vi.mock("@/server/slack/client", () => ({ getSlackBotToken: vi.fn() }));
vi.mock("@/server/pulse-agents/monitor-digest", () => ({ MAX_DIGEST_RECIPIENTS: 10, maybeSendWeeklyDigest: vi.fn(), parseDigestEmails: vi.fn() }));

import { MONITOR_RUN_GAP_MS, triggerMonitorScan } from "@/server/pulse-agents/monitor";

describe("triggerMonitorScan claims the run", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prisma.pulseMonitor.findUnique.mockResolvedValue({ id: "m1", workspaceId: "w1", isActive: true });
    prisma.workspace.findFirst.mockResolvedValue({ id: "w1" });
  });

  it("scans when the claim wins, stamping only a monitor that hasn't run inside the gap", async () => {
    prisma.pulseMonitor.updateMany.mockResolvedValue({ count: 1 });
    const before = Date.now();
    await triggerMonitorScan("m1");
    expect(withWorkspaceGithub).toHaveBeenCalledTimes(1);
    const where = prisma.pulseMonitor.updateMany.mock.calls[0][0].where;
    expect(where.id).toBe("m1");
    const cutoff = where.OR[1].lastRunAt.lt as Date;
    expect(Math.abs(cutoff.getTime() - (before - MONITOR_RUN_GAP_MS))).toBeLessThan(1000);
    expect(where.OR[0]).toEqual({ lastRunAt: null });
  });

  it("does nothing when another run claimed it inside the gap", async () => {
    prisma.pulseMonitor.updateMany.mockResolvedValue({ count: 0 });
    await triggerMonitorScan("m1");
    expect(withWorkspaceGithub).not.toHaveBeenCalled();
  });

  it("never claims for a suspended business", async () => {
    prisma.workspace.findFirst.mockResolvedValue(null);
    await triggerMonitorScan("m1");
    expect(prisma.pulseMonitor.updateMany).not.toHaveBeenCalled();
    expect(withWorkspaceGithub).not.toHaveBeenCalled();
  });
});
