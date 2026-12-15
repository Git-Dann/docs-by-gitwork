import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { applyCredits, invoicedQuotes, pressMoney, pressQuoteTerms, quoteWonAt, summariseBilling, type SuiteRow } from "@/lib/money-press";
import { creditNoteTotal } from "@/lib/press-billing";
import { summariseMoney } from "@/lib/money";

const NOW = new Date("2026-12-15T12:00:00Z");
const d = (iso: string) => new Date(iso);

function row(over: Partial<SuiteRow> & { id: string; metadata: unknown }): SuiteRow {
  return {
    title: over.id,
    clientId: "c1",
    documentNumber: null,
    status: "DRAFT",
    acceptedAt: null,
    declinedAt: null,
    sharedAt: null,
    firstViewedAt: null,
    createdAt: d("2026-11-01T10:00:00Z"),
    updatedAt: d("2026-11-01T10:00:00Z"),
    signatureRequests: [],
    ...over,
  };
}

const money = (items: Array<[string, number, number]>, vatRate = 20) => ({
  items: items.map(([description, quantity, unitPrice]) => ({ description, quantity, unitPrice })),
  vatRate,
});

const quote = (id: string, over: Partial<SuiteRow> = {}, items: Array<[string, number, number]> = [["Build", 2, 5000]]) =>
  row({ id, metadata: { pressSuite: "quote", pressSuiteMoney: money(items) }, ...over });

const invoice = (id: string, over: Partial<SuiteRow> = {}, extra: Record<string, unknown> = {}) =>
  row({
    id,
    metadata: { pressSuite: "invoice", pressSuiteMoney: money([["Build", 1, 1000]]), pressSuiteDueAt: "2026-12-01T00:00:00Z", ...extra },
    ...over,
  });

describe("pressQuoteTerms", () => {
  it("is the quote's lines before VAT, earned once", () => {
    expect(pressQuoteTerms({ pressSuite: "quote", pressSuiteMoney: money([["Build", 2, 5000], ["Discount", 1, -1000]]) })).toEqual({
      currency: "GBP",
      lines: [{ kind: "once", amount: 9000 }],
      total: 9000,
    });
  });

  it("is null for an invoice, an unpriced quote, or a quote worth nothing", () => {
    expect(pressQuoteTerms({ pressSuite: "invoice", pressSuiteMoney: money([["x", 1, 10]]) })).toBeNull();
    expect(pressQuoteTerms({ pressSuite: "quote" })).toBeNull();
    expect(pressQuoteTerms({ pressSuite: "quote", pressSuiteMoney: money([["x", 1, 0]]) })).toBeNull();
    expect(pressQuoteTerms(null)).toBeNull();
  });
});

describe("quoteWonAt", () => {
  const base = { status: "SENT", acceptedAt: null, updatedAt: d("2026-11-20T00:00:00Z"), signatureRequests: [] };

  it("is the earliest of accepted, signed and invoiced", () => {
    expect(quoteWonAt(base)).toBeNull();
    expect(quoteWonAt(base, d("2026-11-10T00:00:00Z"))?.toISOString()).toBe("2026-11-10T00:00:00.000Z");
    expect(
      quoteWonAt(
        { ...base, acceptedAt: d("2026-11-12T00:00:00Z"), signatureRequests: [{ status: "COMPLETED", completedAt: d("2026-11-05T00:00:00Z"), sentAt: null }] },
        d("2026-11-10T00:00:00Z"),
      )?.toISOString(),
    ).toBe("2026-11-05T00:00:00.000Z");
  });

  it("counts an ACCEPTED status with no date at its last update, and a SENT signature not at all", () => {
    expect(quoteWonAt({ ...base, status: "ACCEPTED" })?.toISOString()).toBe("2026-11-20T00:00:00.000Z");
    expect(quoteWonAt({ ...base, signatureRequests: [{ status: "SENT", completedAt: null, sentAt: d("2026-11-01T00:00:00Z") }] })).toBeNull();
  });
});

