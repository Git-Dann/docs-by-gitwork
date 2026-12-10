"use client";

/**
 * My work's Calendar view (§282): your dated to-dos from every list, and (unless "Only mine")
 * your client tasks, by day. Week shows each day's whole list with times; Month shows the shape
 * of the month, three a day and a count for the rest. Click your own item to edit it; a client
 * task opens its card.
 */

import Link from "next/link";
import { useMemo, useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import { cn } from "@/lib/format";
import { addDays } from "@/lib/my-work/quick-add";
import { calendarRows, monthGrid, weekStart, type MyWorkRow } from "@/lib/my-work/views";
import { segmentedTabClass, segmentedTabsClass } from "@/components/ui/segmented-tabs";
import type { MyWorkItemDTO } from "@/types/my-work";
import type { TaskDTO } from "@/types/tasks";

const MONO = "var(--font-mono), 'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace";
const PER_DAY_IN_MONTH = 3;

function fmt(ymd: string, opts: Intl.DateTimeFormatOptions): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", { ...opts, timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
}

function addMonths(ymd: string, n: number): string {
  const [y, m] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
}

export function MyWorkCalendar({
  items,
  tasks,
  today,
  includeTasks,
  onOpen,
}: {
  items: MyWorkItemDTO[];
  tasks: TaskDTO[];
  today: string;
  includeTasks: boolean;
  onOpen: (item: MyWorkItemDTO) => void;
}) {
  const [span, setSpan] = useState<"week" | "month">("week");
  const [anchor, setAnchor] = useState(today);

  const days = useMemo(() => {
    if (span === "week") {
      const start = weekStart(anchor);
      return Array.from({ length: 7 }, (_, i) => addDays(start, i));
    }
    return monthGrid(anchor).flat();
  }, [span, anchor]);

  const rows = useMemo(
    () => calendarRows(items, tasks, days[0], days[days.length - 1], { includeTasks }),
    [items, tasks, days, includeTasks],
  );
  const byDay = useMemo(() => {
    const m = new Map<string, MyWorkRow[]>();
    for (const r of rows) if (r.date) m.set(r.date, [...(m.get(r.date) ?? []), r]);
    return m;
  }, [rows]);

  const step = (dir: 1 | -1) => setAnchor((a) => (span === "week" ? addDays(a, 7 * dir) : addMonths(a, dir)));
  const title =
    span === "week"
      ? `${fmt(days[0], { day: "numeric", month: "short" })} – ${fmt(days[6], { day: "numeric", month: "short", year: "numeric" })}`
      : fmt(anchor, { month: "long", year: "numeric" });
  const month = anchor.slice(0, 7);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => step(-1)} aria-label={span === "week" ? "Previous week" : "Previous month"} className="rounded-[6px] p-1.5 text-[var(--text-3)] hover:bg-[var(--surface-1)]">
            <ChevronLeftIcon className="size-4" aria-hidden />
          </button>
          <button type="button" onClick={() => step(1)} aria-label={span === "week" ? "Next week" : "Next month"} className="rounded-[6px] p-1.5 text-[var(--text-3)] hover:bg-[var(--surface-1)]">
            <ChevronRightIcon className="size-4" aria-hidden />
          </button>
          <p className="ml-1 text-sm font-medium text-[var(--text-1)]">{title}</p>
          <button type="button" onClick={() => setAnchor(today)} className="app-button app-button-secondary app-button-xs ml-2">
            Today
          </button>
        </div>
        <div className={segmentedTabsClass} role="group" aria-label="Calendar span">
          <button type="button" className={segmentedTabClass(span === "week")} aria-pressed={span === "week"} onClick={() => setSpan("week")}>
            Week
          </button>
          <button type="button" className={segmentedTabClass(span === "month")} aria-pressed={span === "month"} onClick={() => setSpan("month")}>
            Month
          </button>
        </div>
      </div>

      {span === "week" ? (
        // A column per day from lg; below that, each day is a block down the page.
        <div className="grid grid-cols-1 gap-2 lg:grid-cols-7">
          {days.map((d) => {
            const list = byDay.get(d) ?? [];
            return (
              <section key={d} className={cn("min-w-0 rounded-[10px] border bg-[var(--surface-0)] p-2", d === today ? "border-[var(--brand-500)]" : "border-[var(--border-1)]")}>
                <p className="mb-1.5 px-0.5 text-[11px] uppercase tracking-[0.1em] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
                  {fmt(d, { weekday: "short", day: "numeric" })}
                </p>
                {list.length === 0 ? (
                  <p className="px-0.5 pb-1 text-xs text-[var(--text-4)] lg:hidden">Nothing</p>
                ) : (
                  <ul className="space-y-1">
                    {list.map((r) => (
                      <li key={r.key}>
                        <Entry row={r} onOpen={onOpen} showTime />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        // Seven narrow columns fit a phone only as dots, so the month scrolls sideways there.
        <div className="overflow-x-auto">
          <div className="grid min-w-[640px] grid-cols-7 overflow-hidden rounded-[10px] border border-[var(--border-1)] bg-[var(--border-2)] [gap:1px]">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((w) => (
              <p key={w} className="bg-[var(--surface-1)] px-2 py-1 text-[11px] uppercase tracking-[0.1em] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
                {w}
              </p>
            ))}
            {days.map((d) => {
              const list = byDay.get(d) ?? [];
              const out = d.slice(0, 7) !== month;
              return (
                <div key={d} className={cn("min-h-[96px] min-w-0 p-1.5", out ? "bg-[var(--surface-1)]" : "bg-[var(--surface-0)]")}>
                  <p
                    className={cn(
                      "mb-1 text-xs tabular-nums",
                      d === today ? "font-semibold text-[var(--brand-700)]" : out ? "text-[var(--text-4)]" : "text-[var(--text-3)]",
                    )}
                  >
                    {Number(d.slice(8))}
                  </p>
                  <ul className="space-y-0.5">
                    {list.slice(0, PER_DAY_IN_MONTH).map((r) => (
                      <li key={r.key}>
                        <Entry row={r} onOpen={onOpen} />
                      </li>
                    ))}
                  </ul>
                  {list.length > PER_DAY_IN_MONTH ? (
                    <button
                      type="button"
                      onClick={() => {
                        setAnchor(d);
                        setSpan("week");
                      }}
                      className="mt-0.5 text-[11px] text-[var(--brand-700)] hover:underline"
                    >
                      +{list.length - PER_DAY_IN_MONTH} more
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function Entry({ row, onOpen, showTime = false }: { row: MyWorkRow; onOpen: (item: MyWorkItemDTO) => void; showTime?: boolean }) {
  const cls = "block w-full truncate rounded-[4px] px-1.5 py-1 text-left text-xs transition";
  if (row.kind === "task") {
    return (
      <Link href={row.href} title={`${row.task.title} · ${row.task.client.name}`} className={cn(cls, "bg-[var(--brand-50)] text-[var(--brand-700)] hover:opacity-80")}>
        {row.task.title}
      </Link>
    );
  }
  const done = row.item.status === "DONE";
  return (
    <button
      type="button"
      onClick={() => onOpen(row.item)}
      title={row.item.title}
      className={cn(cls, "bg-[var(--surface-2)] hover:bg-[var(--surface-1)]", done ? "text-[var(--text-4)] line-through" : "text-[var(--text-1)]")}
    >
      {showTime && row.time ? <span className="mr-1 tabular-nums text-[var(--text-4)]">{row.time}</span> : null}
      {row.item.title}
    </button>
  );
}
