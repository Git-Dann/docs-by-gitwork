import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PulseScanCheckInput } from "@/types/pulse";
import { analyseSpeed } from "@/server/pulse-speed/analyse";
import { HOME, inspection, net, run } from "@/server/pulse-speed/__tests__/fixtures";

// The speed lab has to be reached, alone and last, and only by a signed-in scan. The real
// runLiteScan, with everything that uses the network replaced.

const order: string[] = [];
const html: PulseScanCheckInput[] = [
  { category: "Performance", checkKey: "render_blocking_scripts", label: "No render-blocking scripts", status: "PASS", detail: "From the HTML." },
  { category: "Security", checkKey: "unrelated_check", label: "Unrelated", status: "PASS" },
];
const reading = analyseSpeed({
  url: HOME, measuredAt: "2026-12-23T10:00:00.000Z", inspection: inspection(), hostSpeed: 100, frameSize: { width: 1, height: 1 }, notes: [],
  runs: [run({ fcp: 3200, lcp: 5000, net: [net("/app.js", "script", { blocking: true, endMs: 3000 })] })],
});
const lab = vi.fn(async (): Promise<{ lab: typeof reading | null; collectorError?: string }> => { order.push("speed-lab"); return { lab: reading }; });
const slowly = (name: string, value: object) => new Promise<never>((r) => { setTimeout(() => { order.push(name); r(value as never); }, 20); });

vi.mock("@/server/pulse-lite/url-guard", async (orig) => ({ ...(await orig<object>()), assertScannableUrl: async (url: string) => ({ url }) }));
vi.mock("@/server/pulse-scan", async (orig) => ({
  ...(await orig<object>()),
  runUrlChecks: async (_u: string, _p: string, onWave?: (c: PulseScanCheckInput[]) => void) => { onWave?.(html); return { checks: html, techStack: [], detectedMarkets: [], surfaceKind: "DEPLOYED_PRODUCT", store: null }; },
}));
vi.mock("@/server/pulse-agents/speed-lab", () => ({ runSpeedLab: () => lab() }));
vi.mock("@/server/pulse-agents/site-crawl-agent", () => ({ runSiteCrawlAgent: () => slowly("crawl", { checks: [], observation: null }) }));
vi.mock("@/server/pulse-agents/deploy-agent", () => ({ runDeployAgent: () => slowly("deploy", { checks: [], insights: null }) }));
vi.mock("@/server/pulse-agents/browser-agent", () => ({ runBrowserAgent: () => slowly("browser", { checks: [], insights: null }) }));
vi.mock("@/server/pulse-agents/rendered-a11y-agent", () => ({ runRenderedA11yAgent: () => slowly("a11y", { checks: [] }) }));
vi.mock("@/server/pulse-agents/privacy-pages-agent", () => ({ runPrivacyPagesAgent: () => slowly("privacy", { checks: [], readings: [], policy: null }) }));
vi.mock("@/server/pulse-agents/consent-tracking-agent", () => ({ runConsentTrackingAgent: () => slowly("consent", { checks: [] }) }));

const { runLiteScan } = await import("../run-lite-scan");

beforeEach(() => { lab.mockClear(); order.length = 0; });

async function scan(o: { renderJs: boolean; measureSpeed?: boolean }) {
  const persisted: PulseScanCheckInput[] = [];
  const result = await runLiteScan({ inputType: "URL", url: HOME, platform: "SAAS_APP", includePageSpeed: false, ...o, onChecks: (b) => { persisted.push(...b); } });
  const row = (key: string) => { const rows = result.checks.filter((c) => c.checkKey === key); return rows; };
  return { result, persisted, row };
}

describe("the speed lab in a scan", () => {
  it("runs after every other collector and answers the held check once", async () => {
    const { result, persisted, row } = await scan({ renderJs: true });
    expect(order[order.length - 1]).toBe("speed-lab");
    expect(result.speedLab).toEqual(reading);
    expect(row("render_blocking_scripts")).toHaveLength(1);
    expect(row("render_blocking_scripts")[0]).toMatchObject({ status: "WARN" });
    expect(row("render_blocking_scripts")[0].detail).toContain("app.js");
    expect(persisted.filter((c) => c.checkKey === "render_blocking_scripts")).toHaveLength(1);
    expect(row("psi_lcp")[0].status).toBe("FAIL");
    expect(row("unrelated_check")).toHaveLength(1);
  });

  it("does not run when it is switched off, or for a scan that opens no browser (the public one)", async () => {
    for (const o of [{ renderJs: true, measureSpeed: false }, { renderJs: false }]) {
      const { result, row } = await scan(o);
      expect(lab).not.toHaveBeenCalled();
      expect(result.speedLab).toBeNull();
      expect(row("render_blocking_scripts")).toHaveLength(1);
      expect(row("render_blocking_scripts")[0].detail).toBe("From the HTML.");
    }
  });

  it("keeps the earlier answers, and invents no timings, when it fails", async () => {
    lab.mockResolvedValueOnce({ lab: null, collectorError: "timed out" });
    const { result, row } = await scan({ renderJs: true });
    expect(result.speedLab).toBeNull();
    expect(row("render_blocking_scripts")[0].detail).toBe("From the HTML.");
    expect(row("psi_lcp")).toEqual([]);
    expect(result.collectorExecutions.find((c) => c.name === "speed-lab")?.outcome).not.toBe("COMPLETED");
  });
});
