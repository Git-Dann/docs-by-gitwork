"use client";

/**
 * My work in the Desk drawer (§282): quick add and today's own to-dos, nothing more. The full
 * list, with room for twenty things, is the My work page; this is for jotting one down and
 * ticking one off without leaving where you are.
 */

import { useEffect, useRef, useState } from "react";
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
 * The Desk header's clipboard button. A quick-add popover (Dec 2026) — click to jot a to-do
 * straight onto My work without leaving the page, tick a couple off, or open the full list.
 * (It used to just navigate to /app/my-work.)
 */
export function DeskMyWorkLink() {
  const [menuOpen, setMenuOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const work = useMyWork();
  const update = useUpdateMyWorkItem();

  // Click-outside + Escape close the popover (same as the notification bell).
  useEffect(() => {
    if (!menuOpen) return;
    function onDoc(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setMenuOpen(false);
    }
    function onEsc(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onEsc);
    };
  }, [menuOpen]);

  if (work.isError) return null;

  const today = localToday();
  const lists = work.data?.lists ?? [];
  // /desk items (SLACK) live under "Needs you today", not here.
  const mine = (work.data?.items ?? []).filter((i) => i.source !== "SLACK");
  const openItems = rowsForView({ kind: "today" }, mine, [], today, { includeTasks: false }).open;
  const count = openItems.length;
  const badge = count > 9 ? "9+" : String(count);
  const shown = openItems.slice(0, 5);

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setMenuOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label={count > 0 ? `My work, ${count} for today` : "My work"}
        title="My work — quick add"
        className={cn(
          "relative rounded-[6px] p-1.5 transition hover:bg-[var(--surface-1)]",
          menuOpen
            ? "bg-[var(--surface-1)] text-[var(--text-1)]"
            : "text-[var(--text-3)] hover:text-[var(--text-1)]",
        )}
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
      </button>

      {menuOpen ? (
        <div
          role="menu"
          aria-label="My work"
          className="absolute right-0 top-full z-50 mt-2 w-80 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] shadow-xl"
        >
          <div className="flex items-center justify-between border-b border-[var(--border-2)] px-3 py-2">
            <span
              className="text-[11px] uppercase tracking-[1.2px] text-[var(--text-4)]"
              style={{ fontFamily: "var(--font-mono)" }}
            >
              My work · today
            </span>
            <Link
              href="/app/my-work"
              onClick={() => setMenuOpen(false)}
              className="text-[11px] text-[var(--brand-700)] hover:underline"
            >
              Open →
            </Link>
          </div>
          <div className="p-3">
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
                      <span className="min-w-0 flex-1 break-words text-sm text-[var(--text-1)]">
                        {r.item.title}
                      </span>
                    </li>
                  ) : null,
                )}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-[var(--text-4)]">
                Nothing for today yet — jot one above.
              </p>
            )}
            {count > shown.length ? (
              <Link
                href="/app/my-work"
                onClick={() => setMenuOpen(false)}
                className="mt-2 inline-block text-xs text-[var(--brand-700)] hover:underline"
              >
                {count - shown.length} more in My work
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
