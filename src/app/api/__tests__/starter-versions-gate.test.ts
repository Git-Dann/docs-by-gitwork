import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Starter history is shown to whoever can edit starters (`starters.manage`, §289), so the
// version routes must let them in too, not only Super Admins (§430).
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/auth", () => ({ auth: vi.fn() }));

const who = vi.hoisted(() => ({ user: null as null | { role: string; permissions: string[] } }));
vi.mock("@/server/auth/effective-user", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/auth/effective-user")>();
  return {
    ...real,
    getEffectiveUserOrNull: vi.fn(async () =>
      who.user ? { id: "u", email: "u@example.com", name: null, avatarUrl: null, workspaceId: "w", membershipId: "m", ...who.user } : null,
    ),
  };
});
vi.mock("@/server/workspaces/scope", () => ({ workspaceIdForRequest: vi.fn(async () => "w") }));
vi.mock("@/server/starter-versions", () => ({
  getStarterVersion: vi.fn(async () => ({ id: "v1" })),
  restoreStarterVersion: vi.fn(async () => true),
}));
vi.mock("@/server/starters", () => ({ getStarter: vi.fn(async () => ({ id: "s1" })) }));

const view = await import("../starters/[id]/versions/[versionId]/route");
const restore = await import("../starters/[id]/versions/[versionId]/restore/route");

const params = { params: Promise.resolve({ id: "s1", versionId: "v1" }) };
const req = (method: string) => new NextRequest("http://localhost/api/starters/s1/versions/v1", { method });

describe("starter version routes follow canEditStarters (§430)", () => {
  beforeEach(() => {
    who.user = null;
  });

  it("let a member holding starters.manage view and restore", async () => {
    who.user = { role: "DEVELOPER", permissions: ["starters.manage"] };
    expect((await view.GET(req("GET"), { params: params.params })).status).toBe(200);
    expect((await restore.POST(req("POST"), { params: Promise.resolve({ id: "s1", versionId: "v1" }) })).status).toBe(200);
  });

  it("still refuse a member without it", async () => {
    who.user = { role: "ADMIN", permissions: [] };
    expect((await view.GET(req("GET"), { params: Promise.resolve({ id: "s1", versionId: "v1" }) })).status).toBe(403);
    expect((await restore.POST(req("POST"), { params: Promise.resolve({ id: "s1", versionId: "v1" }) })).status).toBe(403);
  });
});
