/**
 * Money from Press (§363). Since §341 new deals are written as Press quotes and invoices, which
 * keep their priced lines on `metadata.pressSuiteMoney` rather than in Blocks cost lines, so
 * Money and Projects read them here. Pure, so every rule is tested.
 *
 *  - A quote is a deal. Its value is its lines before VAT, earned once, in the month it was won.
 *  - A quote is won when it is accepted, signed through DocuSeal, or invoiced (an invoice raised
 *    from it with "Invoice this quote"), whichever came first. Invoicing a quote is the clearest
 *    sign it was accepted, and it's how most quotes are agreed: by email, not in Foundry.
 *  - A quote is in the pipeline when it was shared or sent for signature in the last 120 days and
 *    hasn't been won, declined or archived.
 *  - Invoices are billing, not revenue: they never add to "revenue under contract", so a deal
 *    and the invoices raised from it aren't counted twice. They have their own figures:
 *    invoiced, paid, outstanding and overdue, with VAT, because that's what is owed.
 *  - A credit note raised from an invoice (§370) takes its lines off "invoiced", in the window it
 *    was written in, and off that invoice's outstanding, never below nothing. One written without
 *    priced lines (every one before §370) isn't counted, and the page says how many.
 *  - Suite money is in pounds.
 */

import {
  CREDIT_NOTE_TEMPLATE,
  INVOICE_TEMPLATES,
  creditNoteTotal,
  invoicePayment,
  paymentState,
  readSuiteMoney,
  suiteTotals,
} from "@/lib/press-billing";
import type { DocTerms, PipelineDoc, WonDoc } from "@/lib/money";

export const QUOTE_TEMPLATE = "quote";
export const SUITE_CURRENCY = "GBP";
/** A quote shared longer ago than this, and never decided, has gone cold. */
export const PIPELINE_DAYS = 120;

const DAY_MS = 86_400_000;

function meta(metadata: unknown): Record<string, unknown> {
  return metadata && typeof metadata === "object" && !Array.isArray(metadata) ? (metadata as Record<string, unknown>) : {};
}

/** The suite template a document was written from ("quote", "invoice", …), or null. */
export function suiteTemplate(metadata: unknown): string | null {
  const t = meta(metadata).pressSuite;
  return typeof t === "string" ? t : null;
}

/** The document a suite document was raised from (§340), or null. */
export function suiteFrom(metadata: unknown): string | null {
  const f = meta(metadata).pressSuiteFrom;
  return typeof f === "string" && f ? f : null;
}

export function isPressQuote(metadata: unknown): boolean {
  return suiteTemplate(metadata) === QUOTE_TEMPLATE;
}

/** A Press quote's terms: its lines before VAT, earned once. Null when it isn't a priced quote. */
export function pressQuoteTerms(metadata: unknown): DocTerms | null {
  if (!isPressQuote(metadata)) return null;
  const money = readSuiteMoney(metadata);
  if (!money || money.items.length === 0) return null;
  const { subtotal } = suiteTotals(money.items, money.vatRate);
  if (!(subtotal > 0)) return null;
  return { currency: SUITE_CURRENCY, lines: [{ kind: "once", amount: subtotal }], total: subtotal };
}

/** A Press suite document as the server reads it. */
export interface SuiteRow {
  id: string;
  title: string;
  clientId: string | null;
  documentNumber: string | null;
  metadata: unknown;
  status: string;
  acceptedAt: Date | null;
  declinedAt: Date | null;
  sharedAt: Date | null;
  firstViewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  /** COMPLETED and SENT signature requests only. */
  signatureRequests: Array<{ status: string; completedAt: Date | null; sentAt: Date | null }>;
}

export interface InvoiceDoc {
  id: string;
  title: string;
  number: string | null;
  clientId: string | null;
  /** When it was written. ISO. */
  issuedAt: string;
  /** With VAT. Null when it was written without priced lines. */
  total: number | null;
  dueAt: string | null;
  paidAt: string | null;
}

export interface CreditDoc {
  id: string;
  number: string | null;
  /** The invoice it credits (`pressSuiteFrom`), or null. */
  invoiceId: string | null;
  /** When it was written. ISO. */
  issuedAt: string;
  /** With VAT. Null when it was written without priced lines. */
  total: number | null;
}

/** When each quote was first invoiced: quote id → the earliest invoice raised from it. */
export function invoicedQuotes(rows: Array<Pick<SuiteRow, "metadata" | "createdAt">>): Map<string, Date> {
  const out = new Map<string, Date>();
  for (const r of rows) {
    const t = suiteTemplate(r.metadata);
    const from = suiteFrom(r.metadata);
    if (!t || !INVOICE_TEMPLATES.has(t) || !from) continue;
    const prev = out.get(from);
    if (!prev || r.createdAt < prev) out.set(from, r.createdAt);
  }
  return out;
}

