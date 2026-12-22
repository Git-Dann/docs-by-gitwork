/** Platform → Payments' shapes (CLAUDE.md §421), shared by the API and the console. Amounts in minor units. */

export type LedgerTab = "invoices" | "payments" | "refunds" | "events";

export interface LedgerFilters {
  status?: string;
  workspaceId?: string;
  /** YYYY-MM-DD, inclusive. */
  from?: string;
  to?: string;
  q?: string;
}

export interface LedgerRow {
  id: string;
  tab: LedgerTab;
  workspaceId: string;
  business: string;
  at: string;
  /** Invoice number, charge id, refund id, or the event's words. */
  label: string;
  /** A status, a refund reason, or an event's kind. */
  status: string;
  amount: number | null;
  currency: string;
  detail: string | null;
  url: string | null;
}

export interface LedgerPage {
  tab: LedgerTab;
  rows: LedgerRow[];
  page: number;
  pageSize: number;
  total: number;
}

export type MoneyByCurrency = Record<string, number>;

export interface PaymentsOverview {
  configured: boolean;
  mrr: MoneyByCurrency;
  arr: MoneyByCurrency;
  /** Active businesses whose plan has no monthly price, so add nothing to MRR. */
  unpricedActive: number;
  payingBusinesses: number;
  trialsEndingIn7Days: number;
  pastDue: number;
  failedPayments30d: { count: number; amount: MoneyByCurrency };
  refunds30d: { count: number; amount: MoneyByCurrency };
  revenue30d: MoneyByCurrency;
}

export interface TimelineItem {
  id: string;
  at: string;
  kind: string;
  summary: string;
  amount: number | null;
  currency: string;
  /** The platform admin who did it, or null for Stripe. */
  by: string | null;
}

export interface BusinessBillingDetail {
  configured: boolean;
  workspace: {
    id: string;
    name: string;
    slug: string;
    isHome: boolean;
    billingStatus: string;
    planId: string | null;
    planName: string | null;
    priceModel: "PER_SEAT" | "FLAT" | null;
    trialEndsAt: string | null;
    pastDueSince: string | null;
    /** LICENSED only (§422). Null: for good. */
    licensedUntil: string | null;
    billingSeats: number | null;
    stripeCustomerId: string | null;
    stripeSubscriptionId: string | null;
  };
  /** The plan's monthly price times its seats, when the plan has a price. */
  estimate: { amount: number; currency: string } | null;
  /** Live from Stripe; null when Stripe isn't connected or there's no subscription. */
  subscription: {
    status: string;
    cancelAtPeriodEnd: boolean;
    nextInvoiceAt: string | null;
    periodEnd: string | null;
    quantity: number | null;
    unitAmount: number | null;
    currency: string;
    hasDiscount: boolean;
    card: { brand: string; last4: string } | null;
    error: string | null;
  } | null;
  lastCard: { brand: string; last4: string } | null;
  invoices: {
    id: string;
    number: string | null;
    stripeInvoiceId: string;
    status: string;
    total: number;
    amountDue: number;
    amountPaid: number;
    amountRefunded: number;
    currency: string;
    at: string;
    hostedUrl: string | null;
    pdfUrl: string | null;
  }[];
  payments: {
    id: string;
    stripeChargeId: string;
    status: string;
    amount: number;
    amountRefunded: number;
    currency: string;
    at: string;
    failureReason: string | null;
    card: string | null;
  }[];
  timeline: TimelineItem[];
}

export interface PlatformCoupon {
  id: string;
  code: string;
  name: string;
  percentOff: number | null;
  amountOff: number | null;
  currency: string | null;
  duration: "once" | "repeating" | "forever";
  durationInMonths: number | null;
  maxRedemptions: number | null;
  timesRedeemed: number;
  expiresAt: string | null;
  archivedAt: string | null;
  createdAt: string;
}

/** A licence code in Platform → Payments → Licences (§422). The code itself is never kept. */
export interface PlatformLicence {
  id: string;
  codePrefix: string;
  planId: string;
  planName: string;
  seats: number | null;
  months: number | null;
  maxRedemptions: number;
  redemptions: number;
  expiresAt: string | null;
  note: string | null;
  archivedAt: string | null;
  createdAt: string;
  /** The businesses that redeemed it, newest first. */
  redeemedBy: { workspaceId: string; name: string; at: string }[];
}
