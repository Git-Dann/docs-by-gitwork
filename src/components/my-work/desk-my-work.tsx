"use client";

/**
 * My work in the Desk drawer (§282): quick add and today's own to-dos, nothing more. The full
 * list, with room for twenty things, is the My work page; this is for jotting one down and
 * ticking one off without leaving where you are.
 */

import Link from "next/link";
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
  const open = rowsForView({ kind: "today" }, work.data?.items ?? [], [], today, { includeTasks: false }).open;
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
                  onClick={() => update.mutate({ id: r.item.id, patch: { status: "DONE" } })}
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
