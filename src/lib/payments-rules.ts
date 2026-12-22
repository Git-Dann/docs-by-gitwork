/**
 * Platform → Payments, pure (CLAUDE.md §421). Money formatting, the headline figures, the rules
 * an admin action is checked against, and the CSV export. The server and the console both read
 * these, so a refund the dialog allows is one the server allows, and the figure on a tile is the
 * figure the export adds up to.
 *
 * Every amount is in minor units (pence), as Stripe sends them.
 */

/** Currencies Stripe counts in whole units (no pence). */
const ZERO_DECIMAL = new Set(["bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg", "rwf", "ugx", "vnd", "vuv", "xaf", "xof", "xpf"]);

export function minorUnitsPer(currency: string): number {
  return ZERO_DECIMAL.has(currency.toLowerCase()) ? 1 : 100;
}

/** "£12.50" from 1250 and "gbp". Falls back to the bare number for a currency Intl doesn't know. */
export function formatMinor(amount: number | null | undefined, currency: string | null | undefined): string {
  const cur = (currency || "gbp").toUpperCase();
  const value = (amount ?? 0) / minorUnitsPer(cur);
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency: cur }).format(value);
  } catch {
    return `${value.toFixed(2)} ${cur}`;
  }
}

/** Pure: "12.50" typed in a form, as minor units, or null when it isn't a positive amount. */
export function parseMajor(input: string, currency = "gbp"): number | null {
  const s = input.trim().replace(/[£$€,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const minor = Math.round(Number(s) * minorUnitsPer(currency));
  return minor > 0 ? minor : null;
}

export class PaymentsInputError extends Error {
  status = 400;
}

export class StripeNotConnectedError extends Error {
  status = 409;
  constructor() {
    super("Stripe isn't connected. Payments can only be changed once it is (docs/setup/stripe.md).");
    this.name = "StripeNotConnectedError";
  }
}

// ─── Headline figures ────────────────────────────────────────────────────────

export interface MrrWorkspace {
  billingStatus: string;
  planId: string | null;
  billingSeats: number | null;
}

export interface MrrPlan {
  id: string;
  priceModel: string;
  priceMonthly: number | null;
  currency: string;
}

/**
 * Pure: monthly recurring revenue, per currency. Only ACTIVE businesses count (a trial, an
 * overdue or a cancelled business is not revenue). A per-seat plan is its price times the seats
 * last sent to Stripe (one when none were); a flat plan is its price. A plan with no price set
 * adds nothing, and the count of those is returned so the tile can say so.
 */
export function computeMrr(workspaces: MrrWorkspace[], plans: MrrPlan[]): { byCurrency: Record<string, number>; unpriced: number } {
  const byId = new Map(plans.map((p) => [p.id, p]));
  const byCurrency: Record<string, number> = {};
  let unpriced = 0;
  for (const w of workspaces) {
    if (w.billingStatus !== "ACTIVE") continue;
    const plan = w.planId ? byId.get(w.planId) : undefined;
    if (!plan || plan.priceMonthly == null) {
      unpriced += 1;
      continue;
    }
    const seats = plan.priceModel === "PER_SEAT" ? Math.max(1, w.billingSeats ?? 1) : 1;
    const cur = plan.currency || "gbp";
    byCurrency[cur] = (byCurrency[cur] ?? 0) + plan.priceMonthly * seats;
  }
  return { byCurrency, unpriced };
}

/** "£1,200.00" or "£1,200.00 + $300.00" for more than one currency; "£0.00" for none. */
export function formatByCurrency(byCurrency: Record<string, number>): string {
  const entries = Object.entries(byCurrency).filter(([, v]) => v !== 0);
  if (!entries.length) return formatMinor(0, "gbp");
  return entries
    .sort(([a], [b]) => (a === "gbp" ? -1 : b === "gbp" ? 1 : a.localeCompare(b)))
    .map(([cur, v]) => formatMinor(v, cur))
    .join(" + ");
}

export function timesTwelve(byCurrency: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(byCurrency).map(([k, v]) => [k, v * 12]));
}

// ─── Statuses ────────────────────────────────────────────────────────────────

export const INVOICE_STATUSES = ["draft", "open", "paid", "uncollectible", "void"] as const;
export const PAYMENT_STATUSES = ["succeeded", "failed", "pending", "refunded", "partially_refunded", "disputed"] as const;

export const INVOICE_STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  open: "Open",
  paid: "Paid",
  uncollectible: "Uncollectible",
  void: "Void",
};

export const PAYMENT_STATUS_LABEL: Record<string, string> = {
  succeeded: "Paid",
  failed: "Failed",
  pending: "Pending",
  refunded: "Refunded",
  partially_refunded: "Part refunded",
  disputed: "Disputed",
};

/**
 * Pure: a payment's status from its charge. A dispute wins over a refund, a full refund over a
 * part one, and otherwise it is Stripe's own charge status.
 */
export function paymentStatusOf(charge: { status?: string | null; amount?: number | null; amount_refunded?: number | null; refunded?: boolean | null; disputed?: boolean | null }): string {
  if (charge.disputed) return "disputed";
  const refunded = charge.amount_refunded ?? 0;
  if (charge.refunded || (refunded > 0 && refunded >= (charge.amount ?? 0))) return "refunded";
  if (refunded > 0) return "partially_refunded";
  const s = charge.status ?? "pending";
  return s === "succeeded" || s === "failed" ? s : "pending";
}

// ─── Admin action rules ──────────────────────────────────────────────────────

