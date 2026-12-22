/**
 * The payments ledger (CLAUDE.md §421): a copy of each business's Stripe invoices, payments and
 * refunds, and its billing timeline in words (BillingEvent). Written by the webhook as Stripe
 * sends events, by Platform → Payments' admin actions, and by a sync that backfills from Stripe.
 *
 * Stripe is the record; this is a copy so the console can list, filter and export without a
 * Stripe call per page. Every row is keyed on its Stripe id, looked up then created or updated
 * inside a transaction (no unique constraint, §2), so a replayed webhook or a second sync changes
 * nothing.
 *
 * The mappers are pure and exported for tests; the fixtures under __tests__/fixtures are real
 * Stripe payload shapes.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { paymentStatusOf } from "@/lib/payments-rules";

type Obj = Record<string, unknown>;

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : 0);
const optStr = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const idOf = (v: unknown): string | null => {
  if (typeof v === "string" && v) return v;
  if (v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string") return (v as { id: string }).id;
  return null;
};
const fromUnix = (v: unknown): Date | null => (typeof v === "number" && v > 0 ? new Date(v * 1000) : null);
const sumAmounts = (v: unknown): number =>
  Array.isArray(v) ? v.reduce((t, x) => t + num((x as { amount?: unknown })?.amount), 0) : 0;

export interface InvoiceFields {
  stripeInvoiceId: string;
  number: string | null;
  status: string;
  currency: string;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  amountPaid: number;
  amountDue: number;
  periodStart: Date | null;
  periodEnd: Date | null;
  hostedUrl: string | null;
  pdfUrl: string | null;
  stripeCreatedAt: Date;
}

/** Pure: a Stripe invoice as a ledger row. Tax reads `tax` (older API versions) or `total_taxes`. */
export function invoiceFields(o: Obj): InvoiceFields {
  const line = ((o.lines as { data?: { period?: { start?: number; end?: number } }[] } | undefined)?.data ?? [])[0];
  return {
    stripeInvoiceId: String(o.id),
    number: optStr(o.number),
    status: optStr(o.status) ?? "draft",
    currency: (optStr(o.currency) ?? "gbp").toLowerCase(),
    subtotal: num(o.subtotal),
    discount: sumAmounts(o.total_discount_amounts),
    tax: typeof o.tax === "number" ? num(o.tax) : sumAmounts(o.total_taxes),
    total: num(o.total),
    amountPaid: num(o.amount_paid),
    amountDue: num(o.amount_due),
    periodStart: fromUnix(line?.period?.start) ?? fromUnix(o.period_start),
    periodEnd: fromUnix(line?.period?.end) ?? fromUnix(o.period_end),
    hostedUrl: optStr(o.hosted_invoice_url),
    pdfUrl: optStr(o.invoice_pdf),
    stripeCreatedAt: fromUnix(o.created) ?? new Date(0),
  };
}

export interface PaymentFields {
  stripeChargeId: string;
  stripePaymentIntentId: string | null;
  stripeInvoiceId: string | null;
  amount: number;
  amountRefunded: number;
  currency: string;
  status: string;
  failureReason: string | null;
  cardBrand: string | null;
  cardLast4: string | null;
  stripeCreatedAt: Date;
}

/** Pure: a Stripe charge as a ledger row. */
export function paymentFields(o: Obj): PaymentFields {
  const card = ((o.payment_method_details as { card?: { brand?: string; last4?: string } } | undefined)?.card ?? {}) as {
    brand?: string;
    last4?: string;
  };
  return {
    stripeChargeId: String(o.id),
    stripePaymentIntentId: idOf(o.payment_intent),
    stripeInvoiceId: idOf(o.invoice),
    amount: num(o.amount),
    amountRefunded: num(o.amount_refunded),
    currency: (optStr(o.currency) ?? "gbp").toLowerCase(),
    status: paymentStatusOf({
      status: optStr(o.status),
      amount: num(o.amount),
      amount_refunded: num(o.amount_refunded),
      refunded: o.refunded === true,
      disputed: o.disputed === true,
    }),
    failureReason: optStr(o.failure_message),
    cardBrand: optStr(card.brand),
    cardLast4: optStr(card.last4),
    stripeCreatedAt: fromUnix(o.created) ?? new Date(0),
  };
}

export interface RefundFields {
  stripeRefundId: string;
  stripeChargeId: string | null;
  amount: number;
  reason: string | null;
  note: string | null;
  byUserId: string | null;
  status: string | null;
  stripeCreatedAt: Date;
}