/** When a quote was won, or null. The earliest of accepted, signed and invoiced. */
export function quoteWonAt(q: Pick<SuiteRow, "status" | "acceptedAt" | "updatedAt" | "signatureRequests">, invoicedAt?: Date | null): Date | null {
  const dates: Date[] = [];
  if (q.acceptedAt) dates.push(q.acceptedAt);
  else if (q.status === "ACCEPTED") dates.push(q.updatedAt);
  for (const s of q.signatureRequests) if (s.status === "COMPLETED" && s.completedAt) dates.push(s.completedAt);
  if (invoicedAt) dates.push(invoicedAt);
  if (!dates.length) return null;
  return new Date(Math.min(...dates.map((d) => d.getTime())));
}

/** Splits Press suite documents into won quotes, open quotes, invoices and credit notes. */
export function pressMoney(
  rows: SuiteRow[],
  now: Date,
): { won: WonDoc[]; pipeline: PipelineDoc[]; invoices: InvoiceDoc[]; credits: CreditDoc[] } {
  const invoiced = invoicedQuotes(rows);
  const won: WonDoc[] = [];
  const pipeline: PipelineDoc[] = [];
  const invoices: InvoiceDoc[] = [];
  const credits: CreditDoc[] = [];
  const coldBefore = now.getTime() - PIPELINE_DAYS * DAY_MS;

  for (const r of rows) {
    const template = suiteTemplate(r.metadata);
    if (template === CREDIT_NOTE_TEMPLATE) {
      credits.push({
        id: r.id,
        number: r.documentNumber,
        invoiceId: suiteFrom(r.metadata),
        issuedAt: r.createdAt.toISOString(),
        total: creditNoteTotal(r.metadata) ?? null,
      });
      continue;
    }
    if (template && INVOICE_TEMPLATES.has(template)) {
      const p = invoicePayment(r.metadata);
      invoices.push({
        id: r.id,
        title: r.title,
        number: r.documentNumber,
        clientId: r.clientId,
        issuedAt: r.createdAt.toISOString(),
        total: p?.total ?? null,
        dueAt: p?.dueAt ?? null,
        paidAt: p?.paidAt ?? null,
      });
      continue;
    }
    if (template !== QUOTE_TEMPLATE) continue;
    const terms = pressQuoteTerms(r.metadata);
    if (!terms) continue;
    const wonAt = quoteWonAt(r, invoiced.get(r.id));
    if (wonAt) {
      won.push({ id: r.id, title: r.title, clientId: r.clientId, wonAt: wonAt.toISOString(), terms });
      continue;
    }
    if (r.declinedAt || r.status === "DECLINED") continue;
    const sent = r.signatureRequests.find((s) => s.status === "SENT")?.sentAt ?? null;
    const lastOut = Math.max(r.sharedAt?.getTime() ?? 0, sent?.getTime() ?? 0);
    if (lastOut < coldBefore) continue;
    pipeline.push({
      id: r.id,
      title: r.title,
      clientId: r.clientId,
      sharedAt: new Date(lastOut).toISOString(),
      viewed: Boolean(r.firstViewedAt),
      terms,
    });
  }
  return { won, pipeline, invoices, credits };
}

// ── Billing ────────────────────────────────────────────────────────────────────

export interface OpenInvoice {
  id: string;
  title: string;
  number: string | null;
  clientName: string | null;
  dueAt: string | null;
  /** The invoice's total, with VAT. */
  total: number | null;
  /** Taken off it by credit notes (§370). What is still owed is `total - credited`. */
  credited: number;
  state: "overdue" | "due" | "unknown";
}

export interface BillingSummary {
  currency: string;
  /** Invoices written in the last 12 months, with VAT, less credit notes written in them (§370). */
  invoicedLast12: number;
  invoicesLast12: number;
  /** Credit notes written in the last 12 months: what they took off, and how many. */
  creditedLast12: number;
  creditNotesLast12: number;
  /** Of those, the ones marked paid. */
  paidLast12: number;
  /** Every unpaid invoice, whenever it was written. */
  outstanding: number;
  outstandingCount: number;
  overdue: number;
  overdueCount: number;
  /** Invoices written without priced lines: counted, but their amount isn't known. */
  unpriced: number;
  /** Credit notes written without priced lines (all of them before §370): not taken off anything. */
  uncountedCredits: number;
  /** Unpaid invoices, overdue first, then by due date. */
  open: OpenInvoice[];
  /** How many there are: `open` stops at OPEN_INVOICES_SHOWN. */
  openTotal: number;
}

