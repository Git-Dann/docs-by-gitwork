import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/server/proposals", () => ({ DEFAULT_WORKSPACE_SLUG: "gitwork" }));
vi.mock("@/server/auth/effective-user", () => ({ ForbiddenError: class extends Error {} }));
vi.mock("@/server/billing/notify", () => ({ emailTrialEnding: vi.fn() }));

import { ledgerFiltersFromUrl, ledgerWhere, mergeTimeline } from "../payments";

/** The Payments page's filters and a business's timeline (§421). */

describe("ledgerWhere", () => {
  it("no filters means everything", () => {
    expect(ledgerWhere("invoices", {}, null)).toEqual({});
  });

  it("dates cover the whole of the last day, on the right column for each tab", () => {
    const w = ledgerWhere("payments", { from: "2026-12-01", to: "2026-12-31" }, null) as { AND: Record<string, { gte: Date; lt: Date }>[] };
    expect(w.AND[0].stripeCreatedAt.gte.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(w.AND[0].stripeCreatedAt.lt.toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(Object.keys((ledgerWhere("events", { from: "2026-12-01" }, null) as { AND: object[] }).AND[0])).toEqual(["createdAt"]);
  });

  it("a status is used only when it belongs to the tab", () => {
    expect(ledgerWhere("invoices", { status: "paid" }, null)).toEqual({ AND: [{ status: "paid" }] });
    expect(ledgerWhere("invoices", { status: "deleted_everything" }, null)).toEqual({});
  });

  it("search matches the businesses found, or the tab's own fields; nothing found finds nothing", () => {
    const w = ledgerWhere("payments", { q: "4242" }, ["w1"]) as { AND: { OR: object[] }[] };
    expect(w.AND[0].OR).toContainEqual({ workspaceId: { in: ["w1"] } });
    expect(w.AND[0].OR).toContainEqual({ cardLast4: "4242" });
  });
});

describe("ledgerFiltersFromUrl", () => {
  it("reads the tab, filters and page, and falls back to invoices for an unknown tab", () => {
    const r = ledgerFiltersFromUrl(new URL("https://x/api?tab=refunds&status=x&from=2026-12-01&q=acme&page=2"));
    expect(r).toMatchObject({ tab: "refunds", page: 2, filters: { from: "2026-12-01", q: "acme" } });
    expect(ledgerFiltersFromUrl(new URL("https://x/api?tab=users")).tab).toBe("invoices");
  });
});

describe("mergeTimeline", () => {
  it("newest first, with who did it, and a refund in its payment's currency", () => {
    const items = mergeTimeline(
      [{ id: "e1", createdAt: new Date("2026-12-03T00:00:00Z"), kind: "trial", summary: "Trial extended", amount: null, byUserId: "u1" }],
      [{ id: "i1", stripeCreatedAt: new Date("2026-12-01T00:00:00Z"), number: "A-1", stripeInvoiceId: "in_1", status: "paid", total: 4800, currency: "usd" }],
      [{ id: "p1", stripeCreatedAt: new Date("2026-12-02T00:00:00Z"), status: "failed", amount: 4800, currency: "usd", failureReason: "Card declined" }],
      [{ id: "r1", stripeCreatedAt: new Date("2026-12-04T00:00:00Z"), amount: 100, paymentId: "p1", note: null }],
      new Map([["u1", "Dan"]]),
    );
    expect(items.map((i) => i.summary)).toEqual(["Refund", "Trial extended", "Payment failed: Card declined", "Invoice A-1: paid"]);
    expect(items[0].currency).toBe("usd");
    expect(items[1].by).toBe("Dan");
    expect(items[2].by).toBeNull();
  });
});
