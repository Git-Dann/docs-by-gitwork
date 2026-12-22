/**
 * Platform → Payments, the read side (CLAUDE.md §421): the headline figures, the ledger tables
 * with their filters and CSV export, and one business's billing with its timeline. Every caller
 * has passed requirePlatformAdmin. Reads the ledger copy (ledger.ts), so it works, empty, before
 * Stripe is connected; only a business's live subscription (card, next invoice) asks Stripe.
 */

import { prisma } from "@/lib/prisma";
import { HOME_WORKSPACE_SLUG } from "@/lib/platform-rules";
import {
  computeMrr,
  minorToDecimal,
  timesTwelve,
  toCsv,
  INVOICE_STATUSES,
  PAYMENT_STATUSES,
} from "@/lib/payments-rules";
import type {
  BusinessBillingDetail,
  LedgerFilters,
  LedgerPage,
  LedgerRow,
  LedgerTab,
  PaymentsOverview,
  TimelineItem,
} from "@/lib/payments-types";
import { billingConfigured, retrieveSubscription } from "@/server/billing/stripe";

const DAY = 86_400_000;
export const LEDGER_PAGE_SIZE = 25;
export const CSV_ROW_LIMIT = 5000;

// ─── Overview ────────────────────────────────────────────────────────────────

function sumByCurrency(rows: { currency: string; _sum: Record<string, number | null> }[], field: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) out[r.currency] = (out[r.currency] ?? 0) + (r._sum[field] ?? 0);
  return out;
}

export async function getPaymentsOverview(now: Date = new Date()): Promise<PaymentsOverview> {
  const since = new Date(now.getTime() - 30 * DAY);
  const week = new Date(now.getTime() + 7 * DAY);
  const notHome = { slug: { not: HOME_WORKSPACE_SLUG } };
  const [workspaces, plans, trialsEnding, pastDue, failed, refunds, revenue] = await Promise.all([
    prisma.workspace.findMany({ where: { ...notHome, billingStatus: "ACTIVE" }, select: { billingStatus: true, planId: true, billingSeats: true } }),
    prisma.plan.findMany({ select: { id: true, priceModel: true, priceMonthly: true, currency: true } }),
    prisma.workspace.count({ where: { ...notHome, billingStatus: "TRIALING", trialEndsAt: { gte: now, lte: week } } }),
    prisma.workspace.count({ where: { ...notHome, billingStatus: "PAST_DUE" } }),
    prisma.billingPayment.groupBy({ by: ["currency"], where: { status: "failed", stripeCreatedAt: { gte: since } }, _sum: { amount: true }, _count: { _all: true } }),
    prisma.billingRefund.findMany({ where: { stripeCreatedAt: { gte: since } }, select: { amount: true, paymentId: true } }),
    prisma.billingInvoice.groupBy({ by: ["currency"], where: { status: "paid", stripeCreatedAt: { gte: since } }, _sum: { amountPaid: true } }),
  ]);
  const mrr = computeMrr(workspaces, plans);
  // A refund row has no currency of its own: it is its payment's.
  const refundPayments = await prisma.billingPayment.findMany({
    where: { id: { in: [...new Set(refunds.map((r) => r.paymentId))] } },
    select: { id: true, currency: true },
  });
  const curOf = new Map(refundPayments.map((p) => [p.id, p.currency]));
  const refundsByCurrency: Record<string, number> = {};
  for (const r of refunds) {
    const cur = curOf.get(r.paymentId) ?? "gbp";
    refundsByCurrency[cur] = (refundsByCurrency[cur] ?? 0) + r.amount;
  }
  return {
    configured: billingConfigured(),
    mrr: mrr.byCurrency,
    arr: timesTwelve(mrr.byCurrency),
    unpricedActive: mrr.unpriced,
    payingBusinesses: workspaces.length,
    trialsEndingIn7Days: trialsEnding,
    pastDue,
    failedPayments30d: { count: failed.reduce((t, f) => t + f._count._all, 0), amount: sumByCurrency(failed as never, "amount") },
    refunds30d: { count: refunds.length, amount: refundsByCurrency },
    revenue30d: sumByCurrency(revenue as never, "amountPaid"),
  };
}

// ─── Ledger tables ───────────────────────────────────────────────────────────

const STATUSES: Record<LedgerTab, readonly string[]> = {
  invoices: INVOICE_STATUSES,
  payments: PAYMENT_STATUSES,
  refunds: [],
  events: [],
};

function dayStart(s: string | undefined): Date | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isNaN(t) ? null : new Date(t);
}

/**
 * Pure: the Prisma `where` for one tab and its filters. `businessIds` is the workspaces the
 * search matched by name (resolved by the caller). An unknown status is ignored, not an error.
 * Exported for tests.
 */
