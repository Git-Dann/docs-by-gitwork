"use client";

/**
 * The rail down the side of a sectioned dialog (§351, shared since §389): Edit client, a role's
 * access, and Developers on a client all pick one short section at a time from it, so the pane
 * beside it keeps one height and nothing scrolls the whole dialog. A column from a tablet up, a
 * row of chips along the top on a phone.
 */

import type { ComponentType, ReactNode, SVGProps } from "react";
import { cn } from "@/lib/format";

export interface RailItem<Id extends string = string> {
  id: Id;
  label: string;
  /** A line under the label, from a tablet up. */
  hint?: ReactNode;
  icon?: ComponentType<SVGProps<SVGSVGElement>>;
  /** A count or status on the right, e.g. "6 of 6". */
  badge?: ReactNode;
  /** Shown faded, e.g. a group a search found nothing in. Still selectable. */
  muted?: boolean;
}

export function SectionRail<Id extends string>({
  items,
  active,
  onSelect,
  label,
  className,
  footer,
}: {
  items: readonly RailItem<Id>[];
  active: Id;
  onSelect: (id: Id) => void;
  /** What the rail picks between, for a screen reader. */
  label: string;
  className?: string;
  /** Anything under the items on a tablet up, e.g. a note. */
  footer?: ReactNode;
}) {
  return (
    <nav
      aria-label={label}
      className={cn(
        "flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--border-2)] px-3 py-2 sm:w-56 sm:flex-col sm:overflow-y-auto sm:border-b-0 sm:border-r sm:px-3 sm:py-4",
        className,
      )}
    >
      {items.map((s) => {
        const on = s.id === active;
        const Icon = s.icon;
        return (
          <button
            key={s.id}
            type="button"
            onClick={(e) => {
              onSelect(s.id);
              // On a phone the rail is a row that scrolls: bring the chosen tab fully into view.
              e.currentTarget.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "smooth" });
            }}
            aria-current={on ? "true" : undefined}
            className={cn(
              "flex shrink-0 items-center gap-2.5 rounded-[8px] px-3 py-2 text-left transition",
              on ? "bg-[var(--brand-50)] text-[var(--brand-700)]" : "text-[var(--text-2)] hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]",
              s.muted && !on && "opacity-45",
            )}
          >
            {Icon ? <Icon aria-hidden className="h-4 w-4 shrink-0" /> : null}
            <span className="min-w-0 flex-1">
              <span className="block whitespace-nowrap text-[13px] font-medium sm:truncate">{s.label}</span>
              {s.hint ? (
                <span className={cn("hidden truncate text-[11px] sm:block", on ? "text-[var(--brand-600)]" : "text-[var(--text-4)]")}>{s.hint}</span>
              ) : null}
            </span>
            {s.badge !== undefined && s.badge !== null ? (
              <span className={cn("shrink-0 text-[11px] tabular-nums", on ? "text-[var(--brand-600)]" : "text-[var(--text-4)]")}>{s.badge}</span>
            ) : null}
          </button>
        );
      })}
      {footer ? <div className="mt-auto hidden px-3 pt-3 sm:block">{footer}</div> : null}
    </nav>
  );
}
