/**
 * Invoices in a client's wiki (§390): the rules, pure, for the server and the page alike.
 *
 * Two things live here and nowhere else:
 *   1. **Who may see them** (`teamSeesInvoices`, `invoiceAccess`). Inside Foundry, Admins and
 *      above and anyone granted `clients.viewFinancials` (HR); for the client, only a signed-in
 *      wiki user ticked "Sees invoices". A share link alone is never enough.
 *   2. **What an invoice is**, read from its file name (`parseInvoiceName`): a number, a date and
 *      an amount where the name carries them, and nothing invented where it doesn't. A file whose
 *      name has no date is dated by when it was added to Drive, and says so.
 */

import { isAtLeast, isExternalRole } from "@/types/auth";

/* ── who may see them ── */

/**
 * Who inside the business opens Invoices (§390, Dan 16 Dec 2026): Admins and above, as for
 * Press invoices, plus anyone granted `clients.viewFinancials` (HR holds it). Never an external
 * role, whatever it was granted. Not the "Developer rates" switch: that hides rates, not billing.
 * One rule for the routes, the share page and the team's nav.
 */
export function teamSeesInvoices(role: string | null | undefined, permissions: readonly string[]): boolean {
  if (!role || isExternalRole(role)) return false;
  return isAtLeast(role, "ADMIN") || permissions.includes("clients.viewFinancials");
}

export type InvoiceViewer =
  /** A Foundry member of the wiki's business, signed in. */
  | { kind: "team"; seesFinancials: boolean }
  /** A client wiki user, signed in with their own password. */
  | { kind: "client"; seesInvoices: boolean }
  /** Nobody signed in: a share link and nothing else. */
  | { kind: "anonymous" };

export type InvoiceAccess =
  | { ok: true; audience: "team" | "client" }
  /**
   * `hidden` is answered as a 404: someone who may not see invoices isn't told there are any.
   * `sign_in` is the one refusal that says why, because signing in is what fixes it.
   */
  | { ok: false; reason: "off" | "hidden" | "sign_in" };

/**
 * The whole rule. `enabled` is the wiki's switch; with it off nobody sees anything, the team
 * included, because there is nothing set up to show.
 */
export function invoiceAccess(enabled: boolean, viewer: InvoiceViewer): InvoiceAccess {
  if (!enabled) return { ok: false, reason: "off" };
  switch (viewer.kind) {
    case "team":
      return viewer.seesFinancials ? { ok: true, audience: "team" } : { ok: false, reason: "hidden" };
    case "client":
      return viewer.seesInvoices ? { ok: true, audience: "client" } : { ok: false, reason: "hidden" };
    default:
      return { ok: false, reason: "sign_in" };
  }
}

/* ── the wire format ── */

export interface InvoiceAmount {
  /** In pence (or cents): whole numbers, so a total never drifts. */
  minor: number;
  currency: "GBP" | "USD" | "EUR";
}

export interface WikiInvoice {
  /** The Drive file id: what opens and downloads it. */
  id: string;
  /** The file's name, as it is in Drive. */
  name: string;
  /** "INV-0042", when the name carries one. */
  number: string | null;
  /** `YYYY-MM-DD`. From the name when it has a date, else when the file was added to Drive. */
  date: string | null;
  dateFrom: "name" | "drive" | null;
  amount: InvoiceAmount | null;
  /** The subfolder it sits in ("2026"), null at the top of the folder. */
  path: string | null;
  mimeType: string;
  size: number | null;
}

/**
 * Why there are no invoices to show. Each is a sentence someone can act on: "we couldn't
 * look" is never shown as "there are no invoices".
 */
export type InvoicesState = "ok" | "no_folder" | "unavailable" | "nested" | "error";

export interface WikiInvoicesResponse {
  state: InvoicesState;
  invoices: WikiInvoice[];
  /** True when the folder had more subfolders or files than were read. */
  partial: boolean;
  message: string | null;
}

