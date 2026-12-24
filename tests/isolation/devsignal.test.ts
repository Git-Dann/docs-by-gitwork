/**
 * DevSignal against a real database (§487): what an erasure deletes and what it keeps, that a
 * promoted candidate is on Staff, and that a finished assessment stops asking for a person.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { placementClientIds } from "@/server/client-assignments";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { applyStageResult, createAssessment, getAssessment, promoteToCode, recordIdentity, recordInterview, runAssessment } from "@/server/devsignal/assessment";
import { eraseForRequest } from "@/server/devsignal/erasure";
import { moveEarlierPromotionsToStaff } from "@/server/devsignal/promoted-staff";
import { clearDevSignalDemo, seedDevSignalDemo } from "@/server/devsignal/seed-demo";
import { DevSignalStageRegistry } from "@/server/devsignal/stages/registry";
import { profileConnectionsRunner } from "@/server/devsignal/stages/profile-connections";
import { applicationIntakeRunner } from "@/server/devsignal/stages/application-intake";
import { DEV_SIGNAL_STAGE_NAMES, type DevSignalStageId } from "@/server/devsignal/stages/types";
import { listStaff } from "@/server/staff";
import { IDS, seedBoth, snapshotSide } from "./fixtures";

const W = IDS.a.workspace;
const consent = { noticeVersion: "v1", processing: true, humanReview: true, agreedAt: "2026-12-01T00:00:00Z" };

/** Someone who applied and agreed to the notice. */
async function apply(handle = "octocat") {
  const a = await createAssessment({ workspaceId: W, candidate: { name: "Vera Vetting", githubHandle: handle, email: `${handle}@iso.test`, primaryStack: "TypeScript" } });
  await prisma.devSignalAssessment.update({ where: { id: a.id }, data: { consent } });
  return a;
}
const handIn = (id: string, stageId: DevSignalStageId) =>
  applyStageResult(W, id, {
    stageId, stageName: DEV_SIGNAL_STAGE_NAMES[stageId], stageVersion: "t", status: "PASS", weight: 0,
    subScores: [{ key: "k", label: "K", score: 80, maxScore: 100 }], rawSignals: { code: "their code" }, evidence: [], flags: [],
  });
const asks = (assessmentId: string, candidateId: string, type = "ERASURE") =>
  prisma.devSignalDataRequest.create({ data: { workspaceId: W, assessmentId, candidateId, type, message: "Please delete me" } });

beforeEach(async () => {
  await seedBoth(prisma);
}, 120_000);
afterAll(async () => {
  await prisma.$disconnect();
});

describe("an erasure", () => {
  it("deletes someone we only held for vetting, and keeps one line that names nobody", async () => {
    const a = await apply();
    const again = await createAssessment({ workspaceId: W, candidateId: a.candidateId });
    await handIn(a.id, "coding_challenge");
    const request = await asks(a.id, a.candidateId);
    const other = await snapshotSide(prisma, "b");

    expect(await eraseForRequest(W, request.id, IDS.a.user)).toEqual({ recordDeleted: true, assessments: 2 });

    const where = { candidateId: a.candidateId };
    expect(await prisma.candidate.count({ where: { id: a.candidateId } })).toBe(0);
    expect(await prisma.devSignalAssessment.count({ where: { id: { in: [a.id, again.id] } } })).toBe(0);
    expect(await prisma.devSignalStageResult.count({ where })).toBe(0);
    expect(await prisma.devSignalDataRequest.count({ where })).toBe(0);
    const left = await prisma.devSignalAuditEvent.findMany({ where: { workspaceId: W } });
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ eventType: "data_erased", actorId: IDS.a.user, candidateId: null, assessmentId: null, eventPayload: { assessments: 2, recordDeleted: true } });
    expect(JSON.stringify(left)).not.toMatch(/Vera|octocat|iso\.test/);
    expect(await snapshotSide(prisma, "b")).toBe(other);
    expect(await eraseForRequest(W, request.id)).toBeNull();
  });

  it("keeps the Staff record of someone on the team, and deletes what DevSignal has", async () => {
    expect(await eraseForRequest(W, IDS.a.vettingRequest)).toEqual({ recordDeleted: false, assessments: 1 });
    expect(await prisma.candidate.count({ where: { id: IDS.a.candidate } })).toBe(1);
    expect(await prisma.staffDocument.count({ where: { recordId: IDS.a.candidate } })).toBe(1);
    expect(await prisma.devSignalAssessment.count({ where: { candidateId: IDS.a.candidate } })).toBe(0);
  });

  it("keeps the record of someone promoted since, and of a candidate already placed", async () => {
    const promoted = await apply("promoted");
    await prisma.devSignalAssessment.update({ where: { id: promoted.id }, data: { status: "COMPLETED" } });
    expect((await promoteToCode(W, promoted.id, {}))?.ok).toBe(true);
    expect(await eraseForRequest(W, (await asks(promoted.id, promoted.candidateId)).id)).toMatchObject({ recordDeleted: false });
    const placed = await apply("placed");
    await prisma.placement.create({ data: { candidateId: placed.candidateId, clientName: "X", projectName: "Y", startDate: new Date() } });
    expect(await eraseForRequest(W, (await asks(placed.id, placed.candidateId)).id)).toMatchObject({ recordDeleted: false });
  });

  it("only happens for an open request to delete, in the same business", async () => {
    const a = await apply();
    await expect(eraseForRequest(W, (await asks(a.id, a.candidateId, "APPEAL")).id)).rejects.toMatchObject({ status: 409 });
    const closed = await asks(a.id, a.candidateId);
    await prisma.devSignalDataRequest.update({ where: { id: closed.id }, data: { status: "RESOLVED" } });
    await expect(eraseForRequest(W, closed.id)).rejects.toMatchObject({ status: 409 });
    expect(await eraseForRequest(IDS.b.workspace, closed.id)).toBeNull();
    expect(await prisma.devSignalAssessment.count({ where: { id: a.id } })).toBe(1);
  });
});