describe("pressMoney", () => {
  it("a quote is won the day it was first invoiced", () => {
    const rows = [
      quote("q1"),
      invoice("i1", { createdAt: d("2026-11-20T09:00:00Z") }, { pressSuiteFrom: "q1" }),
      invoice("i2", { createdAt: d("2026-11-18T09:00:00Z") }, { pressSuiteFrom: "q1" }),
    ];
    expect(invoicedQuotes(rows).get("q1")?.toISOString()).toBe("2026-11-18T09:00:00.000Z");
    const out = pressMoney(rows, NOW);
    expect(out.won).toEqual([expect.objectContaining({ id: "q1", wonAt: "2026-11-18T09:00:00.000Z", terms: expect.objectContaining({ total: 10000 }) })]);
    expect(out.pipeline).toEqual([]);
    expect(out.invoices.map((i) => i.id)).toEqual(["i1", "i2"]);
  });

  it("an undecided quote shared in the last 120 days is pipeline; older, declined or never shared is not", () => {
    const out = pressMoney(
      [
        quote("fresh", { sharedAt: d("2026-12-01T00:00:00Z"), firstViewedAt: d("2026-12-02T00:00:00Z") }),
        quote("signing", { signatureRequests: [{ status: "SENT", completedAt: null, sentAt: d("2026-12-10T00:00:00Z") }] }),
        quote("cold", { sharedAt: d("2026-06-01T00:00:00Z") }),
        quote("declined", { sharedAt: d("2026-12-01T00:00:00Z"), declinedAt: d("2026-12-05T00:00:00Z") }),
        quote("draft"),
        quote("unpriced", { sharedAt: d("2026-12-01T00:00:00Z") }, []),
      ],
      NOW,
    );
    expect(out.pipeline.map((p) => [p.id, p.viewed])).toEqual([
      ["fresh", true],
      ["signing", false],
    ]);
    expect(out.won).toEqual([]);
  });

  it("other suite documents are ignored", () => {
    expect(pressMoney([row({ id: "r", metadata: { pressSuite: "receipt" } }), row({ id: "x", metadata: {} })], NOW)).toEqual({
      won: [],
      pipeline: [],
      invoices: [],
      credits: [],
    });
  });

  it("invoices never add to revenue: a quote and its invoice count once", () => {
    const rows = [quote("q1"), invoice("i1", { createdAt: d("2026-12-03T00:00:00Z") }, { pressSuiteFrom: "q1" })];
    const p = pressMoney(rows, NOW);
    const m = summariseMoney({
      clients: [{ id: "c1", name: "Acme", slug: "acme", team: null, retainerDays: null, retainerDaysUsed: null }],
      won: p.won,
      pipeline: p.pipeline,
      fx: { base: "GBP", rates: {}, asOf: null, error: null },
      now: NOW,
    });
    expect(m.thisMonth).toBe(10000);
    expect(m.wonLast12).toBe(10000);
    expect(m.dealsLast12).toBe(1);
  });
});

