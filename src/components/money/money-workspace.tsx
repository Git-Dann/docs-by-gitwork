"use client";

/**
 * Money (/app/money): revenue under contract, what's still to bill, what's been won and what's
 * in the pipeline. Super Admins and people granted `clients.viewFinancials` only: the page and
 * the API both check. Every figure is worked out from accepted documents and won Press quotes
 * (src/lib/money.ts, src/lib/money-press.ts) and the page says how. Press invoices have their own
 * card, Billing, and never add to revenue (§363).
 */

import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowTrendingDownIcon, ArrowTrendingUpIcon, ClipboardDocumentIcon, CheckIcon, PlusIcon } from "@heroicons/react/24/outline";
import { cn } from "@/lib/format";
import { getMoney } from "@/lib/api";
import { useCountUp } from "@/components/ui/motion/use-count-up";
import { Skeleton } from "@/components/ui/motion/skeleton";
import { Segmented } from "@/components/ui/segmented";
import { TileHeader } from "@/components/dashboard/tile-header";
import { formatMoney, monthLabel, type MoneySummary } from "@/lib/money";
import type { BillingSummary } from "@/lib/money-press";
import { RecordDealDialog } from "@/components/money/record-deal-dialog";
import { ProjectsBudgetTable } from "@/components/money/projects-budget-table";

const MONO = { fontFamily: "var(--font-mono)" } as const;
const SERIF = { fontFamily: "var(--font-display)" } as const;

export function MoneyWorkspace() {
  const q = useQuery({ queryKey: ["money"], queryFn: getMoney, staleTime: 5 * 60_000 });

  if (q.isPending) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28 rounded-[10px]" />
          ))}
        </div>
        <Skeleton className="h-72 rounded-[10px]" />
        <Skeleton className="h-64 rounded-[10px]" />
      </div>
    );
  }
  if (q.isError || !q.data) {
    return (
      <section className="widget-card p-6 text-sm text-[var(--text-2)]">
        Money couldn&apos;t be loaded just now.{" "}
        <button type="button" className="app-button app-button-hyperlink" onClick={() => void q.refetch()}>
          Try again
        </button>
      </section>
    );
  }
  return <MoneyView m={q.data} />;
}

export function MoneyView({ m }: { m: MoneySummary }) {
  return (
    <div className="space-y-4">
      <Headline m={m} index={1} />
      <RevenueChart m={m} index={2} />
      <ClientsTable m={m} index={3} />
      <ProjectsBudgetTable index={4} />
      <Deals m={m} index={5} />
      {m.billing ? <Billing b={m.billing} index={6} /> : null}
      <HowWorkedOut m={m} />
    </div>
  );
}

// ── Headline figures ───────────────────────────────────────────────────────────

function Money({ value, base, compact = true }: { value: number; base: string; compact?: boolean }) {
  const shown = useCountUp(value);
  return <>{formatMoney(shown, base, { compact })}</>;
}

function Headline({ m, index }: { m: MoneySummary; index: number }) {
  const change = m.monthChange;
  return (
    <section className="widget-card" aria-label="At a glance" data-money-headline>
      <TileHeader index={index} label="At a glance" />
      <div className="grid grid-cols-2 xl:grid-cols-4">
        <Figure
          label="This month"
          value={<Money value={m.thisMonth} base={m.base} />}
          note={
            change == null ? (
              "Under signed documents"
            ) : (
              <span className={cn("inline-flex items-center gap-1", change >= 0 ? "text-[var(--success-text)]" : "text-[var(--danger-500)]")}>
                {change >= 0 ? <ArrowTrendingUpIcon aria-hidden className="h-3.5 w-3.5" /> : <ArrowTrendingDownIcon aria-hidden className="h-3.5 w-3.5" />}
                {`${change >= 0 ? "+" : ""}${Math.round(change * 100)}% on last month`}
              </span>
            )
          }
        />
        <Figure label="Still to bill" value={<Money value={m.toCome} base={m.base} />} note="Signed work after this month" />
        <Figure
          label="Won, last 12 months"
          value={<Money value={m.wonLast12} base={m.base} />}
          note={`${m.dealsLast12} ${m.dealsLast12 === 1 ? "deal" : "deals"}`}
        />
        <Figure label="Pipeline" value={<Money value={m.pipeline} base={m.base} />} note={`${m.pipelineDeals} sent, waiting on a decision`} />
      </div>
      {m.margin != null ? <MarginLine m={m} /> : null}
    </section>
  );
}

