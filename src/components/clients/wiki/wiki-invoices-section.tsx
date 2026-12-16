"use client";

/**
 * Invoices (§390): the client's invoices, from a Drive folder, on their wiki.
 *
 * One component for both views. The team (Admins and above, and `clients.viewFinancials` for HR) gets
 * Settings in the page header; the client (a signed-in wiki user ticked "Sees invoices") gets
 * the same page without it. Nothing here decides who may look: the routes do, and a viewer who
 * may not see invoices never has this page in their nav (src/server/wiki-invoices.ts).
 *
 * Two widgets, the wiki's own grammar: `01 // INVOICES` (how many, the latest, billed this year)
 * and `02 // ALL INVOICES` (the list). An invoice opens in the two-column dialog the wiki uses for
 * pick-one-and-inspect: the invoices on the left, the one picked on the right with its PDF.
 */

import { useMemo, useState } from "react";
import {
  ArrowDownTrayIcon,
  ChevronRightIcon,
  Cog6ToothIcon,
  DocumentTextIcon,
} from "@heroicons/react/24/outline";
import { Modal } from "@/components/ui/modal";
import { SkeletonWidget } from "@/components/ui/motion/skeleton";
import { MONO, StatTile } from "@/components/analytics/analytics-widgets";
import { useWikiInvoices } from "@/hooks/use-wiki";
import { invoiceFileUrl, type InvoicesTarget } from "@/lib/api";
import {
  formatInvoiceAmount,
  formatInvoiceDate,
  invoiceYears,
  summariseInvoices,
  type InvoiceAmount,
  type WikiInvoice,
} from "@/lib/wiki-invoices";
import { WikiPageActions } from "./wiki-page-header";
import { WikiInvoicesSettingsDialog } from "./wiki-invoices-settings";

const ROW_GRID = "grid grid-cols-[minmax(0,1fr)_112px_128px_20px] items-center gap-3";

/** A total for a figure tile: whole pounds read faster, and the list has the pence. */
function wholeAmount(amount: InvoiceAmount): string {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: amount.currency,
    maximumFractionDigits: 0,
  }).format(Math.round(amount.minor / 100));
}

/** What a row is called: its number when the file name has one, else the file name. */
function invoiceTitle(invoice: WikiInvoice): string {
  return invoice.number ? `Invoice ${invoice.number}` : invoice.name.replace(/\.[A-Za-z0-9]{1,5}$/, "");
}

