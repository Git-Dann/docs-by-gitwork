import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PulseScanCheckInput } from "@/types/pulse";

const runLiteScan = vi.hoisted(() => vi.fn());
vi.mock("../run-lite-scan", () => ({ runLiteScan }));

import { betterAnswer, mergeCollectors, runScan, unreadableRepo, unreadableRepoMessage } from "../combined-scan";
import { calculateHealthScore } from "@/server/pulse-scan";
import { sourceCollectorsUnavailable, urlCollectorsUnavailable } from "@/server/pulse-checks/collector-health";
import { resolveGatePolicy } from "@/server/pulse-checks/release-decision";

const check = (checkKey: string, status: PulseScanCheckInput["status"], extra: Partial<PulseScanCheckInput> = {}): PulseScanCheckInput =>
  ({ checkKey, status, label: checkKey, category: "Security", detail: `${checkKey} ${status}`, ...extra }) as PulseScanCheckInput;

const half = (checks: PulseScanCheckInput[], extra: Record<string, unknown> = {}) => ({
  checks, techStack: [], healthScore: 0, browserInsights: null, deployInsights: null, codeInsights: null, codeHealth: null,
  homepageUrl: null, detectedMarkets: [], executionPlatform: "WEB_APP", appName: null,
  relevance: { shown: checks.length, hidden: 0, byReason: {}, byFeature: {}, target: "website" }, heldBack: new Map(), ...extra,
});

function setup(site: PulseScanCheckInput[], code: PulseScanCheckInput[], held: { site?: string[]; code?: string[] } = {}) {
  const decide = (keys: string[] = []) => new Map(keys.map((k) => [k, { show: false, reason: "not_this_artefact" }]));
  runLiteScan.mockImplementation(async (input: { inputType: string; onChecks?: (b: PulseScanCheckInput[]) => Promise<void> }) => {
    const isSite = input.inputType === "URL";
    const checks = isSite ? site : code;
    // The site lands first, as it does in life, so the code's answer arrives second.
    if (!isSite) await new Promise((r) => setTimeout(r, 5));
    await input.onChecks?.(checks);
    return half(checks, {
      collectorExecutions: isSite
        ? [{ name: "url-checks", outcome: "COMPLETED" }, ...sourceCollectorsUnavailable("no repo")]
        : [{ name: "github-checks", outcome: "COMPLETED" }, ...urlCollectorsUnavailable("no url")],
      heldBack: decide(isSite ? held.site : held.code),
    });
  });
}

const both = { inputType: "URL" as const, url: "https://a.com", githubRepo: "o/r" };

beforeEach(() => { runLiteScan.mockReset(); });

describe("which answer wins", () => {
  it("an answer beats no answer, whichever half it came from", () => {
    expect(betterAnswer(check("x", "INCONCLUSIVE"), check("x", "PASS")).status).toBe("PASS");
    expect(betterAnswer(check("x", "WARN"), check("x", "SKIPPED")).status).toBe("WARN");
  });
  it("a confirmed failure in the code beats a pass on the site, and an unconfirmed one does not", () => {
    expect(betterAnswer(check("x", "PASS"), check("x", "FAIL", { trustBucket: "CONFIRMED" })).status).toBe("FAIL");
    expect(betterAnswer(check("x", "PASS"), check("x", "FAIL", { trustBucket: "LIKELY" })).status).toBe("PASS");
  });
  it("otherwise the live site wins, because that is what visitors get", () => {
    expect(betterAnswer(check("x", "FAIL"), check("x", "PASS")).status).toBe("FAIL");
    expect(betterAnswer(check("x", "PASS"), check("x", "WARN")).status).toBe("PASS");
  });
  it("a derived standards control takes the worse answer", () => {
    expect(betterAnswer(check("standards_a", "PASS"), check("standards_a", "WARN")).status).toBe("WARN");
  });
});

