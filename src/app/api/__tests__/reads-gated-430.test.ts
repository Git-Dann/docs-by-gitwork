/**
 * §430: reads that knew who was asking but never asked whether they may. Each now gates itself
 * (the middleware does not check a person's module permissions on /api).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const current = vi.hoisted(() => ({ user: null as null | { role: string; permissions: string[]; workspaceId: string } }));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/server/auth/effective-user", async (orig) => {
  const real = await orig<typeof import("@/server/auth/effective-user")>();
  return { ...real, requireAuthedUser: vi.fn(async () => current.user) };
});
vi.mock("@/server/design-system", () => ({ listClientsWithDesignSystem: vi.fn(async () => []) }));
vi.mock("@/server/absences", () => ({
  listCoverableClients: vi.fn(async () => []),
  listActiveCoversForClient: vi.fn(async () => []),
}));
vi.mock("@/server/backstage-gcal", () => ({ listCalendarConnections: vi.fn(async () => ({})) }));

const as = (role: string, permissions: string[] = []) => (current.user = { role, permissions, workspaceId: "ws" });

describe("§430 gated reads, behaviour", () => {
  beforeEach(() => {
    current.user = null;
  });

  it("design systems: no Studio permission is refused, Studio passes", async () => {
    const { GET } = await import("@/app/api/design-systems/route");
    as("DEVELOPER", ["clients"]);
    expect((await GET(new Request("http://x/api/design-systems"))).status).toBe(403);
    as("STAFF", ["studio"]);
    expect((await GET(new Request("http://x/api/design-systems"))).status).toBe(200);
  });

  it("backstage covers, coverable and calendar connections: a guest is refused, a developer passes", async () => {
    const covers = await import("@/app/api/backstage/absences/covers/route");
    const coverable = await import("@/app/api/backstage/absences/coverable/route");
    const connections = await import("@/app/api/backstage/calendar/connections/route");
    const calls = [
      () => covers.GET(new Request("http://x/api/backstage/absences/covers?clientId=c1")),
      () => coverable.GET(new Request("http://x/api/backstage/absences/coverable?userId=u1")),
      () => connections.GET(new Request("http://x/api/backstage/calendar/connections")),
    ];
    for (const call of calls) {
      as("GUEST");
      expect((await call()).status).toBe(403);
      as("DEVELOPER", ["backstage"]);
      expect((await call()).status).toBe(200);
    }
  });
});

describe("§430 gated reads, source", () => {
  const api = join(process.cwd(), "src/app/api");
  const getBody = (rel: string) => {
    const src = readFileSync(join(api, rel), "utf8");
    const start = src.indexOf("export async function GET");
    const next = src.indexOf("\nexport async function ", start + 1);
    return src.slice(start, next === -1 ? src.length : next);
  };

  it.each([
    "clients/[slug]/wiki/launchpad/items/[itemId]/files/[fileId]/route.ts",
    "clients/[slug]/wiki/board/route.ts",
    "clients/[slug]/wiki/course-requests/route.ts",
    "clients/[slug]/wiki/mentionables/route.ts",
    "clients/[slug]/wiki/links/route.ts",
  ])("GET %s asks whether the caller can open this client", (rel) => {
    expect(getBody(rel)).toContain("assertClientReader(req, slug)");
  });

  it("GET workspace/pulse-pricing is Super Admin, like its PATCH", () => {
    expect(getBody("workspace/pulse-pricing/route.ts")).toContain("assertSuperAdminOrApiKey(");
  });
});
