"use client";

/**
 * Recordings (§449): everything you've recorded on the Foundry OS phone app. The list on the left,
 * the one you picked on the right; on a phone the notes replace the list, with a way back at the
 * top. Only yours, until you file one under a client. The chosen one is in the address (`?r=`), so
 * a recording can be bookmarked and the browser's Back works.
 */

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { DevicePhoneMobileIcon, FolderIcon, LockClosedIcon, MicrophoneIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { SkeletonRows } from "@/components/ui/motion/skeleton";
import { StatusDot } from "@/components/ui/motion/status-dot";
import { Pager } from "@/components/ui/pager";
import { Segmented } from "@/components/ui/segmented";
import { useRecordings } from "@/hooks/use-recordings";
import { cn, formatDate } from "@/lib/format";
import { clock, filterRecordings, recordingState, type RecordingFilter } from "@/lib/recordings";
import type { RecordingRow } from "@/types/recordings";
import { RecordingNotes } from "./recording-notes";

const PAGE_SIZE = 12;

export function Recordings() {
  const { data, error, isPending, refetch } = useRecordings();
  const router = useRouter();
  const pathname = usePathname();
  const picked = useSearchParams().get("r");
  const [filter, setFilter] = useState<RecordingFilter>("all");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);

  if (isPending)
    return (
      <div className="widget-card p-4">
        <SkeletonRows count={6} />
      </div>
    );
  if (error || !data)
    return (
      <div className="app-card rounded-[10px] p-5 text-sm text-[var(--text-2)]">
        <p>{error instanceof Error ? error.message : "Your recordings couldn't be loaded."}</p>
        <Button className="mt-3" onClick={() => void refetch()}>
          Try again
        </Button>
      </div>
    );
  if (data.recordings.length === 0) return <NoRecordings />;

  const rows = filterRecordings(data.recordings, filter, query);
  const shown = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  // Beside the list, the first one is open to begin with. On a phone, nothing is until it's tapped.
  const open = picked ?? shown[0]?.id ?? null;
  const filed = data.recordings.filter((r) => r.client).length;
  const go = (id: string | null) => router.push(id ? `${pathname}?r=${encodeURIComponent(id)}` : (pathname ?? "/app/recordings"), { scroll: false });

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
      <section className={cn("widget-card min-w-0", picked && "hidden lg:block")}>
        <div className="space-y-3 border-b border-[var(--border-1)] p-3">
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
            placeholder="Search your recordings"
            aria-label="Search your recordings"
            className="app-input w-full"
          />
          <Segmented
            label="Show"
            value={filter}
            onChange={(f) => {
              setFilter(f);
              setPage(0);
            }}
            options={[
              { value: "all", label: "All", count: data.recordings.length },
              { value: "unfiled", label: "Private", count: data.recordings.length - filed },
              { value: "filed", label: "Filed", count: filed },
            ]}
          />
        </div>
        {shown.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-[var(--text-4)]">{query ? `Nothing matches "${query}".` : filter === "filed" ? "Nothing is filed under a client yet." : "Every recording is filed under a client."}</p>
        ) : (
          <ul className="divide-y divide-[var(--border-1)]">
            {shown.map((r, i) => (
              <li key={r.id} className="motion-rise" style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }}>
                <Row recording={r} on={r.id === open} onOpen={() => go(r.id)} />
              </li>
            ))}
          </ul>
        )}
        {rows.length > PAGE_SIZE ? (
          <div className="border-t border-[var(--border-1)] p-3">
            <Pager page={page} pageSize={PAGE_SIZE} total={rows.length} onPage={setPage} label="Recordings" />
          </div>
        ) : null}
      </section>

      <div className={cn("min-w-0", !picked && "hidden lg:block")}>
        {open ? <RecordingNotes key={open} id={open} clients={data.clients} onBack={() => go(null)} /> : null}
      </div>
    </div>
  );
}

function Row({ recording: r, on, onOpen }: { recording: RecordingRow; on: boolean; onOpen: () => void }) {
  const state = recordingState(r.status);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={on ? "true" : undefined}
      className={cn("relative flex w-full items-start gap-3 px-3 py-3 text-left transition-colors", "hover:bg-[var(--surface-1)]", on && "lg:bg-[var(--surface-1)]")}
    >
      {on ? <span aria-hidden className="absolute inset-y-0 left-0 hidden w-[3px] bg-[var(--brand-600)] lg:block" /> : null}
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--brand-50)] text-[var(--brand-600)]">
        <MicrophoneIcon className="h-4 w-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium text-[var(--text-1)]">{r.title}</span>
        <span className="widget-timestamp mt-0.5 block truncate">
          {formatDate(r.startedAt)}
          {r.durationMs ? ` · ${clock(r.durationMs / 1000)}` : ""}
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-3)]">
          <span className="inline-flex items-center gap-1.5">
            <StatusDot tone={state.tone} motion={state.working ? "pulse" : "none"} size="xs" />
            {state.label}
          </span>
          <span className="inline-flex min-w-0 items-center gap-1">
            {r.client ? <FolderIcon className="h-3 w-3 shrink-0" aria-hidden /> : <LockClosedIcon className="h-3 w-3 shrink-0" aria-hidden />}
            <span className="truncate">{r.client?.name ?? "Only you"}</span>
          </span>
        </span>
      </span>
    </button>
  );
}

function NoRecordings() {
  return (
    <div className="widget-card motion-rise flex flex-col items-center gap-3 px-6 py-14 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-[10px] bg-[var(--brand-50)] text-[var(--brand-600)]">
        <DevicePhoneMobileIcon className="h-6 w-6" aria-hidden />
      </span>
      <h2 className="text-lg text-[var(--text-1)]" style={{ fontFamily: "var(--font-display)" }}>
        No recordings yet
      </h2>
      <p className="max-w-md text-sm text-[var(--text-3)]">
        Record something in the Foundry OS app on your phone and send it. The transcript, summary and action items show up here, and only you can see them.
      </p>
      <p className="max-w-md text-xs text-[var(--text-4)]">Recorded something already? Open it on the phone: its Transcript card says whether it has been sent.</p>
    </div>
  );
}