export const INVOICES_STATE_MESSAGE: Record<Exclude<InvoicesState, "ok">, { team: string; client: string }> = {
  no_folder: {
    team: "No invoices folder is set up. Open Settings to add one.",
    client: "Your invoices aren't available right now.",
  },
  unavailable: {
    team: "The Google account that reads this folder can't any more. Open Settings and read it as yourself.",
    client: "Your invoices aren't available right now. We've been told and will put it right.",
  },
  nested: {
    team:
      "The invoices folder now sits inside the client's project folder, where Resources and Dispatch can read it. Move it out in Drive, then check again.",
    client: "Your invoices aren't available right now. We've been told and will put it right.",
  },
  error: {
    team: "Google Drive didn't answer. Try again in a moment.",
    client: "Google Drive didn't answer. Try again in a moment.",
  },
};

/** The team's settings for the page. Never sent to the client. */
export interface WikiInvoicesSettings {
  enabled: boolean;
  folderUrl: string | null;
  /** Whose Google sign-in reads the folder, and whether it still works. */
  reader: { name: string; ready: boolean } | null;
  /** Every client wiki user, and whether they may see invoices. */
  users: { id: string; email: string; name: string | null; seesInvoices: boolean }[];
}

/* ── what an invoice is, from its name ── */

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function iso(y: number, m: number, d: number): string | null {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1) return null;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > days) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** A date in a file name: 2026-11-30, 30-11-2026 (UK order), 30.11.2026, 30 Nov 2026, Nov 2026. */
export function dateFromName(name: string): string | null {
  let m = /(?:^|[^\d])(20\d{2})[-_.](\d{1,2})[-_.](\d{1,2})(?!\d)/.exec(name);
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /(?:^|[^\d])(\d{1,2})[-_./](\d{1,2})[-_./](20\d{2})(?!\d)/.exec(name);
  if (m) return iso(Number(m[3]), Number(m[2]), Number(m[1]));
  m = /(?:^|[^\da-z])(\d{1,2})(?:st|nd|rd|th)?[\s_-]+([a-z]{3,9})[\s_-]+(20\d{2})(?!\d)/i.exec(name);
  if (m) {
    const month = monthOf(m[2]);
    if (month) return iso(Number(m[3]), month, Number(m[1]));
  }
  // A month and year alone ("Invoice November 2026") is dated the first of that month.
  m = /(?:^|[^a-z])([a-z]{3,9})[\s_-]+(20\d{2})(?!\d)/i.exec(name);
  if (m) {
    const month = monthOf(m[1]);
    if (month) return iso(Number(m[2]), month, 1);
  }
  return null;
}

const MONTH_NAMES = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

/** A month's number from "Nov", "Sept" or "November"; null for any other word ("Invoice"). */
function monthOf(raw: string): number | null {
  const word = raw.toLowerCase();
  if (word in MONTHS) return MONTHS[word];
  const full = MONTH_NAMES.indexOf(word);
  return full >= 0 ? full + 1 : null;
}

const SYMBOL: Record<string, InvoiceAmount["currency"]> = { "£": "GBP", $: "USD", "€": "EUR" };

/** An amount in a file name: £4,500 · £4500.00 · GBP 4,500 · 4500 GBP. Only with a currency. */
export function amountFromName(name: string): InvoiceAmount | null {
  const number = "(\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.(\\d{1,2}))?";
  let m = new RegExp(`([£$€])\\s?${number}`).exec(name);
  let currency: InvoiceAmount["currency"] | undefined;
  if (m) {
    currency = SYMBOL[m[1]];
    return toAmount(m[2], m[3], currency);
  }
  m = new RegExp(`\\b(GBP|USD|EUR)\\s?${number}`, "i").exec(name);
  if (m) return toAmount(m[2], m[3], m[1].toUpperCase() as InvoiceAmount["currency"]);
  m = new RegExp(`${number}\\s?(GBP|USD|EUR)\\b`, "i").exec(name);
  if (m) return toAmount(m[1], m[2], m[3].toUpperCase() as InvoiceAmount["currency"]);
  return null;
}

function toAmount(whole: string, fraction: string | undefined, currency: InvoiceAmount["currency"]): InvoiceAmount | null {
  const units = Number(whole.replace(/,/g, ""));
  if (!Number.isFinite(units)) return null;
  const pence = fraction ? Number(fraction.padEnd(2, "0")) : 0;
  return { minor: units * 100 + pence, currency };
}

