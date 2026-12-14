import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  actor: null as null | { id: string; role: string },
  visible: null as null | { workspaceId: string },
  setPaid: vi.fn(),
}));

vi.mock("@/server/auth/effective-user", () => ({
  getEffectiveUserOrNull: vi.fn(async () => h.actor),
  canUseBusinessSuite: (u: { role: string }) => ["ADMIN", "SUPER_ADMIN"].includes(u.role),
}));
vi.mock("@/server/documents-scope", () => ({ documentForViewerWhere: vi.fn(async (id: string) => ({ id })) }));
vi.mock("@/lib/prisma", () => ({ prisma: { document: { findFirst: vi.fn(async () => h.visible) } } }));
vi.mock("@/server/documents/press-suite/create", () => ({ setInvoicePaid: h.setPaid }));

import { PATCH } from "../route";

const patch = (body: unknown) =>
  PATCH(new NextRequest("http://localhost/api/documents/d1/suite-payment", { method: "PATCH", body: JSON.stringify(body) }), {
    params: Promise.resolve({ id: "d1" }),
  });

describe("suite payment route (§342)", () => {
  beforeEach(() => {
    h.actor = { id: "u1", role: "ADMIN" };
    h.visible = { workspaceId: "w1" };
    h.setPaid.mockReset().mockResolvedValue({ total: 10, dueAt: null, paidAt: "2026-12-14T00:00:00.000Z" });
  });

  it("marks the invoice paid in the document's own workspace", async () => {
    const res = await patch({ paid: true });
    expect(res.status).toBe(200);
    expect((await res.json()).payment.paidAt).toBe("2026-12-14T00:00:00.000Z");
    expect(h.setPaid).toHaveBeenCalledWith("w1", "d1", true);
  });

  it("is Admin+ only", async () => {
    for (const actor of [null, { id: "u2", role: "STAFF" }]) {
      h.actor = actor;
      expect((await patch({ paid: true })).status).toBe(403);
    }
    expect(h.setPaid).not.toHaveBeenCalled();
  });

  it("400 for a bad body, 404 when hidden, 409 when not a suite invoice", async () => {
    expect((await patch({ paid: "yes" })).status).toBe(400);
    expect((await patch({ paid: true, extra: 1 })).status).toBe(400);
    h.visible = null;
    expect((await patch({ paid: true })).status).toBe(404);
    h.visible = { workspaceId: "w1" };
    h.setPaid.mockResolvedValue(null);
    expect((await patch({ paid: false })).status).toBe(409);
  });
});
