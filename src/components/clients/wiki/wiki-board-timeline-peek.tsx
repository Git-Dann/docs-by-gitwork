"use client";

/**
 * A task's card on the Plan's Timeline (§433): what the client needs to know about one piece of
 * work without leaving the calendar. Pointing at a bar shows it; clicking a bar or a name in the
 * rail keeps it open, with "Open card" for the full detail (feedback, sign-off) where the viewer
 * may open it.
 *
 * Only fields already in the client's copy of a card are read (`forPublicBoard`), so it shows the
 * client nothing their page doesn't already carry. It renders through a portal with
 * `position: fixed`, like the Gantt's hover card (§237), so the timeline's scroller can't clip it,
 * and it stays inside the window.
 */

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { XMarkIcon } from "@heroicons/react/24/outline";
import { cn } from "@/lib/format";
import { Markdown } from "@/lib/markdown";
import { ITEM_TYPE_LABELS, isItemType } from "@/lib/tasks/product-cards";
import { SIGN_OFF_LABELS } from "@/lib/wiki-board";
import { TASK_PRIORITY_LABELS, TASK_STATUS_LABELS } from "@/types/tasks";
import type { WikiBoardCard, WikiTimelineRelease } from "@/types/wiki-board";

export interface PeekAnchor {
  /** Where to centre the card across (the pointer, or the row). */
  x: number;
  top: number;
  bottom: number;
}

export interface TimelinePeek {
  card: WikiBoardCard;
  release: WikiTimelineRelease | null;
  behind: boolean;
  anchor: PeekAnchor;
  /** Clicked: it stays until closed, and its buttons work. Pointed at only: it follows the pointer. */
  pinned: boolean;
}

const MONO = { fontFamily: "var(--font-mono)" } as const;
const WIDTH = 340;

