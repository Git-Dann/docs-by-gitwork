/**
 * The client page's own endpoint keeps a client's money from people who can't see it (§428, §434).
 *
 * `GET /api/clients/[slug]` used to return the retainer, the lead value and the bank summary
 * (last four digits, currency) to anyone who could open the client, a developer assigned to it
 * included, while Portal's list blanked the same figures. §428 blanked the retainer and lead value
 * in the route; §434 added the bank summary and made `getDerivedClientDetail` blank them unless
 * asked. This drives the real route and the real `getDerivedClientDetail` over a stubbed Prisma.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EffectiveUser } from "@/server/auth/effective-user";

const h = vi.hoisted(() => ({
  viewer: null as EffectiveUser | null,
  updateClientRecord: vi.fn(),
  revealClientBank: vi.fn(),
  recordAuditEntry: vi.fn(async () => {}),
}));

const CLIENT = {
  id: "client_1",
  workspaceId: "ws_1",
  name: "Fairway Club",
  slug: "fairway",
  logoUrl: null,
  status: "ACTIVE",
  hidden: false,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-12-01T00:00:00Z"),
  website: "https://fairway.example",
  primaryContactName: "Pat",
  retainerDays: 6,
  retainerDaysUsed: 4,
  retainerPeriodMonth: new Date().toISOString().slice(0, 7),
  leadValue: 18000,
  leadValueCurrency: "GBP",
  productTeamUserIds: [],
};

// Every model answers empty, except the client itself and its bank account.
function model(name: string) {
  return new Proxy(
    {},
    {
      get(_t, method: string) {
        return async () => {
          if (name === "workspaceClient" && method === "findMany") return [CLIENT];
          if (name === "clientBankAccount" && method === "findUnique") {
            return { currency: "GBP", accountNumberLast4: "4321" };
          }
          if (method === "findMany" || method === "groupBy") return [];
          if (method === "count") return 0;
          return null;
        };
      },
    },
  );
}

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({
  prisma: new Proxy({}, { get: (_t, name: string) => model(name) }),
}));
vi.mock("next/cache", () => ({
  unstable_cache: (fn: unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("@/server/auth/effective-user", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/effective-user")>()),
  getEffectiveUserOrNull: vi.fn(async () => h.viewer),
  // The bank reveal asks for a named person: no identity is a 401, as the real one throws.
  requireAuthedUser: vi.fn(async () => {
    if (!h.viewer) {
      const { UnauthorizedError } = await import("@/server/auth/effective-user");
      throw new UnauthorizedError();
    }
    return h.viewer;
  }),
}));
vi.mock("@/server/client-assignments", () => ({ assertClientAccessBySlug: vi.fn(async () => {}) }));
vi.mock("@/server/workspaces/scope", () => ({
  workspaceIdForRequest: vi.fn(async () => "ws_1"),
  requestWorkspaceId: vi.fn(async () => "ws_1"),
}));
vi.mock("@/server/clients", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/clients")>()),
  updateClientRecord: h.updateClientRecord,
  revealClientBank: h.revealClientBank,
}));
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: h.recordAuditEntry }));

import { GET, PATCH } from "../[slug]/route";
import { POST as revealBank } from "../[slug]/bank/route";

function user(role: string, permissions: string[] = []): EffectiveUser {
  return {
    id: `u_${role}`,
    email: `${role.toLowerCase()}@example.test`,
    name: role,
    avatarUrl: null,
    role,
    permissions,
    workspaceId: "ws_1",
    membershipId: `m_${role}`,
  };
}

const context = { params: Promise.resolve({ slug: "fairway" }) };

async function readClient() {
  const res = await GET(new NextRequest("http://localhost/api/clients/fairway"), context);
  expect(res.status).toBe(200);
  const body = await res.json();
  return (body.data ?? body).client as Record<string, unknown>;
}

describe("GET /api/clients/[slug] keeps a client's money from non-financial viewers", () => {
  beforeEach(() => {
    h.viewer = null;
    h.updateClientRecord.mockReset();
  });

  it("a developer on the client gets nulls for the retainer, lead value and bank", async () => {
    h.viewer = user("STAFF", ["clients"]);
    const client = await readClient();
    expect(client.retainerDays).toBeNull();
    expect(client.retainerDaysUsed).toBeNull();
    expect(client.leadValue).toBeNull();
    expect(client.leadValueCurrency).toBeNull();
    expect(client.bank).toBeNull();
    // The rest of the record still arrives.
    expect(client.name).toBe("Fairway Club");
    expect(client.website).toBe("https://fairway.example");
  });

  it("someone holding clients.viewFinancials gets the figures", async () => {
    h.viewer = user("ADMIN", ["clients", "clients.viewFinancials"]);
    const client = await readClient();
    expect(client.retainerDays).toBe(6);
    expect(client.retainerDaysUsed).toBe(4);
    expect(client.leadValue).toBe(18000);
    expect(client.leadValueCurrency).toBe("GBP");
    expect(client.bank).toEqual({ onFile: true, currency: "GBP", accountNumberLast4: "4321" });
  });

  it("a Super Admin gets the figures", async () => {
    h.viewer = user("SUPER_ADMIN");
    const client = await readClient();
    expect(client.retainerDays).toBe(6);
    expect(client.bank).not.toBeNull();
  });

  it("no identity (a trusted API-key caller) gets the figures, as §428 decided", async () => {
    h.viewer = null;
    const client = await readClient();
    expect(client.retainerDays).toBe(6);
    expect(client.bank).not.toBeNull();
  });
});

describe("PATCH /api/clients/[slug] doesn't let a blanked retainer wipe the real one", () => {
  beforeEach(() => {
    h.updateClientRecord.mockReset();
    h.updateClientRecord.mockResolvedValue({ id: "client_1", slug: "fairway" });
  });

  async function save(body: Record<string, unknown>) {
    const res = await PATCH(
      new NextRequest("http://localhost/api/clients/fairway", { method: "PATCH", body: JSON.stringify(body) }),
      context,
    );
    expect(res.status).toBe(200);
    return h.updateClientRecord.mock.calls[0][2] as Record<string, unknown>;
  }

  it("drops the money fields from an editor who can't see them", async () => {
    h.viewer = user("ADMIN", ["clients", "clients.manage"]);
    const written = await save({ website: "https://new.example", retainerDays: null, retainerDaysUsed: null, leadValue: 1 });
    expect(written.website).toBe("https://new.example");
    expect(written).not.toHaveProperty("retainerDays");
    expect(written).not.toHaveProperty("retainerDaysUsed");
    expect(written).not.toHaveProperty("leadValue");
  });

  it("keeps them for a financial editor", async () => {
    h.viewer = user("ADMIN", ["clients", "clients.manage", "clients.viewFinancials"]);
    const written = await save({ retainerDays: 8, retainerDaysUsed: null });
    expect(written.retainerDays).toBe(8);
    expect(written.retainerDaysUsed).toBeNull();
  });
});

describe("getDerivedClientDetail and listDerivedClients fail closed", () => {
  it("the detail blanks the money unless the caller asks for it", async () => {
    const { getDerivedClientDetail } = await import("@/server/clients");
    const hidden = (await getDerivedClientDetail("ws_1", "fairway"))!.client;
    expect(hidden.retainerDays).toBeNull();
    expect(hidden.leadValue).toBeNull();
    expect(hidden.bank).toBeNull();
    const shown = (await getDerivedClientDetail("ws_1", "fairway", undefined, { includeFinancials: true }))!.client;
    expect(shown.bank).toEqual({ onFile: true, currency: "GBP", accountNumberLast4: "4321" });
  });

  it("blanks leadValue unless includeFinancials", async () => {
    const { listDerivedClients } = await import("@/server/clients");
    const hidden = (await listDerivedClients("ws_1", { status: "ALL" })).clients[0];
    expect(hidden.leadValue).toBeNull();
    expect(hidden.leadValueCurrency).toBeNull();
    expect(hidden.retainerDays).toBeNull();

    const shown = (await listDerivedClients("ws_1", { status: "ALL", includeFinancials: true })).clients[0];
    expect(shown.leadValue).toBe(18000);
    expect(shown.leadValueCurrency).toBe("GBP");
    expect(shown.retainerDays).toBe(6);
  });
});

describe("POST /api/clients/[slug]/bank needs the financials permission too (§430)", () => {
  const BANK = { accountHolder: "Fairway Club Ltd", sortCode: "12-34-56", accountNumber: "87654321", currency: "GBP" };

  beforeEach(() => {
    h.revealClientBank.mockReset();
    h.revealClientBank.mockResolvedValue(BANK);
    h.recordAuditEntry.mockClear();
  });

  async function reveal() {
    return revealBank(new NextRequest("http://localhost/api/clients/fairway/bank", { method: "POST" }), {
      params: Promise.resolve({ slug: "fairway" }),
    });
  }

  it("refuses a client manager who can't see money, before anything is decrypted", async () => {
    h.viewer = user("ADMIN", ["clients", "clients.manage"]);
    const res = await reveal();
    expect(res.status).toBe(403);
    expect(h.revealClientBank).not.toHaveBeenCalled();
    expect(h.recordAuditEntry).not.toHaveBeenCalled();
  });

  it("refuses a financial viewer who can't manage clients", async () => {
    h.viewer = user("STAFF", ["clients", "clients.viewFinancials"]);
    expect((await reveal()).status).toBe(403);
    expect(h.revealClientBank).not.toHaveBeenCalled();
  });

  it("refuses a caller with no person behind it (the reveal is audited against who looked)", async () => {
    h.viewer = null;
    expect((await reveal()).status).toBe(401);
    expect(h.revealClientBank).not.toHaveBeenCalled();
  });

  it("reveals to a financial client manager, and records who looked", async () => {
    h.viewer = user("ADMIN", ["clients", "clients.manage", "clients.viewFinancials"]);
    const res = await reveal();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect((body.data ?? body).bank).toEqual(BANK);
    expect(h.recordAuditEntry).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: "u_ADMIN", action: "client.bank.revealed", target: "fairway" }),
    );
  });

  it("reveals to a Super Admin", async () => {
    h.viewer = user("SUPER_ADMIN");
    expect((await reveal()).status).toBe(200);
  });
});