/** Margin this month: revenue under contract less what the teams cost at rate-card rates. */
function MarginLine({ m }: { m: MoneySummary }) {
  const margin = m.margin ?? 0;
  const share = m.marginShare;
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-[var(--border-1)] px-4 py-3 text-sm" data-money-margin>
      <span className="text-[10px] uppercase tracking-[0.12em] text-[var(--text-4)]" style={MONO}>
        Margin this month
      </span>
      <span className={cn("tabular-nums font-medium", margin >= 0 ? "text-[var(--text-1)]" : "text-[var(--danger-500)]")}>
        <Money value={margin} base={m.base} compact={false} />
        {share != null ? ` · ${Math.round(share * 100)}%` : ""}
      </span>
      <span className="text-xs text-[var(--text-3)]">
        after {formatMoney(m.teamCost, m.base)} of team cost
        {m.unpricedDevs > 0 ? `, leaving out ${m.unpricedDevs} developer${m.unpricedDevs === 1 ? "" : "s"} with no rate` : ""}
      </span>
    </div>
  );
}

/** One figure in the At a glance card: hairlines between cells, never a card per figure. */
function Figure({ label, value, note }: { label: string; value: React.ReactNode; note: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2 border-[var(--border-1)] p-4 [&:nth-child(odd)]:border-r max-xl:[&:nth-child(-n+2)]:border-b xl:[&:not(:last-child)]:border-r sm:gap-3">
      <span className="widget-data-label text-[var(--text-4)]" style={MONO}>
        {label}
      </span>
      <span className="text-[26px] leading-none tracking-tight text-[var(--text-1)] tabular-nums sm:text-[34px]" style={SERIF}>
        {value}
      </span>
      <span className="text-xs text-[var(--text-3)]">{note}</span>
    </div>
  );
}

// ── Revenue by month ───────────────────────────────────────────────────────────

