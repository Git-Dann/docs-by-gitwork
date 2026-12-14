import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

const h = vi.hoisted(() => ({
  user: { id: "u1", workspaceId: "w1", role: "ADMIN" },
  stored: null as string | null,
  update: vi.fn(),
}));

vi.mock("@/server/auth/effective-user", () => {
  class ForbiddenError extends Error {
    status = 403;
  }
  return {
    ForbiddenError,
    requireAuthedUser: vi.fn(async () => h.user),
    assertAtLeastAdmin: (u: { role: string }) => {
      if (!["ADMIN", "SUPER_ADMIN"].includes(u.role)) throw new ForbiddenError("Admins only.");
    },
    assertSuperAdmin: (u: { role: string }) => {
      if (u.role !== "SUPER_ADMIN") throw new ForbiddenError("Super Admins only.");
    },
  };
});
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: {
      findUnique: vi.fn(async () => ({ billingDetails: h.stored })),
      update: h.update,
    },
  },
}));

import { GET, PUT } from "../route";
import { parseStoredBilling } from "@/server/workspace-billing";

const DETAILS = { accountName: "Gitwork Ltd", bankName: "Bank", sortCode: "123456", accountNumber: "12345678", iban: "", bic: "", paymentDays: 14, vatRate: 20 };
const put = (body: unknown) => PUT(new NextRequest("http://localhost/api/settings/billing", { method: "PUT", body: JSON.stringify(body) }));
const get = async () => GET(new NextRequest("http://localhost/api/settings/billing"));

describe("bank details setting", () => {
  beforeEach(() => {
    h.user.role = "SUPER_ADMIN";
    h.stored = null;
    h.update.mockReset().mockImplementation(async ({ data }) => {
      h.stored = data.billingDetails;
    });
  });

  it("a Super Admin saves them, encrypted, in one spelling, and reads them back", async () => {
    const res = await put(DETAILS);
    expect(res.status).toBe(200);
    expect(h.stored).not.toContain("12345678");
    expect(parseStoredBilling(h.stored).sortCode).toBe("12-34-56");
    const body = await (await get()).json();
    expect(body.billing).toMatchObject({ sortCode: "12-34-56", accountNumber: "12345678", paymentDays: 14 });
    expect(body.hasBankDetails).toBe(true);
  });

  it("an Admin sees only the terms and whether details exist, never the numbers", async () => {
    await put(DETAILS);
    h.user.role = "ADMIN";
    const body = await (await get()).json();
    expect(body).toEqual({ terms: { paymentDays: 14, vatRate: 20 }, hasBankDetails: true });
    expect(JSON.stringify(body)).not.toContain("12345678");
  });

  it("only a Super Admin can change them; staff can't read them", async () => {
    for (const role of ["ADMIN", "STAFF", "DEVELOPER"]) {
      h.user.role = role;
      expect((await put(DETAILS)).status).toBe(403);
    }
    h.user.role = "STAFF";
    expect((await get()).status).toBe(403);
    expect(h.update).not.toHaveBeenCalled();
  });

  it("refuses a malformed sort code", async () => {
    const res = await put({ ...DETAILS, sortCode: "12" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/six digits/);
  });

  it("a value that can't be decrypted reads as the defaults, not an error", () => {
    expect(parseStoredBilling("not json").paymentDays).toBe(30);
  });
});
