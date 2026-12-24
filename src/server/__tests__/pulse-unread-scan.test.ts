// A scan of something Pulse could not open: no score, no AI spend, and nothing downstream that
// reads it as 0/100. Also Regenerate, which used to blank the write-up it failed to replace.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  scan: {} as Record<string, unknown>,
  scans: [] as Record<string, unknown>[],
  facts: [] as Record<string, unknown>[],
  selects: [] as unknown[],
  checks: [] as { checkKey: string; category: string; label: string; status: string }[],
}));
const ai = vi.hoisted(() => ({ analyse: vi.fn(), kit: vi.fn(), visual: vi.fn(async () => null), push: vi.fn(async () => undefined) }));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: vi.fn(async () => db.facts),
    pulseScan: {
      findUnique: vi.fn(async () => db.scan),
      findFirst: vi.fn(async () => db.scan),
      count: vi.fn(async () => 1),
      update: vi.fn(async ({ data }: { data: Row }) => Object.assign(db.scan, data)),
      updateMany: vi.fn(async ({ data }: { data: Row }) => { Object.assign(db.scan, data); return { count: 1 }; }),
      findMany: vi.fn(async ({ select }: { select?: unknown }) => { db.selects.push(select); return db.scans; }),
    },
    pulseScanCheck: { createMany: vi.fn(async () => undefined) },
    pulseMonitor: { findMany: vi.fn(async () => []) },
    workspace: {
      findFirst: vi.fn(async () => ({ id: "ws1", aiProvider: "ANTHROPIC" })),
      findUniqueOrThrow: vi.fn(async () => ({ id: "ws1", aiProvider: "ANTHROPIC" })),
      findUnique: vi.fn(async () => null),
    },
  },
}));
vi.mock("@/server/github-scope", () => ({ withWorkspaceGithub: (_w: unknown, fn: () => unknown) => fn() }));
vi.mock("@/server/check-config", () => ({ loadCheckPolicy: vi.fn(async () => undefined) }));
vi.mock("@/server/pulse-findings", () => ({ countOpenFindingsForScans: vi.fn(async () => new Map()) }));
vi.mock("@/server/outbound-url", () => ({ assertSafeAiBaseUrl: vi.fn(async () => undefined) }));
vi.mock("@/server/pulse-evidence/store", () => ({ saveScanImages: vi.fn(async () => undefined) }));
vi.mock("@/server/pulse-agents/visual-agent", () => ({ runVisualAgent: ai.visual }));
vi.mock("@/server/push/notifications", () => ({ sendPulseScanCompletedPush: ai.push, sendPulseScanFailedPush: vi.fn() }));
vi.mock("@/server/pulse-ai", async (orig) => ({ ...(await orig<typeof import("@/server/pulse-ai")>()), analyseWithClaude: ai.analyse, generateDiscoveryKit: ai.kit }));
vi.mock("@/server/pulse-lite/run-lite-scan", () => ({
  runLiteScan: vi.fn(async () => ({ checks: db.checks, techStack: [], codeInsights: null, codeHealth: null, deployInsights: null, browserInsights: null, collectorExecutions: [], detectedMarkets: [], images: [] })),
}));

import { getPulsePortfolio, getScanDiff, listPulseScans, reanalysePulseScan, runAnalysis } from "@/server/pulse";

const config = { provider: "ANTHROPIC" as const, apiKey: null, model: "m", baseUrl: null };
const check = (checkKey: string, status: string) => ({ checkKey, category: "Security", label: checkKey, status });
const run = () => runAnalysis("s1", { inputType: "URL", inputUrl: "https://example.com", projectName: "P" }, config);
const row = (o: Row) => ({
  id: "s1", workspaceId: "ws1", clientId: null, client: null, projectName: "P", inputType: "URL", inputUrl: "https://example.com", inputGithubRepo: null, inputDescription: null,
  platform: null, status: "COMPLETED", healthScore: 70, createdAt: new Date(), updatedAt: new Date(), startedAt: new Date(), completedAt: new Date(), checksCompletedAt: null,
  isShared: false, shareToken: null, generatedProposalId: null, triggeredByUserId: null, targetMarkets: null, agentData: {}, checks: [], ...o,
});

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(db, { scan: row({ status: "RUNNING", healthScore: null }), scans: [], facts: [], selects: [], checks: [] });
  ai.analyse.mockResolvedValue({ projectClassification: { type: "x" }, proposalHook: "", executiveSummary: "new", criticalGaps: [], buildOpportunities: [] });
  ai.kit.mockResolvedValue({ kit: "new" });
});

describe("a scan", () => {
  it("of a site that never opened stores no score and asks no AI about it", async () => {
    db.checks = [check("ssl_valid", "PASS"), check("target_content_accessible", "INCONCLUSIVE")];
    await run();
    expect(db.scan).toMatchObject({ status: "COMPLETED", healthScore: null });
    expect(ai.analyse).not.toHaveBeenCalled();
    expect(ai.visual).not.toHaveBeenCalled();
    // A monitor's own alert says it, once. The nightly "scan complete" push would say it every night.
    expect(ai.push).not.toHaveBeenCalled();
  });

  it("someone started says it couldn't be opened, in the push to them", async () => {
    db.scan.triggeredByUserId = "u1";
    db.checks = [check("target_content_accessible", "FAIL")];
    await run();
    expect(ai.push).toHaveBeenCalledWith(expect.objectContaining({ healthScore: null, unread: true }));
  });

  it("of a readable product with nothing right scores 0, not nothing", async () => {
    db.checks = [check("target_content_accessible", "PASS"), ...["no_exposed_env", "ssl_valid", "csp_header", "hsts_header", "supabase_rls_enforced"].map((k) => ({ ...check(k, "FAIL"), severity: "CRITICAL", confidence: "HIGH", trustBucket: "CONFIRMED" }))];
    await run();
    expect(typeof db.scan.healthScore).toBe("number");
    expect(ai.analyse).toHaveBeenCalledTimes(1);
  });
});

