import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  actor: { id: "u1", name: "Dan", email: "dan@x.test", role: "ADMIN" } as null | { id: string; name: string; email: string; role: string },
  visible: { workspaceId: "w1" } as null | { workspaceId: string },
  followUp: vi.fn(),
}));

vi.mock("@/server/auth/effective-user", () => ({
  getEffectiveUserOrNull: vi.fn(async () => h.actor),
  canUseBusinessSuite: (u: { role: string }) => ["ADMIN", "SUPER_ADMIN"].includes(u.role),
}));
vi.mock("@/server/documents-scope", () => ({ documentForViewerWhere: vi.fn(async (id: string) => ({ id })) }));
vi.mock("@/lib/prisma", () => ({ prisma: { document: { findFirst: vi.fn(async () => h.visible) } } }));
vi.mock("@/server/documents/press-suite/create", () => ({ createSuiteFollowUp: h.followUp }));
vi.mock("@/server/proposals", () => ({ serializeProposal: (d: unknown) => d }));

import { POST } from "../route";

const post = (body: unknown) =>
  POST(new NextRequest("http://localhost/api/documents/d1/suite-follow-up", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ id: "d1" }),
  });

describe("suite follow-up route", () => {
  beforeEach(() => {
    h.actor = { id: "u1", name: "Dan", email: "dan@x.test", role: "ADMIN" };
    h.visible = { workspaceId: "w1" };
    h.followUp.mockReset().mockResolvedValue({ id: "new" });
  });

  it("raises the invoice in the source's workspace, written by the caller", async () => {
    const res = await post({ kind: "invoice-from-quote" });
    expect(res.status).toBe(201);
    expect((await res.json()).proposal.id).toBe("new");
    expect(h.followUp).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: "w1", sourceId: "d1", kind: "invoice-from-quote", ownerId: "u1", author: { name: "Dan", email: "dan@x.test" } }),
    );
  });

  it("is Admin+ only, and needs a signed-in person", async () => {
    for (const actor of [null, { id: "u2", name: "S", email: "s@x.test", role: "STAFF" }]) {
      h.actor = actor;
      expect((await post({ kind: "next-invoice" })).status).toBe(403);
    }
    expect(h.followUp).not.toHaveBeenCalled();
  });

  it("a document the caller can't open is not found", async () => {
    h.visible = null;
    expect((await post({ kind: "next-invoice" })).status).toBe(404);
    expect(h.followUp).not.toHaveBeenCalled();
  });

  it("refuses an unknown kind, and a document that isn't a suite quote or invoice", async () => {
    expect((await post({ kind: "delete-everything" })).status).toBe(400);
    h.followUp.mockResolvedValue(null);
    expect((await post({ kind: "next-invoice" })).status).toBe(409);
  });
});
