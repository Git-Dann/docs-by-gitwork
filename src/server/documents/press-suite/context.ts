/**
 * What a business-suite template is written from (§337), and the pieces every template shares:
 * the "from / to" letterhead, the party lines, a signature block, money and dates.
 *
 * Everything here is pure: the route loads the identity and the client, and hands them in. A field
 * nobody has filled in becomes a `[square-bracket placeholder]` the reader can see and replace in
 * Press. Nothing is ever invented: until a Super Admin enters bank details in Settings (§340), an
 * invoice says `[Sort code]`, not a made-up number.
 */

import { DEFAULT_BILLING, type BillingSettings, type SuiteItem, type SuiteMoney } from "@/lib/press-billing";
import type { WorkspaceIdentity } from "@/lib/workspace-identity";
import type { DocTheme } from "@/lib/doc-theme";
import { registeredPartyDetailLinesFor } from "@/lib/workspace-identity";

/** The client fields a template reads. All optional: an internal document has no client. */
export interface SuiteClient {
  name: string;
  legalCompanyName?: string | null;
  companyNumber?: string | null;
  vatNumber?: string | null;
  billingAddressLine1?: string | null;
  billingAddressLine2?: string | null;
  billingCity?: string | null;
  billingCounty?: string | null;
  billingPostcode?: string | null;
  billingCountry?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  postcode?: string | null;
  country?: string | null;
  primaryContactName?: string | null;
  primaryContactEmail?: string | null;
  invoiceEmail?: string | null;
}

export interface SuiteContext {
  identity: WorkspaceIdentity;
  /** The business's document theme (§423). Null or absent for Gitwork. */
  theme?: DocTheme | null;
  client: SuiteClient | null;
  documentNumber: string;
  date: Date;
  /** The person creating it: the sign-off on a letter, the owner on a brief. */
  author: { name: string; email: string };
  /** Bank details and payment terms from Settings (§340). Absent: placeholders and 30 days / 20%. */
  billing?: BillingSettings;
  /** Priced lines entered when the quote or invoice was made (§340). */
  money?: SuiteMoney;
  /** The invoice a reminder, receipt or credit note is written against (§342). */
  against?: SuiteInvoiceRef;
}

/** An invoice, as a document raised from it needs it. */
export interface SuiteInvoiceRef {
  number: string;
  date: Date;
  dueAt: Date | null;
  items: SuiteItem[];
  vatRate: number;
}

/** Days from the invoice date to the due date. */
export const payDays = (ctx: SuiteContext) => (ctx.billing ?? DEFAULT_BILLING).paymentDays;
/** VAT rate as a percentage: the document's own when it has one, else the business's standard rate. */
export const vatRate = (ctx: SuiteContext) => ctx.money?.vatRate ?? (ctx.billing ?? DEFAULT_BILLING).vatRate;

/** `[Label]`: a gap the writer fills in. */
export const ph = (label: string) => `[${label}]`;

const clean = (s: string | null | undefined) => (s ?? "").trim();

export function fmtDate(d: Date): string {
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" });
}

/** How far London's wall clock is ahead of UTC at `t`, in ms (0 in GMT, an hour in BST). */
function londonOffsetMs(t: Date): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
      .formatToParts(t)
      .map((p) => [p.type, Number(p.value)]),
  ) as Record<string, number>;
  const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return wall - Math.floor(t.getTime() / 1000) * 1000;
}

/**
 * `days` calendar days later in London, at the same London time of day. Adding 24-hour blocks
 * then formatting in Europe/London put a due date a day early when the span crossed the clocks
 * going back (e.g. 00:30 BST + 14 days read as the 13th day) (§430).
 */
export function addDays(d: Date, days: number): Date {
  const naive = new Date(d.getTime() + days * 86_400_000);
  return new Date(naive.getTime() + londonOffsetMs(d) - londonOffsetMs(naive));
}