/** An invoice number: INV-0042, INV0042, Invoice 42, Invoice #42, #42. */
export function numberFromName(name: string): string | null {
  let m = /\b(INV[-_ ]?[A-Z0-9][A-Z0-9-]*\d)\b/i.exec(name);
  if (m) return m[1].toUpperCase().replace(/[_ ]/, "-");
  m = /\binvoice[\s_-]*(?:no\.?|number)?[\s_-]*#?\s?(\d{1,8})(?![\d.,])/i.exec(name);
  if (m) return m[1];
  m = /(?:^|\s)#(\d{1,8})\b/.exec(name);
  if (m) return m[1];
  return null;
}

/**
 * Everything the name says. The amount is read first and removed, so its digits can never be
 * taken for a date or a number; the date is removed before the number for the same reason.
 */
export function parseInvoiceName(rawName: string): { number: string | null; date: string | null; amount: InvoiceAmount | null } {
  // Only a real file extension comes off. A Google Doc's name has none, so a bare "any dot and a
  // few characters" rule took the pence off "£1,200.50" and the year off "30.11.2026".
  const name = rawName.replace(/\.(?:pdf|docx?|odt|rtf|txt|html?)$/i, "");
  const amount = amountFromName(name);
  const withoutAmount = amount
    ? name.replace(/([£$€]\s?|\b(?:GBP|USD|EUR)\s?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?|(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?\s?(?:GBP|USD|EUR)\b/i, " ")
    : name;
  const date = dateFromName(withoutAmount);
  return { number: numberFromName(withoutAmount), date, amount };
}

/* ── for the page ── */

export function formatInvoiceAmount(amount: InvoiceAmount): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: amount.currency }).format(amount.minor / 100);
}

/** "30 Nov 2026". */
export function formatInvoiceDate(date: string | null): string {
  if (!date) return "—";
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Newest first; undated last, then by name. Stable. */
export function sortInvoices(invoices: readonly WikiInvoice[]): WikiInvoice[] {
  return [...invoices].sort((a, b) => {
    if (a.date !== b.date) {
      if (!a.date) return 1;
      if (!b.date) return -1;
      return a.date < b.date ? 1 : -1;
    }
    return a.name.localeCompare(b.name, "en-GB", { numeric: true });
  });
}

export interface InvoiceSummary {
  count: number;
  latest: WikiInvoice | null;
  /** Billed in `year`, per currency, from the invoices whose name carries an amount. */
  year: number;
  yearTotals: InvoiceAmount[];
  /** How many of this year's invoices had no amount in their name, so the total says so. */
  yearWithoutAmount: number;
  yearCount: number;
}

export function summariseInvoices(invoices: readonly WikiInvoice[], year: number): InvoiceSummary {
  const sorted = sortInvoices(invoices);
  const inYear = sorted.filter((i) => i.date?.startsWith(`${year}-`));
  const totals = new Map<InvoiceAmount["currency"], number>();
  let without = 0;
  for (const i of inYear) {
    if (!i.amount) {
      without++;
      continue;
    }
    totals.set(i.amount.currency, (totals.get(i.amount.currency) ?? 0) + i.amount.minor);
  }
  return {
    count: sorted.length,
    latest: sorted.find((i) => i.date) ?? sorted[0] ?? null,
    year,
    yearTotals: [...totals.entries()].map(([currency, minor]) => ({ currency, minor })),
    yearWithoutAmount: without,
    yearCount: inYear.length,
  };
}

/** The years the invoices span, newest first, for the page's year filter. */
export function invoiceYears(invoices: readonly WikiInvoice[]): number[] {
  const years = new Set<number>();
  for (const i of invoices) if (i.date) years.add(Number(i.date.slice(0, 4)));
  return [...years].sort((a, b) => b - a);
}

/** Files that are invoices: PDFs, and Google Docs (served as PDF). */
export const INVOICE_MIME_TYPES = ["application/pdf", "application/vnd.google-apps.document"] as const;
