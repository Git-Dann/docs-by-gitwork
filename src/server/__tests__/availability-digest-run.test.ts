/**
 * The availability digest's cron run (§430): no post on a bank holiday, the weekly roll-up moves to
 * Tuesday after a bank-holiday Monday, and one workspace's failure doesn't stop the rest.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  workspace: { findMany: vi.fn() },
  user: { findUnique: vi.fn(async () => null) },
  leaveRequest: { findMany: vi.fn(async () => []) },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const slack = vi.hoisted(() => ({ getSlackBotToken: vi.fn(), postMessage: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/server/slack/client", () => slack);
const format = vi.hoisted(() => ({ formatAvailabilityDigest: vi.fn((..._args: unknown[]) => "Off today: Sam"), mondayOf: (d: Date) => d }));
vi.mock("@/lib/availability-digest-format", () => format);

const { runAvailabilityDigest } = await import("@/server/availability-digest");

beforeEach(() => {
  vi.clearAllMocks();
  db.workspace.findMany.mockResolvedValue([
    { id: "a", availabilityDigestChannelId: "C1" },
    { id: "b", availabilityDigestChannelId: "C2" },
  ]);
  slack.getSlackBotToken.mockImplementation((ws: { id: string }) => {
    if (ws.id === "a") throw new Error("can't decrypt");
    return "xoxb";
  });
});

describe("runAvailabilityDigest", () => {
  it("posts nothing on Christmas Day or Boxing Day (observed Mon 28 Dec 2026)", async () => {
    expect(await runAvailabilityDigest(new Date("2026-12-25T08:00:00Z"))).toEqual({ posted: 0 });
    expect(await runAvailabilityDigest(new Date("2026-12-28T08:00:00Z"))).toEqual({ posted: 0 });
    expect(db.workspace.findMany).not.toHaveBeenCalled();
  });

  it("a workspace that throws doesn't stop the next one", async () => {
    const r = await runAvailabilityDigest(new Date("2026-12-23T08:00:00Z")); // Wednesday
    expect(r).toEqual({ posted: 1 });
    expect(slack.postMessage).toHaveBeenCalledWith("xoxb", { channel: "C2", text: "Off today: Sam" });
  });

  it("sends the weekly roll-up on Tuesday after a bank-holiday Monday", async () => {
    await runAvailabilityDigest(new Date("2026-12-29T08:00:00Z"));
    expect(format.formatAvailabilityDigest.mock.calls[0][1]).toBe("weekly");
    vi.clearAllMocks();
    await runAvailabilityDigest(new Date("2026-12-30T08:00:00Z"));
    expect(format.formatAvailabilityDigest.mock.calls[0][1]).toBe("daily");
  });
});