export function gbp(n: number): string {
  return `£${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** The supplier's trading name. */
export const us = (ctx: SuiteContext) => ctx.identity.legal.name || ctx.identity.companyName;

/** The client's name as it reads in prose, or a placeholder. */
export const them = (ctx: SuiteContext) => clean(ctx.client?.name) || ph("Client name");

/** The client's registered name, for contracts. */
export const themLegal = (ctx: SuiteContext) =>
  clean(ctx.client?.legalCompanyName) || clean(ctx.client?.name) || ph("Client legal name");

/** The client's billing address as lines, falling back to the trading address, then to a placeholder. */
export function clientAddressLines(c: SuiteClient | null): string[] {
  if (!c) return [ph("Address")];
  const billing = [c.billingAddressLine1, c.billingAddressLine2, c.billingCity, c.billingCounty, c.billingPostcode, c.billingCountry]
    .map(clean)
    .filter(Boolean);
  if (billing.length) return billing;
  const trading = [c.addressLine1, c.addressLine2, c.city, c.postcode, c.country].map(clean).filter(Boolean);
  return trading.length ? trading : [ph("Address")];
}

/** The supplier's own block: name, address, company and VAT numbers, contact. */
export function supplierLines(ctx: SuiteContext): string[] {
  const l = ctx.identity.legal;
  return [
    `**${l.legalName || us(ctx)}**`,
    l.address || ph("Registered address"),
    l.companyNumber ? `Company no. ${l.companyNumber}` : "",
    l.vatNumber ? `VAT no. ${l.vatNumber}` : "",
    l.email ? `[${l.email}](mailto:${l.email})` : "",
    l.url ? `[${l.website || l.url}](${l.url})` : "",
  ].filter(Boolean);
}

/** The client's block: name, address, VAT number, who it is for. */
export function clientLines(ctx: SuiteContext, opts: { forInvoice?: boolean } = {}): string[] {
  const c = ctx.client;
  const contact = clean(c?.primaryContactName);
  const email = opts.forInvoice ? clean(c?.invoiceEmail) || clean(c?.primaryContactEmail) : clean(c?.primaryContactEmail);
  return [
    `**${themLegal(ctx)}**`,
    ...clientAddressLines(c),
    clean(c?.vatNumber) ? `VAT no. ${clean(c?.vatNumber)}` : "",
    contact ? `FAO ${contact}` : "",
    email,
  ].filter(Boolean);
}

/**
 * One cell of a borderless table: lines joined with `<br>`, pipes escaped. Backslashes are left
 * as they are on purpose (§430): the Press table reader (`cells` in press-body.ts) knows one
 * escape, `\|`, and nothing else, so `\\` would print as two backslashes. A value's own `\|`
 * still round-trips, because the reader unescapes only the backslash it splits on.
 */
export const cell = (lines: string[]) => lines.map((l) => l.split("|").join("\\|")).join("<br>");

/**
 * The opening of a letterhead document: a large title, then two columns, "from / to" on the left
 * and the document's own facts (number, dates, reference) on the right.
 */
export function letterhead(ctx: SuiteContext, title: string, facts: [string, string][], opts: { forInvoice?: boolean; toLabel?: string } = {}): string {
  const factLines = facts.map(([k, v]) => `${k}  **${v}**`);
  return [
    `# ${title}`,
    "",
    `| ${cell([`#### From`, ...supplierLines(ctx)])} | ${cell([`#### ${opts.toLabel ?? "To"}`, ...clientLines(ctx, opts)])} | ${cell(["#### Details", ...factLines])} |`,
    "",
  ].join("\n");
}

/** The parties clause opening a contract. */
export function partiesClause(ctx: SuiteContext, supplierRole = "the Supplier", clientRole = "the Client"): string {
  const l = ctx.identity.legal;
  const ours = [l.legalName || us(ctx), ...registeredPartyDetailLinesFor(ctx.identity)].join(", ");
  const c = ctx.client;
  const theirs = [
    themLegal(ctx),
    clean(c?.companyNumber) ? `a company registered under number ${clean(c?.companyNumber)}` : `a company registered under number ${ph("company number")}`,
    `whose registered office is at ${clientAddressLines(c).join(", ")}`,
  ].join(", ");
  return [
    `This agreement is made on ${fmtDate(ctx.date)} between:`,
    "",
    `(a) ${ours} (**${supplierRole.replace(/^the /, "")}**); and`,
    `(b) ${theirs} (**${clientRole.replace(/^the /, "")}**).`,
    "",
  ].join("\n");
}

export interface SignatureBlock {
  party: string;
  details?: string[];
}

/**
 * Signature blocks side by side, two to a row, each with lines to sign, print a name, a title and
 * a date. A borderless table, so it sits on the page like a paper signature page.
 */
export function signatureTable(blocks: SignatureBlock[]): string {
  const rule = "______________________________";
  const one = (b: SignatureBlock) =>
    cell([
      `**${b.party}**`,
      ...(b.details ?? []).filter(Boolean),
      "",
      `Signature  ${rule}`,
      "",
      `Name  ${rule}`,
      "",
      `Title  ${rule}`,
      "",
      `Date  ${rule}`,
    ]);
  const rows: string[] = [];
  for (let i = 0; i < blocks.length; i += 2) {
    rows.push(`| ${one(blocks[i])} | ${blocks[i + 1] ? one(blocks[i + 1]) : ""} |`);
  }
  return rows.join("\n");
}

/** The standard pair: signed for the supplier and for the client. */
export function signTwo(ctx: SuiteContext): string {
  return signatureTable([
    { party: `For and on behalf of ${ctx.identity.legal.legalName || us(ctx)}` },
    { party: `For and on behalf of ${themLegal(ctx)}` },
  ]);
}

/** The bank-details panel on an invoice. Always placeholders: Foundry stores no bank details. */
export function bankDetails(ctx: SuiteContext): string {
  const b = ctx.billing;
  const or = (v: string | undefined, label: string) => (v ? v : ph(label));
  const uk = `Bank ${or(b?.bankName, "Bank name")}  ·  Account ${or(b?.accountNumber, "Account number")}  ·  Sort code ${or(b?.sortCode, "Sort code")}`;
  // With details saved, show only what was given: an IBAN-only business has no sort code to ask for.
  const hasUk = Boolean(b?.sortCode && b?.accountNumber);
  const intl = b?.iban
    ? `IBAN ${b.iban}${b.bic ? `  ·  BIC ${b.bic}` : ""}`
    : hasUk
      ? ""
      : `IBAN ${ph("IBAN, for payments from outside the UK")}`;
  const lines = [hasUk || !b?.iban ? uk : "", intl]
    .filter(Boolean)
    .join("  ·  ");
  return [
    `> **How to pay**`,
    `> By bank transfer to **${b?.accountName || ctx.identity.legal.legalName || us(ctx)}**, quoting **${ctx.documentNumber}** as the reference.`,
    `> ${lines}`,
    "",
  ].join("\n");
}
