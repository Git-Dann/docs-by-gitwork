"use client";

/**
 * What to work on: the serious open issues of every project in one list, for a developer who
 * wants the next job rather than a score. Each row goes to the fix, or to its task.
 */

import Link from "next/link";
import { useMemo, useState } from "react";
import { usePulseWork, useSendPulseFindingToBoard } from "@/hooks/use-pulse";
import { usePermissions } from "@/hooks/use-permissions";
import { Button } from "@/components/ui/button";
import { Pager } from "@/components/ui/pager";
import { Segmented } from "@/components/ui/segmented";
import { findingTaskHref } from "@/lib/pulse-findings";
import { EFFORT_WORDS, TIER_WORDS } from "@/lib/pulse-issues";
import { filterWork, type WorkFilters, type WorkItem } from "@/lib/pulse-work";

const PAGE_SIZE = 20;

export function PulseWorkList() {
  const { data, isLoading, error } = usePulseWork();
  const [filters, setFiltersState] = useState<WorkFilters>({ who: "all", project: "all", query: "" });
  const [page, setPage] = useState(0);
  const items = useMemo(() => data?.items ?? [], [data]);
  const shown = useMemo(() => filterWork(items, filters), [items, filters]);
  const projects = useMemo(() => [...new Map(items.map((i) => [i.projectSlug, i.project]))].sort((a, b) => a[1].localeCompare(b[1])), [items]);
  const setFilters = (patch: Partial<WorkFilters>) => { setFiltersState((f) => ({ ...f, ...patch })); setPage(0); };
  const current = Math.min(page, Math.max(0, Math.ceil(shown.length / PAGE_SIZE) - 1));

  if (isLoading) return <p className="text-sm text-[var(--text-3)]">Loading…</p>;
  if (error) return <p className="text-sm text-[var(--danger-700)]">This list could not be loaded. Refresh the page to try again.</p>;
  if (items.length === 0) return <p className="text-sm text-[var(--text-3)]">Nothing serious is open on any project. Smaller improvements are on each scan, under Findings.</p>;

  const minutes = shown.filter((i) => i.effort === "S").length;
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Segmented
          label="Whose"
          value={filters.who}
          onChange={(who) => setFilters({ who })}
          options={[
            { value: "all", label: "All", count: items.length },
            { value: "mine", label: "Mine", count: items.filter((i) => i.mine).length },
            { value: "nobody", label: "Nobody's", count: items.filter((i) => !i.task?.assigneeName).length },
          ]}
          className="self-start"
        />
        <input type="search" value={filters.query} onChange={(e) => setFilters({ query: e.target.value })} placeholder="Search" aria-label="Search what to work on" className="app-input min-w-0 flex-1 text-base sm:text-sm" />
        {projects.length > 1 && (
          <select value={filters.project} onChange={(e) => setFilters({ project: e.target.value })} aria-label="Project" className="app-select text-base sm:w-auto sm:max-w-[240px] sm:text-sm">
            <option value="all">Every project</option>
            {projects.map(([slug, name]) => <option key={slug} value={slug}>{name}</option>)}
          </select>
        )}
      </div>
      {shown.length === 0 ? (
        <p className="text-sm text-[var(--text-3)]">{filters.who === "mine" ? "Nothing here is assigned to you. Look under Nobody's for something to pick up." : "Nothing matches."}</p>
      ) : (
        <>
          <p className="text-xs text-[var(--text-3)]">Most serious first, then the quickest.{minutes > 0 ? ` ${minutes} of these ${minutes === 1 ? "takes" : "take"} minutes.` : ""}</p>
          <ol className="divide-y divide-[var(--border-2)]">
            {shown.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map((i) => <WorkRow key={`${i.scanId}:${i.checkKey}`} item={i} />)}
          </ol>
          <Pager page={current} pageSize={PAGE_SIZE} total={shown.length} onPage={setPage} />
        </>
      )}
    </div>
  );
}

function WorkRow({ item }: { item: WorkItem }) {
  const { canManagePulse } = usePermissions();
  const send = useSendPulseFindingToBoard(item.scanId);
  const href = item.task ? findingTaskHref(item.task) : null;
  const has = item.task ? item.task.assigneeName ? `With ${item.task.assigneeName}` : "On the board, nobody has it" : null;
  return (
    <li className="flex flex-col gap-x-3 gap-y-1.5 py-3 sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1">
        <Link href={`/app/pulse/${item.scanId}?tab=findings`} className="text-sm font-medium leading-5 text-[var(--text-1)] hover:text-[var(--brand-600)] hover:underline">{item.title}</Link>
        <p className="mt-1 text-xs leading-5 text-[var(--text-3)]">
          <Link href={`/app/pulse/projects/${item.projectSlug}`} className="text-[var(--text-2)] hover:underline">{item.project}</Link>
          {" · "}<span className={item.tier === "P1" ? "text-[var(--danger-500)]" : undefined}>{TIER_WORDS[item.tier].title}</span>
          {item.effort ? ` · ${EFFORT_WORDS[item.effort]} to fix` : ""} · {item.owner}{has ? ` · ${has}` : ""}
        </p>
        {send.isError && <p role="alert" className="mt-1 text-xs text-[var(--danger-500)]">{send.error instanceof Error ? send.error.message : "That could not be put on the board. Try again."}</p>}
      </div>
      <div className="shrink-0">
        {href ? <Link href={href} className="whitespace-nowrap text-xs leading-6 text-[var(--brand-600)] hover:underline">View task</Link>
          : !item.task && item.clientId && canManagePulse ? <Button size="xs" variant="secondary" disabled={send.isPending} onClick={() => send.mutate(item.checkKey)}>{send.isPending ? "Sending…" : "Send to board"}</Button> : null}
      </div>
    </li>
  );
}
