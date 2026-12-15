"use client";

import Link from "next/link";
import { ArrowTopRightOnSquareIcon } from "@heroicons/react/24/outline";
import { useNeedsYou } from "@/hooks/use-desk";
import { SOURCE_LABEL, type NeedsYouItem } from "@/lib/needs-you";
import { cn } from "@/lib/format";
import { EditorialRow, DeskEmpty, DeskSkeleton } from "./desk-shared";

/** A peek, not a second inbox: the top few, then the page. */
const PEEK = 4;

/**
 * Needs you, as a peek on the Desk (§365). There is one inbox: this reads the same list as HQ and
 * /app/inbox, Slack @mentions and lead follow-ups included, and snoozing or dismissing happens
 * there. It replaced the Desk's own "Needs you today", which kept a separate list of mentions
 * with dismissals stored in the browser.
 */
export function DeskNeedsYou() {
  const { data, isPending, isError } = useNeedsYou();
  const open = (data?.items ?? []).filter((i) => !i.hold);
  const shown = open.slice(0, PEEK);

  return (
    <EditorialRow
      title="Needs you"
      count={data ? open.length : undefined}
      caption="The top of your inbox. Snooze and dismiss from the full list."
    >
      {isPending ? (
        <DeskSkeleton />
      ) : isError ? (
        <DeskEmpty>Couldn&apos;t load Needs you just now.</DeskEmpty>
      ) : shown.length === 0 ? (
        <DeskEmpty>Nothing needs you.</DeskEmpty>
      ) : (
        <ul className="divide-y divide-[var(--border-2)]">
          {shown.map((item) => (
            <PeekRow key={item.id} item={item} />
          ))}
        </ul>
      )}
      <div className="mt-3 flex justify-end">
        <Link
          href="/app/inbox"
          className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--brand-700)] transition hover:text-[var(--brand-800)]"
        >
          {open.length > PEEK ? `All ${open.length} in Needs you` : "Open Needs you"}
        </Link>
      </div>
    </EditorialRow>
  );
}

function PeekRow({ item }: { item: NeedsYouItem }) {
  const external = /^https?:\/\//.test(item.href);
  const body = (
    <>
      <span
        aria-hidden
        className={cn(
          "mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full",
          item.severity === "critical"
            ? "bg-[var(--danger-500)]"
            : item.severity === "warn"
              ? "bg-[var(--warning-500)]"
              : "bg-[var(--text-4)]",
        )}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-[var(--text-1)]">{item.title}</span>
        <span className="block truncate font-mono text-[11px] uppercase tracking-[0.6px] text-[var(--text-4)]">
          {[SOURCE_LABEL[item.source], item.clientName].filter(Boolean).join(" · ")}
        </span>
      </span>
      {external ? (
        <ArrowTopRightOnSquareIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-4)] transition group-hover:text-[var(--brand-600)]" />
      ) : null}
    </>
  );
  return (
    <li className="py-2.5">
      {external ? (
        <a href={item.href} target="_blank" rel="noopener noreferrer" className="group flex min-w-0 items-start gap-2.5">
          {body}
        </a>
      ) : (
        <Link href={item.href} className="group flex min-w-0 items-start gap-2.5">
          {body}
        </Link>
      )}
    </li>
  );
}
