/**
 * §430: the client summary board applies the same client scoping as GET /api/clients. It used to
 * trust a comment saying `listDerivedClients` did, which takes no user, so a restricted developer
 * saw every client on /app/portal/summary.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const assigned = vi.hoisted(() => ({ ids: [] as string[] }));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    task: { findMany: async () => [] },
    workspaceClient: { findMany: async () => [] },
    wikiWeeklyUpdate: { findMany: async () => [] },
  },
}));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/server/client-metrics", () => ({ computeDistinctDevCount: async () => 0 }));
vi.mock("@/server/workspaces/scope", () => ({ requestWorkspaceId: async () => "ws1" }));
vi.mock("@/server/tasks", () => ({ assignedClientIds: async () => assigned.ids }));
vi.mock("@/server/clients", () => ({
  listDerivedClients: async () => ({
    clients: ["a", "b", "c"].map((id) => ({ id, slug: id, name: id.toUpperCase(), devCount: 0 })),
  }),
}));

import { loadClientSummaryBoard } from "../client-summary";
import type { EffectiveUser } from "@/server/auth/effective-user";

const user = (role: string, permissions: string[] = []) =>
  ({ id: "u1", workspaceId: "ws1", role, permissions }) as unknown as EffectiveUser;

const ids = (board: Awaited<ReturnType<typeof loadClientSummaryBoard>>) =>
  board.cards.map((c) => c.id).sort();

beforeEach(() => {
  assigned.ids = ["b"];
});

describe("the summary board is scoped like the client list (§430)", () => {
  it("a developer without seeAllClients sees only their assigned clients", async () => {
    expect(ids(await loadClientSummaryBoard(user("DEVELOPER")))).toEqual(["b"]);
  });

  it("seeAllClients, a Super Admin, and a trusted caller with no user see every client", async () => {
    expect(ids(await loadClientSummaryBoard(user("DEVELOPER", ["seeAllClients"])))).toEqual(["a", "b", "c"]);
    expect(ids(await loadClientSummaryBoard(user("SUPER_ADMIN")))).toEqual(["a", "b", "c"]);
    expect(ids(await loadClientSummaryBoard(null))).toEqual(["a", "b", "c"]);
  });
});
