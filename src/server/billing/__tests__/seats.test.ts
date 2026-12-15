import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Seat limits (§368): counted exactly as Settings → Billing and the Stripe sync count them
 * (every active member, guests included), and never applied to Gitwork or a plan with no limit.
 */

const db = vi.hoisted(() => ({
  workspace: { slug: "acme", planId: "p1" } as { slug: string; planId: string | null } | null,
  seatLimit: 3 as number | null,
  active: 0,
  countWhere: null as unknown,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: { findUnique: vi.fn(async () => db.workspace) },
    plan: { findUnique: vi.fn(async () => ({ seatLimit: db.seatLimit })) },
    workspaceMember: {
      count: vi.fn(async (args: { where: unknown }) => {
        db.countWhere = args.where;
        return db.active;
      }),
    },
  },
}));

import { SeatLimitError, assertSeatAvailable, countActiveSeats, seatRefusal, seatUsage } from "../seats";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";

beforeEach(() => {
  db.workspace = { slug: "acme", planId: "p1" };
  db.seatLimit = 3;
  db.active = 0;
  db.countWhere = null;
});

describe("countActiveSeats", () => {
  it("counts active members, guests included, as the plan bills them", async () => {
    db.active = 4;
    await expect(countActiveSeats("w1")).resolves.toBe(4);
    // ACTIVE_MEMBER and nothing else: no role filter, so guests are counted.
    expect(db.countWhere).toEqual({ workspaceId: "w1", ...ACTIVE_MEMBER });
  });
});

describe("the seat limit", () => {
  it("lets a business add people up to its plan's limit", async () => {
    db.active = 2;
    await expect(assertSeatAvailable("w1")).resolves.toBeUndefined();
    await expect(seatUsage("w1")).resolves.toEqual({ limit: 3, active: 2 });
  });

  it("refuses the next person once every seat is taken, with a 409 and a plain message", async () => {
    db.active = 3;
    const err = await assertSeatAvailable("w1").catch((e) => e);
    expect(err).toBeInstanceOf(SeatLimitError);
    expect(err.status).toBe(409);
    expect(err.message).toMatch(/3 seats and all of them are in use/);
  });

  it("never applies to Gitwork", async () => {
    db.workspace = { slug: "gitwork", planId: "p1" };
    db.active = 999;
    await expect(seatRefusal("w1")).resolves.toBeNull();
  });

  it("doesn't apply without a plan, or with a plan that has no limit", async () => {
    db.active = 999;
    db.workspace = { slug: "acme", planId: null };
    await expect(seatRefusal("w1")).resolves.toBeNull();
    db.workspace = { slug: "acme", planId: "p1" };
    db.seatLimit = null;
    await expect(seatRefusal("w1")).resolves.toBeNull();
  });
});
