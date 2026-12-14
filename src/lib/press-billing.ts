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

/** Pence, so the sums never drift by a penny. */
const pence = (pounds: number) => Math.round(pounds * 100);

export interface SuiteTotals {
  lines: { item: SuiteItem; amount: number }[];
  subtotal: number;
  vat: number;
  total: number;
}

export function suiteTotals(items: SuiteItem[], vatRate: number): SuiteTotals {
  const lines = items.map((item) => ({
    item,
    amount: Math.round(item.quantity * pence(item.unitPrice)) / 100,
  }));
  const subtotalP = lines.reduce((s, l) => s + pence(l.amount), 0);
  const vatP = Math.round((subtotalP * vatRate) / 100);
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

// ── Follow-ups ─────────────────────────────────────────────────────────────────────────────

export const SUITE_FOLLOW_UPS = ["invoice-from-quote", "next-invoice"] as const;
export type SuiteFollowUp = (typeof SUITE_FOLLOW_UPS)[number];

export const FOLLOW_UP_LABEL: Record<SuiteFollowUp, string> = {
  "invoice-from-quote": "Invoice this quote",
  "next-invoice": "Next invoice",
};

/** Which suite document a follow-up starts from. */
export const FOLLOW_UP_SOURCE: Record<SuiteFollowUp, string> = {
  "invoice-from-quote": "quote",
  "next-invoice": "invoice",
};

/** The follow-ups a suite document offers. Pure, so the editor shows the same list the server allows. */
export function followUpsFor(pressSuite: unknown): SuiteFollowUp[] {
  return (Object.keys(FOLLOW_UP_SOURCE) as SuiteFollowUp[]).filter(
    (k) => FOLLOW_UP_SOURCE[k] === pressSuite,
  );
}
