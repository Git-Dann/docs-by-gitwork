// The Pulse progress stream must stop polling the database once the browser goes away.
// Before the fix the ReadableStream had no cancel(): after a disconnect every enqueue threw
// into a catch that swallowed it, close() was never reached, and the 2s poll read the scan
// for as long as the process lived.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const findFirst = vi.fn();
vi.mock("@/lib/prisma", () => ({ prisma: { pulseScan: { findFirst: (...a: unknown[]) => findFirst(...a) } } }));
vi.mock("@/server/pulse", () => ({ requireScanAccess: vi.fn(async () => undefined) }));
vi.mock("@/server/workspaces/scope", () => ({ workspaceIdForRequest: vi.fn(async () => "ws1") }));

import { GET } from "../route";

const running = {
  status: "RUNNING",
  healthScore: null,
  previousHealthScore: null,
  checksCompletedAt: null,
  completedAt: null,
  errorCode: null,
  errorMessage: null,
  checks: [],
};

describe("pulse scan stream", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    findFirst.mockReset();
    findFirst.mockResolvedValue(running);
  });
  afterEach(() => vi.useRealTimers());

  it("stops polling the scan after the client cancels the stream", async () => {
    const res = await GET({} as never, { params: Promise.resolve({ scanId: "s1" }) });
    const reader = res.body!.getReader();
    await reader.read(); // first meta event
    await vi.advanceTimersByTimeAsync(4_100);
    const before = findFirst.mock.calls.length;
    expect(before).toBeGreaterThan(2);

    await reader.cancel();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(findFirst.mock.calls.length).toBe(before);
  });
});