describe("one scan of the site and its code", () => {
  it("runs one half only when only one is named", async () => {
    setup([check("a", "PASS")], [check("b", "PASS")]);
    await runScan({ inputType: "URL", url: "https://a.com" });
    await runScan({ inputType: "GITHUB_REPO", githubRepo: "o/r" });
    expect(runLiteScan).toHaveBeenCalledTimes(2);
    expect(runLiteScan.mock.calls.map(([i]) => i.inputType)).toEqual(["URL", "GITHUB_REPO"]);
  });

  it("lists every check once, and hands back the rows whose first answer was bettered", async () => {
    setup([check("a", "PASS"), check("shared", "INCONCLUSIVE")], [check("b", "FAIL"), check("shared", "PASS")]);
    const stored: PulseScanCheckInput[] = [];
    const r = await runScan({ ...both, onChecks: async (b) => void stored.push(...b) });
    expect(r.checks.map((c) => c.checkKey).sort()).toEqual(["a", "b", "scan_collector_completeness", "shared"]);
    expect(r.checks.find((c) => c.checkKey === "shared")!.status).toBe("PASS");
    expect(r.replaced.map((c) => [c.checkKey, c.status])).toEqual([["shared", "PASS"]]);
    // What the caller stored, with `replaced` applied, is exactly what the scan returns.
    const final = new Map(stored.map((c) => [c.checkKey, c]));
    expect(stored).toHaveLength(final.size);
    for (const c of r.replaced) final.set(c.checkKey, c);
    expect([...final.values()].map((c) => [c.checkKey, c.status, c.sortOrder]).sort()).toEqual(r.checks.map((c) => [c.checkKey, c.status, c.sortOrder]).sort());
  });

  it("drops each half's note that the other was not scanned", async () => {
    setup([check("a", "PASS"), check("platform_family_coverage", "SKIPPED")], [check("b", "PASS"), check("platform_family_coverage", "WARN")]);
    const r = await runScan(both);
    expect(r.checks.some((c) => c.checkKey === "platform_family_coverage")).toBe(false);
    expect(r.collectorExecutions.map((e) => `${e.name}:${e.outcome}`)).toEqual(["url-checks:COMPLETED", "github-checks:COMPLETED"]);
  });

  it("counts a check as hidden only when neither half used it", async () => {
    setup([check("a", "PASS")], [check("b", "PASS")], { site: ["b", "z"], code: ["a", "z"] });
    const r = await runScan(both);
    expect(r.relevance.hidden).toBe(1);
  });

  it("keeps the site's answers when the repository can't be scanned, and says the code was not read", async () => {
    setup([check("a", "PASS")], []);
    const site = runLiteScan.getMockImplementation()!;
    runLiteScan.mockImplementation(async (i: { inputType: string }) => { if (i.inputType === "GITHUB_REPO") throw new Error("no access"); return site(i); });
    const r = await runScan(both);
    expect(r.checks.find((c) => c.checkKey === "a")!.status).toBe("PASS");
    expect(r.checks.find((c) => c.checkKey === "scan_collector_completeness")!.status).toBe("ERROR");
    expect(r.collectorExecutions.filter((e) => e.outcome === "ERROR").map((e) => e.name)).toContain("code-agent");
  });

  it("a repository Pulse can't open is a gap, not a failure of the product", async () => {
    setup([check("a", "PASS", { scoreEligible: true, confidence: "HIGH", trustBucket: "VERIFIED_WORKING" })], [check("repo_accessible", "FAIL", { trustBucket: "CONFIRMED" })]);
    const r = await runScan(both);
    expect(r.checks.map((c) => c.checkKey)).toEqual(["a", "scan_collector_completeness"]);
    expect(r.collectorExecutions.find((e) => e.name === "github-checks")!.outcome).toBe("ERROR");
    expect(r.healthScore).toBe(calculateHealthScore([check("a", "PASS", { scoreEligible: true, confidence: "HIGH", trustBucket: "VERIFIED_WORKING" })]));
    expect(r.healthScore).toBeGreaterThan(0);
    // The repository on its own still says so, for the caller to turn into a failed scan.
    expect(unreadableRepo((await runScan({ inputType: "GITHUB_REPO", githubRepo: "o/r" })).checks)).toBeTruthy();
    expect(unreadableRepoMessage("o/r", "Set GITHUB_TOKEN in the VPS .env")).not.toMatch(/TOKEN|VPS/);
  });

  it("a link Pulse won't open is still refused", async () => {
    runLiteScan.mockImplementation(async (i: { inputType: string }) => { if (i.inputType === "URL") throw new Error("private address"); return half([], { collectorExecutions: [] }); });
    await expect(runScan(both)).rejects.toThrow("private address");
  });
});

describe("its verdict", () => {
  it("needs both halves, and is stopped by either's blockers", () => {
    const p = resolveGatePolicy({ targetUrl: "https://a.com", inputType: "URL", platform: "SAAS", withSource: true });
    expect(p.requiredCollectors).toEqual(expect.arrayContaining(["url-checks", "github-checks", "code-agent"]));
    expect(p.blockingKeys).toEqual(expect.arrayContaining(["ssl_valid", "repo_secret_keys"]));
    expect(p.minCoverage).toBe(resolveGatePolicy({ targetUrl: "https://a.com", inputType: "URL", platform: "SAAS" }).minCoverage);
  });
  it("mergeCollectors keeps a failure from either half", () => {
    const m = mergeCollectors([{ name: "browser-agent", outcome: "ERROR" }], [{ name: "browser-agent", outcome: "NOT_APPLICABLE" }, { name: "repo-shape", outcome: "COMPLETED" }]);
    expect(m).toEqual([{ name: "browser-agent", outcome: "ERROR" }, { name: "repo-shape", outcome: "COMPLETED" }]);
  });
});
