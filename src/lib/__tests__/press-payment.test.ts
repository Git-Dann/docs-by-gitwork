import { describe, expect, it } from "vitest";
import { FOLLOW_UP, followUpsFor, invoicePayment, paymentState } from "@/lib/press-billing";
import { shareEmailHref } from "@/lib/share-email";

const items = [{ description: "Build", quantity: 2, unitPrice: 500 }];

describe("follow-ups offered (§342)", () => {
  it("an invoice offers next, reminder, receipt and credit; a quote only the invoice", () => {
    expect(followUpsFor("invoice")).toEqual(["next-invoice", "reminder-from-invoice", "receipt-from-invoice", "credit-from-invoice"]);
    expect(followUpsFor("quote")).toEqual(["invoice-from-quote"]);
    expect(followUpsFor("letter")).toEqual([]);
    expect(followUpsFor(undefined)).toEqual([]);
  });

  it("every follow-up writes a template the suite has", async () => {
    const { SUITE_TEMPLATE_IDS } = await import("@/lib/press-suite");
    for (const plan of Object.values(FOLLOW_UP)) expect(SUITE_TEMPLATE_IDS).toContain(plan.to);
  });
});

describe("invoice payment state (§342)", () => {
  it("reads the total, due date and paid date of a suite invoice only", () => {
    const meta = { pressSuite: "invoice", pressSuiteMoney: { items, vatRate: 20 }, pressSuiteDueAt: "2026-12-31T00:00:00.000Z" };
    expect(invoicePayment(meta)).toEqual({ total: 1200, dueAt: "2026-12-31T00:00:00.000Z", paidAt: null });
    expect(invoicePayment({ pressSuite: "deposit-invoice" })).toEqual({ total: null, dueAt: null, paidAt: null });
    expect(invoicePayment({ pressSuite: "quote", pressSuiteMoney: { items, vatRate: 20 } })).toBeNull();
    expect(invoicePayment(null)).toBeNull();
    expect(invoicePayment({ pressSuite: "invoice", pressSuiteDueAt: "not a date" })?.dueAt).toBeNull();
  });

  it("paid wins; overdue only from the day after it falls due, in London", () => {
    const due = { total: 1, dueAt: "2026-12-14T00:00:00.000Z", paidAt: null };
    expect(paymentState(due, new Date("2026-12-14T23:30:00Z"))).toBe("due");
    expect(paymentState(due, new Date("2026-12-15T00:30:00Z"))).toBe("overdue");
    expect(paymentState({ ...due, paidAt: "2026-12-20T00:00:00Z" }, new Date("2027-01-01"))).toBe("paid");
    expect(paymentState({ total: null, dueAt: null, paidAt: null })).toBe("unknown");
  });
});

describe("email it to the client (§342)", () => {
  const base = {
    to: "sam@bigwedge.example",
    toName: "Sam Patel",
    documentLabel: "Invoice INV-2026-004",
    url: "https://foundry.example/docs/tok",
    fromName: "Harry Brown",
    businessName: "Gitwork",
  };

  it("addresses the client, names the document, and carries the link", () => {
    const href = shareEmailHref(base);
    expect(href.startsWith("mailto:sam@bigwedge.example?")).toBe(true);
    const q = new URLSearchParams(href.split("?")[1]);
    expect(q.get("subject")).toBe("Invoice INV-2026-004 from Gitwork");
    const body = q.get("body")!;
    expect(body.startsWith("Hi Sam,")).toBe(true);
    expect(body).toContain("https://foundry.example/docs/tok");
    expect(body.trim().endsWith("Harry Brown")).toBe(true);
  });

  it("an address that could add recipients or headers is dropped, not sent", () => {
    for (const to of ["a@b.com,evil@x.com", "a@b.com?cc=evil@x.com", "not an email", ""]) {
      expect(shareEmailHref({ ...base, to }).startsWith("mailto:?")).toBe(true);
    }
  });

  it("no name means a plain greeting, and no sender signs off as the business", () => {
    const body = new URLSearchParams(shareEmailHref({ ...base, toName: null, fromName: null }).split("?")[1]).get("body")!;
    expect(body.startsWith("Hello,")).toBe(true);
    expect(body.trim().endsWith("Gitwork")).toBe(true);
  });
});
