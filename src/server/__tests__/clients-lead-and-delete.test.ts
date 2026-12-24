/**
 * §430: a lead's value is money (blanked without financials, like the retainer), a lead is
 * Super-Admin-only by slug as it is in the list, and deleting a client unassigns its team the
 * way archiving does.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  manualClients: [] as Record<string, unknown>[],
  calls: [] as { model: string; method: string; args: unknown }[],
  findFirst: null as unknown,
}));

// Every Prisma call is recorded and answers "nothing": empty lists, no row, nothing changed.
vi.mock("@/lib/prisma", () => {
  const model = (name: string) =>
    new Proxy(
      {},
      {
        get: (_t, method: string) => async (args: unknown) => {
          state.calls.push({ model: name, method, args });
          if (method === "findFirst") return state.findFirst;
          if (method === "findUnique") return null;
          if (method === "count") return 0;
          if (method === "updateMany" || method === "deleteMany") return { count: 0 };
          if (method === "update") return {};
          return [];
        },
      },
    );
  const prisma = new Proxy({}, { get: (_t, name: string) => (name.startsWith("$") ? async () => [] : model(name)) });
  return { prisma };
});

vi.mock("next/cache", () => ({
  unstable_cache: () => async () => ({
    manualClients: state.manualClients,
    hiddenSlugs: [],
    proposals: [],
  }),
  revalidateTag: vi.fn(),
}));

import { deleteClientRecord, isLeadHiddenFrom, listDerivedClients } from "../clients";
import type { EffectiveUser } from "@/server/auth/effective-user";

const lead = {
  id: "lead1",
  workspaceId: "ws1",
  slug: "big-prospect",
  name: "Big Prospect",
  status: "LEAD",
  source: "MANUAL",
  hidden: false,
  leadValue: 50000,
  leadValueCurrency: "GBP",
  createdAt: new Date("2026-12-01T00:00:00.000Z"),
  updatedAt: new Date("2026-12-01T00:00:00.000Z"),
};

const viewer = (role: string) => ({ id: "u1", workspaceId: "ws1", role, permissions: [] }) as unknown as EffectiveUser;

beforeEach(() => {
  state.calls = [];
  state.findFirst = null;
  state.manualClients = [lead];
});

describe("the lead value is money (§430)", () => {
  it("is blanked in the list without financials", async () => {
    const { clients } = await listDerivedClients("ws1", { status: "LEAD", includeFinancials: false });
    expect(clients).toHaveLength(1);
    expect(clients[0].leadValue).toBeNull();
    expect(clients[0].leadValueCurrency).toBeNull();
  });

  it("is shown with financials", async () => {
    const { clients } = await listDerivedClients("ws1", { status: "LEAD", includeFinancials: true });
    expect(clients[0].leadValue).toBe(50000);
    expect(clients[0].leadValueCurrency).toBe("GBP");
  });
});

describe("a lead opens only for a Super Admin (§430)", () => {
  it("is hidden from an Admin", async () => {
    state.findFirst = { status: "LEAD" };
    expect(await isLeadHiddenFrom(viewer("ADMIN"), "ws1", "big-prospect")).toBe(true);
  });

  it("is open to a Super Admin and to a trusted caller with no user", async () => {
    state.findFirst = { status: "LEAD" };
    expect(await isLeadHiddenFrom(viewer("SUPER_ADMIN"), "ws1", "big-prospect")).toBe(false);
    expect(await isLeadHiddenFrom(null, "ws1", "big-prospect")).toBe(false);
  });

  it("does not hide a client that isn't a lead", async () => {
    state.findFirst = { status: "ACTIVE" };
    expect(await isLeadHiddenFrom(viewer("ADMIN"), "ws1", "acme")).toBe(false);
  });
});

describe("deleting a client unassigns its team (§430)", () => {
  it("ends current placements, one with an end date still ahead included, and removes client assignments", async () => {
    state.findFirst = { id: "c1", slug: "acme", hidden: false };
    expect(await deleteClientRecord("ws1", "acme")).toBe(true);
    expect(state.calls).toContainEqual({
      model: "placement",
      method: "updateMany",
      args: { where: { clientId: "c1", OR: [{ endDate: null }, { endDate: { gt: expect.any(Date) } }, { endDate: expect.any(Date) }] }, data: { endDate: expect.any(Date) } },
    });
    expect(state.calls).toContainEqual({
      model: "clientAssignment",
      method: "deleteMany",
      args: { where: { clientId: "c1" } },
    });
  });
});