/** Pure: what is left to refund on a payment. */
export function refundableAmount(payment: { amount: number; amountRefunded: number; status: string }): number {
  if (payment.status === "failed" || payment.status === "pending") return 0;
  return Math.max(0, payment.amount - payment.amountRefunded);
}

/**
 * Pure: the amount a refund will be. No amount refunds everything left. Throws a
 * PaymentsInputError for a payment with nothing left, or an amount above what is left.
 */
export function planRefund(payment: { amount: number; amountRefunded: number; status: string; currency: string }, amount?: number | null): number {
  const left = refundableAmount(payment);
  if (left <= 0) throw new PaymentsInputError("There's nothing left to refund on this payment.");
  const asked = amount ?? left;
  if (!Number.isInteger(asked) || asked <= 0) throw new PaymentsInputError("Refund a positive amount.");
  if (asked > left) throw new PaymentsInputError(`You can refund at most ${formatMinor(left, payment.currency)} on this payment.`);
  return asked;
}

export interface CouponDraft {
  name: string;
  code: string;
  kind: "percent" | "amount";
  percentOff?: number | null;
  amountOff?: number | null;
  currency?: string | null;
  duration: "once" | "repeating" | "forever";
  durationInMonths?: number | null;
  maxRedemptions?: number | null;
  /** ISO date, or null for none. */
  expiresAt?: string | null;
}

export interface CheckedCoupon {
  name: string;
  code: string;
  percentOff: number | null;
  amountOff: number | null;
  currency: string | null;
  duration: "once" | "repeating" | "forever";
  durationInMonths: number | null;
  maxRedemptions: number | null;
  expiresAt: Date | null;
}

/** Pure: a checked coupon, or a PaymentsInputError naming what to fix. */
export function planCoupon(d: CouponDraft, now: Date = new Date()): CheckedCoupon {
  const name = (d.name ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 40) throw new PaymentsInputError("Give the coupon a name of 2 to 40 characters.");
  const code = (d.code ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) throw new PaymentsInputError("The code is 3 to 30 letters, numbers, dashes or underscores.");
  let percentOff: number | null = null;
  let amountOff: number | null = null;
  let currency: string | null = null;
  if (d.kind === "percent") {
    const p = d.percentOff ?? NaN;
    if (!(p > 0 && p <= 100)) throw new PaymentsInputError("A percentage is more than 0 and at most 100.");
    percentOff = Math.round(p * 100) / 100;
  } else {
    const a = d.amountOff ?? NaN;
    if (!Number.isInteger(a) || a <= 0) throw new PaymentsInputError("Give an amount off.");
    amountOff = a;
    currency = (d.currency || "gbp").toLowerCase();
  }
  if (!["once", "repeating", "forever"].includes(d.duration)) throw new PaymentsInputError("Choose how long it lasts.");
  let durationInMonths: number | null = null;
  if (d.duration === "repeating") {
    const m = d.durationInMonths ?? NaN;
    if (!Number.isInteger(m) || m < 1 || m > 36) throw new PaymentsInputError("A repeating coupon lasts 1 to 36 months.");
    durationInMonths = m;
  }
  const maxRedemptions = d.maxRedemptions ?? null;
  if (maxRedemptions !== null && (!Number.isInteger(maxRedemptions) || maxRedemptions < 1)) {
    throw new PaymentsInputError("The most uses is a whole number from 1, or blank for no limit.");
  }
  let expiresAt: Date | null = null;
  if (d.expiresAt) {
    const t = Date.parse(d.expiresAt.length === 10 ? `${d.expiresAt}T23:59:59Z` : d.expiresAt);
    if (Number.isNaN(t)) throw new PaymentsInputError("That expiry date isn't a date.");
    if (t <= now.getTime()) throw new PaymentsInputError("The expiry date must be in the future.");
    expiresAt = new Date(t);
  }
  return { name, code, percentOff, amountOff, currency, duration: d.duration, durationInMonths, maxRedemptions, expiresAt };
}

/** "20% off, once" or "£10.00 off, for 3 months". */
export function describeCoupon(c: { percentOff: number | null; amountOff: number | null; currency: string | null; duration: string; durationInMonths: number | null }): string {
  const off = c.percentOff != null ? `${c.percentOff}% off` : `${formatMinor(c.amountOff, c.currency)} off`;
  const how = c.duration === "once" ? "once" : c.duration === "forever" ? "forever" : `for ${c.durationInMonths} month${c.durationInMonths === 1 ? "" : "s"}`;
  return `${off}, ${how}`;
}

/** Pure: the new trial end for "extend by N days", from the later of now and the current end. */
export function extendedTrialEnd(current: Date | string | null, days: number, now: Date = new Date()): Date {
  if (!Number.isInteger(days) || days < 1 || days > 90) throw new PaymentsInputError("Extend by 1 to 90 days.");
  const from = current ? Math.max(new Date(current).getTime(), now.getTime()) : now.getTime();
  return new Date(from + days * 86_400_000);
}

// ─── CSV ─────────────────────────────────────────────────────────────────────

/** One CSV cell: quoted when it needs to be, and a leading = + - @ neutralised so a spreadsheet can't run it. */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let s = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** Minor units as a plain decimal for a spreadsheet: 1250 → "12.50". */
export function minorToDecimal(amount: number | null | undefined, currency: string): string {
  const per = minorUnitsPer(currency);
  const v = (amount ?? 0) / per;
  return per === 1 ? String(v) : v.toFixed(2);
}