describe("summariseBilling", () => {
  const names = new Map([["c1", "Acme"]]);

  it("totals invoiced, paid, outstanding and overdue, with VAT", () => {
    const { invoices } = pressMoney(
      [
        invoice("paid", { createdAt: d("2026-10-01T00:00:00Z") }, { pressSuitePaidAt: "2026-10-20T00:00:00Z" }),
        invoice("late", { createdAt: d("2026-11-01T00:00:00Z") }, { pressSuiteDueAt: "2026-12-01T00:00:00Z" }),
        invoice("soon", { createdAt: d("2026-12-10T00:00:00Z") }, { pressSuiteDueAt: "2027-01-09T00:00:00Z" }),
        invoice("old", { createdAt: d("2025-06-01T00:00:00Z") }, { pressSuiteDueAt: "2025-07-01T00:00:00Z" }),
        row({ id: "blank", metadata: { pressSuite: "deposit-invoice" }, createdAt: d("2026-12-01T00:00:00Z") }),
      ],
      NOW,
    );
    const b = summariseBilling(invoices, names, NOW);
    expect(b).toMatchObject({
      currency: "GBP",
      invoicedLast12: 3600,
      invoicesLast12: 4,
      paidLast12: 1200,
      outstanding: 3600,
      outstandingCount: 4,
      overdue: 2400,
      overdueCount: 2,
      unpriced: 1,
    });
    // Overdue first, oldest due date first; an invoice with no due date last.
    expect(b.open.map((o) => [o.id, o.state])).toEqual([
      ["old", "overdue"],
      ["late", "overdue"],
      ["soon", "due"],
      ["blank", "unknown"],
    ]);
    expect(b.open[0].clientName).toBe("Acme");
  });

  it("is not overdue on its due date, only the day after (London)", () => {
    const { invoices } = pressMoney([invoice("today", {}, { pressSuiteDueAt: "2026-12-15T00:00:00Z" })], NOW);
    expect(summariseBilling(invoices, names, NOW).overdueCount).toBe(0);
  });
});

const credit = (id: string, invoiceId: string | null, over: Partial<SuiteRow> = {}, items: Array<[string, number, number]> | null = [["Build", 1, 1000]]) =>
  row({
    id,
    metadata: { pressSuite: "credit-note", ...(invoiceId ? { pressSuiteFrom: invoiceId } : {}), ...(items ? { pressSuiteMoney: money(items) } : {}) },
    ...over,
  });

