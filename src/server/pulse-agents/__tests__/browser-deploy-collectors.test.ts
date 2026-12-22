// @vitest-environment node
// §430: two collectors that turned "could not look" into an answer.
//  - browser-agent: a Lighthouse category with no score was graded FAIL; it is INCONCLUSIVE, and
//    a Lighthouse runtimeError is reported as collectorError.
//  - deploy-agent: the server's VERCEL_TOKEN (Gitwork's own account) was used for every
//    business's scan; it is now used only when asked for, and a failed Vercel call says so.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/pulse-lite/url-guard", () => ({ fetchScannableUrl: vi.fn() }));

import { runBrowserAgent, scoreStatus } from "../browser-agent";
import { runDeployAgent } from "../deploy-agent";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("VERCEL_TOKEN", "gitwork-token");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

describe("browser agent", () => {
  it("grades a missing score INCONCLUSIVE, never FAIL", () => {
    expect(scoreStatus(null)).toBe("INCONCLUSIVE");
    expect(scoreStatus(undefined)).toBe("INCONCLUSIVE");
    expect(scoreStatus(0.2)).toBe("FAIL");
    expect(scoreStatus(0.95)).toBe("PASS");
  });

  it("reports Lighthouse's runtimeError and leaves the unmeasured categories inconclusive", async () => {
    fetchMock.mockResolvedValue(json({
      lighthouseResult: {
        categories: { performance: { score: null }, accessibility: { score: null }, seo: { score: null }, "best-practices": { score: null } },
        audits: {},
        runtimeError: { code: "NO_FCP", message: "The page did not paint any content." },
      },
    }));
    const out = await runBrowserAgent("https://example.test");
    expect(out.collectorError).toMatch(/NO_FCP/);
    const statuses = Object.fromEntries(out.checks.map((c) => [c.checkKey, c.status]));
    expect(statuses).toMatchObject({
      psi_performance: "INCONCLUSIVE",
      psi_accessibility: "INCONCLUSIVE",
      psi_seo: "INCONCLUSIVE",
      psi_best_practices: "INCONCLUSIVE",
    });
  });
});

describe("deploy agent", () => {
  it("does not use the server's Vercel token unless asked (another business's scan)", async () => {
    const out = await runDeployAgent("https://gitwork-thing.vercel.app");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(out.insights.recentDeployments).toBeNull();
  });

  it("uses it for Gitwork's own scan", async () => {
    fetchMock.mockResolvedValueOnce(json({ deployments: [] }));
    await runDeployAgent("https://gitwork-thing.vercel.app", { useEnvVercelToken: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0][1] as { headers: Record<string, string> }).headers.Authorization).toBe("Bearer gitwork-token");
  });

  it("says the collector failed when Vercel refuses, instead of reporting no deployments", async () => {
    fetchMock.mockResolvedValueOnce(json({}, 403));
    const out = await runDeployAgent("https://gitwork-thing.vercel.app", { useEnvVercelToken: true });
    expect(out.collectorError).toMatch(/HTTP 403/);
    expect(out.checks).toEqual([]);
    expect(out.insights.recentDeployments).toBeNull();
  });
});
