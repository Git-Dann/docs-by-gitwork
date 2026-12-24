// A finding's decision belongs to the project, and a project is a public address. Someone who can't
// see every client could scan a client's address themselves and read, or change, what the team decided.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ scans: [] as Record<string, unknown>[], states: [] as Record<string, unknown>[], signOffs: [] as Record<string, unknown>[], assigned: [] as string[] }));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/server/tasks", () => ({ assignedClientIds: async () => db.assigned, createTask: vi.fn() }));
vi.mock("@/server/mcp/auth", () => ({ resolveEffectiveUserById: async (id: string) => (id === "guest" ? { id, role: "DEVELOPER", permissions: [], workspaceId: "ws" } : null) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: async () => [],
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
    pulseScan: {
      findUnique: async ({ where }: { where: { id: string } }) => db.scans.find((s) => s.id === where.id) ?? null,
      findMany: async () => db.scans,
    },
    pulseScanCheck: { findMany: async () => [] },
    pulseFindingState: {
      findMany: async ({ where }: { where: { targetKey: { in: string[] } } }) => db.states.filter((s) => where.targetKey.in.includes(s.targetKey as string)),
      upsert: async ({ where, create, update }: { where: { workspaceId_targetKey_checkKey: Row }; create: Row; update: Row }) => {
        const k = where.workspaceId_targetKey_checkKey;
        const found = db.states.find((s) => s.targetKey === k.targetKey && s.checkKey === k.checkKey);
        if (found) Object.assign(found, update);
        else db.states.push({ ...create });
      },
    },
    pulseSignOff: {
      findMany: async ({ where }: { where: { targetKey: string } }) => db.signOffs.filter((s) => s.targetKey === where.targetKey),
      create: async ({ data }: { data: Row }) => { db.signOffs.push({ at: new Date(), ...data }); },
    },
    task: { findMany: async () => [] },
    user: { findMany: async () => [{ id: "lead", name: "Priya", email: "p@x.test" }] },
  },
}));

import { getFindingStates, getReportDecisions, setFindingDecision } from "@/server/pulse-findings";
import { addSignOff, getSignOffs } from "@/server/pulse-signoff";
import { getScanHistory } from "@/server/pulse";
import { decisionKeys, projectViewer } from "@/server/pulse-project-access";
import { SIGN_OFF_QUESTIONS } from "@/lib/pulse-signoff";
import type { EffectiveUser } from "@/server/auth/effective-user";

const lead = { id: "lead", role: "ADMIN", permissions: ["seeAllClients"], workspaceId: "ws" } as unknown as EffectiveUser;
const guest = { id: "guest", role: "DEVELOPER", permissions: [], workspaceId: "ws" } as unknown as EffectiveUser;
const question = SIGN_OFF_QUESTIONS[0].id;

const scan = (id: string, clientId: string | null, by: string | null, inputUrl = "https://harbour.test") => ({
  id, workspaceId: "ws", clientId, triggeredByUserId: by, inputType: "URL", status: "COMPLETED", healthScore: 60, completedAt: new Date("2026-12-01"), createdAt: new Date("2026-12-01"),
  inputUrl, inputGithubRepo: null, projectName: "Harbour",
  checks: [{ checkKey: "csp_header", label: "CSP", category: "Security", status: "FAIL", detail: "none", evidence: null }],
});

beforeEach(async () => {
  Object.assign(db, { scans: [scan("team", "c1", "lead"), scan("own", null, "guest")], states: [], signOffs: [], assigned: [] });
  await setFindingDecision(lead, "team", "csp_header", "ACCEPTED_RISK", "agreed with the client's lawyer");
  await addSignOff("team", lead, { question, answer: "YES" as never, note: "seen it" });
});

describe("someone who can't see the client the project belongs to", () => {
  it("reads none of the team's decisions, notes, names or answers", async () => {
    const viewer = await projectViewer(guest);
    expect((await getFindingStates("own", viewer)).states).toEqual([]);
    expect(await getSignOffs("own", viewer)).toEqual([]);
    expect((await getFindingStates("team", null)).states).toHaveLength(1);
  });

  it("keeps their own marks, and never touches the team's rows", async () => {
    const before = structuredClone(db.states[0]);
    await setFindingDecision(guest, "own", "csp_header", "FALSE_POSITIVE", "looks fine to me");
    await addSignOff("own", guest, { question, answer: "NO" as never, note: null });
    expect(db.states[0]).toEqual(before);
    expect((await getFindingStates("own", await projectViewer(guest))).states).toMatchObject([{ decision: "FALSE_POSITIVE", note: "looks fine to me" }]);
    expect((await getFindingStates("team", null)).states).toMatchObject([{ decision: "ACCEPTED_RISK" }]);
    expect((await getSignOffs("team", null)).map((s) => s.answer)).toEqual(["YES"]);
  });

  it("gets a shared report of their own scan without the team's decisions in it", async () => {
    expect(await getReportDecisions("own")).toEqual({ accepted: [], notReal: [] });
    expect(await getReportDecisions("team")).toEqual({ accepted: ["csp_header"], notReal: [] });
  });

  it("isn't given the team's scans as their scan's history", async () => {
    expect((await getScanHistory("own", await projectViewer(guest))).map((s) => s.id)).toEqual(["own"]);
    expect((await getScanHistory("own", null)).map((s) => s.id)).toEqual(["team", "own"]);
  });
});

describe("someone who may see the client", () => {
  it("shares the project's decisions, and writes to them", async () => {
    db.assigned = ["c1"];
    expect((await getFindingStates("team", await projectViewer(guest))).states).toMatchObject([{ decision: "ACCEPTED_RISK", decidedByName: "Priya" }]);
    await setFindingDecision(guest, "team", "csp_header", null, null);
    expect(db.states).toHaveLength(1);
    expect(db.states[0].decision).toBeNull();
  });

  it("does not, when another client they can't see has the same address", async () => {
    db.assigned = ["c1"];
    db.scans.push(scan("rival", "c2", "lead"));
    expect((await getFindingStates("team", await projectViewer(guest))).states).toEqual([]);
  });
});

describe("a project with no client", () => {
  it("is shared with the one person who ever scanned it, and nobody else", async () => {
    db.scans = [scan("own", null, "guest")];
    const viewer = await projectViewer(guest);
    expect((await decisionKeys("ws", viewer, ["url:harbour.test"]))("url:harbour.test")).toBe("url:harbour.test");
    db.scans.push(scan("theirs", null, "lead"));
    expect((await decisionKeys("ws", viewer, ["url:harbour.test"]))("url:harbour.test")).toBe("user:guest|url:harbour.test");
  });
});