/** Pure: a Stripe refund as a ledger row. Our own refunds carry the note and who asked in metadata. */
export function refundFields(o: Obj): RefundFields {
  const metadata = (o.metadata ?? {}) as Record<string, unknown>;
  return {
    stripeRefundId: String(o.id),
    stripeChargeId: idOf(o.charge),
    amount: num(o.amount),
    reason: optStr(o.reason),
    note: optStr(metadata.note),
    byUserId: optStr(metadata.byUserId),
    status: optStr(o.status),
    stripeCreatedAt: fromUnix(o.created) ?? new Date(0),
  };
}

type Tx = Prisma.TransactionClient;

/**
 * §430: the ledger finds a row by its Stripe id and creates it when missing, and those ids carry
 * no unique constraint, so two deliveries at once (Stripe retries, and sends charge.succeeded and
 * charge.refunded close together) could both miss and both create: a duplicate invoice, payment
 * or refund, and a refund counted twice. A transaction-scoped advisory lock on the Stripe id
 * makes the find-then-write one at a time per id; it is released when the transaction ends.
 */
export async function lockStripeId(db: Tx, kind: "invoice" | "charge" | "refund", stripeId: string): Promise<void> {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`billing:${kind}:${stripeId}`}::text))`;
}

/** An invoice in one of these states is finished: Stripe never moves it back to open or draft. */
const FINAL_INVOICE_STATUSES = new Set(["paid", "void"]);
const UNFINISHED_INVOICE_STATUSES = new Set(["open", "draft"]);

/**
 * Pure: would writing `next` over `current` move a finished invoice backwards? Stripe does not
 * promise to deliver events in order, so a late `invoice.finalized` or `invoice.updated` (open)
 * can arrive after `invoice.paid`. Exported for tests.
 */
export function isInvoiceRegression(current: string | null | undefined, next: string): boolean {
  return !!current && FINAL_INVOICE_STATUSES.has(current) && UNFINISHED_INVOICE_STATUSES.has(next);
}

/** Upsert an invoice by its Stripe id. Returns our row's id and whether it was new. */
export async function upsertInvoice(workspaceId: string, o: Obj, tx: Tx = prisma): Promise<{ id: string; created: boolean }> {
  const f = invoiceFields(o);
  const run = async (db: Tx) => {
    await lockStripeId(db, "invoice", f.stripeInvoiceId);
    const existing = await db.billingInvoice.findFirst({ where: { stripeInvoiceId: f.stripeInvoiceId }, select: { id: true, status: true } });
    // A late, older copy of a paid or void invoice is skipped whole: its other fields (amount
    // paid, dates) are just as old as its status.
    if (existing && isInvoiceRegression(existing.status, f.status)) return { id: existing.id, created: false };
    if (existing) {
      await db.billingInvoice.update({ where: { id: existing.id }, data: { ...f, workspaceId } });
      return { id: existing.id, created: false };
    }
    const row = await db.billingInvoice.create({ data: { ...f, workspaceId } });
    return { id: row.id, created: true };
  };
  return tx === prisma ? prisma.$transaction(run) : run(tx);
}

/** Upsert a payment by its charge id, linked to its invoice when the invoice is already here. */
export async function upsertPayment(
  workspaceId: string,
  o: Obj,
  tx: Tx = prisma,
  overrides: { status?: string } = {},
): Promise<{ id: string; created: boolean }> {
  const { stripeInvoiceId, ...f } = paymentFields(o);
  const run = async (db: Tx) => {
    await lockStripeId(db, "charge", f.stripeChargeId);
    const invoice = stripeInvoiceId
      ? await db.billingInvoice.findFirst({ where: { stripeInvoiceId }, select: { id: true } })
      : null;
    const existing = await db.billingPayment.findFirst({ where: { stripeChargeId: f.stripeChargeId }, select: { id: true, invoiceId: true } });
    const data = { ...f, ...overrides, workspaceId, invoiceId: invoice?.id ?? existing?.invoiceId ?? null };
    if (existing) {
      await db.billingPayment.update({ where: { id: existing.id }, data });
      return { id: existing.id, created: false };
    }
    const row = await db.billingPayment.create({ data });
    return { id: row.id, created: true };
  };
  return tx === prisma ? prisma.$transaction(run) : run(tx);
}

/**
 * Upsert a refund by its Stripe id, against our payment row, and keep the payment's and its
 * invoice's refunded totals in step. A failed or cancelled refund is not recorded as money back.
 */
export async function upsertRefund(
  workspaceId: string,
  paymentId: string,
  o: Obj,
  tx: Tx = prisma,
  extra: { note?: string | null; byUserId?: string | null } = {},
): Promise<{ id: string; created: boolean } | null> {
  const f = refundFields(o);
  if (f.status === "failed" || f.status === "canceled") {
    // A refund we stored while it was pending, that then failed, is no money back: remove it and
    // recount, or the payment and its invoice go on showing it as refunded.
    const drop = async (db: Tx) => {
      await lockStripeId(db, "refund", f.stripeRefundId);
      const existing = await db.billingRefund.findFirst({ where: { stripeRefundId: f.stripeRefundId }, select: { id: true, paymentId: true } });
      if (!existing) return;
      await db.billingRefund.delete({ where: { id: existing.id } });
      await recountRefunds(db, existing.paymentId);
    };
    await (tx === prisma ? prisma.$transaction(drop) : drop(tx));
    return null;
  }
  const run = async (db: Tx) => {
    await lockStripeId(db, "refund", f.stripeRefundId);
    const existing = await db.billingRefund.findFirst({ where: { stripeRefundId: f.stripeRefundId }, select: { id: true } });
    const data = {
      workspaceId,
      paymentId,
      stripeRefundId: f.stripeRefundId,
      amount: f.amount,
      reason: f.reason,
      note: extra.note ?? f.note,
      byUserId: extra.byUserId ?? f.byUserId,
      stripeCreatedAt: f.stripeCreatedAt,
    };
    let result: { id: string; created: boolean };
    if (existing) {
      await db.billingRefund.update({ where: { id: existing.id }, data });
      result = { id: existing.id, created: false };
    } else {
      result = { id: (await db.billingRefund.create({ data })).id, created: true };
    }
    await recountRefunds(db, paymentId);
    return result;
  };
  return tx === prisma ? prisma.$transaction(run) : run(tx);
}

/** A payment's refunded total is the sum of its refunds; its invoice's is the sum over its payments. */
async function recountRefunds(db: Tx, paymentId: string): Promise<void> {
  const payment = await db.billingPayment.findUnique({ where: { id: paymentId }, select: { id: true, amount: true, status: true, invoiceId: true } });
  if (!payment) return;
  const refunds = await db.billingRefund.findMany({ where: { paymentId }, select: { amount: true } });
  const refunded = refunds.reduce((t, r) => t + r.amount, 0);
  await db.billingPayment.update({
    where: { id: paymentId },
    data: {
      amountRefunded: refunded,
      status: payment.status === "disputed" ? "disputed" : paymentStatusOf({ status: "succeeded", amount: payment.amount, amount_refunded: refunded }),
    },
  });
  if (payment.invoiceId) {
    const siblings = await db.billingPayment.findMany({ where: { invoiceId: payment.invoiceId }, select: { amountRefunded: true } });
    await db.billingInvoice.update({
      where: { id: payment.invoiceId },
      data: { amountRefunded: siblings.reduce((t, p) => t + p.amountRefunded, 0) },
    });
  }
}

export interface BillingEventInput {
  workspaceId: string;
  kind: string;
  summary: string;
  amount?: number | null;
  byUserId?: string | null;
  data?: Record<string, unknown> | null;
}

export async function recordBillingEvent(input: BillingEventInput, tx: Tx = prisma): Promise<void> {
  await tx.billingEvent.create({
    data: {
      workspaceId: input.workspaceId,
      kind: input.kind,
      summary: input.summary,
      amount: input.amount ?? null,
      byUserId: input.byUserId ?? null,
      data: input.data ? (input.data as Prisma.InputJsonValue) : Prisma.JsonNull,
    },
  });
}

/** How long an admin's own timeline line stands in for the webhook's copy of the same change. */
export const ADMIN_ECHO_WINDOW_MS = 10 * 60 * 1000;

/**
 * Record a timeline line from a webhook, unless a platform admin already wrote the same line for
 * this business in the last few minutes (their action is what caused the webhook).
 */
export async function recordWebhookEvent(input: BillingEventInput, now: Date = new Date()): Promise<boolean> {
  const echo = await prisma.billingEvent.findFirst({
    where: {
      workspaceId: input.workspaceId,
      summary: input.summary,
      byUserId: { not: null },
      createdAt: { gte: new Date(now.getTime() - ADMIN_ECHO_WINDOW_MS) },
    },
    select: { id: true },
  });
  if (echo) return false;
  await recordBillingEvent(input);
  return true;
}
