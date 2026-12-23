// @vitest-environment node
/**
 * DELETE /api/codeclear/candidates/[id]: a colleague's Foundry access goes through the same rules
 * as archiving them on Staff, and HR documents are never left behind.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({
  actor: { id: "u1", workspaceId: "ws", role: "STAFF" } as unknown,
  member: null as { id: string } | null,
  documents: 0,
  deleted: 0,
  archive: vi.fn(),
}));

vi.mock("@/server/auth/effective-user", () => ({
  assertCan: vi.fn(),
  canManageCode: () => true,
  canViewRates: () => true,
  canViewStaff: () => true,
  getEffectiveUserOrNull: vi.fn(async () => s.actor),
}));
vi.mock("@/server/workspaces/scope", () => ({ requestActor: vi.fn(), workspaceIdForRequest: vi.fn(async () => "ws") }));
vi.mock("@/server/codeclear", () => ({ codeClearDetailInclude: {}, serializeCandidateDetails: vi.fn() }));
vi.mock("@/server/team", () => ({ archiveMember: s.archive }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    candidate: {
      findFirst: vi.fn(async () => ({ id: "c1", email: "sam@gitwork.co.uk", rateCardPerson: null })),
      delete: vi.fn(async () => { s.deleted += 1; }),
    },
    staffDocument: { count: vi.fn(async () => s.documents) },
    workspaceMember: { findFirst: vi.fn(async () => s.member) },
    $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  },
}));

import { DELETE } from "../candidates/[id]/route";

const call = () =>
  DELETE(new Request("http://x/api/codeclear/candidates/c1", { method: "DELETE" }) as never, { params: Promise.resolve({ id: "c1" }) });

beforeEach(() => {
  s.actor = { id: "u1", workspaceId: "ws", role: "STAFF" };
  s.member = null;
  s.documents = 0;
  s.deleted = 0;
  s.archive.mockReset().mockResolvedValue({});
});

describe("candidate DELETE", () => {
  it("deletes someone who doesn't sign in", async () => {
    expect((await call()).status).toBe(200);
    expect(s.archive).not.toHaveBeenCalled();
    expect(s.deleted).toBe(1);
  });

  it("archives a colleague's membership as the person asking, rather than deleting it", async () => {
    s.member = { id: "m1" };
    expect((await call()).status).toBe(200);
    expect(s.archive).toHaveBeenCalledWith("m1", s.actor);
    expect(s.deleted).toBe(1);
  });

  it("deletes nothing when the team rules refuse", async () => {
    s.member = { id: "m1" };
    s.archive.mockRejectedValue(new Error("You can't archive a member at or above your own role."));
    expect((await call()).status).toBeGreaterThanOrEqual(400);
    expect(s.deleted).toBe(0);
  });

  it("refuses when they have HR documents, before touching their access", async () => {
    s.member = { id: "m1" };
    s.documents = 2;
    expect((await call()).status).toBe(400);
    expect(s.archive).not.toHaveBeenCalled();
    expect(s.deleted).toBe(0);
  });
});
