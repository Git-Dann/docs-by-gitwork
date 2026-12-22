"use client";

/**
 * Platform → Payments (/app/platform/payments, CLAUDE.md §421): every invoice, payment, refund and
 * billing change across Foundry, the headline figures, and Foundry's coupons. Platform admins only.
 *
 * Reads the ledger copy the webhook and the sync keep (src/server/billing/ledger.ts), so the page
 * works before Stripe is connected: the figures that don't need Stripe (MRR from plan prices,
 * trials, overdue) are real, and the tables say Stripe isn't connected yet.
 *
 * A row opens that business's billing in a popup, kept in the URL as ?business=<id>.
 */

import { useEffect, useState } from "react";
import { Modal } from "@/components/ui/modal";
import { Pager } from "@/components/ui/pager";
import { Segmented } from "@/components/ui/segmented";
import { DatePicker } from "@/components/ui/date-picker";
import { cn, formatRelative } from "@/lib/format";
import {
  INVOICE_STATUSES,
  PAYMENT_STATUSES,
  describeCoupon,
  formatByCurrency,
  parseMajor,
} from "@/lib/payments-rules";
import type { LedgerFilters, LedgerTab, PaymentsOverview } from "@/lib/payments-types";
import {
  ledgerQueryString,
  useArchiveCoupon,
  useCoupons,
  useCreateCoupon,
  useLedger,
  usePaymentsOverview,
  useSyncAll,
} from "@/hooks/use-payments";
import { BusinessBillingTab } from "@/components/platform/payments/business-billing-tab";
import { LicencesPanel } from "@/components/platform/payments/licences-panel";
import {
  ConfirmAction,
  FIELD_LABEL,
  Money,
  Pill,
  StatusPill,
  StripeNotConnected,
  formatDay,
  newRequestId,
  statusLabel,
} from "@/components/platform/payments/shared";

type Tab = LedgerTab | "coupons" | "licences";

const TABS: { value: Tab; label: string }[] = [
  { value: "invoices", label: "Invoices" },
  { value: "payments", label: "Payments" },
  { value: "refunds", label: "Refunds" },
  { value: "coupons", label: "Coupons" },
  { value: "licences", label: "Licences" },
  { value: "events", label: "Events" },
];

function Tile({ label, value, note, tone }: { label: string; value: React.ReactNode; note?: string; tone?: "danger" }) {
  return (
    <div className="widget-card">
      <div className="widget-body-compact space-y-1">
        <p className="widget-data-label">{label}</p>
        <p className={cn("widget-stat-sm truncate", tone === "danger" && "text-[var(--danger-500)]")} title={typeof value === "string" ? value : undefined}>
          {value}
        </p>
        {note ? <p className="text-[12px] leading-snug text-[var(--text-3)]">{note}</p> : null}
      </div>
    </div>
  );
}

function Tiles({ o }: { o: PaymentsOverview }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Tile label="MRR" value={formatByCurrency(o.mrr)} note={o.unpricedActive ? `${o.unpricedActive} active on a plan with no price set` : "Active businesses × plan price"} />
      <Tile label="ARR" value={formatByCurrency(o.arr)} note="MRR × 12" />
      <Tile label="Paying businesses" value={String(o.payingBusinesses)} />
      <Tile label="Trials ending in 7 days" value={String(o.trialsEndingIn7Days)} />
      <Tile label="Payment overdue" value={String(o.pastDue)} tone={o.pastDue ? "danger" : undefined} />
      <Tile label="Failed payments, 30 days" value={String(o.failedPayments30d.count)} note={o.failedPayments30d.count ? formatByCurrency(o.failedPayments30d.amount) : undefined} tone={o.failedPayments30d.count ? "danger" : undefined} />
      <Tile label="Refunds, 30 days" value={formatByCurrency(o.refunds30d.amount)} note={`${o.refunds30d.count} refund${o.refunds30d.count === 1 ? "" : "s"}`} />
      <Tile label="Revenue, 30 days" value={formatByCurrency(o.revenue30d)} note="Paid invoices" />
    </div>
  );
}

