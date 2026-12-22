/**
 * Money on a business-suite document (§340): the business's bank details and payment terms, and
 * the priced lines of a quote or an invoice. Pure and client-safe, so the gallery, the Settings
 * form and the document writer all share one validator and one set of sums.
 */

import { z } from "zod";

/** Digits only, then `12-34-56`. */
export function formatSortCode(raw: string): string {
  const d = raw.replace(/\D/g, "");
  return d.length === 6
    ? `${d.slice(0, 2)}-${d.slice(2, 4)}-${d.slice(4)}`
    : raw.trim();
}

/** Upper case, grouped in fours: `GB29 NWBK 6016 1331 9268 19`. */
export function formatIban(raw: string): string {
  const s = raw.replace(/\s+/g, "").toUpperCase();
  return s.replace(/(.{4})/g, "$1 ").trim();
}

const optional = (schema: z.ZodString) =>
  z
    .union([schema, z.literal("")])
    .optional()
    .default("");

export const BillingSettingsSchema = z
  .object({
    accountName: optional(z.string().trim().max(120)),
    bankName: optional(z.string().trim().max(120)),
    sortCode: optional(
      z
        .string()
        .trim()
        .refine(
          (v) => /^\d{6}$/.test(v.replace(/[\s-]/g, "")),
          "A sort code is six digits.",
        ),
    ),
    accountNumber: optional(
      z
        .string()
        .trim()
        .refine(
          (v) => /^\d{8}$/.test(v.replace(/\s/g, "")),
          "An account number is eight digits.",
        ),
    ),
    iban: optional(
      z
        .string()
        .trim()
        .refine(
          (v) =>
            /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(
              v.replace(/\s/g, "").toUpperCase(),
            ),
          "That is not an IBAN.",
        ),
    ),
    bic: optional(
      z
        .string()
        .trim()
        .refine(
          (v) => /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(v.toUpperCase()),
          "A BIC is 8 or 11 letters and digits.",
        ),
    ),
    /** Days from the invoice date to the due date. */
    paymentDays: z.number().int().min(0).max(120).default(30),
    /** Standard VAT rate as a percentage. 0 for a business that isn't VAT registered. */
    vatRate: z.number().min(0).max(100).default(20),
  })
  .strict();

export type BillingSettings = z.output<typeof BillingSettingsSchema>;

export const DEFAULT_BILLING: BillingSettings = {
  accountName: "",
  bankName: "",
  sortCode: "",
  accountNumber: "",
  iban: "",
  bic: "",
  paymentDays: 30,
  vatRate: 20,
};

/** Store the canonical spelling: `12-34-56`, 8 bare digits, a grouped IBAN, an upper-case BIC. */
export function normaliseBilling(b: BillingSettings): BillingSettings {
  return {
    ...b,
    sortCode: b.sortCode ? formatSortCode(b.sortCode) : "",
    accountNumber: b.accountNumber.replace(/\s/g, ""),
    iban: b.iban ? formatIban(b.iban) : "",
    bic: b.bic.toUpperCase(),
  };
}

/** Is there enough for someone to pay by transfer? (UK details, or an IBAN.) */
export function hasBankDetails(b: BillingSettings | null | undefined): boolean {
  return Boolean(b && ((b.sortCode && b.accountNumber) || b.iban));
}

// ── Priced lines ───────────────────────────────────────────────────────────────────────────

export const SuiteItemSchema = z.object({
  description: z.string().trim().min(1).max(300),
  quantity: z.number().min(0).max(1_000_000),
  /** Pounds, before VAT. */
  unitPrice: z.number().min(-10_000_000).max(10_000_000),
});
export type SuiteItem = z.infer<typeof SuiteItemSchema>;

export const SuiteItemsSchema = z.array(SuiteItemSchema).max(40);

/**
 * Rounds half away from zero, so a credit note's -£0.005 mirrors the invoice's £0.005 (Math.round
 * sends -0.5 up to 0). The toFixed step absorbs float error: 1.005 * 100 is 100.49999… (§430).
 */
const roundHalfAway = (n: number) => {
  const x = Number(n.toFixed(6));
  return Math.sign(x) * Math.round(Math.abs(x));
};

/** Pence, so the sums never drift by a penny. */
const pence = (pounds: number) => roundHalfAway(pounds * 100);

export interface SuiteTotals {
  lines: { item: SuiteItem; amount: number }[];
  subtotal: number;
  vat: number;
  total: number;
}

export function suiteTotals(items: SuiteItem[], vatRate: number): SuiteTotals {
  const lines = items.map((item) => ({
    item,
    amount: roundHalfAway(item.quantity * pence(item.unitPrice)) / 100,
  }));
  const subtotalP = lines.reduce((s, l) => s + pence(l.amount), 0);
  const vatP = roundHalfAway((subtotalP * vatRate) / 100);
  return {
    lines,
    subtotal: subtotalP / 100,
    vat: vatP / 100,
    total: (subtotalP + vatP) / 100,
  };
}

/** What a suite document remembers about its money, in `metadata.pressSuiteMoney`. */
export interface SuiteMoney {
  items: SuiteItem[];
  vatRate: number;
  /** For an invoice raised from a quote: the quote's number. */
  fromQuote?: string;
}

