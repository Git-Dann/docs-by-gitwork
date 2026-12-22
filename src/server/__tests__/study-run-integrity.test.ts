/**
 * §430: a study's status tells the truth. A run whose AI calls all failed ends FAILED, not
 * COMPLETED; the AI budget's hard stop ends the run; any throw marks it FAILED rather than
 * leaving it RUNNING; only one run or plan generation at a time; a study's client is its own
 * business's; PATCH can't set status.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  studyStatus: [] as string[],
  sessionStatus: [] as string[],
  sessionFailMany: 0,
  updateManyArgs: [] as unknown[],
  updateManyCount: 1,
  apiKey: "k" as string | null,
  client: null as null | { id: string },
}));

const agents = vi.hoisted(() => ({
  interview: vi.fn(),
  report: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    study: {
      findUniqueOrThrow: vi.fn(async () => ({
        id: "st1",
        workspaceId: "w1",
        title: "T",
        problemStatement: "P",
        researchGoals: [],
        sessionMode: "ONE_ON_ONE",
        selectedPersonaIds: ["p1"],
        plan: { questions: [{ text: "Q1", orderIndex: 0 }] },
      })),
      update: vi.fn(async (a: { data: { status?: string } }) => {
        if (a.data.status) db.studyStatus.push(a.data.status);
        return {};
      }),
      updateMany: vi.fn(async (a: { data: { status?: string } }) => {
        db.updateManyArgs.push(a);
        if (a.data.status) db.studyStatus.push(a.data.status);
        return { count: db.updateManyCount };
      }),
      count: vi.fn(async () => 1),
    },
    studySession: {
      deleteMany: vi.fn(async () => ({ count: 0 })),
      create: vi.fn(async (a: { data: { personaId: string; personaName: string } }) => ({ id: "se1", ...a.data })),
      update: vi.fn(async (a: { data: { status?: string } }) => {
        if (a.data.status) db.sessionStatus.push(a.data.status);
        return {};
      }),
      updateMany: vi.fn(async () => {
        db.sessionFailMany++;
        return { count: 1 };
      }),
    },
    studyReport: { upsert: vi.fn(async () => ({})) },
    workspace: { findUniqueOrThrow: vi.fn(async () => ({ id: "w1" })) },
    workspaceClient: { findFirst: vi.fn(async () => db.client) },
    $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  },
}));
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));
vi.mock("@/server/ai-provider", () => ({
  resolveAiConfig: vi.fn(() => ({ provider: "ANTHROPIC", apiKey: db.apiKey })),
}));
vi.mock("@/server/outbound-url", () => ({ assertSafeAiBaseUrl: vi.fn(async () => undefined) }));
vi.mock("@/server/auth/effective-user", () => ({
  NotFoundError: class NotFoundError extends Error {
    status = 404;
  },
}));
vi.mock("@/server/ai-budget-gate", () => ({
  isAiBudgetStopped: (e: unknown) => (e as { code?: string } | null)?.code === "AI_BUDGET_STOPPED",
}));
vi.mock("@/config/study-personas", () => ({
  BUILT_IN_PERSONAS: [{ id: "p1", name: "Pat" }],
  getPersonaById: (id: string) => (id === "p1" ? { id: "p1", name: "Pat" } : undefined),
}));
vi.mock("@/server/study-agents/researcher", () => ({
  generateResearchPlan: vi.fn(),
  generateFollowUps: vi.fn(async () => ({ followUps: [] })),
}));
vi.mock("@/server/study-agents/persona", () => ({ conductInterview: agents.interview }));
vi.mock("@/server/study-agents/synthesizer", () => ({
  synthesizeTurn: vi.fn(async () => undefined),
  synthesizeSession: vi.fn(async () => ({})),
  generateReport: agents.report,
}));

import { claimPlanGeneration, claimStudyRun, createStudy, runStudy, updateStudy } from "../study";
import { studyUpdateSchema } from "../validators";

const ANSWER = { spoken: "hi", sentiment: null, painPoints: [], delights: [], confusionPoints: [] };

beforeEach(() => {
  db.studyStatus = [];
  db.sessionStatus = [];
  db.sessionFailMany = 0;
  db.updateManyArgs = [];
  db.updateManyCount = 1;
  db.apiKey = "k";
  db.client = null;
  agents.interview.mockReset().mockResolvedValue(ANSWER);
  agents.report.mockReset().mockResolvedValue({});
});

describe("runStudy", () => {
  it("completes when interviews and the report succeed", async () => {
    await runStudy("st1");
    expect(db.sessionStatus.at(-1)).toBe("COMPLETED");
    expect(db.studyStatus.at(-1)).toBe("COMPLETED");
  });

  it("ends FAILED, with the session FAILED, when every interview failed", async () => {
    agents.interview.mockRejectedValue(new Error("bad key"));
    await runStudy("st1");
    expect(db.sessionStatus.at(-1)).toBe("FAILED");
    expect(db.studyStatus.at(-1)).toBe("FAILED");
    expect(agents.report).not.toHaveBeenCalled();
  });

  it("ends FAILED when the report fails", async () => {
    agents.report.mockRejectedValue(new Error("overloaded"));
    await runStudy("st1");
    expect(db.studyStatus.at(-1)).toBe("FAILED");
  });

  it("stops on the AI budget's hard stop and marks the study and its sessions FAILED", async () => {
    agents.interview.mockRejectedValue(Object.assign(new Error("paused"), { code: "AI_BUDGET_STOPPED" }));
    await expect(runStudy("st1")).rejects.toMatchObject({ code: "AI_BUDGET_STOPPED" });
    expect(db.sessionFailMany).toBe(1);
    expect(db.studyStatus.at(-1)).toBe("FAILED");
  });

  it("a throw before the run starts (no API key) still marks the study FAILED", async () => {
    db.apiKey = null;
    await expect(runStudy("st1")).rejects.toThrow(/API key/);
    expect(db.studyStatus).toEqual(["FAILED"]);
  });
});

describe("one run or plan at a time", () => {
  it("claims with a conditional update that excludes busy statuses", async () => {
    expect(await claimStudyRun("st1", "w1")).toBe(true);
    expect(db.updateManyArgs[0]).toMatchObject({
      where: { id: "st1", workspaceId: "w1", status: { notIn: ["RUNNING", "PLAN_GENERATING"] } },
      data: { status: "RUNNING" },
    });
    expect(await claimPlanGeneration("st1", "w1")).toBe(true);
    expect(db.updateManyArgs[1]).toMatchObject({ data: { status: "PLAN_GENERATING" } });
  });

  it("refuses when nothing was claimed (already running)", async () => {
    db.updateManyCount = 0;
    expect(await claimStudyRun("st1", "w1")).toBe(false);
    expect(await claimPlanGeneration("st1", "w1")).toBe(false);
  });
});

describe("the study's client", () => {
  it("updateStudy refuses another business's client", async () => {
    await expect(updateStudy("st1", "w1", { workspaceClientId: "foreign" })).rejects.toMatchObject({ status: 404 });
  });

  it("createStudy refuses another business's client", async () => {
    await expect(
      createStudy("w1", { title: "t", problemStatement: "p", researchGoals: [], sessionMode: "ONE_ON_ONE", selectedPersonaIds: [], workspaceClientId: "foreign" }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("PATCH's schema drops status", () => {
    expect(studyUpdateSchema.parse({ title: "x", status: "COMPLETED" })).toEqual({ title: "x" });
  });
});