/** Waits until typing stops before searching. */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function LedgerTable({ tab, onOpen }: { tab: LedgerTab; onOpen: (workspaceId: string) => void }) {
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const q = useDebounced(search.trim(), 300);
  const filters: LedgerFilters = { status: status || undefined, from: from || undefined, to: to || undefined, q: q || undefined };
  const list = useLedger(tab, filters, page);
  const statuses: readonly string[] = tab === "invoices" ? INVOICE_STATUSES : tab === "payments" ? PAYMENT_STATUSES : [];
  const filtered = Boolean(status || from || to || q);
  const reset = () => {
    setStatus("");
    setFrom("");
    setTo("");
    setSearch("");
    setPage(0);
  };
  const data = list.data;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <input
          type="search"
          className="app-input min-w-[180px] flex-1 sm:max-w-xs"
          placeholder={tab === "events" ? "Search business or words…" : "Search business, number or id…"}
          aria-label="Search"
          maxLength={100}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(0);
          }}
        />
        {statuses.length ? (
          <select
            className="app-select w-full sm:w-auto"
            aria-label="Status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(0);
            }}
          >
            <option value="">Any status</option>
            {statuses.map((s) => (
              <option key={s} value={s}>
                {statusLabel(s)}
              </option>
            ))}
          </select>
        ) : null}
        <div className="w-full sm:w-40">
          <DatePicker aria-label="From" placeholder="From" value={from} onChange={(v: string) => { setFrom(v); setPage(0); }} />
        </div>
        <div className="w-full sm:w-40">
          <DatePicker aria-label="To" placeholder="To" value={to} onChange={(v: string) => { setTo(v); setPage(0); }} />
        </div>
        {filtered ? (
          <button type="button" className="app-button app-button-tertiary app-button-sm" onClick={reset}>
            Clear filters
          </button>
        ) : null}
        <a className="app-button app-button-secondary app-button-sm sm:ml-auto" href={`/api/platform/billing/export?${ledgerQueryString(tab, filters)}`} download>
          Export CSV
        </a>
      </div>

      {list.isPending ? (
        <p className="text-sm text-[var(--text-3)]">Loading…</p>
      ) : list.isError ? (
        <p role="alert" className="text-sm text-[var(--danger-500)]">
          Could not load: {list.error instanceof Error ? list.error.message : "unknown error"}
        </p>
      ) : !data || data.total === 0 ? (
        <p className="text-sm text-[var(--text-3)]">{filtered ? "Nothing matches these filters." : `No ${tab} yet.`}</p>
      ) : (
        <div className={cn("space-y-3", list.isPlaceholderData && "opacity-60")} aria-busy={list.isFetching}>
          {/* Phones: one card per row. */}
          <ul className="divide-y divide-[var(--border-3)] md:hidden" aria-label={tab}>
            {data.rows.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => onOpen(r.workspaceId)} className="flex w-full flex-col gap-1 py-3 text-left">
                  <span className="flex min-w-0 items-center justify-between gap-2">
                    <span className="truncate font-medium text-[var(--text-1)]" title={r.business}>{r.business}</span>
                    {r.amount !== null ? <Money amount={r.amount} currency={r.currency} className="shrink-0 text-sm text-[var(--text-1)]" /> : null}
                  </span>
                  <span className="truncate text-[13px] text-[var(--text-2)]" title={r.label}>{r.label}</span>
                  <span className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-[var(--text-4)]">
                    {tab !== "events" && tab !== "refunds" ? <StatusPill status={r.status} /> : <span>{statusLabel(r.status)}</span>}
                    {formatDay(r.at)}
                  </span>
                </button>
              </li>
            ))}
          </ul>

          <div className="-mx-4 hidden overflow-x-auto md:block">
            <table className="app-table app-table--dense w-full min-w-[760px] table-fixed [&_td:first-child]:pl-4 [&_td:last-child]:pr-4 [&_th:first-child]:pl-4 [&_th:last-child]:pr-4">
              <thead>
                <tr>
                  <th className="w-[110px] text-left">Date</th>
                  <th className="w-[22%] text-left">Business</th>
                  <th className="text-left">{tab === "events" ? "What happened" : "Reference"}</th>
                  <th className="w-[140px] text-left">{tab === "events" ? "Kind" : tab === "refunds" ? "Reason" : "Status"}</th>
                  <th className="w-[120px] text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.id} className="cursor-pointer" onClick={() => onOpen(r.workspaceId)}>
                    <td className="whitespace-nowrap font-mono text-[12px] text-[var(--text-3)]">{formatDay(r.at)}</td>
                    <td>
                      <button
                        type="button"
                        className="block w-full truncate text-left font-medium text-[var(--text-1)] hover:text-[var(--brand-600)]"
                        title={r.business}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpen(r.workspaceId);
                        }}
                      >
                        {r.business}
                      </button>
                    </td>
                    <td>
                      <span className="block truncate text-[var(--text-2)]" title={r.label}>{r.label}</span>
                      {r.detail ? <span className="block truncate text-[11px] text-[var(--text-4)]" title={r.detail}>{r.detail}</span> : null}
                    </td>
                    <td>{tab === "events" || tab === "refunds" ? <span className="text-[13px] text-[var(--text-3)]">{statusLabel(r.status)}</span> : <StatusPill status={r.status} />}</td>
                    <td className="text-right">
                      <Money amount={r.amount} currency={r.currency} className="text-[var(--text-1)]" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} label={`${tab} pages`} />
        </div>
      )}
    </div>
  );
}