export function WikiInvoicesSection({ target }: { target: InvoicesTarget }) {
  const isTeam = target.mode === "internal";
  const query = useWikiInvoices(target);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [year, setYear] = useState<number | "all">("all");
  const [openId, setOpenId] = useState<string | null>(null);

  const data = query.data;
  const invoices = useMemo(() => data?.invoices ?? [], [data]);
  const years = useMemo(() => invoiceYears(invoices), [invoices]);
  const shown = useMemo(
    () => (year === "all" ? invoices : invoices.filter((i) => i.date?.startsWith(`${year}-`))),
    [invoices, year],
  );
  const thisYear = new Date().getFullYear();
  const summary = useMemo(() => summariseInvoices(invoices, thisYear), [invoices, thisYear]);

  const settingsButton = isTeam ? (
    <WikiPageActions>
      <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => setSettingsOpen(true)}>
        <Cog6ToothIcon className="h-4 w-4" />
        Settings
      </button>
    </WikiPageActions>
  ) : null;
  const settingsDialog =
    isTeam && settingsOpen ? <WikiInvoicesSettingsDialog slug={target.slug} onClose={() => setSettingsOpen(false)} /> : null;

  if (query.isPending) {
    return (
      <div className="space-y-4" data-wiki-invoices="loading">
        {settingsButton}
        <SkeletonWidget className="h-[180px]" />
        <SkeletonWidget className="h-[260px]" />
        {settingsDialog}
      </div>
    );
  }

  // The list couldn't be fetched at all (a refused or failed request), or Drive couldn't be
  // read. Either way a sentence, never an empty list that reads as "no invoices".
  const failure = query.isError
    ? "Your invoices couldn't be loaded. Try again in a moment."
    : data && data.state !== "ok"
      ? data.message
      : null;

  if (failure) {
    return (
      <div className="space-y-4" data-wiki-invoices="unavailable">
        {settingsButton}
        <section className="widget-card">
          <div className="widget-header">
            <span className="widget-header__label" style={{ fontFamily: MONO }}>
              <span className="widget-header__label--number">01</span>
              {" // INVOICES"}
            </span>
            <span className="widget-header__status" style={{ fontFamily: MONO }}>
              NOT AVAILABLE
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 p-5">
            <p className="min-w-[min(100%,240px)] flex-1 text-[14px] leading-6 text-[var(--text-2)]">{failure}</p>
            {isTeam ? (
              <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => setSettingsOpen(true)}>
                Open settings
              </button>
            ) : null}
          </div>
        </section>
        {settingsDialog}
      </div>
    );
  }

  const latest = summary.latest;
  const totals = summary.yearTotals;

  return (
    <div className="space-y-4" data-wiki-invoices="ok">
      {settingsButton}

      {/* ── 01 the figures ─────────────────────────────────────────────────── */}
      <section className="widget-card">
        <div className="widget-header">
          <span className="widget-header__label" style={{ fontFamily: MONO }}>
            <span className="widget-header__label--number">01</span>
            {" // INVOICES"}
          </span>
          <span className="widget-header__status" style={{ fontFamily: MONO }}>
            {summary.count} {summary.count === 1 ? "INVOICE" : "INVOICES"}
          </span>
        </div>
        {/* ⚠️ Two columns until `xl`: the wiki's content column is ~645px at a 1024 laptop, and
            three serif figures of a currency total don't fit a third of that (§45.2). */}
        <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 xl:grid-cols-3">
          <StatTile
            figure={summary.count}
            label={summary.count === 1 ? "Invoice" : "Invoices"}
            sub={
              years.length > 0 ? (
                <span className="text-[12px] text-[var(--text-4)]">
                  {years.length === 1 ? `In ${years[0]}` : `${years[years.length - 1]} to ${years[0]}`}
                </span>
              ) : undefined
            }
          />
          <StatTile
            figure={latest?.date ? formatInvoiceDate(latest.date).replace(/ \d{4}$/, "") : "—"}
            label="Latest"
            sub={
              latest ? (
                <span className="block truncate text-[12px] text-[var(--text-4)]" title={latest.name}>
                  {[latest.number ? latest.number : null, latest.amount ? formatInvoiceAmount(latest.amount) : null, latest.date?.slice(0, 4)]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              ) : undefined
            }
          />
          <StatTile
            figure={totals.length === 0 ? "—" : totals.map(wholeAmount).join(" + ")}
            label={`Billed in ${summary.year}`}
            sub={
              <span className="text-[12px] text-[var(--text-4)]">
                {summary.yearCount === 0
                  ? `No invoices dated ${summary.year}`
                  : summary.yearWithoutAmount === 0
                    ? `From ${summary.yearCount} ${summary.yearCount === 1 ? "invoice" : "invoices"}`
                    : `${summary.yearWithoutAmount} of ${summary.yearCount} have no amount in their name`}
              </span>
            }
          />
        </div>
      </section>

      {/* ── 02 the list ────────────────────────────────────────────────────── */}
      <section className="widget-card">
        <div className="widget-header">
          <span className="widget-header__label" style={{ fontFamily: MONO }}>
            <span className="widget-header__label--number">02</span>
            {" // ALL INVOICES"}
          </span>
          <span className="widget-header__status" style={{ fontFamily: MONO }}>
            {years.length > 1 ? (
              <select
                aria-label="Show invoices from"
                className="app-select-compact"
                value={String(year)}
                onChange={(e) => setYear(e.target.value === "all" ? "all" : Number(e.target.value))}
              >
                <option value="all">All years</option>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            ) : (
              `${shown.length} SHOWN`
            )}
          </span>
        </div>
        {shown.length === 0 ? (
          <p className="p-5 text-[14px] text-[var(--text-3)]">
            {invoices.length === 0
              ? "There are no invoices in the folder yet."
              : `No invoices dated ${year}.`}
          </p>
        ) : (
          // §45.2: .widget-card is overflow:hidden, so a wide child is unreachable, not
          // off-screen. Header and rows share ONE scroller so they can't desync.
          <div className="overflow-x-auto">
            <div className="min-w-[520px]">
              <div
                className={`${ROW_GRID} border-b border-[var(--border-1)] px-4 py-2 text-[10px] tracking-[0.12em] text-[var(--text-4)] uppercase`}
                style={{ fontFamily: MONO }}
              >
                <span>Invoice</span>
                <span>Date</span>
                <span className="text-right">Amount</span>
                <span aria-hidden />
              </div>
              {shown.map((invoice) => (
                <button
                  key={invoice.id}
                  type="button"
                  onClick={() => setOpenId(invoice.id)}
                  className={`${ROW_GRID} w-full border-b border-[var(--border-1)] px-4 py-3 text-left transition last:border-b-0 hover:bg-[var(--surface-1)]`}
                  data-invoice-row
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <DocumentTextIcon className="h-4 w-4 shrink-0 text-[var(--text-3)]" />
                    <span className="min-w-0">
                      <span className="block truncate text-[14px] text-[var(--text-1)]" title={invoice.name}>
                        {invoiceTitle(invoice)}
                      </span>
                      {invoice.path ? (
                        <span className="block truncate text-[12px] text-[var(--text-4)]" title={invoice.path}>
                          {invoice.path}
                        </span>
                      ) : null}
                    </span>
                  </span>
                  <span className="text-[13px] whitespace-nowrap text-[var(--text-2)] tabular-nums" style={{ fontFamily: MONO }}>
                    {formatInvoiceDate(invoice.date)}
                  </span>
                  <span
                    className="text-right text-[14px] whitespace-nowrap text-[var(--text-1)] tabular-nums"
                    style={{ fontFamily: MONO }}
                  >
                    {invoice.amount ? formatInvoiceAmount(invoice.amount) : "—"}
                  </span>
                  <ChevronRightIcon className="h-4 w-4 text-[var(--text-4)]" aria-hidden />
                </button>
              ))}
            </div>
          </div>
        )}
        {data?.partial ? (
          <p className="border-t border-[var(--border-1)] px-4 py-2.5 text-[12px] text-[var(--text-4)]">
            The folder holds more than this page reads at once. The newest are shown.
          </p>
        ) : null}
      </section>

      {openId ? (
        <InvoiceDialog
          target={target}
          invoices={shown}
          openId={openId}
          onOpen={setOpenId}
          onClose={() => setOpenId(null)}
        />
      ) : null}
      {settingsDialog}
    </div>
  );
}