export function readSuiteMoney(metadata: unknown): SuiteMoney | null {
  const m = (metadata as { pressSuiteMoney?: unknown } | null)?.pressSuiteMoney;
  if (!m || typeof m !== "object") return null;
  const items = SuiteItemsSchema.safeParse((m as SuiteMoney).items);
  const vat = Number((m as SuiteMoney).vatRate);
  if (!items.success || !Number.isFinite(vat)) return null;
  const fromQuote = (m as SuiteMoney).fromQuote;
  return {
    items: items.data,
    vatRate: vat,
    ...(typeof fromQuote === "string" ? { fromQuote } : {}),
  };
}

/** Templates that take priced lines when they are created. */
export const PRICED_TEMPLATES = new Set(["quote", "invoice"]);

/**
 * A credit note (§342). Since §370 one raised from an invoice carries the lines it credits on
 * `pressSuiteMoney`, like an invoice, and names the invoice in `pressSuiteFrom`, so Money's
 * Billing can take it off what was invoiced and off that invoice's outstanding.
 */
export const CREDIT_NOTE_TEMPLATE = "credit-note";

// ── Follow-ups ─────────────────────────────────────────────────────────────────────────────

export const SUITE_FOLLOW_UPS = [
  "invoice-from-quote",
  "next-invoice",
  "reminder-from-invoice",
  "receipt-from-invoice",
  "credit-from-invoice",
] as const;
export type SuiteFollowUp = (typeof SUITE_FOLLOW_UPS)[number];

export const FOLLOW_UP_LABEL: Record<SuiteFollowUp, string> = {
  "invoice-from-quote": "Invoice this quote",
  "next-invoice": "Next invoice",
  "reminder-from-invoice": "Payment reminder",
  "receipt-from-invoice": "Receipt",
  "credit-from-invoice": "Credit note",
};

/** What each follow-up starts from and what it writes (§340, §342). */
export const FOLLOW_UP: Record<SuiteFollowUp, { from: string; to: string; hint: string }> = {
  "invoice-from-quote": {
    from: "quote",
    to: "invoice",
    hint: "A new invoice for this client, with this quote's lines and its number as the reference",
  },
  "next-invoice": {
    from: "invoice",
    to: "invoice",
    hint: "A new invoice for this client with the same lines, a new number and today's date",
  },
  "reminder-from-invoice": {
    from: "invoice",
    to: "payment-reminder",
    hint: "A reminder letter naming this invoice, its total and when it was due",
  },
  "receipt-from-invoice": {
    from: "invoice",
    to: "receipt",
    hint: "A receipt for this invoice paid in full. Marks the invoice paid",
  },
  "credit-from-invoice": {
    from: "invoice",
    to: "credit-note",
    hint: "A credit note against this invoice, for the lines you choose",
  },
};

/** The follow-ups a suite document offers. Pure, so the editor shows the same list the server allows. */
export function followUpsFor(pressSuite: unknown): SuiteFollowUp[] {
  return SUITE_FOLLOW_UPS.filter((k) => FOLLOW_UP[k].from === pressSuite);
}

// ── Payment state (§342) ───────────────────────────────────────────────────────────────────

/** Suite templates that are invoices: the ones that can be paid, and are due. */
export const INVOICE_TEMPLATES = new Set(["invoice", "deposit-invoice"]);

export interface InvoicePayment {
  /** Total due, when the invoice was made with priced lines. */
  total: number | null;
  /** ISO date it falls due, when known (invoices made since §342). */
  dueAt: string | null;
  /** ISO date it was marked paid, or null. */
  paidAt: string | null;
}

const isoOrNull = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : null);

/** Payment facts from a document's metadata, or null when it isn't a suite invoice. */
export function invoicePayment(metadata: unknown): InvoicePayment | null {
  const m = (metadata ?? {}) as { pressSuite?: unknown; pressSuiteDueAt?: unknown; pressSuitePaidAt?: unknown };
  if (typeof m.pressSuite !== "string" || !INVOICE_TEMPLATES.has(m.pressSuite)) return null;
  const money = readSuiteMoney(metadata);
  return {
    total: money && money.items.length ? suiteTotals(money.items, money.vatRate).total : null,
    dueAt: isoOrNull(m.pressSuiteDueAt),
    paidAt: isoOrNull(m.pressSuitePaidAt),
  };
}

/**
 * What a credit note takes off, with VAT, or null when it was written without priced lines (every
 * credit note before §370). Undefined when the document isn't a credit note.
 */
export function creditNoteTotal(metadata: unknown): number | null | undefined {
  const m = (metadata ?? {}) as { pressSuite?: unknown };
  if (m.pressSuite !== CREDIT_NOTE_TEMPLATE) return undefined;
  const money = readSuiteMoney(metadata);
  return money && money.items.length ? suiteTotals(money.items, money.vatRate).total : null;
}

export type PaymentState = "paid" | "overdue" | "due" | "unknown";

/** Overdue from the day after the due date (London), not the moment it passes midnight UTC. */
export function paymentState(p: InvoicePayment, now: Date = new Date()): PaymentState {
  if (p.paidAt) return "paid";
  if (!p.dueAt) return "unknown";
  const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Europe/London" });
  return day(now) > day(new Date(p.dueAt)) ? "overdue" : "due";
}