export const OPEN_INVOICES_SHOWN = 8;

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * What each credit note takes off its invoice (§370): its total, oldest note first, never more than
 * the invoice has left. A note whose invoice isn't among `invoices` (withdrawn, or none) takes
 * nothing: there is no invoice amount for it to come off. Unpriced notes take nothing either.
 */
export function applyCredits(invoices: InvoiceDoc[], credits: CreditDoc[]): Map<string, number> {
  const left = new Map(invoices.filter((i) => i.total != null).map((i) => [i.id, i.total as number]));
  const applied = new Map<string, number>();
  const inOrder = [...credits].sort((a, b) => Date.parse(a.issuedAt) - Date.parse(b.issuedAt) || a.id.localeCompare(b.id));
  for (const c of inOrder) {
    if (c.total == null || !(c.total > 0) || !c.invoiceId) continue;
    const room = left.get(c.invoiceId);
    if (room == null) continue;
    const take = round2(Math.min(c.total, room));
    left.set(c.invoiceId, round2(room - take));
    applied.set(c.id, take);
  }
  return applied;
}

export function summariseBilling(
  invoices: InvoiceDoc[],
  clientName: Map<string, string>,
  now: Date,
  credits: CreditDoc[] = [],
): BillingSummary {
  const yearAgo = now.getTime() - 365 * DAY_MS;
  const applied = applyCredits(invoices, credits);
  const creditedOn = new Map<string, number>();
  let creditedLast12 = 0;
  let creditNotesLast12 = 0;
  let uncountedCredits = 0;
  for (const c of credits) {
    if (c.total == null) uncountedCredits += 1;
    const take = applied.get(c.id) ?? 0;
    if (take > 0 && c.invoiceId) creditedOn.set(c.invoiceId, round2((creditedOn.get(c.invoiceId) ?? 0) + take));
    if (Date.parse(c.issuedAt) >= yearAgo) {
      creditNotesLast12 += 1;
      creditedLast12 += take;
    }
  }

  let invoicedLast12 = 0;
  let invoicesLast12 = 0;
  let paidLast12 = 0;
  let outstanding = 0;
  let outstandingCount = 0;
  let overdue = 0;
  let overdueCount = 0;
  let unpriced = 0;
  const open: OpenInvoice[] = [];

  for (const inv of invoices) {
    const total = inv.total;
    if (total == null) unpriced += 1;
    if (Date.parse(inv.issuedAt) >= yearAgo) {
      invoicesLast12 += 1;
      invoicedLast12 += total ?? 0;
      if (inv.paidAt) paidLast12 += total ?? 0;
    }
    if (inv.paidAt) continue;
    // Credited in full: nothing is owed, so it isn't outstanding (§370).
    const credited = creditedOn.get(inv.id) ?? 0;
    const owed = total == null ? null : round2(total - credited);
    if (owed != null && credited > 0 && owed <= 0) continue;
    const state = paymentState({ total, dueAt: inv.dueAt, paidAt: null }, now) as OpenInvoice["state"];
    outstanding += owed ?? 0;
    outstandingCount += 1;
    if (state === "overdue") {
      overdue += owed ?? 0;
      overdueCount += 1;
    }
    open.push({
      id: inv.id,
      title: inv.title,
      number: inv.number,
      clientName: inv.clientId ? clientName.get(inv.clientId) ?? null : null,
      dueAt: inv.dueAt,
      total,
      credited,
      state,
    });
  }

  const rank = { overdue: 0, due: 1, unknown: 2 } as const;
  open.sort(
    (a, b) =>
      rank[a.state] - rank[b.state] ||
      (a.dueAt ? Date.parse(a.dueAt) : Infinity) - (b.dueAt ? Date.parse(b.dueAt) : Infinity) ||
      a.title.localeCompare(b.title),
  );

  return {
    currency: SUITE_CURRENCY,
    invoicedLast12: round2(Math.max(0, invoicedLast12 - creditedLast12)),
    invoicesLast12,
    creditedLast12: round2(creditedLast12),
    creditNotesLast12,
    paidLast12: round2(paidLast12),
    outstanding: round2(outstanding),
    outstandingCount,
    overdue: round2(overdue),
    overdueCount,
    unpriced,
    uncountedCredits,
    open: open.slice(0, OPEN_INVOICES_SHOWN),
    openTotal: open.length,
  };
}
