import { describe, expect, it } from "vitest";
import type { WithoutCompany } from "@/types/pulse-speed-without";
import { changesWithout, companiesToTry, sayChanges, sayOutage, settleWithout, type QuickLoad } from "../without";

const load = (lcpMs: number | null, more: Partial<QuickLoad> = {}): QuickLoad => ({ fcpMs: 1000, lcpMs, lcpElement: "h1", busyMs: 100, endMs: 8000, ...more });
const row = (r: Partial<WithoutCompany>): WithoutCompany => ({ name: "Intercom", purpose: "Chat", changes: [], outage: null, outageWatchedMs: null, ...r });

describe("comparing a page with itself, less one company", () => {
  it("reports a difference that is large and bigger than the noise", () => {
    const changes = changesWithout([load(4900), load(4800), load(5000)], [load(3100), load(3000), load(3200)]);
    expect(changes).toEqual([{ what: "main-content", withMs: 4900, withoutMs: 3100 }]);
    expect(sayChanges(row({ changes }))).toBe("Without Intercom the main content shows 1.8 seconds sooner (3.1 seconds instead of 4.9 seconds).");
  });
  it("says there is no difference when it is small, or no bigger than the page differs from itself", () => {
    expect(changesWithout([load(3000), load(3010), load(3020)], [load(2800), load(2810), load(2790)])).toEqual([]);
    expect(changesWithout([load(3000), load(4500), load(3900)], [load(3100), load(2900), load(3000)])).toEqual([]);
    expect(sayChanges(row({}))).toBe("Without Intercom: no measurable difference.");
  });
  it("does not compare the main content when it is a different thing", () => {
    const banner = { lcpElement: "#cookie-banner" };
    expect(changesWithout([load(5000, banner), load(5000, banner), load(5000, banner)], [load(2000), load(2000), load(2000)])).toEqual([]);
    const first = changesWithout([load(5000, { ...banner, fcpMs: 2600 }), load(5000, { ...banner, fcpMs: 2600 }), load(5000, { ...banner, fcpMs: 2600 })], [load(2000), load(2000), load(2000)]);
    expect(first).toEqual([{ what: "first-paint", withMs: 2600, withoutMs: 1000 }]);
  });
  it("says when it got worse, and when the phone is busy for less time", () => {
    const changes = changesWithout([load(2000, { busyMs: 1500 }), load(2000, { busyMs: 1500 }), load(2000, { busyMs: 1500 })], [load(2600), load(2600), load(2600)]);
    expect(sayChanges(row({ changes }))).toBe("Without Intercom the main content shows 600 ms later (2.6 seconds instead of 2.0 seconds), and the phone is busy for 1.4 seconds less (100 ms instead of 1.5 seconds).");
  });
  it("does not answer from too few loads", () => {
    expect(changesWithout([load(5000), load(5000)], [load(1000), load(1000), load(1000)])).toBeNull();
    expect(changesWithout([load(5000), load(5000), load(5000)], [load(1000), load(null, { fcpMs: null }), load(1000)])).toBeNull();
    expect(sayChanges(row({ changes: null }))).toContain("could not get enough good loads");
  });
  it("says what an outage does, and nothing when that was not seen", () => {
    expect(sayOutage(row({ outage: "BLANK", outageWatchedMs: 15_000 }))).toContain("stay blank: it still was after 15.0 seconds");
    expect(sayOutage(row({ outage: "SHOWS" }))).toContain("would still show");
    expect(sayOutage(row({}))).toBeNull();
  });
});

it("tries the three that cost most, never the site's own host", () => {
  const p = (name: string, hosting = false, requests = 2) => ({ name, purpose: null, hosting, bytes: 1, requests, mainThreadMs: 1, domains: [] });
  expect(companiesToTry([p("Shopify", true), p("A"), p("Ghost", false, 0), p("B"), p("C"), p("D")]).map((c) => c.name)).toEqual(["A", "B", "C"]);
});

it("a run its server died under reads as failed", () => {
  const saved = { status: "RUNNING", runId: "x", startedAt: "2026-12-23T10:00:00.000Z", results: [] };
  expect(settleWithout(saved, Date.parse("2026-12-23T10:03:00.000Z"))?.status).toBe("RUNNING");
  expect(settleWithout(saved, Date.parse("2026-12-23T10:09:00.000Z"))?.status).toBe("FAILED");
  expect(settleWithout(null)).toBeNull();
});