function day(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** What kind of work it is, as the Board's chips say it. */
export function peekKind(card: WikiBoardCard): string {
  return card.isCard && isItemType(card.itemType) ? ITEM_TYPE_LABELS[card.itemType] : "Task";
}

/** The facts, in the order a client reads them. Pure, so a test can read what the card says. */
export function peekFacts(card: WikiBoardCard, release: WikiTimelineRelease | null, behind: boolean): Array<{ label: string; value: string; tone?: "late" | "good" }> {
  const facts: Array<{ label: string; value: string; tone?: "late" | "good" }> = [];
  facts.push({ label: card.people.length > 1 ? "Assignees" : "Assignee", value: card.people.length ? card.people.join(", ") : "Not assigned yet" });
  facts.push({ label: "Status", value: TASK_STATUS_LABELS[card.status] ?? card.status, tone: card.status === "DONE" ? "good" : undefined });
  if (card.signOff) facts.push({ label: "Sign-off", value: SIGN_OFF_LABELS[card.signOff], tone: card.signOff === "approved" ? "good" : undefined });
  if (release) {
    const dates = [day(release.startDate), day(release.endDate)].filter(Boolean).join(" – ");
    const name = release.version ? [release.version, release.name].filter(Boolean).join(" · ") : release.label;
    facts.push({ label: "Release", value: dates ? `${name} (${dates})` : name });
  }
  const due = day(card.dueDate);
  if (due) facts.push({ label: "Due", value: behind ? `${due}, overdue` : due, tone: behind ? "late" : undefined });
  else if (behind) facts.push({ label: "Schedule", value: "Behind schedule", tone: "late" });
  const done = day(card.doneAt);
  if (done) facts.push({ label: "Done", value: done, tone: "good" });
  if (card.estimateHours != null && card.estimateHours > 0) facts.push({ label: "Estimate", value: `${card.estimateHours}h` });
  if (card.priority && card.priority !== "MEDIUM") facts.push({ label: "Priority", value: TASK_PRIORITY_LABELS[card.priority] ?? card.priority });
  if (card.progress && card.progress.linked > 0) facts.push({ label: "Progress", value: `${card.progress.done} of ${card.progress.linked} tasks done` });
  const checklist = card.subtasks.length;
  if (checklist > 0) facts.push({ label: "Checklist", value: `${card.subtasks.filter((s) => s.done).length} of ${checklist} done` });
  if (card.dependsOn.length) facts.push({ label: "Waits on", value: card.dependsOn.map((d) => d.title).join(", ") });
  if (card.area) facts.push({ label: "Area", value: card.area });
  return facts;
}

export function TimelineCardPeek({ peek, onClose, onOpen }: { peek: TimelinePeek; onClose: () => void; onOpen?: (id: string) => void }) {
  const { card, release, behind, anchor, pinned } = peek;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const margin = 8;
    const gap = 8;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.min(Math.max(anchor.x - w / 2, margin), Math.max(margin, window.innerWidth - w - margin));
    const below = anchor.bottom + gap;
    const above = anchor.top - h - gap;
    // Below the bar when it fits, else above, else wherever keeps the most of it on screen.
    const top = below + h <= window.innerHeight - margin ? below : above >= margin ? above : Math.max(margin, window.innerHeight - h - margin);
    setPos({ left, top });
  }, [anchor, card.id]);

  // A kept-open card closes on Esc, a click elsewhere, or the page scrolling under it.
  useEffect(() => {
    if (!pinned) return;
    const inside = (t: EventTarget | null) => t instanceof Node && Boolean(ref.current?.contains(t));
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const onDown = (e: PointerEvent) => !inside(e.target) && onClose();
    const onScroll = (e: Event) => !inside(e.target) && onClose();
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [pinned, onClose]);

  if (typeof document === "undefined") return null;
  const facts = peekFacts(card, release, behind);
  return createPortal(
    <div
      ref={ref}
      role={pinned ? "dialog" : "tooltip"}
      aria-label={pinned ? card.title : undefined}
      data-timeline-peek={card.id}
      data-pinned={pinned || undefined}
      style={{ position: "fixed", left: pos?.left ?? 0, top: pos?.top ?? 0, width: WIDTH, maxWidth: "calc(100vw - 16px)", visibility: pos ? "visible" : "hidden" }}
      className={cn(
        "z-[100] flex max-h-[min(70vh,520px)] flex-col overflow-hidden rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] text-left shadow-xl",
        !pinned && "pointer-events-none",
      )}
    >
      <div className="flex items-start gap-2 border-b border-[var(--border-2)] px-3.5 pb-2.5 pt-3">
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[10px] uppercase tracking-[0.08em] text-[var(--text-4)]" style={MONO}>
            <span>{peekKind(card)}</span>
            {card.hidden ? <span>· Hidden from the plan</span> : null}
          </div>
          <p className="text-[14px] font-semibold leading-snug text-[var(--text-1)]" data-timeline-peek-title>
            {card.title}
          </p>
        </div>
        {pinned ? (
          <button type="button" className="app-button app-button-tertiary app-button-icon-sm -mr-1 -mt-0.5 shrink-0 text-[var(--text-3)]" onClick={onClose} aria-label="Close">
            <XMarkIcon className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
        <dl className="grid grid-cols-[88px_1fr] gap-x-3 gap-y-1.5 text-[12px]">
          {facts.map((f) => (
            <Fact key={f.label} label={f.label} tone={f.tone}>
              {f.value}
            </Fact>
          ))}
        </dl>

        <Section label="Acceptance criteria">
          {card.acceptanceCriteria ? (
            <div className="text-[13px] text-[var(--text-2)]" data-timeline-peek-criteria>
              <Markdown compact>{card.acceptanceCriteria}</Markdown>
            </div>
          ) : (
            <p className="text-[12px] text-[var(--text-4)]">None written yet.</p>
          )}
        </Section>

        {card.description ? (
          <Section label="Description">
            <div className="line-clamp-6 text-[13px] text-[var(--text-2)]">
              <Markdown compact>{card.description}</Markdown>
            </div>
          </Section>
        ) : null}
      </div>

      {pinned && onOpen ? (
        <div className="flex justify-end border-t border-[var(--border-2)] px-3.5 py-2.5">
          <button
            type="button"
            className="app-button app-button-secondary app-button-sm"
            onClick={() => {
              onClose();
              onOpen(card.id);
            }}
          >
            Open card
          </button>
        </div>
      ) : null}
    </div>,
    document.body,
  );
}

function Fact({ label, tone, children }: { label: string; tone?: "late" | "good"; children: ReactNode }) {
  return (
    <>
      <dt className="text-[var(--text-4)]">{label}</dt>
      <dd className={cn("min-w-0 break-words", tone === "late" ? "font-medium text-red-700" : tone === "good" ? "text-emerald-700" : "text-[var(--text-1)]")}>{children}</dd>
    </>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="mt-3 border-t border-[var(--border-2)] pt-3">
      <p className="mb-1 text-[10px] font-medium uppercase tracking-[0.08em] text-[var(--text-4)]" style={MONO}>
        {label}
      </p>
      {children}
    </div>
  );
}
