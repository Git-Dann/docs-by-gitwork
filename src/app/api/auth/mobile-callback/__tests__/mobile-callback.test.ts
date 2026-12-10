// @vitest-environment node
/**
 * The iOS Google sign-in (CLAUDE.md §273): Gitwork's people exactly as before, and someone at
 * another business admitted by the web's business rules, never provisioned into Gitwork.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({
  profile: { email: "", hostedDomain: undefined as string | undefined, name: "Someone" },
  users: [] as Array<{ id: string; email: string; name: string | null; memberships: Array<{ id: string; role: string }> }>,
  members: [] as Array<{ id: string; userId: string; workspaceId: string; role: string }>,
  verdict: "ok" as "ok" | "not_allowed" | "revoked",
  provisioned: [] as string[],
  gitworkCreates: 0,
}));

vi.mock("@/server/auth/google-id-token", () => ({
  GoogleIdTokenError: class extends Error {},
  verifyGoogleIdToken: vi.fn(async () => s.profile),
}));
vi.mock("@/server/proposals", () => ({ DEFAULT_WORKSPACE_SLUG: "gitwork" }));
vi.mock("@/server/permissions", () => ({ KNOWN_SUPER_ADMIN_EMAILS: [], recomputeMember: vi.fn(async () => ["pulse"]) }));
vi.mock("@/server/auth/home-membership", () => ({
  findHomeMembership: vi.fn(async (userId: string) => s.members.find((m) => m.userId === userId) ?? null),
}));
vi.mock("@/server/auth/business-google", () => ({
  businessGoogleAllowed: vi.fn(async () => s.verdict),
  provisionBusinessGoogleUser: vi.fn(async (email: string) => {
    s.provisioned.push(email);
    const id = `u-${email}`;
    s.users.push({ id, email, name: null, memberships: [] });
    s.members.push({ id: `m-${email}`, userId: id, workspaceId: "ws-acme", role: "STAFF" });
  }),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findUnique: vi.fn(async ({ where }: { where: { email: string } }) => s.users.find((u) => u.email === where.email) ?? null),
      create: vi.fn(async () => {
        s.gitworkCreates++;
        throw new Error("not expected in these tests");
      }),
    },
    workspaceMember: { count: vi.fn(async () => 1), update: vi.fn() },
  },
}));

process.env.AUTH_SECRET = "test-secret-for-mobile-callback";

import { POST } from "../route";
import { verifyMobileToken } from "@/server/auth/mobile-jwt";

const call = () =>
  POST(new NextRequest("http://localhost/api/auth/mobile-callback", { method: "POST", body: JSON.stringify({ idToken: "x" }) }));

beforeEach(() => {
  s.users = [{ id: "dan", email: "dan@gitwork.co.uk", name: "Dan", memberships: [{ id: "m-dan", role: "SUPER_ADMIN" }] }];
  s.members = [{ id: "m-dan", userId: "dan", workspaceId: "ws-gitwork", role: "SUPER_ADMIN" }];
  s.verdict = "ok";
  s.provisioned = [];
  s.gitworkCreates = 0;
});

describe("Gitwork, unchanged", () => {
  it("signs a Gitwork member in to Gitwork's workspace", async () => {
    s.profile = { email: "dan@gitwork.co.uk", hostedDomain: "gitwork.co.uk", name: "Dan" };
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(await verifyMobileToken(body.token)).toMatchObject({ sub: "dan", workspaceId: "ws-gitwork", role: "SUPER_ADMIN" });
    expect(s.provisioned).toEqual([]);
  });

  it("still refuses a gitwork.co.uk address that isn't in Gitwork's Google Workspace, with the same message", async () => {
    s.profile = { email: "dan@gitwork.co.uk", hostedDomain: undefined, name: "Dan" };
    const res = await call();
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("Account is not in the required workspace domain (gitwork.co.uk).");
  });
});

describe("another business", () => {
  it("is admitted by the business rules and given a token for its own workspace", async () => {
    s.profile = { email: "amy@acme.test", hostedDomain: "acme.test", name: "Amy" };
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(await verifyMobileToken(body.token)).toMatchObject({ email: "amy@acme.test", workspaceId: "ws-acme" });
    expect(s.provisioned).toEqual(["amy@acme.test"]);
    expect(s.gitworkCreates).toBe(0); // never provisioned into Gitwork's workspace
  });

  it("is refused when the business rules don't admit it, as an unknown domain was before", async () => {
    s.profile = { email: "eve@elsewhere.test", hostedDomain: undefined, name: "Eve" };
    s.verdict = "not_allowed";
    const res = await call();
    expect(res.status).toBe(401);
    expect(s.provisioned).toEqual([]);
    expect(s.gitworkCreates).toBe(0);
  });

  it("is refused when its access was removed", async () => {
    s.profile = { email: "amy@acme.test", hostedDomain: "acme.test", name: "Amy" };
    s.verdict = "revoked";
    expect((await call()).status).toBe(403);
  });

  it("can't use Gitwork's hosted domain with another address", async () => {
    s.profile = { email: "odd@acme.test", hostedDomain: "gitwork.co.uk", name: "Odd" };
    expect((await call()).status).toBe(403);
    expect(s.provisioned).toEqual([]);
  });
});
