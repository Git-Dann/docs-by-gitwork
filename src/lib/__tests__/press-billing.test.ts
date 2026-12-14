import { describe, expect, it } from "vitest";
import {
  BillingSettingsSchema,
  DEFAULT_BILLING,
  followUpsFor,
  formatIban,
  formatSortCode,
  hasBankDetails,
  normaliseBilling,
  readSuiteMoney,
  suiteTotals,
} from "@/lib/press-billing";

describe("press billing", () => {
  it("adds up in pence, so totals never drift", () => {
    const t = suiteTotals(
      [
        { description: "A", quantity: 3, unitPrice: 0.1 },
        { description: "B", quantity: 1, unitPrice: 1999.99 },
      ],
      20,
    );
    expect(t.lines.map((l) => l.amount)).toEqual([0.3, 1999.99]);
    expect(t.subtotal).toBe(2000.29);
    expect(t.vat).toBe(400.06);
    expect(t.total).toBe(2400.35);
  });

  it("a zero VAT rate charges no VAT", () => {
    expect(suiteTotals([{ description: "A", quantity: 2, unitPrice: 50 }], 0)).toMatchObject({ subtotal: 100, vat: 0, total: 100 });
  });

  it("accepts real UK and international details, and refuses malformed ones", () => {
    const ok = BillingSettingsSchema.safeParse({
      ...DEFAULT_BILLING,
      sortCode: "12 34 56",
      accountNumber: "12345678",
      iban: "gb29 nwbk 6016 1331 9268 19",
      bic: "NWBKGB2L",
    });
    expect(ok.success).toBe(true);
    for (const bad of [{ sortCode: "12345" }, { accountNumber: "1234" }, { iban: "GB29" }, { bic: "NOPE" }, { paymentDays: 400 }, { extra: 1 }]) {
      expect(BillingSettingsSchema.safeParse({ ...DEFAULT_BILLING, ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("stores one canonical spelling", () => {
    const n = normaliseBilling({ ...DEFAULT_BILLING, sortCode: "123456", accountNumber: "1234 5678", iban: "gb29nwbk60161331926819", bic: "nwbkgb2l" });
    expect(n).toMatchObject({ sortCode: "12-34-56", accountNumber: "12345678", iban: "GB29 NWBK 6016 1331 9268 19", bic: "NWBKGB2L" });
    expect(formatSortCode("12-34-5")).toBe("12-34-5");
    expect(formatIban("de89370400440532013000")).toBe("DE89 3704 0044 0532 0130 00");
  });

  it("knows when someone could actually pay", () => {
    expect(hasBankDetails(DEFAULT_BILLING)).toBe(false);
    expect(hasBankDetails({ ...DEFAULT_BILLING, sortCode: "12-34-56" })).toBe(false);
    expect(hasBankDetails({ ...DEFAULT_BILLING, sortCode: "12-34-56", accountNumber: "12345678" })).toBe(true);
    expect(hasBankDetails({ ...DEFAULT_BILLING, iban: "GB29 NWBK 6016 1331 9268 19" })).toBe(true);
  });

  it("reads a document's stored lines, and ignores anything malformed", () => {
    const items = [{ description: "Build", quantity: 1, unitPrice: 100 }];
    expect(readSuiteMoney({ pressSuiteMoney: { items, vatRate: 20, fromQuote: "QUO-1" } })).toEqual({ items, vatRate: 20, fromQuote: "QUO-1" });
    expect(readSuiteMoney({ pressSuiteMoney: { items: [{ description: "" }], vatRate: 20 } })).toBeNull();
    expect(readSuiteMoney({})).toBeNull();
    expect(readSuiteMoney(null)).toBeNull();
  });

  it("offers a follow-up only on a suite quote or invoice", () => {
    expect(followUpsFor("quote")).toEqual(["invoice-from-quote"]);
    expect(followUpsFor("invoice")).toEqual(["next-invoice", "reminder-from-invoice", "receipt-from-invoice", "credit-from-invoice"]);
    expect(followUpsFor("deposit-invoice")).toEqual([]);
    expect(followUpsFor(undefined)).toEqual([]);
  });
});
