// Storage for Pulse findings (src/server/pulse-findings.ts), against an in-memory database.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { GUIDANCE } from "@/server/pulse-checks/guidance";

const db = vi.hoisted(() => ({
  scan: null as null | Record<string, unknown>,
  scans: [] as Record<string, unknown>[],
  checks: [] as Record<string, unknown>[],
  queries: 0,
  passes: [] as Record<string, unknown>[],
  states: [] as Record<string, unknown>[],
  tasks: [] as Record<string, unknown>[],
  created: [] as Record<string, unknown>[],
  assigned: [] as string[],
}));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
    pulseScan: {
      findUnique: async () => db.scan,
      findMany: async ({ where }: { where: { id?: { in: string[] } } }) => { db.queries++; return where.id ? db.scans.filter((s) => where.id!.in.includes(s.id as string)) : db.scans; },
    },
    pulseScanCheck: {
      findMany: async ({ where }: { where: { scanId?: { in: string[] }; checkKey?: { in: string[] } } }) => {
        db.queries++;
        if (where.scanId) return db.checks.filter((c) => where.scanId!.in.includes(c.scanId as string));
        // Passes after a decision: rows carry their scan, as the select asks.
        return db.passes.filter((p) => where.checkKey!.in.includes(p.checkKey as string));
      },
    },
    pulseFindingState: {
      findMany: async ({ where }: { where: { targetKey: { in: string[] } } }) => { db.queries++; return db.states.filter((s) => where.targetKey.in.includes(s.targetKey as string)); },
      upsert: async ({ where, create, update }: { where: { workspaceId_targetKey_checkKey: { targetKey: string; checkKey: string } }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const k = where.workspaceId_targetKey_checkKey;
        const i = db.states.findIndex((s) => s.targetKey === k.targetKey && s.checkKey === k.checkKey);
        if (i >= 0) db.states[i] = { ...db.states[i], ...update };
        else db.states.push({ ...create });
      },
    },
    task: {
      findMany: async ({ where }: { where: { id?: { in: string[] }; clientId?: { in: string[] } } }) => {
        db.queries++;
        return where.id ? db.tasks.filter((t) => where.id!.in.includes(t.id as string)) : db.tasks.filter((t) => where.clientId!.in.includes(t.clientId as string));
      },
    },
    user: { findMany: async () => [{ id: "u1", name: "Dan", email: "d@x" }] },
  },
}));
vi.mock("@/server/tasks", () => ({
  assignedClientIds: async () => db.assigned,
  createTask: async (_u: unknown, input: Record<string, unknown>) => {
    const t = { id: `t${db.tasks.length + 1}`, status: "TODO", title: input.title, clientId: input.clientId, metadata: input.metadata, assignees: [], client: { slug: "acme" } };
    db.tasks.push(t);
    db.created.push(input);
    return t;
  },
}));

import { countOpenFindingsForScans, getFindingStates, issuesForScans, sendFindingToBoard, setFindingDecision } from "@/server/pulse-findings";

const user = { id: "u1", role: "ADMIN", permissions: ["seeAllClients"] } as unknown as Parameters<typeof sendFindingToBoard>[0];

function scan(id: string, clientId: string | null = "c1", createdAt = new Date("2026-10-01")) {
  return {
    id, workspaceId: "ws", clientId, createdAt, inputUrl: "https://www.example.com/", inputGithubRepo: null, projectName: "x",
    checks: [{ checkKey: "csp_header", label: "Content-Security-Policy", category: "Security", status: "FAIL", detail: "none", evidence: null }],
  };
}

function issueScan() {
  const c = (checkKey: string, status: string) => ({ checkKey, label: checkKey, category: "Security", status, detail: "none", evidence: null });
  return { ...scan("s1"), checks: [c("x_frame_options", "FAIL"), c("csp_frame_ancestors", "WARN"), c("ssl_valid", "PASS")] };
}