export function ledgerWhere(tab: LedgerTab, f: LedgerFilters, businessIds: string[] | null): Record<string, unknown> {
  const and: Record<string, unknown>[] = [];
  const dateField = tab === "events" ? "createdAt" : "stripeCreatedAt";
  const from = dayStart(f.from);
  const to = dayStart(f.to);
  if (from || to) and.push({ [dateField]: { ...(from ? { gte: from } : {}), ...(to ? { lt: new Date(to.getTime() + DAY) } : {}) } });
  if (f.workspaceId) and.push({ workspaceId: f.workspaceId });
  if (f.status && STATUSES[tab].includes(f.status)) and.push({ status: f.status });
  const q = f.q?.trim();
  if (q) {
    const or: Record<string, unknown>[] = [];
    if (businessIds?.length) or.push({ workspaceId: { in: businessIds } });
    if (tab === "invoices") or.push({ number: { contains: q, mode: "insensitive" } }, { stripeInvoiceId: q });
    if (tab === "payments") or.push({ stripeChargeId: q }, { stripePaymentIntentId: q }, { cardLast4: q });
    if (tab === "refunds") or.push({ stripeRefundId: q }, { note: { contains: q, mode: "insensitive" } });
    if (tab === "events") or.push({ summary: { contains: q, mode: "insensitive" } });
    and.push(or.length ? { OR: or } : { id: "__none__" });
  }
  return and.length ? { AND: and } : {};
}

async function matchingBusinessIds(q: string | undefined): Promise<string[] | null> {
  const term = q?.trim();
  if (!term) return null;
  const rows = await prisma.workspace.findMany({
    where: { OR: [{ name: { contains: term, mode: "insensitive" } }, { slug: { contains: term.toLowerCase() } }] },
    select: { id: true },
    take: 200,
  });
  return rows.map((r) => r.id);
}

async function namesOf(ids: string[]): Promise<Map<string, string>> {
  const rows = await prisma.workspace.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name]));
}

type AnyDelegate = {
  findMany: (args: unknown) => Promise<Record<string, unknown>[]>;
  count: (args: unknown) => Promise<number>;
};

function delegateFor(tab: LedgerTab): AnyDelegate {
  const map = { invoices: prisma.billingInvoice, payments: prisma.billingPayment, refunds: prisma.billingRefund, events: prisma.billingEvent };
  return map[tab] as unknown as AnyDelegate;
}

const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : null);

async function toRows(tab: LedgerTab, rows: Record<string, unknown>[]): Promise<LedgerRow[]> {
  const names = await namesOf(rows.map((r) => String(r.workspaceId)));
  // A refund's currency is its payment's.
  const paymentCur =
    tab === "refunds"
      ? new Map(
          (await prisma.billingPayment.findMany({ where: { id: { in: rows.map((r) => String(r.paymentId)) } }, select: { id: true, currency: true, stripeChargeId: true } })).map(
            (p) => [p.id, p],
          ),
        )
      : null;
  return rows.map((r) => {
    const base = { id: String(r.id), workspaceId: String(r.workspaceId), business: names.get(String(r.workspaceId)) ?? "Deleted business" };
    if (tab === "invoices") {
      return { ...base, tab, at: iso(r.stripeCreatedAt)!, label: (r.number as string | null) ?? String(r.stripeInvoiceId), status: String(r.status), amount: r.total as number, currency: String(r.currency), detail: (r.amountRefunded as number) > 0 ? `${minorToDecimal(r.amountRefunded as number, String(r.currency))} refunded` : null, url: (r.hostedUrl as string | null) ?? null };
    }
    if (tab === "payments") {
      const card = r.cardLast4 ? `${String(r.cardBrand ?? "card")} ····${String(r.cardLast4)}` : null;
      return { ...base, tab, at: iso(r.stripeCreatedAt)!, label: String(r.stripeChargeId), status: String(r.status), amount: r.amount as number, currency: String(r.currency), detail: (r.failureReason as string | null) ?? card, url: null };
    }
    if (tab === "refunds") {
      const p = paymentCur?.get(String(r.paymentId));
      return { ...base, tab, at: iso(r.stripeCreatedAt)!, label: String(r.stripeRefundId), status: (r.reason as string | null) ?? "refund", amount: r.amount as number, currency: p?.currency ?? "gbp", detail: (r.note as string | null) ?? (p ? `on ${p.stripeChargeId}` : null), url: null };
    }
    return { ...base, tab, at: iso(r.createdAt)!, label: String(r.summary), status: String(r.kind), amount: (r.amount as number | null) ?? null, currency: "gbp", detail: r.byUserId ? "By a platform admin" : "From Stripe", url: null };
  });
}

