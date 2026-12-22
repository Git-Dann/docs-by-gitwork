import { describe, it, expect, vi, beforeEach } from "vitest";

// §430: a candidate's challenge counts are checked, and a stage can be submitted once.
const stageFindFirst = vi.fn();
const assessmentFindFirst = vi.fn();
vi.mock("@/lib/prisma", () => ({
  prisma: {
    devSignalAssessment: { findFirst: (...a: unknown[]) => assessmentFindFirst(...a) },
    devSignalStageResult: { findFirst: (...a: unknown[]) => stageFindFirst(...a) },
  },
}));
const applyStageResult = vi.fn();
vi.mock("../assessment", () => ({ applyStageResult: (...a: unknown[]) => applyStageResult(...a) }));
const scoreStarter = vi.fn();
vi.mock("../starter-fluency", () => ({
  pickStarterFixtureFor: async () => ({ starterId: "s1", starterName: "Starter" }),
  scoreStarterFluencyResponse: (...a: unknown[]) => scoreStarter(...a),
}));
vi.mock("../challenge-store", () => ({ getChallengeBySlug: async () => null, pickChallengeFor: async () => null }));

import { vetChallengeSubmitSchema } from "@/server/validators";
import { evaluateChallenge } from "../challenge-eval";
import { challengeTestCounts, submitChallenge, submitStarterFluency, StageAlreadySubmittedError } from "../public";
import { defaultChallenge } from "../challenges";

const telemetry = { keystrokes: 0, typedChars: 0, pasteCount: 0, pastedChars: 0, runCount: 1, focusLossCount: 0, timeToFirstEditMs: 0, pasteRatio: 0, largestPasteChars: 0, totalMs: 0 };

function assessment() {
  return {
    id: "as1",
    candidateId: "c1",
    publicToken: "tok",
    tokenExpiresAt: null,
    consent: { processing: true, humanReview: true },
    candidate: { primaryStack: null, email: "x@example.com" },
    workspace: { id: "w1" },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  assessmentFindFirst.mockResolvedValue(assessment());
});

describe("challenge counts (§430)", () => {
  it("the schema refuses more passes than tests", () => {
    const base = { challengeId: "x", code: "", timeTakenSec: 1, telemetry: [] };
    expect(vetChallengeSubmitSchema.safeParse({ ...base, testsPassed: 999, testsTotal: 1 }).success).toBe(false);
    expect(vetChallengeSubmitSchema.safeParse({ ...base, testsPassed: 1, testsTotal: 1 }).success).toBe(true);
  });

  it("takes the total from the challenge definition and clamps passed to it", () => {
    expect(challengeTestCounts({ testsPassed: 999, testsTotal: 999 }, 5)).toEqual({ testsPassed: 5, testsTotal: 5 });
    expect(challengeTestCounts({ testsPassed: 3, testsTotal: 1 }, 0)).toEqual({ testsPassed: 1, testsTotal: 1 });
    expect(challengeTestCounts({ testsPassed: -4, testsTotal: 2 }, 0)).toEqual({ testsPassed: 0, testsTotal: 2 });
  });

  it("never scores a pass rate above 100", () => {
    const r = evaluateChallenge({ testsPassed: 999, testsTotal: 1, timeTakenSec: 10, timeLimitSec: 100, telemetry });
    expect(r.subScores.find((s) => s.key === "test_performance")?.score).toBe(100);
  });

  it("scores against the definition's test count, not the posted one", async () => {
    stageFindFirst.mockResolvedValue(null);
    const total = defaultChallenge().tests.length;
    await submitChallenge("tok", { challengeId: "x", code: "", testsPassed: 1, testsTotal: 1, timeTakenSec: 1, telemetry: [] });
    const input = applyStageResult.mock.calls[0][2];
    expect(input.subScores[0].rationale).toBe(`1/${total} tests passed`);
  });
});

describe("one submission per stage (§430)", () => {
  it("refuses a second challenge with 409", async () => {
    stageFindFirst.mockResolvedValue({ id: "r1" });
    const p = submitChallenge("tok", { challengeId: "x", code: "", testsPassed: 1, testsTotal: 1, timeTakenSec: 1, telemetry: [] });
    await expect(p).rejects.toBeInstanceOf(StageAlreadySubmittedError);
    await expect(p).rejects.toMatchObject({ status: 409 });
    expect(applyStageResult).not.toHaveBeenCalled();
  });

  it("refuses a second Starter Fluency before the AI call", async () => {
    stageFindFirst.mockResolvedValue({ id: "r1" });
    await expect(submitStarterFluency("tok", { starterId: "s1", response: "hi" })).rejects.toMatchObject({ status: 409 });
    expect(scoreStarter).not.toHaveBeenCalled();
  });
});
