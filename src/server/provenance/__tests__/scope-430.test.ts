// §430: a mark supersedes only marks of the same subject for the same client; the read routes
// need the `provenance` permission; the badge's padlock is the verified seal, not a set column.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const requireAuthedUser = vi.hoisted(() => vi.fn());
const listCountermarks = vi.hoisted(() => vi.fn());
const getCountermark = vi.hoisted(() => vi.fn());
const listSchedules = vi.hoisted(() => vi.fn());

// The real module pulls in NextAuth; these are its gate helpers, as written there.
vi.mock("@/server/auth/effective-user", () => {
  class ForbiddenError extends Error {
    status = 403;
  }
  return {
    requireAuthedUser,
    canIssueCountermark: (u: { permissions: string[] }) => u.permissions.includes("provenance.issue"),
    assertCan: (u: unknown, check: (u: unknown) => boolean, label: string) => {
      if (u && !check(u)) throw new ForbiddenError(`You don't have permission to ${label}.`);
    },
  };
});
vi.mock("@/server/provenance/recheck", () => ({ listSchedules }));
vi.mock("@/server/provenance/issue", async () => {
  const actual = await vi.importActual<typeof import("@/server/provenance/issue")>("@/server/provenance/issue");
  return { ...actual, listCountermarks, getCountermark };
});

import { isSameSubject, sameSubjectWhere } from "../subject";
import { canViewProvenance } from "../access";
import { buildPayload, verifyCountermarkRecord } from "../issue";
import { computeDigest, computeSeal } from "../digest";
import type { CountermarkRecord } from "../types";
import { GET as listGET } from "@/app/api/provenance/countermarks/route";
import { GET as oneGET } from "@/app/api/provenance/countermarks/[id]/route";

const subject = { clientId: "c1", subjectName: "Website", subjectRepo: "acme/site", subjectUrl: null };

describe("same subject", () => {
  it("is scoped to the client, null-safe", () => {
    expect(sameSubjectWhere(subject)).toEqual({ clientId: "c1", subjectName: "Website", subjectRepo: "acme/site" });
    expect(sameSubjectWhere({ ...subject, clientId: null, subjectRepo: null, subjectUrl: "https://a.test" })).toEqual({
      clientId: null,
      subjectName: "Website",
      subjectRepo: null,
      subjectUrl: "https://a.test",
    });
  });

  it("another client's subject of the same name is not the same subject", () => {
    expect(isSameSubject(subject, { ...subject, clientId: "c2" })).toBe(false);
    expect(isSameSubject(subject, { ...subject, clientId: null })).toBe(false);
    expect(isSameSubject(subject, { ...subject, subjectRepo: "other/site" })).toBe(false);
    expect(isSameSubject(subject, { ...subject })).toBe(true);
    const bare = { clientId: null, subjectName: "Website", subjectRepo: null, subjectUrl: null };
    expect(isSameSubject(bare, { ...bare })).toBe(true);
  });
});

describe("reading the register needs the provenance permission", () => {
  const member = (role: string, permissions: string[]) => ({
    id: "u1", email: "a@b.test", name: "A", avatarUrl: null, role, permissions, workspaceId: "w1", membershipId: "m1",
  });
  const req = () => new NextRequest("http://localhost/api/provenance/countermarks");

  beforeEach(() => {
    listCountermarks.mockResolvedValue([]);
    listSchedules.mockResolvedValue([]);
    getCountermark.mockResolvedValue({ id: "cm1" });
  });

  it("a developer without it is refused both read routes", async () => {
    requireAuthedUser.mockResolvedValue(member("DEVELOPER", ["pulse"]));
    expect((await listGET(req())).status).toBe(403);
    expect((await oneGET(req(), { params: Promise.resolve({ id: "cm1" }) })).status).toBe(403);
    expect(listCountermarks).not.toHaveBeenCalled();
    expect(getCountermark).not.toHaveBeenCalled();
  });

  it("holding it, or being an Admin, is enough", async () => {
    requireAuthedUser.mockResolvedValue(member("STAFF", ["provenance"]));
    expect((await listGET(req())).status).toBe(200);
    requireAuthedUser.mockResolvedValue(member("ADMIN", []));
    expect((await oneGET(req(), { params: Promise.resolve({ id: "cm1" }) })).status).toBe(200);
    expect(canViewProvenance(member("STAFF", [])) ).toBe(false);
  });
});

describe("the badge's seal is verified", () => {
  const prev = process.env.PROVENANCE_SIGNING_SECRET;
  beforeEach(() => { process.env.PROVENANCE_SIGNING_SECRET = "test-secret-430"; });
  afterEach(() => { process.env.PROVENANCE_SIGNING_SECRET = prev; });

  function record(): CountermarkRecord {
    const base = {
      id: "cm1", workspaceId: "w1", clientId: "c1", clientName: "Acme", subjectName: "Website",
      subjectRepo: "acme/site", subjectCommit: null, subjectUrl: null, scanId: "s1", scanVersion: "2026.12",
      checkCount: 10, standardId: "SAS-1", standardVersion: "1.0.0", grade: "CERTIFIED" as const,
      gradeReason: "", clauses: [], blindSpots: [], coverage: {} as CountermarkRecord["coverage"],
      issuerName: "Gitwork", issuedAt: "2026-12-01T00:00:00.000Z", expiresAt: "2027-03-01T00:00:00.000Z",
      revokedAt: null, revokedReason: null, supersededById: null, token: "t", status: "VALID" as const, daysRemaining: 60,
    };
    const payload = buildPayload({ ...base, countermarkId: base.id, issuedAt: new Date(base.issuedAt), expiresAt: new Date(base.expiresAt) });
    return { ...base, digest: computeDigest(payload), seal: computeSeal(payload) } as CountermarkRecord;
  }

  it("an intact mark is SEALED; one whose contents changed is not, though its seal column is set", () => {
    const mark = record();
    expect(verifyCountermarkRecord(mark).verdict).toBe("SEALED");
    const tampered = { ...mark, grade: "CONDITIONAL" as const };
    expect(tampered.seal).not.toBeNull();
    expect(verifyCountermarkRecord(tampered).verdict).not.toBe("SEALED");
  });

  it("the badge route draws the padlock from the verification", async () => {
    const render = vi.fn(() => ({ svg: "<svg/>" }));
    vi.doMock("@/lib/badge/countermark-badge", () => ({ renderCountermarkBadge: render }));
    const tampered = { ...record(), grade: "CONDITIONAL" as const };
    vi.doMock("@/server/provenance/issue", async () => {
      const actual = await vi.importActual<typeof import("@/server/provenance/issue")>("@/server/provenance/issue");
      return { ...actual, getCountermarkByToken: vi.fn(async () => tampered) };
    });
    vi.resetModules();
    const { GET } = await import("@/app/api/badge/countermark/[token]/route");
    const res = await GET(new NextRequest("http://localhost/api/badge/countermark/t.svg"), { params: Promise.resolve({ token: "t.svg" }) });
    expect(res.status).toBe(200);
    expect(render).toHaveBeenCalledWith(expect.objectContaining({ sealed: false }));
  });
});