describe("credit notes (§370)", () => {
  const names = new Map([["c1", "Acme"]]);

  it("a credit note's total is its lines with VAT; null without lines; undefined for anything else", () => {
    expect(creditNoteTotal({ pressSuite: "credit-note", pressSuiteMoney: money([["Two days", 2, 500]]) })).toBe(1200);
    expect(creditNoteTotal({ pressSuite: "credit-note" })).toBeNull();
    expect(creditNoteTotal({ pressSuite: "invoice", pressSuiteMoney: money([["x", 1, 10]]) })).toBeUndefined();
  });

  it("pressMoney lists credit notes with the invoice they credit, and never as invoices or deals", () => {
    const out = pressMoney([invoice("i1"), credit("cn1", "i1", { documentNumber: "CN-2026-001" }), credit("old", "i1", {}, null)], NOW);
    expect(out.invoices.map((i) => i.id)).toEqual(["i1"]);
    expect(out.credits).toEqual([
      { id: "cn1", number: "CN-2026-001", invoiceId: "i1", issuedAt: "2026-11-01T10:00:00.000Z", total: 1200 },
      { id: "old", number: null, invoiceId: "i1", issuedAt: "2026-11-01T10:00:00.000Z", total: null },
    ]);
    expect(out.won).toEqual([]);
  });

  it("comes off invoiced and off its invoice's outstanding and overdue", () => {
    // Two unpaid invoices of £1,200 each, one overdue; £600 (with VAT) credited on the overdue one.
    const p = pressMoney(
      [
        invoice("late", { createdAt: d("2026-11-01T00:00:00Z") }, { pressSuiteDueAt: "2026-12-01T00:00:00Z" }),
        invoice("soon", { createdAt: d("2026-12-10T00:00:00Z") }, { pressSuiteDueAt: "2027-01-09T00:00:00Z" }),
        credit("cn1", "late", { createdAt: d("2026-12-05T00:00:00Z") }, [["Half a day back", 1, 500]]),
      ],
      NOW,
    );
    const b = summariseBilling(p.invoices, names, NOW, p.credits);
    expect(b).toMatchObject({
      invoicedLast12: 1800,
      invoicesLast12: 2,
      creditedLast12: 600,
      creditNotesLast12: 1,
      outstanding: 1800,
      outstandingCount: 2,
      overdue: 600,
      overdueCount: 1,
      uncountedCredits: 0,
    });
    expect(b.open.find((o) => o.id === "late")).toMatchObject({ total: 1200, credited: 600, state: "overdue" });
    expect(b.open.find((o) => o.id === "soon")).toMatchObject({ credited: 0 });
  });

  it("an invoice credited in full is no longer outstanding, and a credit never takes off more than the invoice", () => {
    const p = pressMoney(
      [
        invoice("i1", { createdAt: d("2026-11-01T00:00:00Z") }),
        credit("cn1", "i1", { createdAt: d("2026-11-10T00:00:00Z") }, [["All of it", 1, 1000]]),
        credit("cn2", "i1", { createdAt: d("2026-11-11T00:00:00Z") }, [["And again by mistake", 1, 1000]]),
      ],
      NOW,
    );
    expect([...applyCredits(p.invoices, p.credits)]).toEqual([
      ["cn1", 1200],
      ["cn2", 0],
    ]);
    const b = summariseBilling(p.invoices, names, NOW, p.credits);
    expect(b).toMatchObject({ invoicedLast12: 0, creditedLast12: 1200, creditNotesLast12: 2, outstanding: 0, outstandingCount: 0, overdueCount: 0 });
    expect(b.open).toEqual([]);
  });

  it("a credit on a paid invoice comes off invoiced, not off paid or outstanding", () => {
    const p = pressMoney(
      [invoice("i1", {}, { pressSuitePaidAt: "2026-11-20T00:00:00Z" }), credit("cn1", "i1", { createdAt: d("2026-11-25T00:00:00Z") }, [["Refund", 1, 250]])],
      NOW,
    );
    expect(summariseBilling(p.invoices, names, NOW, p.credits)).toMatchObject({ invoicedLast12: 900, paidLast12: 1200, outstanding: 0 });
  });

  it("old credit notes without lines aren't counted, and are counted as such; a note for a withdrawn invoice takes nothing", () => {
    const p = pressMoney([invoice("i1"), credit("old", "i1", {}, null), credit("orphan", "archived-invoice"), credit("loose", null)], NOW);
    const b = summariseBilling(p.invoices, names, NOW, p.credits);
    expect(b).toMatchObject({ invoicedLast12: 1200, creditedLast12: 0, outstanding: 1200, uncountedCredits: 1 });
  });

  it("a credit written over a year ago doesn't touch the last 12 months, but still comes off what is owed", () => {
    const p = pressMoney(
      [
        invoice("ancient", { createdAt: d("2025-06-01T00:00:00Z") }, { pressSuiteDueAt: "2025-07-01T00:00:00Z" }),
        credit("cn1", "ancient", { createdAt: d("2025-08-01T00:00:00Z") }, [["Part", 1, 400]]),
      ],
      NOW,
    );
    expect(summariseBilling(p.invoices, names, NOW, p.credits)).toMatchObject({
      invoicedLast12: 0,
      creditedLast12: 0,
      creditNotesLast12: 0,
      outstanding: 720,
      overdue: 720,
    });
  });
});

describe("the server reads Press money (source contract)", () => {
  const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");

  it("Money adds won quotes and Press pipeline, and Billing from invoices", () => {
    const src = read("src/server/money.ts");
    expect(src).toMatch(/\.concat\(press\.won\)/);
    expect(src).toMatch(/\.concat\(press\.pipeline\)/);
    expect(src).toMatch(/billing: summariseBilling\(press\.invoices, names, now, press\.credits\)/);
    // Every invoice, whatever its age, so an old debt stays outstanding; and every credit note (§370).
    expect(src).toMatch(/\.\.\.\[\.\.\.INVOICE_TEMPLATES\]\.map/);
    expect(src).toMatch(/\{ metadata: \{ path: \["pressSuite"\], equals: CREDIT_NOTE_TEMPLATE \} \}/);
  });

  it("Projects treat an invoiced quote as won and budget from its lines", () => {
    const src = read("src/server/projects.ts");
    expect(src).toMatch(/Boolean\(d\.invoicedAt\)/);
    expect(src).toMatch(/pressQuoteTerms\(doc\.metadata\) \?\?/);
  });
});