/**
 * One invoice, in the wiki's two-column dialog: every invoice on the left to move between, the
 * one picked on the right with its details and the PDF itself. The PDF comes through Foundry
 * (`invoiceFileUrl`), so neither audience needs a Google account to read it.
 *
 * ⚠️ Fixed height (`app-dialog-fixed`): a dialog that sized itself to a PDF would jump on every
 * pick. The rail and the preview are the only scrollers; header and footer stay put (§46).
 */
function InvoiceDialog({
  target,
  invoices,
  openId,
  onOpen,
  onClose,
}: {
  target: InvoicesTarget;
  invoices: WikiInvoice[];
  openId: string;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const invoice = invoices.find((i) => i.id === openId) ?? invoices[0];
  if (!invoice) return null;
  const details: { label: string; value: string; note?: string }[] = [
    { label: "Invoice number", value: invoice.number ?? "—" },
    {
      label: "Date",
      value: formatInvoiceDate(invoice.date),
      note:
        invoice.dateFrom === "drive"
          ? "When it was added to the folder: the file name has no date."
          : undefined,
    },
    {
      label: "Amount",
      value: invoice.amount ? formatInvoiceAmount(invoice.amount) : "—",
      note: invoice.amount ? undefined : "Not in the file name. It's on the invoice itself.",
    },
  ];

  return (
    <Modal open onClose={onClose} title="INVOICE" panelClassName="app-dialog-fixed w-full max-w-5xl">
      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,148px)_minmax(0,1fr)] md:grid-cols-[minmax(0,280px)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)]">
        {/* ── pick ──────────────────────────────────────────────────────────── */}
        <div className="min-h-0 space-y-1 overflow-y-auto border-b border-[var(--border-1)] p-3 md:border-r md:border-b-0">
          {invoices.map((item) => {
            const active = item.id === invoice.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpen(item.id)}
                aria-current={active ? "true" : undefined}
                className={`block w-full rounded-[6px] px-3 py-2 text-left transition ${
                  active ? "bg-[var(--brand-50)] text-[var(--text-1)]" : "text-[var(--text-2)] hover:bg-[var(--surface-1)]"
                }`}
              >
                <span className="block truncate text-[14px]" title={item.name}>
                  {invoiceTitle(item)}
                </span>
                <span className="widget-data-label mt-0.5 flex items-baseline gap-1.5 text-[10px] text-[var(--text-4)]">
                  <span className="shrink-0 text-[var(--text-3)]">{formatInvoiceDate(item.date).toUpperCase()}</span>
                  {item.amount ? (
                    <>
                      <span aria-hidden>·</span>
                      <span className="truncate">{formatInvoiceAmount(item.amount)}</span>
                    </>
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>

        {/* ── inspect ───────────────────────────────────────────────────────── */}
        <div className="flex min-h-0 flex-col">
          <dl className="grid shrink-0 gap-x-6 gap-y-3 border-b border-[var(--border-1)] px-5 py-4 sm:grid-cols-3">
            {details.map((d) => (
              <div key={d.label} className="min-w-0">
                <dt className="app-field-label">{d.label}</dt>
                <dd className="truncate text-[14px] text-[var(--text-1)] tabular-nums" style={{ fontFamily: MONO }} title={d.value}>
                  {d.value}
                </dd>
                {d.note ? <dd className="mt-0.5 text-[12px] leading-5 text-[var(--text-4)]">{d.note}</dd> : null}
              </div>
            ))}
          </dl>
          <div className="flex min-h-0 flex-1 bg-[var(--surface-1)] p-3 sm:p-4">
            <iframe
              key={invoice.id}
              src={invoiceFileUrl(target, invoice.id, true)}
              title={invoice.name}
              className="h-full w-full rounded-[6px] border-0 bg-[var(--surface-0)]"
              data-invoice-preview
            />
          </div>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[var(--border-1)] px-5 py-3">
        <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--text-4)]" title={invoice.name}>
          {invoice.name}
        </span>
        <div className="flex gap-2">
          <button type="button" className="app-button app-button-secondary app-button-xs" onClick={onClose}>
            Close
          </button>
          <a href={invoiceFileUrl(target, invoice.id)} className="app-button app-button-primary app-button-xs">
            <ArrowDownTrayIcon className="h-3.5 w-3.5" />
            Download
          </a>
        </div>
      </div>
    </Modal>
  );
}