function NewCouponDialog({ onClose }: { onClose: () => void }) {
  const create = useCreateCoupon();
  const [requestId] = useState(newRequestId);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [kind, setKind] = useState<"percent" | "amount">("percent");
  const [value, setValue] = useState("");
  const [duration, setDuration] = useState<"once" | "repeating" | "forever">("once");
  const [months, setMonths] = useState("3");
  const [max, setMax] = useState("");
  const [expires, setExpires] = useState("");
  const amountOff = kind === "amount" ? parseMajor(value, "gbp") : null;
  const percentOff = kind === "percent" ? Number(value) : null;
  const valueOk = kind === "percent" ? percentOff! > 0 && percentOff! <= 100 : amountOff !== null;
  const summary = valueOk
    ? describeCoupon({ percentOff, amountOff, currency: "gbp", duration, durationInMonths: duration === "repeating" ? Number(months) : null })
    : null;
  const field = "app-input w-full text-base sm:text-sm";

  return (
    <ConfirmAction
      title="New coupon"
      confirmLabel="Create coupon"
      disabled={!valueOk || !name.trim() || !code.trim()}
      pending={create.isPending}
      error={create.error instanceof Error ? create.error.message : null}
      onClose={onClose}
      onConfirm={() =>
        create.mutate(
          {
            name,
            code,
            kind,
            percentOff: kind === "percent" ? percentOff : null,
            amountOff: kind === "amount" ? amountOff : null,
            currency: "gbp",
            duration,
            durationInMonths: duration === "repeating" ? Number(months) : null,
            maxRedemptions: max.trim() ? Number(max) : null,
            expiresAt: expires || null,
            requestId,
          },
          { onSuccess: onClose },
        )
      }
      effect={
        summary ? (
          <>
            Creates <strong>{code.trim().toUpperCase() || "the code"}</strong> in Stripe: {summary}
            {max.trim() ? `, up to ${max} uses` : ""}
            {expires ? `, until ${formatDay(`${expires}T12:00:00Z`)}` : ""}. Customers can type it at checkout, and you can apply it to a business here.
          </>
        ) : (
          "Give a percentage (1 to 100) or an amount."
        )
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1.5">
          <span className={FIELD_LABEL}>Name</span>
          <input className={field} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Launch offer" />
        </label>
        <label className="block space-y-1.5">
          <span className={FIELD_LABEL}>Code</span>
          <input className={cn(field, "font-mono uppercase")} value={code} maxLength={30} onChange={(e) => setCode(e.target.value)} placeholder="LAUNCH20" autoComplete="off" />
        </label>
        <label className="block space-y-1.5">
          <span className={FIELD_LABEL}>Type</span>
          <select className="app-select w-full" value={kind} onChange={(e) => setKind(e.target.value as "percent" | "amount")}>
            <option value="percent">Percent off</option>
            <option value="amount">Amount off (£)</option>
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className={FIELD_LABEL}>{kind === "percent" ? "Percent" : "Amount"}</span>
          <input className={field} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder={kind === "percent" ? "20" : "10.00"} />
        </label>
        <label className="block space-y-1.5">
          <span className={FIELD_LABEL}>Lasts</span>
          <select className="app-select w-full" value={duration} onChange={(e) => setDuration(e.target.value as typeof duration)}>
            <option value="once">One invoice</option>
            <option value="repeating">A number of months</option>
            <option value="forever">Forever</option>
          </select>
        </label>
        {duration === "repeating" ? (
          <label className="block space-y-1.5">
            <span className={FIELD_LABEL}>Months</span>
            <input className={field} type="number" min={1} max={36} inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} />
          </label>
        ) : null}
        <label className="block space-y-1.5">
          <span className={FIELD_LABEL}>Most uses</span>
          <input className={field} type="number" min={1} inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value)} placeholder="No limit" />
        </label>
        <div className="space-y-1.5">
          <span className={FIELD_LABEL}>Expires</span>
          <DatePicker aria-label="Expires" placeholder="Never" value={expires} onChange={(v: string) => setExpires(v)} />
        </div>
      </div>
    </ConfirmAction>
  );
}

