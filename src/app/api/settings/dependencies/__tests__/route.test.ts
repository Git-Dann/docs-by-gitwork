import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  user: { id: "u1", workspaceId: "w1", role: "ADMIN", permissions: [] as string[] },
  report: vi.fn(),
}));

// The identity is stubbed (the real module pulls in next-auth). The gate mirrors
// assertAtLeastAdmin exactly, on the real role ranking from @/types/auth.
vi.mock("@/server/auth/effective-user", async () => {
  const { isAtLeast } = await import("@/types/auth");
  class ForbiddenError extends Error {
    status = 403;
  }
  return {
    ForbiddenError,
    requireAuthedUser: vi.fn(async () => h.user),
    assertAtLeastAdmin: (u: { role: string } | null) => {
      if (u && !isAtLeast(u.role, "ADMIN")) throw new ForbiddenError("Admin access required.");
    },
  };
});
vi.mock("@/server/system/dependencies", () => ({ getDependencyReport: h.report }));

import { GET, POST } from "../route";

const req = (method: "GET" | "POST") => new NextRequest("http://localhost/api/settings/dependencies", { method });

describe("/api/settings/dependencies", () => {
  beforeEach(() => {
    h.user.role = "ADMIN";
    h.report.mockReset().mockResolvedValue({ checkedAt: "2026-12-09T10:00:00.000Z", packages: [] });
  });

  it("Admins and Super Admins get the report; Refresh forces a fresh one", async () => {
    for (const role of ["ADMIN", "SUPER_ADMIN"]) {
      h.user.role = role;
      expect((await GET(req("GET"))).status).toBe(200);
    }
    expect(h.report).toHaveBeenLastCalledWith();
    expect((await POST(req("POST"))).status).toBe(200);
    expect(h.report).toHaveBeenLastCalledWith({ force: true });
  });

  it("everyone else gets 403, and nothing is fetched", async () => {
    for (const role of ["STAFF", "DEVELOPER", "GUEST", ""]) {
      h.user.role = role;
      expect((await GET(req("GET"))).status, role).toBe(403);
      expect((await POST(req("POST"))).status, role).toBe(403);
    }
    expect(h.report).not.toHaveBeenCalled();
  });
});
