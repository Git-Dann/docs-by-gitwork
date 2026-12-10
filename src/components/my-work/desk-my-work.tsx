"use client";

/**
 * My work in the Desk drawer (§282): quick add and today's own to-dos, nothing more. The full
 * list, with room for twenty things, is the My work page; this is for jotting one down and
 * ticking one off without leaving where you are.
 */

import Link from "next/link";
import { ClipboardDocumentListIcon } from "@heroicons/react/24/outline";
import { cn } from "@/lib/format";
import { useMyWork, useUpdateMyWorkItem } from "@/hooks/use-my-work";
import { localToday, rowsForView } from "@/lib/my-work/views";
import { EditorialRow, Stamp } from "@/components/desk/desk-shared";
import { QuickAdd } from "./my-work";

const SHOWN = 6;

export function DeskMyWork() {
  const work = useMyWork();
  const update = useUpdateMyWorkItem();
  // Not for someone who can't have it (a guest, or a "view as" preview): the API says no.
  if (work.isError) return null;

  const today = localToday();
  const lists = work.data?.lists ?? [];
  // What someone sent with /desk shows under "Needs you today" instead, not twice.
  const mine = (work.data?.items ?? []).filter((i) => i.source !== "SLACK");
  const open = rowsForView({ kind: "today" }, mine, [], today, { includeTasks: false }).open;
  const shown = open.slice(0, SHOWN);

  return (
    <EditorialRow title="My work" caption="Your own to-dos for today. Only you see them." count={open.length} stamp={<Stamp label="My work" href="/app/my-work" />}>
      <QuickAdd view={{ kind: "today" }} lists={lists} today={today} compact />
      {shown.length > 0 ? (
        <ul className="mt-3 space-y-1.5">
          {shown.map((r) =>
            r.kind === "item" ? (
              <li key={r.key} className="flex items-start gap-2.5">
                <button
                  type="button"
                  aria-label={`Mark “${r.item.title}” done`}
                  onClick={() => update.mutate({ id: r.item.id, patch: { status: "DONE", today } })}
                  className="mt-0.5 size-4 shrink-0 rounded-[4px] border border-[var(--border-1)] transition hover:border-[var(--brand-500)]"
                />
                <span className="min-w-0 flex-1 break-words text-sm text-[var(--text-1)]">{r.item.title}</span>
                {r.item.dueTime || (r.item.dueDate && r.item.dueDate < today) ? (
                  <span
                    className={cn(
                      "shrink-0 text-[11px]",
                      r.item.dueDate && r.item.dueDate < today ? "text-[var(--danger-500)]" : "text-[var(--text-4)]",
                    )}
                    style={{ fontFamily: "var(--font-mono)" }}
                  >
                    {r.item.dueDate && r.item.dueDate < today ? "late" : r.item.dueTime}
                  </span>
                ) : null}
              </li>
            ) : null,
          )}
        </ul>
      ) : null}
      {open.length > SHOWN ? (
        <Link href="/app/my-work" className="mt-2 inline-block text-xs text-[var(--brand-700)] hover:underline">
          {open.length - SHOWN} more in My work
        </Link>
      ) : null}
    </EditorialRow>
  );
}

/**
 * The Desk header's clipboard button, which used to open a popover of 7-day reminders. Those are
 * My work now (§282), so it opens My work, with today's open count on it.
 */
export function DeskMyWorkLink() {
  const work = useMyWork();
  if (work.isError) return null;
  const today = localToday();
  const count = rowsForView({ kind: "today" }, work.data?.items ?? [], [], today, { includeTasks: false }).open.length;
  const badge = count > 9 ? "9+" : String(count);
  return (
    <Link
      href="/app/my-work"
      aria-label={count > 0 ? `My work, ${count} for today` : "My work"}
      title="My work"
      className="relative shrink-0 rounded-[6px] p-1.5 text-[var(--text-3)] transition hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]"
    >
      <ClipboardDocumentListIcon className="h-5 w-5" aria-hidden />
      {count > 0 ? (
        <span
          className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--brand-600)] px-1 text-[10px] font-medium leading-none text-white"
          style={{ fontFamily: "var(--font-mono)" }}
        >
          {badge}
        </span>
      ) : null}
    </Link>
  );
}
