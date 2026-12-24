// The tidy-up job: it must not fail a scan that is only slow, and it clears old pictures for
// businesses that have stopped scanning.
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ scans: [] as { id: string; startedAt: Date; checksCompletedAt: Date | null; status: string }[], images: [] as { createdAt: Date }[] }));
vi.mock("@/server/auth/cron", () => ({ assertCron: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    pulseScan: {
      findMany: async ({ where }: { where: { startedAt: { lt: Date } } }) => db.scans.filter((s) => s.status === "RUNNING" && s.startedAt < where.startedAt.lt),
      updateMany: async ({ where, data }: { where: { id: string }; data: { status: string } }) => { db.scans.find((s) => s.id === where.id)!.status = data.status; return { count: 1 }; },
    },
    pulseLiteScan: { deleteMany: async () => ({ count: 0 }) },
    pulseScanImage: {
      deleteMany: async ({ where }: { where: { createdAt: { lt: Date } } }) => {
        const before = db.images.length;
        db.images = db.images.filter((i) => i.createdAt >= where.createdAt.lt);
        return { count: before - db.images.length };
      },
    },
  },
}));

import { GET } from "@/app/api/cron/pulse-reconcile/route";

const ago = (ms: number) => new Date(Date.now() - ms);
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const run = async () => (await GET(new Request("https://x.test/api/cron/pulse-reconcile") as never)).json();

beforeEach(() => { db.scans = []; db.images = []; });

describe("pulse-reconcile", () => {
  it("leaves a scan that has been going ten minutes, and closes ones past fifteen", async () => {
    db.scans = [
      { id: "slow", startedAt: ago(10 * MIN), checksCompletedAt: null, status: "RUNNING" },
      { id: "lost", startedAt: ago(16 * MIN), checksCompletedAt: null, status: "RUNNING" },
      { id: "noAi", startedAt: ago(16 * MIN), checksCompletedAt: ago(12 * MIN), status: "RUNNING" },
    ];
    expect(await run()).toMatchObject({ salvaged: 1, failed: 1 });
    expect(Object.fromEntries(db.scans.map((s) => [s.id, s.status]))).toEqual({ slow: "RUNNING", lost: "FAILED", noAi: "COMPLETED" });
  });

  it("deletes pictures past 180 days, whoever they belong to, and only those", async () => {
    db.images = [{ createdAt: ago(181 * DAY) }, { createdAt: ago(400 * DAY) }, { createdAt: ago(179 * DAY) }];
    expect(await run()).toMatchObject({ prunedImages: 2 });
    expect(db.images).toHaveLength(1);
  });
});