function RevenueChart({ m, index }: { m: MoneySummary; index: number }) {
  const reduce = useReducedMotion();
  const max = Math.max(1, ...m.months.map((b) => b.amount));
  const [hover, setHover] = useState<number | null>(null);
  const current = m.months.findIndex((b, i) => b.future === false && (m.months[i + 1]?.future ?? true));
  const focus = hover ?? current;
  const bar = m.months[focus];

  return (
    <section className="widget-card" aria-label="Revenue by month">
      <TileHeader index={index} label="Revenue by month" status="Signed documents" />
      <div className="p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <p className="text-xs text-[var(--text-3)]">{bar ? monthLabel(bar.month, "long") : ""}</p>
            <p className="text-2xl tabular-nums text-[var(--text-1)]" style={SERIF}>
              {bar ? formatMoney(bar.amount, m.base) : "—"}
            </p>
          </div>
          <Legend />
        </div>
        <div>
          <div
            className="flex h-48 items-end gap-1 sm:gap-1.5"
            role="list"
            onMouseLeave={() => setHover(null)}
          >
            {m.months.map((b, i) => {
              const h = Math.max(b.amount > 0 ? 3 : 1, (b.amount / max) * 100);
              const isCurrent = i === current;
              return (
                <button
                  key={b.month}
                  type="button"
                  role="listitem"
                  aria-label={`${monthLabel(b.month, "long")}: ${formatMoney(b.amount, m.base)}${b.future ? ", signed so far" : ""}`}
                  onMouseEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5 outline-none"
                >
                  <motion.span
                    initial={reduce ? false : { height: 0 }}
                    animate={{ height: `${h}%` }}
                    transition={{ type: "spring", stiffness: 140, damping: 20, delay: reduce ? 0 : i * 0.025 }}
                    className={cn(
                      "w-full rounded-t-[4px] transition-colors",
                      b.future
                        ? "border border-dashed border-[var(--brand-400)] bg-[var(--brand-50)]"
                        : isCurrent
                          ? "bg-[var(--brand-600)]"
                          : "bg-[var(--brand-300)] group-hover:bg-[var(--brand-500)] group-focus-visible:bg-[var(--brand-500)]",
                      focus === i && !isCurrent && !b.future && "bg-[var(--brand-500)]",
                    )}
                  />
                  <span
                    className={cn(
                      "text-[10px] uppercase tracking-[0.04em] sm:tracking-[0.08em]",
                      isCurrent ? "text-[var(--brand-700)]" : "text-[var(--text-4)]",
                      // Phones: every other month, always this month, so labels never collide.
                      !isCurrent && (i - current) % 2 !== 0 && "invisible sm:visible",
                    )}
                    style={MONO}
                  >
                    {monthLabel(b.month)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

function Legend() {
  return (
    <div className="flex items-center gap-3 text-[11px] text-[var(--text-3)]">
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-[2px] bg-[var(--brand-300)]" /> Earned
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-[2px] bg-[var(--brand-600)]" /> This month
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-[2px] border border-dashed border-[var(--brand-400)] bg-[var(--brand-50)]" /> Signed so far
      </span>
    </div>
  );
}

// ── Clients ────────────────────────────────────────────────────────────────────

function ClientsTable({ m, index }: { m: MoneySummary; index: number }) {
  const [onlyEarning, setOnlyEarning] = useState(true);
  const rows = useMemo(
    () => (onlyEarning ? m.clients.filter((c) => c.thisMonth > 0 || c.toCome > 0 || c.wonLast12 > 0) : m.clients),
    [m.clients, onlyEarning],
  );
  const hidden = m.clients.length - rows.length;
  const contracted = (c: MoneySummary["clients"][number]) =>
    c.ongoing ? "Runs on" : c.contractedTo ? monthLabel(c.contractedTo, "long") : "—";

  return (
    <section className="widget-card" aria-label="Clients">
      <TileHeader index={index} label="Clients">
        <Segmented
          label="Which clients"
          value={onlyEarning ? "earning" : "all"}
          onChange={(v) => setOnlyEarning(v === "earning")}
          options={[
            { value: "earning", label: "Contracted", count: m.clients.filter((c) => c.thisMonth > 0 || c.toCome > 0 || c.wonLast12 > 0).length },
            { value: "all", label: "All", count: m.clients.length },
          ]}
        />
      </TileHeader>

      {rows.length === 0 ? (
        <p className="px-4 py-6 text-sm text-[var(--text-3)]">
          Nothing under contract yet. Revenue appears here once a proposal with costs is accepted or signed, or when you record a deal.
        </p>
      ) : (
        <>
          {/* Phones: one card per client. */}
          <ul className="divide-y divide-[var(--border-1)] md:hidden">
            {rows.map((c) => (
              <li key={c.id} className="px-4 py-3">
                <Link href={`/app/portal/${c.slug}`} className="text-sm font-medium text-[var(--text-1)] hover:text-[var(--brand-700)]">
                  {c.name}
                </Link>
                <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                  <Cell label="This month" value={formatMoney(c.thisMonth, m.base)} />
                  <Cell label="Still to come" value={formatMoney(c.toCome, m.base)} />
                  <Cell label="Contracted to" value={contracted(c)} />
                  <Cell label="Team cost" value={c.teamCost == null ? "—" : `${formatMoney(c.teamCost, m.base)}/mo`} />
                  <Cell label="Margin" value={c.margin == null ? "—" : formatMoney(c.margin, m.base)} />
                </dl>
              </li>
            ))}
          </ul>

          {/* From md: a table in its own scroller (the card clips, it doesn't scroll). */}
          <div className="hidden overflow-x-auto md:block">
            <table className="app-table app-table--dense min-w-[860px]">
              <thead>
                <tr>
                  <th className="text-left">Client</th>
                  <th className="text-right">This month</th>
                  <th className="text-right">Still to come</th>
                  <th className="text-left">Contracted to</th>
                  <th className="text-right">Won (12m)</th>
                  <th className="text-right" title="What the developers on this client cost per month at rate-card rates">
                    Team cost
                  </th>
                  <th className="text-right" title="This month less team cost">
                    Margin
                  </th>
                  <th className="text-left">Retainer</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link href={`/app/portal/${c.slug}`} className="font-medium text-[var(--text-1)] hover:text-[var(--brand-700)]">
                        {c.name}
                      </Link>
                    </td>
                    <td className="text-right tabular-nums">{c.thisMonth ? formatMoney(c.thisMonth, m.base) : "—"}</td>
                    <td className="text-right tabular-nums">{c.toCome ? formatMoney(c.toCome, m.base) : "—"}</td>
                    <td>{contracted(c)}</td>
                    <td className="text-right tabular-nums">{c.wonLast12 ? formatMoney(c.wonLast12, m.base) : "—"}</td>
                    <td className="text-right tabular-nums">
                      {c.teamCost == null ? "—" : `${formatMoney(c.teamCost, m.base)}/mo`}
                      {c.unpricedDevs > 0 ? (
                        <span className="ml-1 text-[var(--text-4)]" title={`${c.unpricedDevs} developer(s) with no rate`}>
                          +{c.unpricedDevs}
                        </span>
                      ) : null}
                    </td>
                    <td className={cn("text-right tabular-nums", c.margin != null && c.margin < 0 && "text-[var(--danger-500)]")}>
                      {c.margin == null ? "—" : formatMoney(c.margin, m.base)}
                    </td>
                    <td>
                      {c.retainer ? <RetainerBar used={c.retainer.used} allowance={c.retainer.allowance} /> : <span className="text-[var(--text-4)]">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {hidden > 0 ? (
        <p className="border-t border-[var(--border-1)] px-4 py-2.5 text-xs text-[var(--text-3)]">
          {hidden} active {hidden === 1 ? "client has" : "clients have"} nothing under contract.
        </p>
      ) : null}
    </section>
  );
}

function Cell({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[10px] uppercase tracking-[0.1em] text-[var(--text-4)]" style={MONO}>
        {label}
      </dt>
      <dd className="tabular-nums text-[var(--text-1)]">{value}</dd>
    </div>
  );
}

function RetainerBar({ used, allowance }: { used: number; allowance: number }) {
  const share = Math.min(used / allowance, 1);
  const over = used > allowance;
  return (
    <span className="inline-flex items-center gap-2" title={`${used} of ${allowance} days used this month`}>
      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-[var(--surface-2)]">
        <span
          className={cn("block h-full rounded-full", over ? "bg-[var(--danger-500)]" : "bg-[var(--brand-500)]")}
          style={{ width: `${share * 100}%` }}
        />
      </span>
      <span className="tabular-nums text-xs text-[var(--text-3)]">
        {used}/{allowance}d
      </span>
    </span>
  );
}

// ── Deals ──────────────────────────────────────────────────────────────────────

function Deals({ m, index }: { m: MoneySummary; index: number }) {
  const [view, setView] = useState<"won" | "pipeline">("won");
  const [recording, setRecording] = useState(false);
  const won = m.recentWins;
  const pipe = m.pipelineDocs;
  const fmt = (total: number | null, currency: string) => (total == null ? `${currency} (no rate)` : formatMoney(total, m.base));
  return (
    <section className="widget-card" aria-label="Deals">
      <TileHeader index={index} label="Deals">
        <Segmented
          label="Which deals"
          value={view}
          onChange={setView}
          options={[
            { value: "won", label: "Won", count: m.recentWinsTotal },
            { value: "pipeline", label: "Pipeline", count: m.pipelineDeals },
          ]}
        />
        <button
          type="button"
          onClick={() => setRecording(true)}
          aria-label="Record a deal"
          title="Record a deal"
          className="app-button app-button-primary app-button-xs shrink-0"
        >
          <PlusIcon aria-hidden className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Record a deal</span>
        </button>
      </TileHeader>
      <RecordDealDialog open={recording} onClose={() => setRecording(false)} clients={m.clients.map((c) => ({ id: c.id, name: c.name }))} />
      <ul className="divide-y divide-[var(--border-1)]">
        {view === "won"
          ? won.map((d) => (
              <DealRow
                key={d.id}
                href={`/app/docs/${d.id}`}
                title={d.title}
                client={d.clientName}
                meta={`${d.recorded ? "Recorded" : "Won"} ${new Date(d.wonAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`}
                amount={fmt(d.total, d.currency)}
              />
            ))
          : pipe.map((d) => (
              <DealRow
                key={d.id}
                href={`/app/docs/${d.id}`}
                title={d.title}
                client={d.clientName}
                meta={d.viewed ? "Opened by the client" : "Not opened yet"}
                amount={fmt(d.total, d.currency)}
              />
            ))}
        {(view === "won" ? won : pipe).length === 0 ? (
          <li className="px-4 py-6 text-sm text-[var(--text-3)]">
            {view === "won"
              ? "Nothing won in the last 12 months yet. Record a deal to add one that wasn't written in Docs."
              : "Nothing sent and waiting on a decision."}
          </li>
        ) : null}
        <MoreRow n={view === "won" ? m.recentWinsTotal - won.length : m.pipelineDeals - pipe.length} what="deal" />
      </ul>
    </section>
  );
}

/** Says when a list has stopped short, so it isn't read as everything. */
function MoreRow({ n, what }: { n: number; what: string }) {
  if (n <= 0) return null;
  return <li className="px-4 py-3 text-xs text-[var(--text-3)]">{`And ${n} more ${what}${n === 1 ? "" : "s"}, in Docs.`}</li>;
}

function DealRow({ href, title, client, meta, amount }: { href: string; title: string; client: string | null; meta: string; amount: string }) {
  return (
    <li>
      <Link href={href} className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-[var(--surface-1)]">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-[var(--text-1)] group-hover:text-[var(--brand-700)]" title={title}>
            {title}
          </span>
          <span className="block truncate text-xs text-[var(--text-3)]" title={client ?? undefined}>
            {[client, meta].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className="shrink-0 text-sm tabular-nums text-[var(--text-1)]">{amount}</span>
      </Link>
    </li>
  );
}

// ── Billing (Press invoices, §363) ─────────────────────────────────────────────

const STATE_LABEL = { overdue: "Overdue", due: "Due", unknown: "No due date" } as const;

function Billing({ b, index }: { b: BillingSummary; index: number }) {
  const fmt = (v: number) => formatMoney(v, b.currency, { compact: true });
  const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  return (
    <section className="widget-card" aria-label="Billing" data-money-billing>
      <TileHeader index={index} label="Billing" />
      <div className="grid grid-cols-2 xl:grid-cols-4">
        <Figure
          label="Outstanding"
          value={<Money value={b.outstanding} base={b.currency} />}
          note={`${b.outstandingCount} unpaid ${b.outstandingCount === 1 ? "invoice" : "invoices"}`}
        />
        <Figure
          label="Overdue"
          value={<span className={b.overdue > 0 ? "text-[var(--danger-500)]" : undefined}>{fmt(b.overdue)}</span>}
          note={b.overdueCount ? `${b.overdueCount} past their due date` : "Nothing past its due date"}
        />
        <Figure
          label="Invoiced, last 12 months"
          value={<Money value={b.invoicedLast12} base={b.currency} />}
          note={`${b.invoicesLast12} ${b.invoicesLast12 === 1 ? "invoice" : "invoices"}, with VAT${
            b.creditNotesLast12 ? `, less ${b.creditNotesLast12} ${b.creditNotesLast12 === 1 ? "credit note" : "credit notes"}` : ""
          }`}
        />
        <Figure label="Paid, last 12 months" value={<Money value={b.paidLast12} base={b.currency} />} note="Invoices marked paid" />
      </div>
      <ul className="divide-y divide-[var(--border-1)] border-t border-[var(--border-1)]">
        {b.open.map((inv) => (
          <DealRow
            key={inv.id}
            href={`/app/docs/${inv.id}`}
            title={[inv.number, inv.title].filter(Boolean).join(" · ")}
            client={inv.clientName}
            meta={[
              inv.dueAt ? `${STATE_LABEL[inv.state]} ${day(inv.dueAt)}` : STATE_LABEL[inv.state],
              inv.credited > 0 ? `${formatMoney(inv.credited, b.currency)} credited` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            amount={inv.total == null ? "No priced lines" : formatMoney(inv.total - inv.credited, b.currency)}
          />
        ))}
        {b.open.length === 0 ? (
          <li className="px-4 py-6 text-sm text-[var(--text-3)]">
            {b.invoicesLast12 ? "Every invoice is paid." : "No invoices yet. Invoices written in Press from the business suite show here."}
          </li>
        ) : null}
        <MoreRow n={b.openTotal - b.open.length} what="unpaid invoice" />
      </ul>
    </section>
  );
}

// ── The rules, in words ────────────────────────────────────────────────────────

function HowWorkedOut({ m }: { m: MoneySummary }) {
  const [copied, setCopied] = useState(false);
  const unconverted = Object.entries(m.unconverted);
  function copy() {
    const text = summaryText(m);
    void navigator.clipboard?.writeText(text).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      },
      () => undefined,
    );
  }
  return (
    <div className="flex flex-col gap-3 px-1 text-xs text-[var(--text-3)] sm:flex-row sm:items-start sm:justify-between">
      <details className="max-w-[720px]">
        <summary className="cursor-pointer select-none font-medium text-[var(--text-2)]">How these figures are worked out</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>Each accepted or signed document with a costing block is a schedule: a role at a monthly rate earns that rate each month for its months, starting the month it was accepted. Any other line is earned once, that month.</li>
          <li>A Press quote is a deal worth its lines before VAT, earned once, in the month it was accepted, signed or invoiced, whichever came first. A quote shared or sent for signature in the last 120 days, and not yet decided, is in the pipeline.</li>
          <li>Values are after the document&apos;s discount and without VAT. This is what the documents commit to, not invoices.</li>
          <li>
            Billing reads Press invoices, with VAT. They are never added to revenue, so a quote and the invoices raised from it aren&apos;t counted twice.
            An invoice is overdue from the day after its due date, until it is marked paid.
            A credit note raised from an invoice comes off what was invoiced, in the month it was written, and off what that invoice still owes.
            {m.billing?.unpriced ? ` ${m.billing.unpriced} ${m.billing.unpriced === 1 ? "invoice was" : "invoices were"} written without priced lines, so ${m.billing.unpriced === 1 ? "its amount isn't" : "their amounts aren't"} known.` : ""}
            {m.billing?.uncountedCredits
              ? ` ${m.billing.uncountedCredits} ${m.billing.uncountedCredits === 1 ? "credit note was" : "credit notes were"} written without priced lines, so ${m.billing.uncountedCredits === 1 ? "it isn't" : "they aren't"} taken off anything.`
              : ""}
          </li>
          <li>A proposal and a statement of work for the same job are both counted if both were accepted.</li>
          <li>A deal recorded by hand or from a file is saved as an accepted document labelled “Recorded deal”. Archive it in Docs to take it out.</li>
          <li>
            Other currencies are converted to {m.base} at the European Central Bank&apos;s rate
            {m.fxAsOf ? ` of ${new Date(m.fxAsOf).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""}.
            {unconverted.length > 0
              ? ` No rate was available for ${unconverted.map(([c, v]) => formatMoney(v, c)).join(", ")}, so it's left out of the totals.`
              : ""}
            {m.fxError ? ` ${m.fxError[0].toUpperCase()}${m.fxError.slice(1)}, so nothing could be converted this time.` : ""}
          </li>
          <li>
            Team cost is what the developers on a client cost Gitwork each month at rate-card rates (the rate card is cost). Margin is this month&apos;s revenue under contract less that cost.
            {m.unpricedDevs > 0 ? ` ${m.unpricedDevs} developer${m.unpricedDevs === 1 ? " has" : "s have"} no rate and aren't in it.` : ""}
          </li>
        </ul>
      </details>
      <button
        type="button"
        onClick={copy}
        className="app-button app-button-secondary app-button-xs shrink-0 self-start"
      >
        {copied ? <CheckIcon className="h-3.5 w-3.5 text-[var(--success-text)]" /> : <ClipboardDocumentIcon className="h-3.5 w-3.5" />}
        {copied ? "Copied" : "Copy as an update"}
      </button>
    </div>
  );
}

/** A few lines Dan or Harry can paste into an investor update. */
export function summaryText(m: MoneySummary): string {
  const f = (v: number) => formatMoney(v, m.base);
  const change = m.monthChange == null ? "" : ` (${m.monthChange >= 0 ? "+" : ""}${Math.round(m.monthChange * 100)}% on last month)`;
  const top = m.clients.filter((c) => c.thisMonth > 0).slice(0, 3);
  return [
    `Revenue under contract this month: ${f(m.thisMonth)}${change}`,
    `Signed and still to bill: ${f(m.toCome)}`,
    `Won in the last 12 months: ${f(m.wonLast12)} across ${m.dealsLast12} ${m.dealsLast12 === 1 ? "deal" : "deals"}`,
    m.margin != null
      ? `Margin this month: ${f(m.margin)}${m.marginShare != null ? ` (${Math.round(m.marginShare * 100)}%)` : ""} after ${f(m.teamCost)} of team cost`
      : null,
    `Pipeline: ${f(m.pipeline)} across ${m.pipelineDeals} sent ${m.pipelineDeals === 1 ? "document" : "documents"}`,
    m.billing && m.billing.outstandingCount
      ? `Outstanding invoices: ${formatMoney(m.billing.outstanding, m.billing.currency)} across ${m.billing.outstandingCount}${m.billing.overdueCount ? `, ${formatMoney(m.billing.overdue, m.billing.currency)} overdue` : ""}`
      : null,
    top.length ? `Largest this month: ${top.map((c) => `${c.name} ${f(c.thisMonth)}`).join(", ")}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}
