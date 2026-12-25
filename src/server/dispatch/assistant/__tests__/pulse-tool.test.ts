import { beforeEach, describe, expect, it, vi } from "vitest";

/** pulse_findings (§475): the client's own latest scan, by the Findings tab's rules, for people with Pulse. */

const findMany = vi.hoisted(() => vi.fn());
const findUniqueOrThrow = vi.hoisted(() => vi.fn());
const getFindingStates = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: { pulseScan: { findMany, findUniqueOrThrow } } }));
vi.mock("../scope", () => ({ assertStillAllowed: vi.fn() }));
vi.mock("@/server/pulse-findings", () => ({ getFindingStates }));
vi.mock("@/server/pulse-project-access", () => ({ projectViewer: async (u: { id: string }) => ({ userId: u.id, clientIds: ["c1"] }) }));

const { runTool, DISPATCH_TOOLS } = await import("../tools");
const { sourceOfTool } = await import("@/lib/dispatch/sources");
const { COMPANY_TOOLS } = await import("@/lib/dispatch/company");

const scope = (permissions: string[]) => ({
  user: { id: "u", name: "Syed", email: "s@x.test", role: "DEVELOPER", permissions, workspaceId: "ws", membershipId: "m" },
  client: { id: "c1", name: "Acme", slug: "acme" }, surface: "web", canSeeMoney: false, isAdmin: false, documentTypes: [],
}) as unknown as Parameters<typeof runTool>[0];
const ctx = { conversationId: "c", imagesLeft: 3 };
const row = (id: string, projectName: string, inputUrl: string, at: string) => ({ id, projectName, inputUrl, inputGithubRepo: null, createdAt: new Date(at) });
const check = (checkKey: string, status: string) => ({ checkKey, label: checkKey, category: "Security", status, detail: `saw ${checkKey}`, evidence: null, confidence: "HIGH", trustBucket: "CONFIRMED" });

beforeEach(() => {
  vi.clearAllMocks();
  findMany.mockResolvedValue([
    row("s3", "Acme site", "https://acme.test", "2026-12-20"),
    row("s2", "Acme app", "https://app.acme.test", "2026-12-10"),
    row("s1", "Acme site", "https://acme.test", "2026-11-01"),
  ]);
  findUniqueOrThrow.mockResolvedValue({
    healthScore: 71,
    scoreBreakdown: { gate: { decision: "BLOCKED" } },
    checks: [check("supabase_rls_enforced", "FAIL"), check("x_frame_options", "WARN"), check("csp_frame_ancestors", "WARN"), check("ssl_valid", "PASS"), check("csp_header", "WARN")],
  });
  getFindingStates.mockResolvedValue({ states: [{ checkKey: "csp_header", decision: "ACCEPTED_RISK", note: null, taskId: null, decidedByName: null, decidedAt: null }], tasks: [] });
});

describe("pulse_findings", () => {
  it("is offered once, as a Foundry tool, and not in a whole-company chat", () => {
    expect(DISPATCH_TOOLS.filter((t) => t.name === "pulse_findings")).toHaveLength(1);
    expect(sourceOfTool("pulse_findings")).toBe("foundry");
    expect(COMPANY_TOOLS.has("pulse_findings")).toBe(false);
  });

  it("reads only this client's scans, and answers from the newest", async () => {
    const out = await runTool(scope(["pulse"]), "pulse_findings", {}, ctx);
    expect(findMany.mock.calls[0]![0].where).toMatchObject({ workspaceId: "ws", clientId: "c1" });
    expect(findUniqueOrThrow.mock.calls[0]![0].where).toEqual({ id: "s3" });
    // As the person asking, so a project they don't share gives them none of the team's decisions.
    expect(getFindingStates).toHaveBeenCalledWith("s3", { userId: "u", clientIds: ["c1"] });
    expect(out.text).toContain("Score 71/100");
    expect(out.text).toContain("Release decision: BLOCKED");
    expect(out.text).toContain("Other scanned projects: Acme app.");
    expect(out.sources).toEqual([expect.objectContaining({ href: "/app/pulse/s3" })]);
  });

  it("one problem is one line, with why and how to fix it, and a dismissed one is not open", async () => {
    const { text } = await runTool(scope(["pulse"]), "pulse_findings", {}, ctx);
    expect(text).toContain("Open 2, on the board 0, dismissed 1");
    expect(text).toMatch(/Fix first \(1\):[\s\S]*Why: [\s\S]*Fix: /);
    expect(text).not.toContain("saw csp_header");
  });

  it("another project by name, and a miss names what there is", async () => {
    await runTool(scope(["pulse"]), "pulse_findings", { project: "app.acme" }, ctx);
    expect(findUniqueOrThrow.mock.calls[0]![0].where).toEqual({ id: "s2" });
    expect((await runTool(scope(["pulse"]), "pulse_findings", { project: "nope" }, ctx)).text).toContain("Scanned: Acme site, Acme app");
  });

  it("someone without Pulse is told so, and nothing is read", async () => {
    const out = await runTool(scope([]), "pulse_findings", {}, ctx);
    expect(out.isError).toBe(true);
    expect(findMany).not.toHaveBeenCalled();
  });
});
