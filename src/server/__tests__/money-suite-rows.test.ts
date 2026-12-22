import { describe, expect, it, vi } from "vitest";

/**
 * loadSuiteMoneyRows reads at most 2,000 Press documents. It used to take the OLDEST 2,000, so a
 * busy business's newest invoices dropped out of Money; it now takes the newest and returns them
 * oldest first, as before.
 */

const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: { document: { findMany } } }));
vi.mock("@/server/client-metrics", () => ({ computeClientFinancials: vi.fn() }));
vi.mock("@/server/fx", () => ({ loadFxRates: vi.fn() }));

import { loadSuiteMoneyRows } from "../money";

describe("loadSuiteMoneyRows", () => {
  it("keeps the newest rows under the cap and returns them oldest first", async () => {
    findMany.mockResolvedValueOnce([
      { id: "new", status: "DRAFT", createdAt: new Date("2026-12-20") },
      { id: "old", status: "SENT", createdAt: new Date("2026-01-01") },
    ]);
    const rows = await loadSuiteMoneyRows("w-1", new Date("2026-01-01"));
    expect(findMany.mock.calls[0][0]).toMatchObject({ orderBy: { createdAt: "desc" }, take: 2000 });
    expect(rows.map((r) => r.id)).toEqual(["old", "new"]);
  });
});
