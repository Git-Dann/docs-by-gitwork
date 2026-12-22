import { describe, expect, it } from "vitest";
import {
  amountFromName,
  dateFromName,
  invoiceAccess,
  invoiceYears,
  numberFromName,
  parseInvoiceName,
  sortInvoices,
  summariseInvoices,
  teamSeesInvoices,
  type WikiInvoice,
} from "@/lib/wiki-invoices";

/** §390: who opens Invoices, and what a file name tells the page. */

describe("teamSeesInvoices — inside the business", () => {
  it("Admins and Super Admins see invoices, as for Press invoices", () => {
    expect(teamSeesInvoices("ADMIN", [])).toBe(true);
    expect(teamSeesInvoices("SUPER_ADMIN", [])).toBe(true);
  });
  it("staff and developers only with clients.viewFinancials (HR)", () => {
    expect(teamSeesInvoices("STAFF", [])).toBe(false);
    expect(teamSeesInvoices("DEVELOPER", [])).toBe(false);
    expect(teamSeesInvoices("STAFF", ["clients.viewFinancials"])).toBe(true);
  });
  it("never a guest, whatever it was granted, nor nobody", () => {
    expect(teamSeesInvoices("GUEST", ["clients.viewFinancials"])).toBe(false);
    expect(teamSeesInvoices("", ["clients.viewFinancials"])).toBe(false);
    expect(teamSeesInvoices(null, [])).toBe(false);
  });
});

describe("invoiceAccess", () => {
  it("off is off for everyone", () => {
    expect(invoiceAccess(false, { kind: "team", seesFinancials: true })).toEqual({ ok: false, reason: "off" });
    expect(invoiceAccess(false, { kind: "client", seesInvoices: true })).toEqual({ ok: false, reason: "off" });
  });
  it("a member who may not see money is told nothing", () => {
    expect(invoiceAccess(true, { kind: "team", seesFinancials: false })).toEqual({ ok: false, reason: "hidden" });
  });
  it("a signed-in client user only when ticked", () => {
    expect(invoiceAccess(true, { kind: "client", seesInvoices: false })).toEqual({ ok: false, reason: "hidden" });
    expect(invoiceAccess(true, { kind: "client", seesInvoices: true })).toEqual({ ok: true, audience: "client" });
  });
  it("the share link alone is asked to sign in", () => {
    expect(invoiceAccess(true, { kind: "anonymous" })).toEqual({ ok: false, reason: "sign_in" });
  });
  it("the team sees it as the team", () => {
    expect(invoiceAccess(true, { kind: "team", seesFinancials: true })).toEqual({ ok: true, audience: "team" });
  });
});

describe("reading a file name", () => {
  it("the full pattern", () => {
    expect(parseInvoiceName("INV-0042 2026-11-30 £4,500.pdf")).toEqual({
      number: "INV-0042",
      date: "2026-11-30",
      amount: { minor: 450000, currency: "GBP" },
    });
  });
  it("UK date order, and pence", () => {
    expect(parseInvoiceName("Gitwork invoice 17 - 30.11.2026 - £1,234.50.pdf")).toEqual({
      number: "17",
      date: "2026-11-30",
      amount: { minor: 123450, currency: "GBP" },
    });
  });
  it("a written date, and a month alone", () => {
    expect(dateFromName("Invoice 30 Nov 2026")).toBe("2026-11-30");
    expect(dateFromName("Invoice November 2026")).toBe("2026-11-01");
    expect(dateFromName("Invoice Sept 2026")).toBe("2026-09-01");
  });
  it("an impossible date is no date", () => {
    expect(dateFromName("2026-02-30")).toBeNull();
    expect(dateFromName("31-13-2026")).toBeNull();
  });
  it("an amount needs a currency", () => {
    expect(amountFromName("Invoice 4500")).toBeNull();
    expect(amountFromName("GBP 4,500")).toEqual({ minor: 450000, currency: "GBP" });
    expect(amountFromName("4500 USD")).toEqual({ minor: 450000, currency: "USD" });
    expect(amountFromName("€99.9")).toEqual({ minor: 9990, currency: "EUR" });
  });
  it("an amount's digits are never taken for the number or the date", () => {
    const parsed = parseInvoiceName("Invoice £2026.pdf");
    expect(parsed.amount).toEqual({ minor: 202600, currency: "GBP" });
    expect(parsed.number).toBeNull();
    expect(parsed.date).toBeNull();
  });
  it("numbers in their usual shapes", () => {
    expect(numberFromName("INV0042")).toBe("INV0042");
    expect(numberFromName("inv_0042")).toBe("INV-0042");
    expect(numberFromName("Invoice #42")).toBe("42");
    expect(numberFromName("Statement #7")).toBe("7");
    expect(numberFromName("Wedge monthly retainer")).toBeNull();
  });
  it("a plain name gives nothing, and that is fine", () => {
    expect(parseInvoiceName("Wedge retainer.pdf")).toEqual({ number: null, date: null, amount: null });
  });
  it("a Google Doc's name, which has no extension, keeps its pence and its year", () => {
    expect(parseInvoiceName("INV-0042 - £1,200.50").amount).toEqual({ minor: 120050, currency: "GBP" });
    expect(parseInvoiceName("Invoice 17 - 30.11.2026").date).toBe("2026-11-30");
  });
});

function invoice(partial: Partial<WikiInvoice> & { id: string }): WikiInvoice {
  return {
    name: `${partial.id}.pdf`,
    number: null,
    date: null,
    dateFrom: null,
    amount: null,
    path: "",
    mimeType: "application/pdf",
    size: null,
    ...partial,
  } as WikiInvoice;
}

describe("the page's figures", () => {
  const list = [
    invoice({ id: "a", date: "2025-12-01", amount: { minor: 100000, currency: "GBP" } }),
    invoice({ id: "b", date: "2026-11-30", amount: { minor: 450000, currency: "GBP" } }),
    invoice({ id: "c", date: "2026-10-31" }),
    invoice({ id: "d" }),
    invoice({ id: "e", date: "2026-01-15", amount: { minor: 5000, currency: "USD" } }),
  ];

  it("sorts newest first, undated last", () => {
    expect(sortInvoices(list).map((i) => i.id)).toEqual(["b", "c", "e", "a", "d"]);
  });
  it("totals a year per currency and says how many had no amount", () => {
    const s = summariseInvoices(list, 2026);
    expect(s.count).toBe(5);
    expect(s.latest?.id).toBe("b");
    expect(s.yearCount).toBe(3);
    expect(s.yearWithoutAmount).toBe(1);
    expect(s.yearTotals).toEqual(
      expect.arrayContaining([
        { currency: "GBP", minor: 450000 },
        { currency: "USD", minor: 5000 },
      ]),
    );
  });
  it("lists the years, newest first", () => {
    expect(invoiceYears(list)).toEqual([2026, 2025]);
  });
});
