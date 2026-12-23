/**
 * Self-service writes that act on the real account are refused while a Super Admin is
 * viewing as someone (§430): the CRM's Gmail consent and an MCP connection are the person's.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  user: { id: "u1", role: "ADMIN", permissions: [] as string[], workspaceId: "w1" } as Record<string, unknown>,
  calls: [] as string[],
}));

vi.mock("@/server/auth/effective-user", () => ({
  requireAuthedUser: vi.fn(async () => h.user),
  assertAtLeastAdmin: vi.fn(),
}));
vi.mock("@/server/crm/service", () => ({
  setMyCrmMailbox: vi.fn(async () => { h.calls.push("crm"); return { enabled: true }; }),
}));
vi.mock("@/server/validators", async () => {
  const { z } = await import("zod");
  return { crmMailboxSchema: z.object({ enabled: z.boolean() }) };
});
vi.mock("@/server/mcp/admin", () => ({
  revokeOwnConnection: vi.fn(async () => { h.calls.push("mcp"); }),
}));

import { PATCH as setCrmMailbox } from "../crm-mailbox/route";
import { DELETE as revokeMcp } from "../../me/mcp/connections/[id]/route";

const patch = () => new Request("http://localhost/api/account/crm-mailbox", { method: "PATCH", body: JSON.stringify({ enabled: true }) });
const del = () => new Request("http://localhost/api/me/mcp/connections/c1", { method: "DELETE" });
const ctx = { params: Promise.resolve({ id: "c1" }) };

beforeEach(() => {
  h.user = { id: "u1", role: "ADMIN", permissions: [], workspaceId: "w1" };
  h.calls = [];
});

describe("self-service writes under view as", () => {
  it("refuses both while viewing as someone", async () => {
    h.user = { ...h.user, previewedBy: "boss" };
    expect((await setCrmMailbox(patch())).status).toBe(403);
    expect((await revokeMcp(del(), ctx)).status).toBe(403);
    expect(h.calls).toEqual([]);
  });

  it("lets the person themselves through", async () => {
    expect((await setCrmMailbox(patch())).status).toBe(200);
    expect((await revokeMcp(del(), ctx)).status).toBe(200);
    expect(h.calls).toEqual(["crm", "mcp"]);
  });
});
