/**
 * The planning MCP tools: Estimates, Charts, Metrics and the Timeline's milestones. Each tool is
 * checked on its happy path, and the guards that matter: an id from ANOTHER client's wiki is "not
 * found" (never written), external roles can't write, and writers need 'Manage clients' where the
 * app's route does.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown> & { id: string };

const state = vi.hoisted(() => ({
  estimates: {} as Record<string, Row[]>,
  estimatesEnabled: {} as Record<string, boolean>,
  boards: {} as Record<string, Row[]>,
  milestones: {} as Record<string, Row[]>,
  calls: [] as Array<[string, ...unknown[]]>,
  metricsError: null as string | null,
}));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

// The server functions answer only for the client they're asked about — exactly as their
// `where: { wiki: { clientId } }` does. They do NOT re-check ownership on a write here, so a
// cross-client refusal can only come from the tool itself.
vi.mock("@/server/wiki-estimates", () => ({
  loadWikiEstimates: vi.fn(async (clientId: string) => ({
    enabled: state.estimatesEnabled[clientId] ?? false,
    estimates: state.estimates[clientId] ?? [],
  })),
  createWikiEstimate: vi.fn(async (clientId: string, input: Record<string, unknown>) => {
    state.calls.push(["createWikiEstimate", clientId, input]);
    const row = { id: "est-new", orderKey: 9, updatedAt: "2026-12-09T00:00:00.000Z", ...input } as Row;
    state.estimates[clientId] = [...(state.estimates[clientId] ?? []), row];
    return { enabled: false, estimates: state.estimates[clientId] };
  }),
  updateWikiEstimate: vi.fn(async (clientId: string, id: string, input: Record<string, unknown>) => {
    state.calls.push(["updateWikiEstimate", clientId, id, input]);
    state.estimates[clientId] = (state.estimates[clientId] ?? []).map((e) => (e.id === id ? { ...e, ...input } : e));
    return { enabled: true, estimates: state.estimates[clientId] };
  }),
  deleteWikiEstimate: vi.fn(async (clientId: string, id: string) => {
    state.calls.push(["deleteWikiEstimate", clientId, id]);
    state.estimates[clientId] = (state.estimates[clientId] ?? []).filter((e) => e.id !== id);
    return { enabled: true, estimates: state.estimates[clientId] };
  }),
}));

vi.mock("@/server/wiki-insights", () => ({
  loadWikiInsights: vi.fn(async (clientId: string) => ({ enabled: true, boards: state.boards[clientId] ?? [] })),
  createInsightBoard: vi.fn(async (clientId: string, input: Record<string, unknown>) => {
    state.calls.push(["createInsightBoard", clientId, input]);
    return { id: "b-new", kind: "bar", title: input.title, caption: null, unit: null, points: input.points ?? [] };
  }),
  updateInsightBoard: vi.fn(async (clientId: string, id: string, input: Record<string, unknown>) => {
    state.calls.push(["updateInsightBoard", clientId, id, input]);
    return { id, kind: String(input.type).toLowerCase(), title: input.title, caption: input.caption ?? null, unit: null, points: input.points ?? [] };
  }),
  deleteInsightBoard: vi.fn(async (clientId: string, id: string) => {
    state.calls.push(["deleteInsightBoard", clientId, id]);
    return true;
  }),
}));

vi.mock("@/server/wiki-metrics", () => {
  class MetricsConfigError extends Error {
    status = 400;
  }
  const metric = (key: string, label: string, value: number, extra: Record<string, unknown> = {}) => ({
    key, label, value, unit: null, group: null, previous: null, hidden: false, featured: false, history: [value], ...extra,
  });
  return {
    MetricsConfigError,
    loadWikiMetrics: vi.fn(async () => ({
      enabled: true,
      source: "care",
      sourceLabel: "Care analytics — Big Wedge",
      mode: "monthly",
      period: "2026-11",
      previousPeriod: "2026-10",
      capturedAt: "2026-12-01T09:00:00.000Z",
      metrics: [
        metric("users", "Users", 1200, { featured: true }),
        metric("mrr", "MRR", 39.75, { money: true }),
        metric("debug_count", "Debug count", 3, { hidden: true }),
      ],
      historyPeriods: ["2026-11"],
      needsRefresh: true,
      monthToDate: null,
      apiEndpoint: null,
      hasApiToken: true,
    })),
    listWikiMetricEndpoints: vi.fn(async () => [
      { serverUrl: "https://api.wedge.golf", serverLabel: "Prod", path: "/v1/stats", summary: "Stats", auth: true },
    ]),
    refreshWikiMetrics: vi.fn(async (clientId: string, _now: Date, opts: unknown) => {
      state.calls.push(["refreshWikiMetrics", clientId, opts]);
      return { source: "care", fetched: ["2026-12"], failed: [{ period: "2026-11", error: "HTTP 500" }] };
    }),
    setWikiMetricsConfig: vi.fn(async (clientId: string, patch: unknown) => {
      if (state.metricsError) throw new MetricsConfigError(state.metricsError);
      state.calls.push(["setWikiMetricsConfig", clientId, patch]);
    }),
  };
});

vi.mock("@/server/milestones", () => ({
  listMilestones: vi.fn(async (_u: unknown, clientId: string) => state.milestones[clientId] ?? []),
  createMilestone: vi.fn(async (_u: unknown, input: Record<string, unknown>) => {
    state.calls.push(["createMilestone", input]);
    return { id: "m-new", description: null, color: null, ...input, date: `${input.date}T00:00:00.000Z` };
  }),
  updateMilestone: vi.fn(async (_u: unknown, id: string, patch: Record<string, unknown>) => {
    state.calls.push(["updateMilestone", id, patch]);
    return { id, name: "Beta", date: "2027-02-01T00:00:00.000Z", ...patch };
  }),
  deleteMilestone: vi.fn(async (_u: unknown, id: string) => void state.calls.push(["deleteMilestone", id])),
}));

vi.mock("@/server/feature-blocks", () => ({
  listFeatureBlocks: vi.fn(async (_u: unknown, clientId: string) =>
    clientId === "cwedge01"
      ? [
          { id: "fb1", clientId, name: "Build", startDate: "2027-01-04T00:00:00.000Z", endDate: "2027-02-26T00:00:00.000Z", taskCount: 4, doneCount: 1, progress: 25 },
          { id: "fb2", clientId, name: "Later", startDate: null, endDate: null, taskCount: 0, doneCount: 0, progress: 0 },
        ]
      : [],
  ),
}));

import { buildPlanningTools } from "@/server/mcp/planning-tools";
import type { EffectiveUser } from "@/server/auth/effective-user";

const textResult = (payload: unknown, summary?: string) => ({
  content: [{ type: "text" as const, text: `${summary ?? ""}\n${JSON.stringify(payload)}` }],
});
const CLIENTS: Record<string, { id: string; slug: string; name: string }> = {
  wedge: { id: "cwedge01", slug: "wedge", name: "Big Wedge Golf" },
  fellas: { id: "cfellas01", slug: "fellas", name: "Fellas Loaded" },
};
const resolveClient = async (_u: EffectiveUser, ref: string) => {
  const c = CLIENTS[ref];
  if (!c) throw new Error(`No client "${ref}"`);
  return c;
};
const tools = buildPlanningTools({ resolveClient, textResult });
const tool = (name: string) => {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
};

const user = (over: Partial<EffectiveUser> = {}): EffectiveUser => ({
  id: "u1", email: "dan@gitwork.co.uk", name: "Dan", avatarUrl: null, role: "SUPER_ADMIN",
  permissions: [], workspaceId: "w", membershipId: "m", ...over,
});
const admin = user();
const developer = user({ role: "DEVELOPER", permissions: ["seeAllClients"] });
const guest = user({ role: "GUEST", permissions: ["clients.manage", "seeAllClients"] });
const text = (r: { content: { text: string }[] }) => r.content[0].text;
const json = (r: { content: { text: string }[] }) => JSON.parse(text(r).slice(text(r).lastIndexOf("\n") + 1));
const called = (fn: string) => state.calls.filter((c) => c[0] === fn);

const launch = {
  id: "est-1",
  title: "Launch",
  summary: null,
  startDate: "2027-01-04",
  teamSizes: [1, 2],
  recommendedTeam: 2,
  coordination: "TYPICAL",
  contingencyPct: 20,
  phases: [
    { id: "p1", name: "Design", effortDays: 5, maxDevs: 1 },
    { id: "p2", name: "Build", effortDays: 20, maxDevs: null },
  ],
  orderKey: 0,
  updatedAt: "2026-12-01T00:00:00.000Z",
};
const pie = { id: "b-pie", kind: "pie", title: "Platforms", caption: "By installs", unit: "%", createdAt: "", updatedAt: "",
  points: [{ id: "x1", label: "iOS", value: 60, color: "blue", note: null }, { id: "x2", label: "Android", value: 40, color: "violet", note: null }] };

beforeEach(() => {
  state.calls = [];
  state.metricsError = null;
  state.estimates = { cwedge01: [{ ...launch }], cfellas01: [] };
  state.estimatesEnabled = { cwedge01: false, cfellas01: true };
  state.boards = { cwedge01: [{ ...pie }], cfellas01: [] };
  state.milestones = { cwedge01: [{ id: "ms-1", clientId: "cwedge01", name: "Beta", date: "2027-02-01T00:00:00.000Z", description: "Store beta", color: null }], cfellas01: [] };
});

describe("estimates", () => {
  it("lists with the wiki's own figures, and says when the client can't see them", async () => {
    const out = await tool("list_estimates").handler(developer, { client: "wedge" });
    expect(text(out)).toContain("The Estimates section is off");
    expect(text(out)).toMatch(/Launch: .* with 2 developers, finishing .*2027/);
    expect(json(out).estimates[0].readout.plans.map((p: { team: number }) => p.team)).toEqual([1, 2]);
  });

  it("gets one by title, phase by phase", async () => {
    const out = json(await tool("get_estimate").handler(admin, { client: "wedge", estimate: "launch" }));
    expect(out.id).toBe("est-1");
    expect(out.readout.plans[0].phases.map((p: { name: string }) => p.name)).toEqual(["Design", "Build"]);
    expect(out.readout.startAgreed).toBe(true);
  });

  it("creates with the editor's defaults and mints phase ids", async () => {
    await tool("create_estimate").handler(admin, { client: "fellas", title: "MVP", phases: [{ name: "Build", effortDays: 30 }] });
    const [, clientId, input] = called("createWikiEstimate")[0] as [string, string, Record<string, unknown>];
    expect(clientId).toBe("cfellas01");
    expect(input).toMatchObject({
      title: "MVP", teamSizes: [1, 2, 3, 4], recommendedTeam: 2, coordination: "TYPICAL", contingencyPct: 20,
      phases: [{ id: "phase-1", name: "Build", effortDays: 30, maxDevs: null }],
    });
  });

  it("updates only what's passed, keeping the phases", async () => {
    await tool("update_estimate").handler(admin, { client: "wedge", estimate: "est-1", title: "Launch v2" });
    const [, , id, input] = called("updateWikiEstimate")[0] as [string, string, string, Record<string, unknown>];
    expect(id).toBe("est-1");
    expect(input).toMatchObject({ title: "Launch v2", teamSizes: [1, 2], contingencyPct: 20 });
    expect(input.phases).toEqual(launch.phases);
  });

  it("deletes", async () => {
    const out = await tool("delete_estimate").handler(admin, { client: "wedge", estimate: "Launch" });
    expect(text(out)).toContain('Removed "Launch" from Big Wedge Golf');
    expect(called("deleteWikiEstimate")).toEqual([["deleteWikiEstimate", "cwedge01", "est-1"]]);
  });

  it("an estimate from another client is not found, and nothing is written", async () => {
    await expect(tool("update_estimate").handler(admin, { client: "fellas", estimate: "est-1", title: "Hijack" })).rejects.toThrow(
      /No estimate "est-1" on Fellas Loaded/,
    );
    await expect(tool("delete_estimate").handler(admin, { client: "fellas", estimate: "est-1" })).rejects.toThrow(/No estimate/);
    await expect(tool("get_estimate").handler(admin, { client: "fellas", estimate: "est-1" })).rejects.toThrow(/No estimate/);
    expect(called("updateWikiEstimate")).toEqual([]);
    expect(called("deleteWikiEstimate")).toEqual([]);
  });

  it("writes need 'Manage clients', and never an external role", async () => {
    const args = { client: "wedge", title: "MVP", phases: [{ name: "Build", effortDays: 3 }] };
    await expect(tool("create_estimate").handler(guest, args)).rejects.toThrow(/Gitwork team/);
    await expect(tool("create_estimate").handler(developer, args)).rejects.toThrow(/permission/);
    await expect(tool("list_estimates").handler(guest, { client: "wedge" })).rejects.toThrow(/Gitwork team/);
    expect(called("createWikiEstimate")).toEqual([]);
  });

  it("the validator still applies", async () => {
    await expect(
      tool("create_estimate").handler(admin, { client: "wedge", title: "MVP", phases: [{ name: "Build", effortDays: 0 }] }),
    ).rejects.toThrow(/Effort must be more than zero/);
  });
});

describe("charts", () => {
  it("lists and gets", async () => {
    expect(text(await tool("list_charts").handler(developer, { client: "wedge" }))).toContain("Platforms: pie chart, 2 values.");
    const board = json(await tool("get_chart").handler(developer, { client: "wedge", chart: "platforms" }));
    expect(board.points).toHaveLength(2);
  });

  it("creates, needing a type and a title", async () => {
    await expect(tool("upsert_chart").handler(admin, { client: "wedge", title: "No type" })).rejects.toThrow(/type and a title/);
    await tool("upsert_chart").handler(admin, { client: "wedge", type: "BAR", title: "Sessions", points: [{ label: "Mon", value: 3 }] });
    expect(called("createInsightBoard")[0][2]).toMatchObject({ type: "BAR", title: "Sessions", points: [{ label: "Mon", value: 3 }] });
  });

  it("a rename keeps the values; a negative slice is refused", async () => {
    await tool("upsert_chart").handler(admin, { client: "wedge", chart: "b-pie", title: "Platform split" });
    const [, , id, input] = called("updateInsightBoard")[0] as [string, string, string, Record<string, unknown>];
    expect(id).toBe("b-pie");
    expect(input).toMatchObject({ type: "PIE", title: "Platform split", caption: "By installs", valueUnit: "%" });
    expect(input.points).toEqual([
      { label: "iOS", value: 60, color: "blue", note: null },
      { label: "Android", value: 40, color: "violet", note: null },
    ]);
    await expect(
      tool("upsert_chart").handler(admin, { client: "wedge", chart: "b-pie", points: [{ label: "Web", value: -1 }] }),
    ).rejects.toThrow(/cannot be negative/);
  });

  it("a chart from another client is not found, and nothing is written", async () => {
    await expect(tool("upsert_chart").handler(admin, { client: "fellas", chart: "b-pie", title: "x" })).rejects.toThrow(/No chart "b-pie"/);
    await expect(tool("delete_chart").handler(admin, { client: "fellas", chart: "b-pie" })).rejects.toThrow(/No chart/);
    expect(called("updateInsightBoard")).toEqual([]);
    expect(called("deleteInsightBoard")).toEqual([]);
  });

  it("deletes; writers need 'Manage clients'", async () => {
    await expect(tool("delete_chart").handler(developer, { client: "wedge", chart: "b-pie" })).rejects.toThrow(/permission/);
    await expect(tool("delete_chart").handler(guest, { client: "wedge", chart: "b-pie" })).rejects.toThrow(/Gitwork team/);
    await tool("delete_chart").handler(admin, { client: "wedge", chart: "Platforms" });
    expect(called("deleteInsightBoard")).toEqual([["deleteInsightBoard", "cwedge01", "b-pie"]]);
  });
});

describe("metrics", () => {
  it("shows the figures with hidden ones flagged, and endpoints only to managers", async () => {
    const asAdmin = await tool("get_metrics").handler(admin, { client: "wedge" });
    expect(text(asAdmin)).toContain("3 figures for 2026-11 from Care analytics — Big Wedge, read 2026-12-01; 1 hidden from the client");
    expect(text(asAdmin)).toContain("Due a refresh");
    expect(json(asAdmin).endpoints).toHaveLength(1);
    const asDev = json(await tool("get_metrics").handler(developer, { client: "wedge" }));
    expect(asDev.endpoints).toBeUndefined();
    // No money gate of its own: MRR is the client's own figure, shown to them in their wiki.
    expect(asDev.metrics.map((m: { key: string }) => m.key)).toContain("mrr");
    expect(JSON.stringify(asDev)).not.toMatch(/apiToken"|Cipher/);
    await expect(tool("get_metrics").handler(guest, { client: "wedge" })).rejects.toThrow(/Gitwork team/);
  });

  it("changes settings, passing only what was given", async () => {
    const out = await tool("update_metrics_settings").handler(admin, { client: "wedge", hiddenKeys: ["debug_count"], featuredKeys: ["users"] });
    expect(called("setWikiMetricsConfig")).toEqual([["setWikiMetricsConfig", "cwedge01", { hiddenKeys: ["debug_count"], featuredKeys: ["users"] }]]);
    expect(text(out)).toContain("1 metric hidden from the client, 1 featured");
  });

  it("says why an endpoint was refused, and refuses an empty change and non-managers", async () => {
    state.metricsError = "That endpoint is not a GET endpoint on this client's API Docs page.";
    await expect(
      tool("update_metrics_settings").handler(admin, { client: "wedge", apiEndpoint: { serverUrl: "https://evil.test", path: "/x" } }),
    ).rejects.toThrow(/not a GET endpoint/);
    await expect(tool("update_metrics_settings").handler(admin, { client: "wedge" })).rejects.toThrow(/Nothing to change/);
    await expect(tool("update_metrics_settings").handler(developer, { client: "wedge", enabled: false })).rejects.toThrow(/permission/);
    await expect(tool("update_metrics_settings").handler(guest, { client: "wedge", enabled: false })).rejects.toThrow(/Gitwork team/);
  });

  it("refreshes now, forced, and reports what failed", async () => {
    const out = await tool("refresh_metrics").handler(admin, { client: "wedge" });
    expect(called("refreshWikiMetrics")).toEqual([["refreshWikiMetrics", "cwedge01", { force: true }]]);
    expect(text(out)).toContain("Read 2026-12 for Big Wedge Golf. 2026-11 failed: HTTP 500");
    await expect(tool("refresh_metrics").handler(developer, { client: "wedge" })).rejects.toThrow(/permission/);
  });
});

describe("timeline", () => {
  it("returns rows and milestones", async () => {
    const out = await tool("get_timeline").handler(developer, { client: "wedge" });
    expect(text(out)).toContain("Big Wedge Golf — 2 rows (1 with dates), 1 milestone");
    expect(json(out).milestones[0].name).toBe("Beta");
  });

  it("adds a milestone on the resolved client", async () => {
    await expect(tool("upsert_milestone").handler(developer, { client: "wedge", name: "Launch" })).rejects.toThrow(/name and a date/);
    const out = await tool("upsert_milestone").handler(developer, { client: "wedge", name: "Launch", date: "2027-03-01" });
    expect(called("createMilestone")[0][1]).toEqual({ clientId: "cwedge01", name: "Launch", date: "2027-03-01" });
    expect(text(out)).toContain('Added milestone "Launch" on 2027-03-01 to Big Wedge Golf');
  });

  it("updates by name; '' clears the description", async () => {
    await tool("upsert_milestone").handler(developer, { client: "wedge", milestone: "beta", date: "2027-02-08", description: "" });
    expect(called("updateMilestone")).toEqual([["updateMilestone", "ms-1", { date: "2027-02-08", description: null }]]);
  });

  it("a milestone from another client is not found, and nothing is written", async () => {
    await expect(tool("upsert_milestone").handler(admin, { client: "fellas", milestone: "ms-1", name: "x" })).rejects.toThrow(
      /No milestone "ms-1" on Fellas Loaded/,
    );
    await expect(tool("delete_milestone").handler(admin, { client: "fellas", milestone: "ms-1" })).rejects.toThrow(/No milestone/);
    expect(called("updateMilestone")).toEqual([]);
    expect(called("deleteMilestone")).toEqual([]);
  });

  it("deletes; never for an external role", async () => {
    await expect(tool("delete_milestone").handler(guest, { client: "wedge", milestone: "ms-1" })).rejects.toThrow(/Gitwork team/);
    await tool("delete_milestone").handler(developer, { client: "wedge", milestone: "ms-1" });
    expect(called("deleteMilestone")).toEqual([["deleteMilestone", "ms-1"]]);
  });
});
