import { beforeEach, describe, expect, it, vi } from "vitest";

// §469: the shipped catalogue is written on every boot. It must not write over an edit, or bring
// back what someone archived.
const prisma = vi.hoisted(() => ({
  starter: { findMany: vi.fn(), upsert: vi.fn(async () => ({})), deleteMany: vi.fn(async () => ({ count: 0 })) },
}));
vi.mock("@/lib/prisma", () => ({ prisma }));

import { STARTER_BUILT_INS, seedBuiltInStarters } from "../starters-catalog";
import { seedStarterAdditions } from "../starters-additions-seed";
import { seedDesignSystemStarters } from "../design-starters-seed";

type Upsert = { where: { slug: string }; update: Record<string, unknown> };
const upserts = () => prisma.starter.upsert.mock.calls.map((c) => (c as unknown as [Upsert])[0]);

describe("seeding the starters", () => {
  beforeEach(() => vi.clearAllMocks());

  it("leaves an edited built-in alone and refreshes the rest", async () => {
    const mine = STARTER_BUILT_INS[0].slug;
    prisma.starter.findMany.mockResolvedValue([{ slug: mine }]);
    await seedBuiltInStarters("w1");
    expect(upserts().find((u) => u.where.slug === mine)!.update).toEqual({});
    expect(upserts().find((u) => u.where.slug === STARTER_BUILT_INS[1].slug)!.update).toMatchObject({ name: STARTER_BUILT_INS[1].name });
  });

  // seedStarterAdditions and seedDesignSystemStarters share the exact same
  // edited.has(slug) ? {} : {...} branch as seedBuiltInStarters above, and the same risk of
  // clobbering a user's edit on reboot — exercise it here too rather than leaving it covered
  // only by the "never un-archives" test, which doesn't touch this branch at all.
  it.each([seedStarterAdditions, seedDesignSystemStarters])("leaves an edited addition/design starter alone (%#)", async (seed) => {
    prisma.starter.findMany.mockResolvedValue([]);
    await seed("w1");
    const all = upserts();
    const mine = all[0].where.slug;
    const other = all[1].where.slug;
    vi.clearAllMocks();
    prisma.starter.findMany.mockResolvedValue([{ slug: mine }]);
    await seed("w1");
    expect(upserts().find((u) => u.where.slug === mine)!.update).toEqual({});
    expect(upserts().find((u) => u.where.slug === other)!.update).not.toEqual({});
  });

  it.each([seedBuiltInStarters, seedStarterAdditions, seedDesignSystemStarters])("never un-archives (%#)", async (seed) => {
    prisma.starter.findMany.mockResolvedValue([]);
    await seed("w1");
    expect(upserts().length).toBeGreaterThan(0);
    for (const u of upserts()) expect(u.update).not.toHaveProperty("isArchived");
  });
});
