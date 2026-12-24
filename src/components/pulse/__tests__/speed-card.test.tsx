import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PulseScanRecord } from "@/types/pulse";
import type { SpeedLab } from "@/types/pulse-speed";
import type { SpeedWithout } from "@/types/pulse-speed-without";
import { analyseSpeed } from "@/server/pulse-speed/analyse";
import { HOME, inspection, net, run } from "@/server/pulse-speed/__tests__/fixtures";

let previous: Partial<PulseScanRecord> | undefined;
let without: { without: SpeedWithout } | undefined;
vi.mock("@/hooks/use-pulse", () => ({ usePulseSpeedWithout: () => ({ data: without, isError: false }), useStartPulseSpeedWithout: () => ({ isPending: false, error: null, mutate: () => undefined }), usePulseScan: () => ({ data: previous ? { scan: previous } : undefined }) }));
const { SpeedCard, SpeedReportCard } = await import("@/components/pulse/scan/speed-card");

const lab = (lcp: number, more: Partial<SpeedLab> = {}): SpeedLab => ({
  ...analyseSpeed({
    url: HOME, measuredAt: "2026-12-23T10:00:00.000Z", inspection: inspection(), hostSpeed: 100, frameSize: { width: 1, height: 1 }, notes: [],
    runs: [run({ fcp: lcp - 200, lcp, net: [net("/slow.css", "style", { blocking: true, endMs: lcp - 300 })] })],
  }),
  ...more,
});
const scan = (o: Partial<PulseScanRecord>) => ({ inputType: "URL", status: "COMPLETED", checks: [], browserInsights: null, ...o }) as unknown as PulseScanRecord;
const text = (o: Partial<PulseScanRecord>, previousScanId: string | null = null) =>
  renderToStaticMarkup(<SpeedCard scan={scan(o)} num="02" previousScanId={previousScanId} />).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

beforeEach(() => { previous = undefined; without = undefined; });

describe("the Speed card", () => {
  it("leads with one plain sentence and the first thing to change", () => {
    const out = text({ speedLab: lab(4100) });
    expect(out).toContain("The main content appears after 4.1 seconds on a mid-range phone.");
    expect(out).toContain("1 file has to load before anything can be drawn");
    expect(out).toContain("slow.css");
  });

  it("compares with the last scan, and stays quiet when that one has no reading", () => {
    previous = scan({ speedLab: lab(6100) });
    expect(text({ speedLab: lab(4100) }, "before")).toContain("2.0 seconds faster than the last scan");
    previous = scan({});
    expect(text({ speedLab: lab(4100) }, "before")).not.toContain("the last scan");
  });

  it("says so when Pulse's own server was busy", () => {
    expect(text({ speedLab: lab(4100, { hostBusy: true }) })).toContain("own server was busy");
    expect(text({ speedLab: lab(4100) })).not.toContain("server was busy");
  });

  it("still has something to say when the main content never came", () => {
    const blank = lab(9000);
    blank.metrics.lcp = { value: null, min: null, max: null, rating: null };
    expect(text({ speedLab: { ...blank, lcp: null } })).toContain("The screen stays blank for 8.8 seconds");
  });

  it("renders a scan from before the speed lab", () => {
    expect(text({})).toContain("Scan again to get one");
    const old = text({ browserInsights: { performanceScore: 91, accessibilityScore: 100, seoScore: 92, bestPracticesScore: 96, lcp: 2100, fcp: 900, tbt: 40, cls: 0.01 } as PulseScanRecord["browserInsights"] });
    expect(old).toContain("91");
    expect(old).toContain("2.1 s");
  });

  it("offers to test the page without its companies, and says what came of it", () => {
    const thirdParties = [{ name: "Intercom", purpose: "Chat", hosting: false, bytes: 9, requests: 2, mainThreadMs: 90, domains: [] }];
    expect(text({ speedLab: lab(4100) })).not.toContain("What if this company");
    expect(text({ speedLab: lab(4100, { thirdParties }) })).toContain("Pulse can load the page without Intercom");
    without = { without: { status: "IDLE", runId: "x", startedAt: "2026-12-23T10:00:00.000Z", measuredAt: "2026-12-23T10:04:00.000Z", loads: 3, error: null, results: [
      { name: "Intercom", purpose: "Chat", changes: [{ what: "main-content", withMs: 4900, withoutMs: 3100 }], outage: "BLANK", outageWatchedMs: 15_000 },
    ] } };
    const out = text({ speedLab: lab(4100, { thirdParties }) });
    expect(out).toContain("Without Intercom the main content shows 1.8 seconds sooner");
    expect(out).toContain("stay blank");
  });

  it("prints on the shared report with nothing to open", () => {
    const html = renderToStaticMarkup(<SpeedReportCard lab={lab(4100)} num="03" />);
    expect(html).toContain("4.1 seconds");
    expect(html).not.toMatch(/<button|<details/);
  });
});
