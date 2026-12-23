import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { curatorDueByTime } from "@/server/curator/queries";

describe("curatorDueByTime", () => {
  it("a weekly run that finished a few minutes after Monday 01:00 is due at next Monday's 01:00 cron", () => {
    // It used to say "not due" here, so the weekly Curator ran every other week.
    const finished = new Date("2026-12-14T01:04:00Z");
    expect(curatorDueByTime(finished, 7, Date.parse("2026-12-21T01:00:00Z"))).toBe(true);
  });

  it("is not due a day early", () => {
    const finished = new Date("2026-12-14T01:04:00Z");
    expect(curatorDueByTime(finished, 7, Date.parse("2026-12-20T01:00:00Z"))).toBe(false);
  });

  it("is due once the full interval has passed", () => {
    const finished = new Date("2026-12-14T01:04:00Z");
    expect(curatorDueByTime(finished, 7, Date.parse("2026-12-22T01:00:00Z"))).toBe(true);
  });
});
