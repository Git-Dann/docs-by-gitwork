// @vitest-environment node
/** What a private /vet link can reach and change, and when a candidate is finished (src/server/devsignal/public.ts). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  assessment: null as Record<string, unknown> | null,
  stages: [] as Array<{ stageId: string }>,
  existing: null as { id: string } | null,
  update: vi.fn(),
  create: vi.fn(),
  request: vi.fn(),
  run: vi.fn(),
}));
const speech = vi.hoisted(() => ({ name: "deepgram", transcribe: vi.fn() }));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    devSignalAssessment: { findFirst: async () => db.assessment, create: async () => ({ ...db.assessment, createdAt: new Date(), updatedAt: new Date() }), update: db.run },
    devSignalStageResult: { findMany: async () => db.stages, findFirst: async () => null },
    devSignalPipelineConfig: { findFirst: async () => null },
    devSignalAuditEvent: { create: vi.fn() },
    devSignalDataRequest: { create: db.request },
    candidate: { update: db.update, findFirst: async () => db.existing, create: db.create },
    workspaceMember: { findMany: async () => [] },
  },
}));
vi.mock("../challenge-store", () => ({ getChallengeBySlug: async () => null, pickChallengeFor: async () => ({ tests: [], id: "c" }) }));
vi.mock("../challenges", () => ({ defaultChallenge: vi.fn(), toPublicChallenge: (c: unknown) => c }));
vi.mock("../notice-store", () => ({ getActiveNotice: async () => ({ version: "v1", content: {} }) }));
vi.mock("../starter-fluency", () => ({ pickStarterFixtureFor: async () => null, scoreStarterFluencyResponse: vi.fn() }));
vi.mock("../providers/transcription", () => ({ getTranscriptionProvider: () => speech }));
vi.mock("../video-scoring", () => ({ scoreVideoTranscript: vi.fn() }));
vi.mock("@/server/email", () => ({ sendWorkspaceEmail: vi.fn(), escapeHtml: (s: string) => s }));
vi.mock("../stages/default-registry", () => ({ createDefaultRegistry: vi.fn() }));
vi.mock("@/lib/github", () => ({ safeGithubRequest: async () => ({ login: "octocat" }) }));

import { createAssessment, runAssessment } from "../assessment";
import { autosaveIntake, connectGithub, createDataRequest, getPublicSession, submitVideo } from "../public";

const consent = { noticeVersion: "v1", processing: true, humanReview: true, agreedAt: "2026-12-01" };
function assessment(over: Record<string, unknown> = {}, candidate: Record<string, unknown> = {}) {
  return {
    id: "a1", candidateId: "c1", publicToken: "tok", tokenExpiresAt: null, status: "DRAFT", decision: "NONE", promotedToCode: false,
    consent, workspace: { id: "w1" },
    candidate: { name: "Ali", email: "ali@example.com", githubHandle: "ali", primaryStack: "TS", location: "Leeds", origin: "EXTERNAL", published: false, ...candidate },
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  db.assessment = assessment();
  db.stages = [];
  db.existing = null;
  speech.name = "deepgram";
});

describe("a link to someone Gitwork already has on file", () => {
  it.each([{ origin: "INTERNAL" }, { published: true }])("neither shows nor changes their record (%o)", async (who) => {
    db.assessment = assessment({}, who);
    const session = await getPublicSession("tok");
    expect(session?.detailsLocked).toBe(true);
    expect(session?.candidate).toMatchObject({ name: "Ali", email: null, location: null });
    await expect(autosaveIntake("tok", { name: "Mallory" })).rejects.toMatchObject({ status: 409 });
    await expect(connectGithub("tok", "octocat")).rejects.toMatchObject({ status: 409 });
    expect(db.update).not.toHaveBeenCalled();
  });
});

describe("applying at /apply", () => {
  const candidate = { name: "Mallory", githubHandle: "Ali", email: "m@example.com" };
  it("never hands back a record that's already there", async () => {
    db.existing = { id: "c1" };
    await expect(createAssessment({ workspaceId: "w1", candidate, selfServe: true })).rejects.toMatchObject({ status: 409 });
  });
  it("a reviewer can still assess someone already on file", async () => {
    db.existing = { id: "c1" };
    await expect(createAssessment({ workspaceId: "w1", candidate })).resolves.toMatchObject({ candidateId: "c1" });
    expect(db.create).not.toHaveBeenCalled();
  });
});

describe("when a candidate is finished", () => {
  it("isn't after the first step, whatever the status says", async () => {
    db.assessment = assessment({ status: "PENDING_HUMAN" });
    db.stages = [{ stageId: "coding_challenge" }, { stageId: "online_footprint" }];
    expect((await getPublicSession("tok"))?.submitted).toBe(false);
  });
  it("is once every step is in, or someone has decided", async () => {
    db.stages = ["coding_challenge", "video_assessment", "identity_verification"].map((stageId) => ({ stageId }));
    expect((await getPublicSession("tok"))?.submitted).toBe(true);
    db.stages = [];
    db.assessment = assessment({ decision: "REJECTED" });
    expect((await getPublicSession("tok"))?.submitted).toBe(true);
    db.assessment = assessment({ decision: "NEEDS_MORE_INFO" });
    expect((await getPublicSession("tok"))?.submitted).toBe(false);
  });
});

describe("what the steps save", () => {
  it("a blank stack or name keeps what we have, as the record can't be without them", async () => {
    await autosaveIntake("tok", { name: " ", primaryStack: "", location: "" });
    expect(db.update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { location: null } });
  });
  it("a recording nobody can transcribe is refused, so they can answer again", async () => {
    const audio = { audioBase64: "AAAA", consentRetainTranscript: false };
    speech.transcribe.mockRejectedValueOnce(new Error("down"));
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    await expect(submitVideo("tok", audio)).rejects.toMatchObject({ status: 503 });
    speech.name = "mock";
    await expect(submitVideo("tok", audio)).rejects.toMatchObject({ status: 409 });
    expect((await getPublicSession("tok"))?.canRecord).toBe(false);
  });
  it("a data request still goes through on an expired link", async () => {
    db.assessment = assessment({ tokenExpiresAt: new Date("2020-01-01") });
    expect(await createDataRequest("tok", { type: "ERASURE" })).toEqual({ ok: true });
    expect(db.request).toHaveBeenCalled();
  });
});

it("a reviewer can't run the automated stages before the candidate has consented", async () => {
  db.assessment = assessment({ consent: null });
  await expect(runAssessment("w1", "a1")).rejects.toMatchObject({ status: 409 });
  expect(db.run).not.toHaveBeenCalled();
});