describe("a finished assessment", () => {
  const registry = new DevSignalStageRegistry().register(applicationIntakeRunner).register(profileConnectionsRunner);

  it("is complete once every stage has an answer, and not before a person confirms who they are", async () => {
    const a = await apply();
    await prisma.candidate.update({ where: { id: a.candidateId }, data: { linkedinUrl: "linkedin.com/in/vera" } });
    await runAssessment(W, a.id, { registry });
    for (const stage of ["video_assessment", "coding_challenge", "starter_fluency", "online_footprint"] as const) await handIn(a.id, stage);
    const waiting = await recordInterview(W, a.id, { dimensions: [{ key: "ownership", label: "Ownership", score: 80 }], verdict: "PASS" });
    expect(waiting).toMatchObject({ status: "PENDING_HUMAN", scoreBreakdown: { humanReviewRequired: true } });

    const done = await recordIdentity(W, a.id, { confirmed: true, how: "Video call, matched photo ID", actorId: IDS.a.user });
    expect(done).toMatchObject({ status: "COMPLETED", promotedToCode: false, scoreBreakdown: { humanReviewRequired: false } });
    expect(done?.stageResults?.find((s) => s.stageId === "identity_verification")).toMatchObject({ status: "PASS", humanOverride: true, overrideReason: "Video call, matched photo ID" });

    const refused = await recordIdentity(W, a.id, { confirmed: false, how: "Wouldn't join a call" });
    expect(refused).toMatchObject({ status: "PENDING_HUMAN", bestMatchSummary: { label: "NOT_RECOMMENDED" }, scoreBreakdown: { cappedByStageId: "identity_verification" } });
  });

  it("can't have an identity recorded before they've agreed to the notice, or by another business", async () => {
    const a = await apply();
    expect(await recordIdentity(IDS.b.workspace, a.id, { confirmed: true, how: "call" })).toBeNull();
    const fresh = await createAssessment({ workspaceId: W, candidateId: a.candidateId });
    await expect(recordIdentity(W, fresh.id, { confirmed: true, how: "call" })).rejects.toMatchObject({ status: 409 });
    expect((await getAssessment(W, fresh.id))?.stageResults).toEqual([]);
  });
});

describe("a promoted candidate", () => {
  const onStaff = async (id: string) => (await listStaff(W)).people.some((p) => p.recordId === id);

  it("is on Staff as a developer", async () => {
    const a = await apply();
    await prisma.devSignalAssessment.update({ where: { id: a.id }, data: { status: "PENDING_HUMAN" } });
    expect(await onStaff(a.candidateId)).toBe(false);
    await promoteToCode(W, a.id, {});
    expect(await onStaff(a.candidateId)).toBe(true);
  });

  it("from before that was so is moved once, and nobody else is", async () => {
    const early = await apply("early");
    await prisma.devSignalAssessment.update({ where: { id: early.id }, data: { promotedToCode: true } });
    await prisma.candidate.update({ where: { id: early.candidateId }, data: { published: true } });
    const catalogue = await prisma.candidate.create({ data: { workspaceId: W, name: "Catalogue", primaryStack: "Go", origin: "EXTERNAL", published: true } });
    await seedDevSignalDemo(W);

    expect(await moveEarlierPromotionsToStaff()).toBe(1);
    expect(await onStaff(early.candidateId)).toBe(true);
    expect(await onStaff(catalogue.id)).toBe(false);
    expect(await moveEarlierPromotionsToStaff()).toBe(0);

    // A showcase candidate promoted in the app is still cleared with the rest.
    const showcase = await prisma.devSignalAssessment.findFirstOrThrow({ where: { workspaceId: W, promotedToCode: false, status: "COMPLETED", candidate: { githubHandle: { startsWith: "demo-" } } } });
    await promoteToCode(W, showcase.id, {});
    const seeded = await prisma.candidate.count({ where: { workspaceId: W, githubHandle: { startsWith: "demo-" } } });
    expect((await clearDevSignalDemo(W)).removed).toBe(seeded);
  });
});

describe("a developer whose placement has an end date", () => {
  it("keeps the client until that day is over", async () => {
    const user = { id: IDS.a.user, email: "cand@iso-a.test", workspaceId: W } as EffectiveUser;
    const at = async (endDate: Date | null) => {
      await prisma.placement.update({ where: { id: IDS.a.placement }, data: { clientId: IDS.a.client, endDate } });
      return placementClientIds(user);
    };
    const day = (n: number) => new Date(Math.floor(Date.now() / 86_400_000 + n) * 86_400_000);
    expect(await at(null)).toEqual([IDS.a.client]);
    expect(await at(day(30))).toEqual([IDS.a.client]);
    expect(await at(day(0))).toEqual([IDS.a.client]);
    expect(await at(day(-1))).toEqual([]);
  });
});
