import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const created: Array<Record<string, unknown>> = [];
vi.mock("@/lib/prisma", () => ({
  prisma: { workspaceInvite: { create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => (created.push(data), data)) } },
}));
vi.mock("@/server/auth/effective-user", () => ({ ForbiddenError: class extends Error {} }));
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: vi.fn() }));
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));
vi.mock("@/server/permissions", () => ({ recomputeMember: vi.fn() }));
// Seat limits are tested in src/server/billing/__tests__/seats.test.ts and against a real
// database in tests/isolation/workspace-gate.test.ts (§368); here every seat is free.
vi.mock("@/server/billing/seats", () => ({ assertSeatAvailable: vi.fn(async () => undefined), seatRefusal: vi.fn(async () => null) }));
vi.mock("@/server/seed-accounts", () => ({ seedAccountUserWhere: () => ({}), isSeedAccount: () => false }));

import { createInvite } from "../team";

beforeEach(() => {
  created.length = 0;
});

describe("Team invites with an email and a role", () => {
  it("an Admin cannot mint a Super Admin or Admin invite", async () => {
    await expect(createInvite("ws", "u", { role: "SUPER_ADMIN", inviterRole: "ADMIN" })).rejects.toThrow();
    await expect(createInvite("ws", "u", { role: "ADMIN", inviterRole: "ADMIN" })).rejects.toThrow();
    expect(created).toHaveLength(0);
  });

  it("an Admin can invite Staff, addressed to one email", async () => {
    await createInvite("ws", "u", { role: "STAFF", email: " Jo@Canary.test ", inviterRole: "ADMIN" });
    expect(created[0]).toMatchObject({ workspaceId: "ws", role: "STAFF", email: "jo@canary.test" });
  });

  it("refuses a malformed email rather than storing it", async () => {
    await expect(createInvite("ws", "u", { email: "not-an-email", inviterRole: "ADMIN" })).rejects.toThrow();
  });

  it("an open invite with no role is the old behaviour", async () => {
    await createInvite("ws", "u", { label: "For Sarah" });
    expect(created[0]).toMatchObject({ label: "For Sarah", email: null, role: null });
  });

  // §430: the token is the whole credential; the cuid() column default is partly predictable.
  it("mints a random 256-bit, URL-safe token instead of the cuid default", async () => {
    await createInvite("ws", "u", {});
    await createInvite("ws", "u", {});
    const [a, b] = created.map((c) => c.token as string);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });

  it("the platform's owner invite sets its own token too", () => {
    const src = readFileSync(join(process.cwd(), "src/server/platform/workspaces.ts"), "utf8");
    expect(src).toMatch(/workspaceInvite\.create\(\{\s*data: \{\s*token: newInviteToken\(\)/);
  });
});

describe("the workspace switcher", () => {
  const auth = readFileSync(join(process.cwd(), "src/auth.ts"), "utf8");
  it("only switches to a workspace the person is an active member of, checked on the server", () => {
    expect(auth).toMatch(/trigger === "update" && tokenId && typeof wanted === "string"/);
    expect(auth).toMatch(/if \(await findActiveMembershipIn\(tokenId, wanted\)\) \{\n\s+token\.workspaceId = wanted;/);
  });
});