describe("Regenerate", () => {
  beforeEach(() => { db.scan = row({ llmAnalysis: { executiveSummary: "old" }, discoveryData: { kit: "old" }, agentData: { cookies: null } }); });

  it("that fails keeps the write-up and the discovery kit, and says why it failed", async () => {
    ai.analyse.mockRejectedValue(new Error("the provider is down"));
    const after = await reanalysePulseScan("s1", "ws1");
    expect(after.llmAnalysis).toEqual({ executiveSummary: "old" });
    expect(after.discoveryKit).toEqual({ kit: "old" });
    expect(after.aiError).toMatch(/provider is down/);
  });

  it("that writes the report but not the kit keeps the old kit", async () => {
    ai.kit.mockRejectedValue(new Error("no"));
    const after = await reanalysePulseScan("s1", "ws1");
    expect(after.llmAnalysis).toMatchObject({ executiveSummary: "new" });
    expect(after.discoveryKit).toEqual({ kit: "old" });
    expect(after.aiError).toBeNull();
  });

  it("is refused for something Pulse never opened", async () => {
    db.scan = row({ checks: [{ ...check("target_content_accessible", "FAIL"), createdAt: new Date() }] });
    await expect(reanalysePulseScan("s1", "ws1")).rejects.toMatchObject({ status: 409 });
    expect(ai.analyse).not.toHaveBeenCalled();
  });
});

describe("the lists", () => {
  const facts = (id: string, healthScore: number | null, over: Row = {}) => ({ id, healthScore, inputType: "URL", scoreVersion: "pulse-score-v4", capsApplied: [], ...over });
  const unopened = [{ cap: 0, reason: "Target content was not inspectable" }];

  it("read a stored 0 from a site that never opened as no score, and leave a real one", async () => {
    db.scans = [row({ id: "a", healthScore: 0 }), row({ id: "b", healthScore: 0, inputUrl: "https://other.test" })];
    db.facts = [facts("a", 0, { capsApplied: unopened }), facts("b", 0)];
    const list = await listPulseScans("ws1");
    expect(list.map((s) => [s.id, s.healthScore, s.unread])).toEqual([["a", null, "site"], ["b", 0, null]]);
  });

  it("ask the database only for the columns a row is made of, and give the same row", async () => {
    // Any column the row needed and the select left out would come back undefined here.
    const full = row({ id: "a", clientId: "c1", client: { name: "Harbour", slug: "harbour" }, isShared: true, shareToken: "tok", generatedProposalId: "d1", llmAnalysis: { big: true }, scoreBreakdown: { big: true } });
    db.scans = [full];
    db.facts = [facts("a", 70)];
    const whole = await listPulseScans("ws1");
    const select = db.selects[0] as Record<string, unknown>;
    db.scans = [Object.fromEntries(Object.entries(full).filter(([k]) => select[k]))];
    expect(await listPulseScans("ws1")).toEqual(whole);
    expect(whole[0]).toMatchObject({ clientName: "Harbour", shareToken: "tok", generatedProposalId: "d1", healthScore: 70 });
    for (const heavy of ["llmAnalysis", "scoreBreakdown", "agentData", "discoveryData", "competitorData"]) expect(select).not.toHaveProperty(heavy);

    db.selects = [];
    db.scans = [full];
    const portfolio = await getPulsePortfolio("ws1");
    const second = db.selects[0] as Record<string, unknown>;
    expect(second).not.toHaveProperty("scoreBreakdown");
    db.scans = [Object.fromEntries(Object.entries(full).filter(([k]) => second[k]))];
    expect(await getPulsePortfolio("ws1")).toEqual(portfolio);
  });

  it("give a client's overview no fall for a night it couldn't be opened, or for new rules", async () => {
    const at = (n: number) => new Date(Date.UTC(2026, 11, n));
    db.scans = [row({ id: "c", healthScore: 0, createdAt: at(3) }), row({ id: "b", healthScore: 60, createdAt: at(2) }), row({ id: "a", healthScore: 90, createdAt: at(1) })];
    db.facts = [facts("c", 0, { capsApplied: unopened }), facts("b", 60), facts("a", 90, { scoreVersion: "pulse-score-v3" })];
    const [entry] = await getPulsePortfolio("ws1");
    expect(entry).toMatchObject({ worstScore: 60, delta: null });
  });

  it("compare two scans without calling a change of rules a fall", async () => {
    const other = row({ id: "old", healthScore: 90 });
    const { prisma } = await import("@/lib/prisma");
    db.scan = row({ healthScore: 70 });
    vi.mocked(prisma.pulseScan.findFirst).mockResolvedValueOnce(other as never);
    db.facts = [facts("s1", 70), facts("old", 90, { scoreVersion: "pulse-score-v3" })];
    expect(await getScanDiff("s1", "old", null)).toMatchObject({ previousScore: 90, currentScore: 70, scoreChange: null, scoringChanged: true });
  });
});
