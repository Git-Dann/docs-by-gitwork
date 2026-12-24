// @vitest-environment node
/**
 * PATCH /api/codeclear/candidates/[id] and rates (§430):
 *  - without `code.viewRates` the rate fields are ignored, never cleared;
 *  - an unchanged rate does not rewrite the rate card;
 *  - a combined re-link + rate edit prices the NEW rate card.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";

const s = vi.hoisted(() => ({
  canViewRates: true,
  existing: {} as Record<string, unknown>,
  candidateUpdates: [] as Record<string, unknown>[],
  cardUpdates: [] as { where: { id: string }; data: Record<string, unknown> }[],
  cards: {} as Record<string, { sourceRate: unknown; billingPeriod: string; sourceCurrencyCode: string }>,
}));

vi.mock("@/server/auth/effective-user", () => ({
  assertCan: vi.fn(),
  canManageCode: () => true,
  canViewRates: () => s.canViewRates,
  getEffectiveUserOrNull: vi.fn(async () => ({ id: "u1" })),
}));
vi.mock("@/server/workspaces/scope", () => ({
  requestActor: vi.fn(async () => ({ workspace: { id: "ws" }, user: { name: "U", email: "u@x" } })),
  workspaceIdForRequest: vi.fn(async () => "ws"),
}));
vi.mock("@/server/codeclear", () => ({
  codeClearDetailInclude: {},
  serializeCandidateDetails: (c: unknown, opts?: unknown) => ({ c, opts }),
}));
vi.mock("@/lib/prisma", () => {
  const tx = {
    candidate: {
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        s.candidateUpdates.push(data);
        return { id: "c1", name: "Ali", primaryStack: "TS" };
      }),
    },
    rateCardPerson: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => s.cards[where.id] ?? null),
      update: vi.fn(async (args: { where: { id: string }; data: Record<string, unknown> }) => {
        s.cardUpdates.push(args);
        return {};
      }),
      create: vi.fn(async () => ({ id: "new-card" })),
    },
  };
  return {
    prisma: {
      candidate: {
        findFirst: vi.fn(async () => s.existing),
        findFirstOrThrow: vi.fn(async () => ({ id: "c1" })),
      },
      rateCardPerson: { findFirst: vi.fn(async ({ where }: { where: { id: string } }) => (s.cards[where.id] ? { id: where.id } : null)) },
      $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    },
  };
});

import { PATCH } from "../candidates/[id]/route";

const CARD_A = "cjld2cjxh0000qzrmn831i7rn";
const CARD_B = "cjld2cyuq0000t3rmniod1foy";

function call(body: Record<string, unknown>) {
  const req = new Request("http://x/api/codeclear/candidates/c1", { method: "PATCH", body: JSON.stringify(body) });
  return PATCH(req as never, { params: Promise.resolve({ id: "c1" }) });
}

beforeEach(() => {
  s.canViewRates = true;
  s.existing = { id: "c1", workspaceId: "ws", status: "ACTIVE", signalSources: [], primaryStack: "TS", rateCardPersonId: CARD_A };
  s.candidateUpdates = [];
  s.cardUpdates = [];
  s.cards = {
    [CARD_A]: { sourceRate: new Prisma.Decimal(5000), billingPeriod: "MONTH", sourceCurrencyCode: "GBP" },
    [CARD_B]: { sourceRate: new Prisma.Decimal(4000), billingPeriod: "MONTH", sourceCurrencyCode: "GBP" },
  };
});

describe("candidate PATCH rates", () => {
  it("ignores rate fields from someone without code.viewRates", async () => {
    s.canViewRates = false;
    const res = await call({ name: "Ali", hourlyRate: null, currency: "USD" });
    expect(res.status).toBe(200);
    expect(s.candidateUpdates[0]).not.toHaveProperty("hourlyRate");
    expect(s.candidateUpdates[0]).not.toHaveProperty("currency");
    expect(s.cardUpdates).toHaveLength(0);
  });

  it("does not rewrite the rate card when the rate is unchanged", async () => {
    await call({ name: "Ali", hourlyRate: 5000, currency: "GBP" });
    expect(s.cardUpdates).toHaveLength(0);
  });

  it("updates the linked card when the rate changed", async () => {
    await call({ name: "Ali", hourlyRate: 5500, currency: "GBP" });
    expect(s.cardUpdates).toHaveLength(1);
    expect(s.cardUpdates[0].where.id).toBe(CARD_A);
  });

  it("prices the new card on a combined re-link + rate edit", async () => {
    await call({ rateCardPersonId: CARD_B, hourlyRate: 4200, currency: "GBP" });
    expect(s.cardUpdates).toHaveLength(1);
    expect(s.cardUpdates[0].where.id).toBe(CARD_B);
  });
});
