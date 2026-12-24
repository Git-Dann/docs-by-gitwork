"use client";

import { Fragment, useState } from "react";
import { ChevronDownIcon } from "@heroicons/react/24/outline";
import { EvidenceViewer } from "@/components/pulse/pulse-evidence";
import { SortHeader, type SortDir } from "@/components/ui/sort-header";
import { cn } from "@/lib/format";
import { shotName } from "@/lib/pulse-evidence";
import type { PageOutcome, ScanEvidence, ScanPageRow, ScanPages } from "@/types/pulse-evidence";

type Key = "page" | "answer" | "words" | "ms" | "problems";

const OUTCOME_WORDS: Record<PageOutcome, string> = {
  read: "Read",
  missing: "Missing",
  redirected: "Goes elsewhere",
  blocked: "Refused Pulse",
  unread: "Couldn't read",
  undrawn: "Didn't draw",
};
const OUTCOME_TONE: Record<PageOutcome, string> = {
  read: "border-[var(--border-2)] text-[var(--text-2)]",
  missing: "border-[var(--danger-500)] text-[var(--danger-500)]",
  redirected: "border-[var(--border-2)] text-[var(--text-3)]",
  blocked: "border-dashed border-[var(--text-4)] text-[var(--text-3)]",
  unread: "border-dashed border-[var(--text-4)] text-[var(--text-3)]",
  undrawn: "border-dashed border-[var(--text-4)] text-[var(--text-3)]",
};

const pathOf = (url: string) => { try { const u = new URL(url); return u.pathname + u.search; } catch { return url; } };
const time = (ms: number | null) => (ms === null ? "—" : ms < 1_000 ? `${ms}ms` : `${(ms / 1_000).toFixed(1)}s`);
const value = (r: ScanPageRow, k: Key): string | number => k === "page" ? pathOf(r.url) : k === "answer" ? r.status : k === "words" ? r.words ?? -1 : k === "ms" ? r.ms ?? -1 : r.problems.length;

/** Everything a scan knows about the site page by page: how it looks, and what is wrong where. */
export function PulsePages({ pages, evidence, imageBase, nums }: { pages: ScanPages | null | undefined; evidence: ScanEvidence | null | undefined; imageBase: string; nums: [string, string] }) {
  return (
    <>
      {evidence && evidence.shots.some((s) => s.page === 0) && <HowItLooks evidence={evidence} imageBase={imageBase} num={nums[0]} />}
      {pages && <PageList pages={pages} num={nums[1]} />}
    </>
  );
}

function HowItLooks({ evidence, imageBase, num }: { evidence: ScanEvidence; imageBase: string; num: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const [gone, setGone] = useState<Record<string, boolean>>({});
  const shots = evidence.shots.filter((s) => s.page === 0).sort((a, b) => a.width - b.width);
  const places = Object.values(evidence.totals).reduce((n, x) => n + x, 0);
  const allGone = shots.every((s) => gone[s.key]);
  return (
    <div className="widget-card">
      <div className="widget-header">
        <span className="widget-header-label">{`${num} // HOW IT LOOKS`}</span>
        <span className="widget-header-right">{places ? `${places} ${places === 1 ? "place" : "places"} to look at` : "nothing outlined"}</span>
      </div>
      <div className="widget-body space-y-3">
        {allGone ? (
          <p className="text-sm text-[var(--text-3)]">These pictures are no longer kept. Pulse keeps them for the newest few scans of each site.</p>
        ) : (
          <div className="flex gap-3 overflow-x-auto pb-1 sm:gap-5">
            {shots.map((s) => gone[s.key] ? null : (
              <button key={s.key} type="button" onClick={() => setOpen(s.key)} className={cn("group block shrink-0 text-left", s.width < 600 ? "w-[7.5rem] sm:w-36" : s.width < 1100 ? "w-44 sm:w-56" : "w-72 sm:min-w-0 sm:max-w-xl sm:flex-1")}>
                <span className="relative block h-60 overflow-hidden rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] group-hover:border-[var(--text-4)] sm:h-72">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`${imageBase}/${s.key}`} alt={`The page on a ${shotName(s).toLowerCase()} screen`} loading="lazy" className="block h-auto w-full" onError={() => setGone((g) => ({ ...g, [s.key]: true }))} />
                </span>
                <span className="mt-1.5 block text-xs text-[var(--text-3)]"><span className="font-medium text-[var(--text-1)]">{shotName(s)}</span> · {s.width}px</span>
              </button>
            ))}
          </div>
        )}
        <p className="text-xs leading-5 text-[var(--text-3)]">What a first-time visitor sees, cookie notice included. Pulse does not sign in for these. {evidence.notes.join(" ")}</p>
      </div>
      <EvidenceViewer open={open !== null} onClose={() => setOpen(null)} title="How it looks" evidence={evidence} imageBase={imageBase} items={evidence.items} startShot={open ?? undefined} />
    </div>
  );
}