export async function listLedger(tab: LedgerTab, f: LedgerFilters, page = 0): Promise<LedgerPage> {
  const where = ledgerWhere(tab, f, await matchingBusinessIds(f.q));
  const orderBy = tab === "events" ? { createdAt: "desc" } : { stripeCreatedAt: "desc" };
  const d = delegateFor(tab);
  const [rows, total] = await Promise.all([
    d.findMany({ where, orderBy: [orderBy, { id: "desc" }], skip: page * LEDGER_PAGE_SIZE, take: LEDGER_PAGE_SIZE }),
    d.count({ where }),
  ]);
  return { tab, rows: await toRows(tab, rows), page, pageSize: LEDGER_PAGE_SIZE, total };
}

export async function ledgerCsv(tab: LedgerTab, f: LedgerFilters): Promise<string> {
  const where = ledgerWhere(tab, f, await matchingBusinessIds(f.q));
  const orderBy = tab === "events" ? { createdAt: "desc" } : { stripeCreatedAt: "desc" };
  const rows = await toRows(tab, await delegateFor(tab).findMany({ where, orderBy: [orderBy, { id: "desc" }], take: CSV_ROW_LIMIT }));
  return toCsv(
    ["Date", "Business", tab === "events" ? "What happened" : "Reference", tab === "events" ? "Kind" : "Status", "Amount", "Currency", "Detail"],
    rows.map((r) => [r.at, r.business, r.label, r.status, r.amount === null ? "" : minorToDecimal(r.amount, r.currency), r.currency.toUpperCase(), r.detail ?? ""]),
  );
}

// ─── One business ────────────────────────────────────────────────────────────

/** Pure: invoices, payments, refunds and timeline lines, newest first. Exported for tests. */
export function mergeTimeline(
  events: { id: string; createdAt: Date; kind: string; summary: string; amount: number | null; byUserId: string | null }[],
  invoices: { id: string; stripeCreatedAt: Date; number: string | null; stripeInvoiceId: string; status: string; total: number; currency: string }[],
  payments: { id: string; stripeCreatedAt: Date; status: string; amount: number; currency: string; failureReason: string | null }[],
  refunds: { id: string; stripeCreatedAt: Date; amount: number; paymentId: string; note: string | null }[],
  names: Map<string, string>,
): TimelineItem[] {
  const curOf = new Map(payments.map((p) => [p.id, p.currency]));
  const items: TimelineItem[] = [
    ...events.map((e) => ({ id: `e-${e.id}`, at: e.createdAt.toISOString(), kind: e.kind, summary: e.summary, amount: e.amount, currency: "gbp", by: e.byUserId ? (names.get(e.byUserId) ?? "A platform admin") : null })),
    ...invoices.map((i) => ({ id: `i-${i.id}`, at: i.stripeCreatedAt.toISOString(), kind: "invoice", summary: `Invoice ${i.number ?? i.stripeInvoiceId}: ${i.status}`, amount: i.total, currency: i.currency, by: null })),
    ...payments.map((p) => ({ id: `p-${p.id}`, at: p.stripeCreatedAt.toISOString(), kind: "payment", summary: p.status === "failed" ? `Payment failed${p.failureReason ? `: ${p.failureReason}` : ""}` : `Payment ${p.status.replace("_", " ")}`, amount: p.amount, currency: p.currency, by: null })),
    ...refunds.map((r) => ({ id: `r-${r.id}`, at: r.stripeCreatedAt.toISOString(), kind: "refund", summary: `Refund${r.note ? `: ${r.note}` : ""}`, amount: r.amount, currency: curOf.get(r.paymentId) ?? "gbp", by: null })),
  ];
  return items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id.localeCompare(b.id)));
}

