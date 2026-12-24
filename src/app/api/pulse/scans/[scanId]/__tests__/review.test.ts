// Who may start an AI code review, and who may read one.
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: null as Record<string, unknown> | null,
  scan: null as Record<string, unknown> | null,
  review: null as Record<string, unknown> | null,
  claimed: true,
  key: "k" as string | null,
  after: [] as Array<() => unknown>,
}));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: (fn: () => unknown) => { state.after.push(fn); } }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/server/auth/effective-user", async (orig) => ({
  ...(await orig<typeof import("@/server/auth/effective-user")>()),
  getEffectiveUserOrNull: vi.fn(async () => state.user),
}));
const requireScanAccess = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/server/pulse", () => ({ requireScanAccess, getPulseScan: vi.fn(async () => state.scan) }));
vi.mock("@/server/workspaces/scope", () => ({ workspaceIdForRequest: vi.fn(async () => "ws1") }));
vi.mock("@/lib/prisma", () => ({ prisma: { workspace: { findUniqueOrThrow: vi.fn(async () => ({ id: "ws1" })) } } }));
vi.mock("@/server/ai-provider", async (orig) => ({ ...(await orig<typeof import("@/server/ai-provider")>()), resolveAiConfig: () => ({ provider: "ANTHROPIC", apiKey: state.key, model: "m", baseUrl: null }) }));
const assertAiBudget = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/server/ai-budget-gate", () => ({ assertAiBudget }));
const runPulseReview = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/server/pulse-review/run", () => ({ runPulseReview, newReview: (repo: string) => ({ status: "RUNNING", repo, findings: [] }) }));
vi.mock("@/server/pulse-review/store", () => ({ claimReview: vi.fn(async () => state.claimed), readReview: vi.fn(async () => state.review) }));

import { GET, POST } from "../review/route";

const ctx = () => ({ params: Promise.resolve({ scanId: "s1" }) });
const req = () => new Request("https://x.test/api", { method: "POST", body: "{}" }) as never;
const user = (role: string, permissions: string[] = []) => ({ id: "u1", role, permissions, workspaceId: "ws1" });

beforeEach(() => {
  Object.assign(state, { user: user("SUPER_ADMIN"), review: null, claimed: true, key: "k", after: [], scan: { id: "s1", workspaceId: "ws1", status: "COMPLETED", inputGithubRepo: "a/b" } });
  runPulseReview.mockClear();
  assertAiBudget.mockReset().mockResolvedValue(undefined);
  requireScanAccess.mockReset().mockResolvedValue(undefined);
});

describe("starting a review", () => {
  it.each([[["pulse.manage"]], [["ai.generate"]], [[]]])("needs both grants, not only %j", async (permissions) => {
    state.user = user("DEVELOPER", permissions as string[]);
    expect((await POST(req(), ctx())).status).toBe(403);
    expect(state.after).toHaveLength(0);
  });
  it("starts in the background for someone who holds both", async () => {
    state.user = user("DEVELOPER", ["pulse.manage", "ai.generate"]);
    const res = await POST(req(), ctx());
    expect(res.status).toBe(202);
    expect((await res.json()).review.status).toBe("RUNNING");
    await state.after[0]();
    expect(runPulseReview).toHaveBeenCalledWith(expect.objectContaining({ scanId: "s1", workspaceId: "ws1", userId: "u1", repoInput: "a/b" }));
  });
  it("tells the run a guest may only read public code, and that a colleague may read any", async () => {
    for (const [role, publicOnly] of [["GUEST", true], ["DEVELOPER", false]] as const) {
      state.user = user(role, ["pulse.manage", "ai.generate"]);
      state.after = [];
      await POST(req(), ctx());
      await state.after[0]();
      expect(runPulseReview).toHaveBeenLastCalledWith(expect.objectContaining({ publicOnly }));
    }
  });
  it("is refused on a scan they cannot see", async () => {
    requireScanAccess.mockRejectedValue(Object.assign(new Error("Scan not found."), { status: 404 }));
    expect((await POST(req(), ctx())).status).toBe(404);
    expect(state.after).toHaveLength(0);
  });
  it.each([
    ["one already running", () => { state.claimed = false; }, 409],
    ["a website scan", () => { state.scan!.inputGithubRepo = null; }, 400],
    ["an unfinished scan", () => { state.scan!.status = "RUNNING"; }, 400],
    ["no AI key", () => { state.key = null; }, 400],
    ["a used-up AI budget", () => { assertAiBudget.mockRejectedValue(Object.assign(new Error("paused"), { status: 402 })); }, 402],
  ])("refuses with %s", async (_n, set, status) => {
    set();
    expect((await POST(req(), ctx())).status).toBe(status);
    expect(state.after).toHaveLength(0);
  });
});

describe("reading a review", () => {
  const review = (privateRepo: boolean | null) => ({ status: "COMPLETED", privateRepo, findings: [{ quote: "secret code" }] });
  it("needs sight of the scan", async () => {
    requireScanAccess.mockRejectedValue(Object.assign(new Error("Scan not found."), { status: 404 }));
    expect((await GET(req(), ctx())).status).toBe(404);
  });
  it.each([[true, false], [null, false], [false, true]])("shows a guest the code only when the repository is public (private: %s)", async (priv, shown) => {
    state.user = user("GUEST");
    state.review = review(priv);
    const body = await (await GET(req(), ctx())).json();
    expect(Boolean(body.review)).toBe(shown);
    if (!shown) expect(JSON.stringify(body)).not.toContain("secret code");
  });
  it("shows the team a private one", async () => {
    state.review = review(true);
    expect((await (await GET(req(), ctx())).json()).review.findings).toHaveLength(1);
  });
});
