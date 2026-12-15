/**
 * The AI budget gate (§376): the hard stop covers every AI call, not only Dispatch. Off by
 * default, stops at spend >= budget, fails open when spend can't be read, caches its answer a
 * minute, and `fromError` turns its refusal into a 402 with the plain message.
 *
 * Also the spend it measures: Anthropic's billed figure (or estimate) plus every other paid
 * provider's estimate, never a self-hosted LOCAL model.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const findUnique = vi.fn<(args: unknown) => Promise<unknown>>();
const aggregate = vi.fn<(args: { where: Record<string, unknown> }) => Promise<{ _sum: { costUsd: number | null } }>>();
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: { findUnique: (a: unknown) => findUnique(a) },
    aiUsageLog: { aggregate: (a: { where: Record<string, unknown> }) => aggregate(a) },
    aiResponseCache: { findUnique: async () => null, upsert: async () => null },
  },
}));

const adminKey = vi.fn<() => Promise<string | null>>();
const billedSince = vi.fn<() => Promise<{ usd: number; through: Date } | null>>();
vi.mock("@/server/ai-cost", () => ({
  anthropicAdminKey: () => adminKey(),
  anthropicBilledSince: () => billedSince(),
}));

const gate = await import("../ai-budget-gate");
const budget = await import("../dispatch/assistant/budget");
const { fromError } = await import("@/lib/api-response");

const NOW = new Date("2026-12-15T12:00:00Z");

/** What each kind of aggregate returns, recognised by its where clause. */
function spendByKind(costs: { anthropic: number; other: number; dispatch: number }) {
  aggregate.mockImplementation(async ({ where }) => {
    const and = JSON.stringify(where.AND ?? []);
    // Every read leaves LOCAL out.
    expect(and).toContain('"LOCAL"');
    if (and.includes('"module":"DISPATCH"')) return { _sum: { costUsd: costs.dispatch } };
    if (and.includes('{"NOT":{"provider":{"equals":"anthropic"')) return { _sum: { costUsd: costs.other } };
    if (and.includes('{"provider":{"equals":"anthropic"')) return { _sum: { costUsd: costs.anthropic } };
    throw new Error(`unexpected aggregate ${and}`);
  });
}

function workspace(config: Record<string, unknown>) {
  findUnique.mockResolvedValue({ dispatchConfig: config, anthropicAdminApiKey: null });
}

beforeEach(() => {
  findUnique.mockReset();
  aggregate.mockReset();
  adminKey.mockReset().mockResolvedValue(null);
  billedSince.mockReset().mockResolvedValue(null);
  gate.clearAiBudgetCache();
});
afterEach(() => vi.restoreAllMocks());