export async function getBusinessBilling(workspaceId: string): Promise<BusinessBillingDetail> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      id: true,
      name: true,
      slug: true,
      billingStatus: true,
      planId: true,
      trialEndsAt: true,
      pastDueSince: true,
      licensedUntil: true,
      stripeCustomerId: true,
      stripeSubscriptionId: true,
      billingSeats: true,
    },
  });
  if (!ws) throw Object.assign(new Error("Business not found"), { status: 404 });
  const configured = billingConfigured();
  const isHome = ws.slug === HOME_WORKSPACE_SLUG;
  const [plan, invoices, payments, refunds, events] = await Promise.all([
    ws.planId ? prisma.plan.findUnique({ where: { id: ws.planId } }) : null,
    prisma.billingInvoice.findMany({ where: { workspaceId }, orderBy: { stripeCreatedAt: "desc" }, take: 100 }),
    prisma.billingPayment.findMany({ where: { workspaceId }, orderBy: { stripeCreatedAt: "desc" }, take: 100 }),
    prisma.billingRefund.findMany({ where: { workspaceId }, orderBy: { stripeCreatedAt: "desc" }, take: 100 }),
    prisma.billingEvent.findMany({ where: { workspaceId }, orderBy: { createdAt: "desc" }, take: 200 }),
  ]);
  const actorIds = [...new Set(events.map((e) => e.byUserId).filter((x): x is string => !!x))];
  const actors = actorIds.length ? await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, email: true } }) : [];
  const names = new Map(actors.map((a) => [a.id, a.name ?? a.email]));

  let subscription: BusinessBillingDetail["subscription"] = null;
  if (configured && ws.stripeSubscriptionId && !isHome) {
    try {
      const sub = await retrieveSubscription(ws.stripeSubscriptionId);
      const item = sub.items?.data?.[0];
      const periodEnd = item?.current_period_end ?? sub.current_period_end ?? null;
      const pm = typeof sub.default_payment_method === "object" && sub.default_payment_method ? sub.default_payment_method.card : undefined;
      subscription = {
        status: sub.status ?? "unknown",
        cancelAtPeriodEnd: !!sub.cancel_at_period_end,
        nextInvoiceAt: periodEnd && !sub.cancel_at_period_end ? new Date(periodEnd * 1000).toISOString() : null,
        periodEnd: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
        quantity: item?.quantity ?? null,
        unitAmount: item?.price?.unit_amount ?? null,
        currency: item?.price?.currency ?? plan?.currency ?? "gbp",
        hasDiscount: Array.isArray(sub.discounts) && sub.discounts.length > 0,
        card: pm?.last4 ? { brand: pm.brand ?? "card", last4: pm.last4 } : null,
        error: null,
      };
    } catch (error) {
      subscription = { status: "unknown", cancelAtPeriodEnd: false, nextInvoiceAt: null, periodEnd: null, quantity: null, unitAmount: null, currency: plan?.currency ?? "gbp", hasDiscount: false, card: null, error: error instanceof Error ? error.message : "Stripe didn't answer." };
    }
  }
  // The last card we saw, when Stripe isn't asked.
  const lastCard = payments.find((p) => p.cardLast4);
  const seats = plan?.priceModel === "PER_SEAT" ? Math.max(1, ws.billingSeats ?? 1) : 1;

  return {
    configured,
    workspace: {
      id: ws.id,
      name: ws.name,
      slug: ws.slug,
      isHome,
      billingStatus: ws.billingStatus,
      planId: ws.planId,
      planName: plan?.name ?? null,
      priceModel: plan?.priceModel ?? null,
      trialEndsAt: ws.trialEndsAt?.toISOString() ?? null,
      pastDueSince: ws.pastDueSince?.toISOString() ?? null,
      licensedUntil: ws.licensedUntil?.toISOString() ?? null,
      billingSeats: ws.billingSeats,
      stripeCustomerId: ws.stripeCustomerId,
      stripeSubscriptionId: ws.stripeSubscriptionId,
    },
    estimate: plan?.priceMonthly != null ? { amount: plan.priceMonthly * seats, currency: plan.currency } : null,
    subscription,
    lastCard: lastCard ? { brand: lastCard.cardBrand ?? "card", last4: lastCard.cardLast4! } : null,
    invoices: invoices.map((i) => ({ id: i.id, number: i.number, stripeInvoiceId: i.stripeInvoiceId, status: i.status, total: i.total, amountDue: i.amountDue, amountPaid: i.amountPaid, amountRefunded: i.amountRefunded, currency: i.currency, at: i.stripeCreatedAt.toISOString(), hostedUrl: i.hostedUrl, pdfUrl: i.pdfUrl })),
    payments: payments.map((p) => ({ id: p.id, stripeChargeId: p.stripeChargeId, status: p.status, amount: p.amount, amountRefunded: p.amountRefunded, currency: p.currency, at: p.stripeCreatedAt.toISOString(), failureReason: p.failureReason, card: p.cardLast4 ? `${p.cardBrand ?? "card"} ····${p.cardLast4}` : null })),
    timeline: mergeTimeline(events, invoices, payments, refunds, names),
  };
}

export const ledgerFiltersFromUrl = (url: URL): { tab: LedgerTab; filters: LedgerFilters; page: number } => {
  const tabRaw = url.searchParams.get("tab");
  const tab: LedgerTab = tabRaw === "payments" || tabRaw === "refunds" || tabRaw === "events" ? tabRaw : "invoices";
  const get = (k: string) => url.searchParams.get(k)?.slice(0, 100) || undefined;
  const page = Math.max(0, Math.min(10_000, Number(url.searchParams.get("page") ?? 0) || 0));
  return { tab, filters: { status: get("status"), workspaceId: get("workspaceId"), from: get("from"), to: get("to"), q: get("q") }, page };
};

