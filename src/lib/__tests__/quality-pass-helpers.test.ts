/**
 * §430: shared helpers that were wrong at the edges — dates, money rounding, CSV and links.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { parseQuickAdd } from "@/lib/my-work/quick-add";
import { costingTotals } from "@/lib/costing-totals";
import { suiteTotals } from "@/lib/press-billing";
import { safeUrl } from "@/lib/markdown";
import { proposalCostingSchema } from "@/server/validators";
import { clubsToCsv, type GolfClubDTO } from "@/server/golf-clubs";

describe("quick add: a date that doesn't exist next year", () => {
  it("29 feb after this year's has passed is not 1 March", () => {
    expect(parseQuickAdd("Renew 29 feb", { today: "2028-03-05" }).dueDate).toBeNull();
  });
  it("29 feb before it passes, in a leap year, still works", () => {
    expect(parseQuickAdd("Renew 29 feb", { today: "2028-01-05" }).dueDate).toBe("2028-02-29");
  });
});

describe("costing totals", () => {
  it("rows shown add up to the total shown", () => {
    const t = costingTotals([100.05], 10, 20);
    expect(t).toEqual({ subtotal: 100.05, discountAmount: 10.01, taxValue: 18.01, total: 108.05 });
    expect(Math.round((t.subtotal - t.discountAmount + t.taxValue) * 100) / 100).toBe(t.total);
  });
  it("the costing route clamps a discount over 100%, so an older document still saves", () => {
    expect(proposalCostingSchema.parse({ costLineItems: [], discount: 150 }).discount).toBe(100);
    expect(proposalCostingSchema.safeParse({ costLineItems: [], discount: -1 }).success).toBe(false);
    expect(proposalCostingSchema.safeParse({ costLineItems: [], discount: 100 }).success).toBe(true);
  });
});

describe("press billing rounding", () => {
  it("£1.005 is 101p, not 100p from float error", () => {
    expect(suiteTotals([{ description: "x", quantity: 1, unitPrice: 1.005 }], 0).subtotal).toBe(1.01);
  });
  it("a credit line mirrors the invoice line", () => {
    const inv = suiteTotals([{ description: "x", quantity: 0.5, unitPrice: 0.01 }], 20);
    const cred = suiteTotals([{ description: "x", quantity: 0.5, unitPrice: -0.01 }], 20);
    expect(cred.lines[0].amount).toBe(-inv.lines[0].amount);
    expect(cred.total).toBe(-inv.total);
  });
});

describe("safeUrl", () => {
  it("refuses protocol-relative links that look site-relative", () => {
    expect(safeUrl("//evil.com")).toBeNull();
    expect(safeUrl("/\\evil.com")).toBeNull();
    expect(safeUrl("/app/docs")).toBe("/app/docs");
    expect(safeUrl("#top")).toBe("#top");
  });
});

describe("golf clubs CSV", () => {
  const club = (over: Partial<GolfClubDTO>): GolfClubDTO => ({
    id: "1",
    manufacturer: "Acme",
    category: "driver",
    modelName: "X",
    modelFamily: null,
    modelYear: 2026,
    status: "ACTIVE",
    naturalKey: "k",
    aliases: [],
    imageUrls: [],
    specifications: {},
    variants: [],
    ...over,
  });
  it("neutralises formulas and quotes a carriage return", () => {
    const row = clubsToCsv([club({ modelName: "=HYPERLINK(1)", modelFamily: "a\rb" })]).split("\n")[1];
    expect(row).toBe("Acme,driver,'=HYPERLINK(1),\"a\rb\",2026,ACTIVE,,,,");
  });
});