describe("finding storage", () => {
  beforeEach(() => {
    db.scan = scan("s1");
    db.states = [];
    db.tasks = [];
    db.created = [];
    db.scans = [];
    db.checks = [];
    db.queries = 0;
    db.passes = [];
  });

  it("a decision made on one scan is read back for the next scan of the same project", async () => {
    await setFindingDecision(user, "s1", "csp_header", "ACCEPTED_RISK", "internal tool only");
    db.scan = { ...scan("s2"), inputUrl: "https://example.com" }; // same site, different spelling
    const { states } = await getFindingStates("s2", null);
    expect(states).toEqual([expect.objectContaining({ checkKey: "csp_header", decision: "ACCEPTED_RISK", note: "internal tool only", decidedByName: "Dan" })]);
  });

  it("reopening clears the decision and its note", async () => {
    await setFindingDecision(user, "s1", "csp_header", "FALSE_POSITIVE", "wrong");
    await setFindingDecision(user, "s1", "csp_header", null, "ignored");
    const { states } = await getFindingStates("s1", null);
    expect(states[0]).toMatchObject({ decision: null, note: null });
  });

  it("refuses a check the scan does not have", async () => {
    await expect(setFindingDecision(user, "s1", "not_a_check", "ACCEPTED_RISK", null)).rejects.toThrow(/not part of this scan/);
  });

  it("sending to the board is idempotent: a second send returns the same task", async () => {
    const first = await sendFindingToBoard(user, "s1", "csp_header");
    const second = await sendFindingToBoard(user, "s1", "csp_header");
    expect(first.created).toBe(true);
    expect(second).toEqual({ taskId: first.taskId, created: false });
    expect(db.created).toHaveLength(1);
    expect(db.created[0]).toMatchObject({ clientId: "c1", title: `[Pulse] ${GUIDANCE.get("csp_header")!.problem}`, priority: "HIGH" });
  });

  it("the task and the to-do list say how to fix it in the project's own language", async () => {
    const c = { checkKey: "has_dependabot", label: "Dependabot", category: "Code Quality", status: "WARN", detail: "none", evidence: null };
    const app = { ...scan("s1"), inputUrl: null, inputGithubRepo: "acme/app", techStack: ["Flutter", "Dart"], platform: "CROSS_PLATFORM_MOBILE", checks: [c] };
    db.scan = app;
    db.scans = [app];
    db.checks = [{ ...c, scanId: "s1" }];
    await sendFindingToBoard(user, "s1", "has_dependabot");
    expect(JSON.stringify(db.created[0])).toContain('package-ecosystem: \\\"pub\\\"');
    expect((await issuesForScans(["s1"], null)).get("s1")![0]!.fix).toContain('"pub"');
  });

  it("one decision covers every check of an issue the scan has, and ignores keys it does not", async () => {
    db.scan = issueScan();
    await setFindingDecision(user, "s1", "x_frame_options", "ACCEPTED_RISK", "no login", ["csp_frame_ancestors", "not_a_check"]);
    expect(db.states.map((s) => [s.checkKey, s.decision, s.note])).toEqual([
      ["x_frame_options", "ACCEPTED_RISK", "no login"],
      ["csp_frame_ancestors", "ACCEPTED_RISK", "no login"],
    ]);
  });

  it("an issue several checks found goes to the board as one task, whichever of them was clicked", async () => {
    db.scan = issueScan();
    const first = await sendFindingToBoard(user, "s1", "csp_frame_ancestors");
    expect((await sendFindingToBoard(user, "s1", "x_frame_options"))).toEqual({ taskId: first.taskId, created: false });
    expect(db.created).toHaveLength(1);
    expect(db.states.map((s) => [s.checkKey, s.taskId]).sort()).toEqual([["csp_frame_ancestors", first.taskId], ["x_frame_options", first.taskId]]);
  });

  it("a scan with no client has no board, and says so", async () => {
    db.scan = scan("s1", null);
    await expect(sendFindingToBoard(user, "s1", "csp_header")).rejects.toThrow(/Link this scan to a client/);
  });

  it("a task made with the older '+ Task' button counts as on the board", async () => {
    db.tasks.push({ id: "old", status: "DOING", title: "[Pulse] CSP", clientId: "c1", metadata: { source: "pulse_scan", pulseCheckKey: "csp_header" }, assignees: [], client: { slug: "acme" } });
    const { states, tasks } = await getFindingStates("s1", null);
    expect(states).toEqual([expect.objectContaining({ checkKey: "csp_header", taskId: "old" })]);
    expect(tasks.map((t) => t.id)).toEqual(["old"]);
    expect(tasks[0].clientSlug).toBe("acme");
    expect((await sendFindingToBoard(user, "s1", "csp_header")).created).toBe(false);
  });

  it("a task deleted from the board no longer counts as on it", async () => {
    db.states.push({ workspaceId: "ws", targetKey: "url:example.com", checkKey: "csp_header", taskId: "gone", decision: null });
    const { states } = await getFindingStates("s1", null);
    expect(states[0].taskId).toBeNull();
  });

  it("the Projects list counts open findings per project with the Findings tab's rule, in a fixed number of queries", async () => {
    const mk = (id: string, url: string, clientId: string | null) => ({ id, workspaceId: "ws", clientId, inputUrl: url, inputGithubRepo: null, projectName: id });
    db.scans = [mk("a", "https://a.com", "c1"), mk("b", "https://b.com", null), mk("c", "https://c.com", "c2")];
    for (const id of ["a", "b", "c"]) {
      db.checks.push({ scanId: id, checkKey: "csp", status: "FAIL" }, { scanId: id, checkKey: "hsts", status: "WARN" }, { scanId: id, checkKey: "ok", status: "PASS" });
    }
    // a: one dismissed, one on the board → 0 open. b: nothing decided → 2. c: a task marked done but still failing stays open.
    db.states.push(
      { workspaceId: "ws", targetKey: "url:a.com", checkKey: "csp", decision: "FALSE_POSITIVE", taskId: null },
      { workspaceId: "ws", targetKey: "url:a.com", checkKey: "hsts", decision: null, taskId: "ta" },
      { workspaceId: "ws", targetKey: "url:c.com", checkKey: "csp", decision: null, taskId: "tc" },
    );
    db.tasks.push(
      { id: "ta", status: "DOING", title: "x", clientId: "c1", metadata: null, assignees: [] },
      { id: "tc", status: "DONE", title: "x", clientId: "c2", metadata: null, assignees: [] },
    );
    const counts = await countOpenFindingsForScans(["a", "b", "c"], null);
    expect(Object.fromEntries([...counts].map(([k, v]) => [k, v.open]))).toEqual({ a: 0, b: 2, c: 2 });
    // scans, checks, states, legacy tasks, live tasks (plus one for later passes when there are decisions):
    // the same reads for three projects as for three hundred.
    expect(db.queries).toBe(5);
  });

  it("a decision records what it was made about, and clearing it clears that too", async () => {
    await setFindingDecision(user, "s1", "csp_header", "FALSE_POSITIVE", "wrong");
    expect(db.states[0]).toMatchObject({ decisionFingerprint: expect.stringMatching(/^[0-9a-f]{8}$/), decisionStatus: "FAIL" });
    await setFindingDecision(user, "s1", "csp_header", null, null);
    expect(db.states[0]).toMatchObject({ decisionFingerprint: null, decisionStatus: null });
  });

  it("a pass of the same project after the decision is reported; one before it, on another project, or after the scan being read is not", async () => {
    const decidedAt = new Date("2026-09-01");
    db.states.push({ workspaceId: "ws", targetKey: "url:example.com", checkKey: "csp_header", decision: "ACCEPTED_RISK", decidedAt, taskId: null });
    const pass = (at: string, url: string) => ({ checkKey: "csp_header", scan: { createdAt: new Date(at), inputUrl: url, inputGithubRepo: null, projectName: "x" } });
    const read = async () => (await getFindingStates("s1", null)).states[0].passedSinceDecision;

    db.passes = [pass("2026-08-01", "https://example.com"), pass("2026-09-15", "https://other.com"), pass("2026-10-05", "https://example.com")];
    expect(await read()).toBe(false); // before the decision, another site, after the scan being read
    db.passes.push(pass("2026-09-15", "https://www.example.com/"));
    expect(await read()).toBe(true);
  });
});