describe("budgetStatus counts every provider (§376)", () => {
  it("without an Admin key: Anthropic's estimate plus every other paid provider's", async () => {
    workspace({ budgetUsd: 100 });
    spendByKind({ anthropic: 40, other: 25.5, dispatch: 3 });
    const s = await budget.budgetStatus("ws1", NOW);
    expect(s.spentUsd).toBe(65.5);
    expect(s.otherProvidersUsd).toBe(25.5);
    expect(s.dispatchUsd).toBe(3);
    expect(s.source).toBe("estimate");
  });

  it("with Anthropic's billing: billed + today's Anthropic estimate + other providers for the period", async () => {
    workspace({ budgetUsd: 100 });
    adminKey.mockResolvedValue("sk-ant-admin");
    billedSince.mockResolvedValue({ usd: 50, through: new Date("2026-12-15T00:00:00Z") });
    spendByKind({ anthropic: 2, other: 10, dispatch: 1 });
    const s = await budget.budgetStatus("ws1", NOW);
    expect(s.spentUsd).toBe(62);
    expect(s.source).toBe("anthropic");
    // Today's Anthropic estimate is read from the billed-through point; the others from the period start.
    const anthropicRead = aggregate.mock.calls.find(([a]) => JSON.stringify(a.where.AND).includes('{"provider":{"equals":"anthropic"'));
    const otherRead = aggregate.mock.calls.find(([a]) => JSON.stringify(a.where.AND).includes('{"NOT":{"provider":{"equals":"anthropic"'));
    expect((anthropicRead![0].where.createdAt as { gte: Date }).gte.toISOString()).toBe("2026-12-15T00:00:00.000Z");
    expect((otherRead![0].where.createdAt as { gte: Date }).gte.toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });

  it("spendTotal adds the three parts, to the cent", () => {
    expect(budget.spendTotal(null, 1.005, 2)).toBe(3.01);
    expect(budget.spendTotal(10, 0, 0)).toBe(10);
    expect(budget.spendTotal(10, 1.25, 3.5)).toBe(14.75);
  });
});

describe("the gate", () => {
  it("is null with the stop off (the default), without reading spend", async () => {
    workspace({ budgetUsd: 1 });
    expect(await gate.aiBudgetStop("ws1", NOW)).toBeNull();
    expect(aggregate).not.toHaveBeenCalled();
  });

  it("lets AI run under the budget and stops it at the budget", async () => {
    workspace({ budgetUsd: 100, budgetHardStop: true });
    spendByKind({ anthropic: 60, other: 39.99, dispatch: 0 });
    expect(await gate.aiBudgetStop("ws1", NOW)).toBeNull();

    gate.clearAiBudgetCache();
    spendByKind({ anthropic: 60, other: 40, dispatch: 0 });
    const message = await gate.aiBudgetStop("ws1", NOW);
    expect(message).toMatch(/Foundry's AI is paused for this business/);
    expect(message).toMatch(/\$100\.00 of \$100\.00/);
    expect(message).toMatch(/Dispatch → Settings/);
    await expect(gate.assertAiBudget("ws1", NOW)).rejects.toBeInstanceOf(gate.AiBudgetStoppedError);
  });

  it("counts another provider's spend towards the stop: a business on OpenAI is stopped too", async () => {
    workspace({ budgetUsd: 50, budgetHardStop: true });
    spendByKind({ anthropic: 0, other: 51, dispatch: 0 });
    expect(await gate.aiBudgetStop("ws1", NOW)).toMatch(/paused/);
  });

  it("fails open when spend can't be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    workspace({ budgetUsd: 100, budgetHardStop: true });
    aggregate.mockRejectedValue(new Error("database unavailable"));
    expect(await gate.aiBudgetStop("ws1", NOW)).toBeNull();
    await expect(gate.assertAiBudget("ws2", NOW)).resolves.toBeUndefined();
  });

  it("fails open when the workspace can't be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    findUnique.mockRejectedValue(new Error("boom"));
    expect(await gate.aiBudgetStop("ws1", NOW)).toBeNull();
  });

  it("caches its answer a minute per business, then reads again", async () => {
    workspace({ budgetUsd: 100, budgetHardStop: true });
    spendByKind({ anthropic: 150, other: 0, dispatch: 0 });
    expect(await gate.aiBudgetStop("ws1", NOW)).not.toBeNull();
    const reads = findUnique.mock.calls.length;

    // Within the minute: no new reads, same answer, even though the budget was raised.
    workspace({ budgetUsd: 1000, budgetHardStop: true });
    expect(await gate.aiBudgetStop("ws1", new Date(NOW.getTime() + 59_000))).not.toBeNull();
    expect(findUnique.mock.calls.length).toBe(reads);

    // After it: read again, and the raised budget lets AI run.
    expect(await gate.aiBudgetStop("ws1", new Date(NOW.getTime() + gate.AI_BUDGET_CACHE_MS))).toBeNull();
    expect(findUnique.mock.calls.length).toBeGreaterThan(reads);
  });

  it("clearAiBudgetCache makes a saved change apply at once", async () => {
    workspace({ budgetUsd: 100, budgetHardStop: true });
    spendByKind({ anthropic: 150, other: 0, dispatch: 0 });
    expect(await gate.aiBudgetStop("ws1", NOW)).not.toBeNull();
    workspace({ budgetUsd: 100, budgetHardStop: false });
    gate.clearAiBudgetCache("ws1");
    expect(await gate.aiBudgetStop("ws1", NOW)).toBeNull();
  });

  it("background jobs skip quietly, logging once per job, business and period", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    workspace({ budgetUsd: 100, budgetHardStop: true });
    spendByKind({ anthropic: 150, other: 0, dispatch: 0 });
    expect(await gate.skipForAiBudget("ws-skip", "foreman", NOW)).toBe(true);
    expect(await gate.skipForAiBudget("ws-skip", "foreman", NOW)).toBe(true);
    expect(info).toHaveBeenCalledTimes(1);
    workspace({ budgetUsd: 100 });
    gate.clearAiBudgetCache();
    expect(await gate.skipForAiBudget("ws-skip", "foreman", NOW)).toBe(false);
  });

  it("stopApplies: on, a budget set, and spend at or over it", () => {
    expect(gate.stopApplies(false, 500, 100)).toBe(false);
    expect(gate.stopApplies(true, 99.99, 100)).toBe(false);
    expect(gate.stopApplies(true, 100, 100)).toBe(true);
    expect(gate.stopApplies(true, 5, 0)).toBe(false);
  });
});

describe("fromError and the refusal", () => {
  it("maps AiBudgetStoppedError to a 402 with the plain message, not a 500", async () => {
    const err = new gate.AiBudgetStoppedError("Foundry's AI is paused for this business.");
    const res = fromError(err);
    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({ error: "Foundry's AI is paused for this business." });
  });

  it("isAiBudgetStopped recognises the refusal and nothing else", () => {
    expect(gate.isAiBudgetStopped(new gate.AiBudgetStoppedError("x"))).toBe(true);
    expect(gate.isAiBudgetStopped(new Error("x"))).toBe(false);
    expect(gate.isAiBudgetStopped(null)).toBe(false);
  });
});