function PageList({ pages, num }: { pages: ScanPages; num: string }) {
  const withProblems = pages.rows.filter((r) => r.problems.length > 0).length;
  const [only, setOnly] = useState(false);
  const [sort, setSort] = useState<{ key: Key; dir: SortDir }>({ key: "problems", dir: "desc" });
  const [open, setOpen] = useState<string | null>(null);
  const onSort = (key: Key) => setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "page" ? "asc" : "desc" }));
  const rows = pages.rows.filter((r) => !only || r.problems.length > 0).sort((a, b) => {
    const x = value(a, sort.key), y = value(b, sort.key);
    const by = typeof x === "string" ? x.localeCompare(String(y)) : x - Number(y);
    return sort.dir === "asc" ? by : -by;
  });
  const toggle = (url: string) => setOpen((o) => (o === url ? null : url));
  return (
    <div className="widget-card">
      <div className="widget-header">
        <span className="widget-header-label">{`${num} // PAGES`}</span>
        <span className="widget-header-right">{pages.rows.length} {pages.rows.length === 1 ? "page" : "pages"}</span>
      </div>
      <div className="widget-body space-y-3">
        <div role="group" aria-label="Which pages" className="inline-flex gap-0.5 rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] p-0.5">
          {[{ on: false, label: "All", n: pages.rows.length }, { on: true, label: "With problems", n: withProblems }].map((o) => (
            <button key={o.label} type="button" aria-pressed={only === o.on} onClick={() => setOnly(o.on)} className={cn("rounded-[6px] px-2.5 py-1 text-xs font-medium", only === o.on ? "bg-[var(--surface-0)] text-[var(--text-1)] shadow-sm" : "text-[var(--text-3)] hover:text-[var(--text-1)]")}>
              {o.label} <span className="tabular-nums text-[var(--text-3)]">{o.n}</span>
            </button>
          ))}
        </div>

        {rows.length === 0 ? <p className="text-sm text-[var(--text-3)]">Pulse found no problems on the pages it read.</p> : (
          <>
            <ul className="divide-y divide-[var(--border-2)] sm:hidden">
              {rows.map((r) => (
                <li key={r.url} className="py-2.5">
                  <button type="button" onClick={() => toggle(r.url)} aria-expanded={open === r.url} className="flex w-full items-start gap-2 text-left">
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-[var(--text-1)] [overflow-wrap:anywhere]">{r.kind ?? pathOf(r.url)}</span>
                      {r.kind && <span className="block text-[11px] text-[var(--text-3)] [overflow-wrap:anywhere]">{pathOf(r.url)}</span>}
                      <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs tabular-nums text-[var(--text-3)]"><Outcome row={r} /> {r.words !== null && <span>{r.words.toLocaleString("en-GB")} words</span>} {r.ms !== null && <span>{time(r.ms)}</span>}</span>
                    </span>
                    <Count n={r.problems.length} open={open === r.url} />
                  </button>
                  {open === r.url && <Problems row={r} />}
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto sm:block">
              <table className="app-table app-table--dense min-w-[680px]">
                <thead>
                  <tr>
                    <SortHeader label="Page" k="page" sort={sort} onSort={onSort} />
                    <SortHeader label="Answer" k="answer" sort={sort} onSort={onSort} />
                    <SortHeader label="Words" k="words" sort={sort} onSort={onSort} align="right" />
                    <SortHeader label={pages.drawn ? "Time to draw" : "Answered in"} k="ms" sort={sort} onSort={onSort} align="right" title={pages.drawn ? "From asking for the page to it being drawn in a browser" : "From asking for the page to having all of it, before pictures or scripts"} />
                    <SortHeader label="Problems" k="problems" sort={sort} onSort={onSort} align="right" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <Fragment key={r.url}>
                      <tr>
                        <td className="max-w-[360px]">
                          <button type="button" onClick={() => toggle(r.url)} aria-expanded={open === r.url} className="block w-full text-left">
                            <span className="block truncate text-sm font-medium text-[var(--text-1)]" title={r.title ?? undefined}>{r.title || r.kind || pathOf(r.url)}</span>
                            <span className="block truncate text-[11px] text-[var(--text-3)]" title={r.url}>{[r.title ? r.kind : null, pathOf(r.url)].filter(Boolean).join(" · ")}</span>
                          </button>
                        </td>
                        <td><Outcome row={r} /></td>
                        <td className="text-right text-xs tabular-nums">{r.words?.toLocaleString("en-GB") ?? "—"}</td>
                        <td className="text-right text-xs tabular-nums">{time(r.ms)}</td>
                        <td className="text-right"><button type="button" onClick={() => toggle(r.url)} aria-label={`Problems on ${pathOf(r.url)}`}><Count n={r.problems.length} open={open === r.url} /></button></td>
                      </tr>
                      {open === r.url && <tr><td colSpan={5} className="bg-[var(--surface-1)]"><Problems row={r} /></td></tr>}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {pages.notes.length > 0 && (
          <div className="text-xs leading-5 text-[var(--text-3)]">
            <p className="font-medium text-[var(--text-2)]">Not looked at</p>
            <ul className="mt-0.5 space-y-0.5">{pages.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          </div>
        )}
      </div>
    </div>
  );
}

function Outcome({ row }: { row: ScanPageRow }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className={cn("rounded-[4px] border px-2 py-0.5 text-[11px] font-semibold uppercase", OUTCOME_TONE[row.outcome])}>{OUTCOME_WORDS[row.outcome]}</span>
      {row.outcome !== "read" && row.status > 0 && <span className="text-xs tabular-nums text-[var(--text-3)]">{row.status}</span>}
    </span>
  );
}

function Count({ n, open }: { n: number; open: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-1 text-sm tabular-nums", n ? "font-semibold text-[var(--text-1)]" : "text-[var(--text-4)]")}>
      {n}<ChevronDownIcon aria-hidden className={cn("h-3.5 w-3.5 text-[var(--text-4)] transition", open && "rotate-180")} />
    </span>
  );
}

function Problems({ row }: { row: ScanPageRow }) {
  if (row.problems.length === 0) {
    return <p className="py-2 text-sm text-[var(--text-3)]">{row.outcome === "read" ? "Pulse found nothing wrong here." : "Pulse could not judge this page, so nothing is said about it."}</p>;
  }
  return (
    <ul className="space-y-1.5 py-2">
      {row.problems.map((p, i) => (
        <li key={i} className="flex gap-2 text-sm leading-5 text-[var(--text-2)]">
          <span aria-hidden className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", p.severity === "FAIL" ? "bg-[var(--danger-500)]" : "bg-[var(--warning-500)]")} />
          <span className="min-w-0 [overflow-wrap:anywhere]"><span className="sr-only">{p.severity === "FAIL" ? "Failing: " : "Warning: "}</span>{p.text}</span>
        </li>
      ))}
    </ul>
  );
}
