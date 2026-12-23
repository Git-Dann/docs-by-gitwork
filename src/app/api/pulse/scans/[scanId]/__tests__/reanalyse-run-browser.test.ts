// Two scan sub-routes that write or spend:
//  - re-analyse on a FAILED scan reached reanalysePulseScan, threw a plain Error, and came
//    back as a 500 plus an ops alert. It is a 409 with a reason now.
//  - run-browser writes checks into the scan but only required sight of it; it now needs
//    `pulse.manage`, and reports how many checks it actually added.
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: { id: "u1", role: "DEVELOPER", permissions: [] as string[], workspaceId: "ws1" } as Record<string, unknown> | null,
  scan: null as Record<string, unknown> | null,
}));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/server/auth/effective-user", async (orig) => ({
  ...(await orig<typeof import("@/server/auth/effective-user")>()),
  getEffectiveUserOrNull: vi.fn(async () => state.user),
}));
const reanalysePulseScan = vi.fn(async () => ({ id: "s1" }));
vi.mock("@/server/pulse", () => ({
  requireScanAccess: vi.fn(async () => undefined),
  getPulseScan: vi.fn(async () => state.scan),
  reanalysePulseScan: (...a: unknown[]) => reanalysePulseScan(...(a as [])),
}));
vi.mock("@/server/workspaces/scope", () => ({ workspaceIdForRequest: vi.fn(async () => "ws1") }));
const runBrowserAgent = vi.fn();
vi.mock("@/server/pulse-agents/browser-agent", () => ({ runBrowserAgent: (...a: unknown[]) => runBrowserAgent(...a) }));
const createMany = vi.fn(async () => ({ count: 0 }));
const executeRaw = vi.fn(async () => 0);
const scanFindFirst = vi.fn();
vi.mock("@/lib/prisma", () => {
  const client = {
    pulseScan: { findFirst: (...a: unknown[]) => scanFindFirst(...a), update: vi.fn(async () => ({})) },
    pulseScanCheck: { createMany: (...a: unknown[]) => createMany(...(a as [])) },
    $executeRaw: (...a: unknown[]) => executeRaw(...(a as [])),
  };
  return { prisma: { ...client, $transaction: (fn: (tx: typeof client) => unknown) => fn(client) } };
});

import { POST as reanalyse } from "../reanalyse/route";
import { POST as runBrowser } from "../run-browser/route";

const ctx = { params: Promise.resolve({ scanId: "s1" }) };
const req = () => new Request("https://x.test/api", { method: "POST", body: "{}" }) as never;

beforeEach(() => {
  reanalysePulseScan.mockClear();
  createMany.mockClear();
  executeRaw.mockClear();
  runBrowserAgent.mockReset();
  // Inside the lock the route re-reads the scan's checks: the latest rows, not the stale list.
  scanFindFirst.mockReset().mockImplementation(async () => ({ agentData: {}, checks: (state.scan?.checks as unknown[]) ?? [] }));
});

describe("re-analyse", () => {
  it("refuses a failed scan with a 409, not a 500", async () => {
    state.user = { id: "u1", role: "SUPER_ADMIN", permissions: [], workspaceId: "ws1" };
    state.scan = { id: "s1", status: "FAILED", checks: [] };
    const res = await reanalyse(req(), { params: Promise.resolve({ scanId: "s1" }) });
    expect(res.status).toBe(409);
    expect(reanalysePulseScan).not.toHaveBeenCalled();
  });
});

describe("run-browser", () => {
  it("needs pulse.manage, not only sight of the scan", async () => {
    state.user = { id: "u1", role: "DEVELOPER", permissions: [], workspaceId: "ws1" };
    state.scan = { id: "s1", status: "COMPLETED", inputType: "URL", inputUrl: "https://example.com", checks: [] };
    const res = await runBrowser(req(), ctx);
    expect(res.status).toBe(403);
    expect(runBrowserAgent).not.toHaveBeenCalled();
  });

  it("reports only the checks it added", async () => {
    state.user = { id: "u1", role: "DEVELOPER", permissions: ["pulse.manage"], workspaceId: "ws1" };
    state.scan = { id: "s1", status: "COMPLETED", inputType: "URL", inputUrl: "https://example.com", checks: [{ checkKey: "a" }] };
    runBrowserAgent.mockResolvedValue({
      insights: { ok: true },
      checks: [
        { checkKey: "a", category: "x", label: "A", status: "PASS" },
        { checkKey: "b", category: "x", label: "B", status: "PASS" },
      ],
    });
    const res = await runBrowser(req(), { params: Promise.resolve({ scanId: "s1" }) });
    expect(res.status).toBe(200);
    expect((await res.json()).checksAdded).toBe(1);
  });

  // §430: two runs at once both computed new rows from a stale list and both wrote agentData.
  it("takes a per-scan advisory lock and adds only what is missing at that moment", async () => {
    state.user = { id: "u1", role: "DEVELOPER", permissions: ["pulse.manage"], workspaceId: "ws1" };
    state.scan = { id: "s1", status: "COMPLETED", inputType: "URL", inputUrl: "https://example.com", checks: [] };
    // A concurrent run has added "a" since this request first read the scan.
    scanFindFirst.mockResolvedValue({ agentData: { other: 1 }, checks: [{ checkKey: "a" }] });
    runBrowserAgent.mockResolvedValue({
      insights: { ok: true },
      checks: [
        { checkKey: "a", category: "x", label: "A", status: "PASS" },
        { checkKey: "b", category: "x", label: "B", status: "PASS" },
      ],
    });
    const res = await runBrowser(req(), ctx);
    expect((await res.json()).checksAdded).toBe(1);
    const [strings, key] = executeRaw.mock.calls[0] as unknown as [TemplateStringsArray, string];
    expect(strings.join("?")).toMatch(/pg_advisory_xact_lock\(hashtext\(/);
    expect(key).toBe("pulse-run-browser:s1");
    expect(executeRaw.mock.invocationCallOrder[0]).toBeLessThan(scanFindFirst.mock.invocationCallOrder[0]);
  });

  it("says why it failed instead of guessing the URL is unreachable", async () => {
    state.user = { id: "u1", role: "DEVELOPER", permissions: ["pulse.manage"], workspaceId: "ws1" };
    state.scan = { id: "s1", status: "COMPLETED", inputType: "URL", inputUrl: "https://example.com", checks: [] };
    runBrowserAgent.mockResolvedValue({ insights: null, checks: [], collectorError: "PageSpeed Insights returned HTTP 429" });
    const res = await runBrowser(req(), ctx);
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).toContain("HTTP 429");
  });
});