function CouponsPanel() {
  const coupons = useCoupons();
  const archive = useArchiveCoupon();
  const [creating, setCreating] = useState(false);
  const [archiving, setArchiving] = useState<{ id: string; code: string } | null>(null);
  const configured = coupons.data?.configured ?? false;

  return (
    <div className="space-y-3">
      {creating ? <NewCouponDialog onClose={() => setCreating(false)} /> : null}
      {archiving ? (
        <ConfirmAction
          danger
          title="Archive coupon"
          confirmLabel="Archive"
          pending={archive.isPending}
          error={archive.error instanceof Error ? archive.error.message : null}
          onClose={() => setArchiving(null)}
          onConfirm={() => archive.mutate(archiving.id, { onSuccess: () => setArchiving(null) })}
          effect={<>Nobody can use <strong>{archiving.code}</strong> from now on. Businesses already on it keep their discount.</>}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {!configured ? <p className="text-[13px] text-[var(--text-3)]">Coupons are made in Stripe, so this needs Stripe to be connected.</p> : null}
        <button type="button" className="app-button app-button-primary app-button-sm sm:ml-auto" disabled={!configured} onClick={() => setCreating(true)}>
          New coupon
        </button>
      </div>
      {coupons.isPending ? (
        <p className="text-sm text-[var(--text-3)]">Loading…</p>
      ) : coupons.isError ? (
        <p role="alert" className="text-sm text-[var(--danger-500)]">Could not load coupons.</p>
      ) : !coupons.data?.coupons.length ? (
        <p className="text-sm text-[var(--text-3)]">No coupons yet.</p>
      ) : (
        <ul className="divide-y divide-[var(--border-3)]" aria-label="Coupons">
          {coupons.data.coupons.map((c) => (
            <li key={c.id} className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3", c.archivedAt && "opacity-60")}>
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-[var(--text-1)]">{c.code}</span>
                  <span className="text-sm text-[var(--text-2)]">{c.name}</span>
                  {c.archivedAt ? <Pill tone="neutral">Archived</Pill> : null}
                </span>
                <span className="block font-mono text-[11px] text-[var(--text-4)]">
                  {describeCoupon(c)} · used {c.timesRedeemed}
                  {c.maxRedemptions ? ` of ${c.maxRedemptions}` : ""}
                  {c.expiresAt ? ` · expires ${formatDay(c.expiresAt)}` : ""} · made {formatRelative(c.createdAt)}
                </span>
              </span>
              {!c.archivedAt ? (
                <button type="button" className="app-button app-button-secondary app-button-sm" disabled={!configured} onClick={() => setArchiving({ id: c.id, code: c.code })}>
                  Archive
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The open business lives in ?business=<id>, so a link opens it and Back closes it. */
function useOpenBusiness(): [string | null, (id: string | null) => void] {
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setId(new URLSearchParams(window.location.search).get("business"));
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  const open = (next: string | null) => {
    const url = new URL(window.location.href);
    if (next) url.searchParams.set("business", next);
    else url.searchParams.delete("business");
    window.history[next ? "pushState" : "replaceState"](null, "", url);
    setId(next);
  };
  return [id, open];
}

export function PaymentsConsole() {
  const overview = usePaymentsOverview();
  const sync = useSyncAll();
  const [tab, setTab] = useState<Tab>("invoices");
  const [openId, setOpenId] = useOpenBusiness();
  const configured = overview.data?.configured ?? false;

  return (
    <div className="space-y-5">
      {overview.isPending ? (
        <p className="text-sm text-[var(--text-3)]">Loading…</p>
      ) : overview.isError ? (
        <p role="alert" className="text-sm text-[var(--danger-500)]">
          Could not load payments: {overview.error instanceof Error ? overview.error.message : "unknown error"}
        </p>
      ) : overview.data ? (
        <>
          {!configured ? <StripeNotConnected /> : null}
          <Tiles o={overview.data} />
        </>
      ) : null}

      <section className="widget-card">
        <div className="widget-header">
          <span className="widget-header__label min-w-0 truncate">
            <span className="widget-header__label--number">01</span>
            <span className="mx-1.5 text-[var(--text-4)]">{"//"}</span>
            Ledger
          </span>
          {sync.data ? (
            <span className="widget-header__status">
              Synced {sync.data.businesses} business{sync.data.businesses === 1 ? "" : "es"}
              {sync.data.failed.length ? `, ${sync.data.failed.length} failed` : ""}
            </span>
          ) : null}
        </div>
        <div className="widget-body space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="max-w-full overflow-x-auto">
              <Segmented label="Show" options={TABS} value={tab} onChange={setTab} />
            </div>
            <button
              type="button"
              className="app-button app-button-secondary app-button-sm sm:ml-auto"
              disabled={!configured || sync.isPending}
              title={configured ? "Copy every billed business's invoices, payments and refunds from Stripe" : "Needs Stripe to be connected."}
              onClick={() => sync.mutate()}
            >
              {sync.isPending ? "Syncing…" : "Sync all from Stripe"}
            </button>
          </div>
          {sync.error ? (
            <p role="alert" className="text-[13px] text-[var(--danger-500)]">{sync.error instanceof Error ? sync.error.message : "Sync failed."}</p>
          ) : null}
          {tab === "coupons" ? <CouponsPanel /> : tab === "licences" ? <LicencesPanel /> : <LedgerTable key={tab} tab={tab} onOpen={setOpenId} />}
        </div>
      </section>

      {openId ? (
        <Modal open onClose={() => setOpenId(null)} title="BUSINESS BILLING" panelClassName="app-dialog-fixed w-full max-w-3xl">
          <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
            <BusinessBillingTab workspaceId={openId} />
            <p className="mt-6 text-[12px] text-[var(--text-4)]">
              <a className="underline" href={`/app/platform?business=${encodeURIComponent(openId)}`}>
                Open the business in Platform
              </a>
            </p>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
