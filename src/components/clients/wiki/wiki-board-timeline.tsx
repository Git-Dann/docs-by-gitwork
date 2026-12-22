"use client";

/**
 * The Plan's Timeline: each version as a bar on a calendar, its cards beneath it, like the
 * planning site Big Wedge used before Foundry. Same cards and filters as the Board; clicking a
 * card opens the same detail (feedback, sign-off).
 *
 * **One row per version (§214).** Releases that share a version are one row: Wedge's v2.0.4 is
 * four week-long sessions, and they were four rows whose labels were cut off before the only part
 * that told them apart. A version with one release is just that release. A version with several
 * lists them inside it, each with its own bar, dates and editor.
 *
 * **Everyone edits the same way.** The client on their link and the team on the internal wiki get
 * the same controls: add a release, edit one (version, name, dates), hide it, drag a card into
 * another release, hide a card. What each may do is the caller's to pass in.
 *
 * One scroller holds the header and every row (.widget-card is overflow: hidden, §45.2), and the
 * name rail sticks to the left while the calendar scrolls under it. The maths is in
 * src/lib/wiki-board-timeline.ts.
 */

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { BugAntIcon, CalendarDaysIcon, CheckIcon, ChevronRightIcon, ExclamationTriangleIcon, EyeIcon, EyeSlashIcon } from "@heroicons/react/24/outline";
import { Popover, PopoverButton, PopoverPanel } from "@headlessui/react";
import { DndContext, KeyboardSensor, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { menuPanel } from "@/components/ui/menu-styles";
import { cn } from "@/lib/format";
import { Segmented } from "@/components/ui/segmented";
import { ITEM_TYPE_LABELS, isItemType } from "@/lib/tasks/product-cards";
import {
  approvedOpenByRelease,
  cardBehind,
  combinedState,
  dayOf,
  initialScrollLeft,
  quarterBands,
  releasePercent,
  releaseState,
  requestsByRelease,
  spanX,
  timelineCounts,
  timelineColumns,
  timelineGroups,
  timelineRange,
  todayX,
  versionRows,
  versionSpan,
  waitingCount,
  type ReleaseState,
  type TimelineScale,
} from "@/lib/wiki-board-timeline";
import type { BoardReleaseForm } from "@/hooks/use-wiki-board";
import { SIGN_OFF_LABELS } from "@/lib/wiki-board";
import { STAGE_LABEL } from "@/lib/wiki-request-stage";
import type { WikiBoardCard, WikiBoardRelease, WikiBoardRequest } from "@/types/wiki-board";
import { TimelineCardPeek, type PeekAnchor, type TimelinePeek } from "@/components/clients/wiki/wiki-board-timeline-peek";

/** Show a card's details (§433): pointed at (`pinned` false) or clicked (true). Null clears a pointed-at one. */
type PeekFn = (card: WikiBoardCard, release: WikiBoardRelease | null, behind: boolean, anchor: PeekAnchor | null, pinned: boolean) => void;

/** The sign-off chip on a Timeline row, short to fit (§234). */
const SIGN_OFF_SHORT = { approved: "Approved", go_ahead: "Go ahead", changes_requested: "Changes" } as const;

const MONO = { fontFamily: "var(--font-mono)" } as const;
const HEADER_H = 56;
const ROW_H = 40;

/** The bar and rail tones per card type: the same families as the type chips on the Board. */
export const BAR_TONE: Record<string, string> = {
  feature: "border-blue-200 bg-blue-50 text-blue-700",
  subitem: "border-[var(--border-2)] bg-[var(--surface-1)] text-[var(--text-2)]",
  bug: "border-red-200 bg-red-50 text-red-700",
  feedback: "border-amber-200 bg-amber-50 text-amber-700",
};
const RAIL_TONE: Record<string, string> = {
  feature: "text-[var(--text-1)]",
  subitem: "text-[var(--text-2)]",
  bug: "text-red-700",
  feedback: "text-amber-700",
};
export const DEV_TONE = "border-[var(--border-2)] bg-[var(--surface-1)] text-[var(--text-3)]";

function typeKey(c: WikiBoardCard): string {
  return c.isCard && isItemType(c.itemType) ? c.itemType : "dev";
}

function shortDate(iso: string | null): string | null {
  return iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : null;
}

/** What a release row's bar is drawn from: one release, or a version's parts put together. */
interface BarSource {
  startDate: string | null;
  endDate: string | null;
  cards: number;
  done: number;
}

type Row =
  | { kind: "version"; key: string; title: string; version: string | null; name: string | null; single: WikiBoardRelease | null; parts: number; bar: BarSource | null; state: ReleaseState; waiting: number; hidden: boolean; count: number; dropId: string | null }
  | { kind: "part"; key: string; release: WikiBoardRelease; state: ReleaseState; waiting: number; count: number }
  | { kind: "card"; card: WikiBoardCard; release: WikiBoardRelease | null; nested: boolean }
  | { kind: "request"; request: WikiBoardRequest; release: WikiBoardRelease; nested: boolean };

/** A request's tone on the Timeline (§239): the same families as the cards it would become. */
const REQUEST_RAIL_TONE: Record<WikiBoardRequest["type"], string> = {
  BUG: "text-red-700",
  FEEDBACK: "text-amber-700",
  TASK: "text-[var(--text-1)]",
  DESIGN: "text-[var(--text-1)]",
};
const REQUEST_BAR_TONE: Record<WikiBoardRequest["type"], string> = {
  BUG: BAR_TONE.bug,
  FEEDBACK: BAR_TONE.feedback,
  TASK: BAR_TONE.feature,
  DESIGN: BAR_TONE.feature,
};

const dropKey = (releaseId: string | null) => `rel:${releaseId ?? "none"}`;

export interface TimelineEditing {
  /** Edit a release: version, name, dates. Absent, releases are read-only here. */
  onSaveRelease?: (release: WikiBoardRelease, patch: Partial<BoardReleaseForm>) => Promise<void>;
  /** Hide a release from the timeline, or put it back (§179). Its cards stay on the Board. */
  onSetHidden?: (release: WikiBoardRelease, hidden: boolean) => Promise<void>;
  /** Add a release (§214). */
  onAddRelease?: (input: BoardReleaseForm) => Promise<void>;
  /** Move a card into another release, by dragging it there (null = no release). */
  onMoveCard?: (card: WikiBoardCard, releaseId: string | null) => Promise<void>;
  /** Whether this viewer may move this card. */
  canMoveCard?: (card: WikiBoardCard) => boolean;
  /** Hide a card from the Plan, or put it back (§214). */
  onHideCard?: (card: WikiBoardCard, hidden: boolean) => Promise<void>;
  /** Whether this viewer may hide this card (the client may hide a dev task they can see). */
  canHideCard?: (card: WikiBoardCard) => boolean;
}

export function WikiBoardTimeline({
  cards,
  releases,
  readOnly,
  onOpen,
  searching = false,
  filtered = false,
  showHidden = false,
  editing = {},
  requests = [],
  onOpenRequest,
}: {
  /** The cards in view, already filtered the way the Board is (hidden cards included only when shown). */
  cards: WikiBoardCard[];
  releases: WikiBoardRelease[];
  /** A card the viewer can see but not open (the team's dev tasks, for the client). */
  readOnly: (card: WikiBoardCard) => boolean;
  onOpen: (id: string) => void;
  /** A search is on: every release opens, so a match is never hidden inside a folded one. */
  searching?: boolean;
  /** A search or filter is on: only releases holding a match show, not empty ones. */
  filtered?: boolean;
  /** "Show hidden" is ticked on the Plan: hidden releases show here too, dimmed. */
  showHidden?: boolean;
  editing?: TimelineEditing;
  /** Requests with a release (§239), already filtered the way the cards are. */
  requests?: WikiBoardRequest[];
  /** Open a request on the Requests page. Absent, request rows are read-only. */
  onOpenRequest?: (id: string) => void;
}) {
  const [scale, setScale] = useState<TimelineScale>("weeks");
  const today = useMemo(() => dayOf(new Date()), []);
  // Completed releases are out of the way by default; "Behind only" shows just what's late.
  const [showCompleted, setShowCompleted] = useState(false);
  const [onlyBehind, setOnlyBehind] = useState(false);
  // Approved cards are signed off, so they're out of the way unless asked for.
  const [showApproved, setShowApproved] = useState(false);
  // A task's card (§433): shown while a bar is pointed at, kept open when a task is clicked.
  const [peek, setPeek] = useState<TimelinePeek | null>(null);
  const onPeek: PeekFn = (card, release, behind, anchor, pinned) =>
    setPeek((cur) => {
      if (!anchor) return cur && !cur.pinned ? null : cur; // the pointer left a bar: a kept card stays
      if (!pinned && cur?.pinned) return cur; // pointing elsewhere doesn't replace a kept card
      return { card, release, behind, anchor, pinned };
    });
  const closePeek = () => setPeek(null);
  const approvedOpen = useMemo(() => approvedOpenByRelease(cards), [cards]);
  const stateOf = (r: WikiBoardRelease) => releaseState(r, today, approvedOpen.get(r.id) ?? 0);
  const counts = useMemo(() => timelineCounts(cards, releases, today), [cards, releases, today]);
  const shownRequests = useMemo(
    () => requestsByRelease(requests, new Set(cards.map((c) => c.id)), { showCompleted, onlyBehind }),
    [requests, cards, showCompleted, onlyBehind],
  );
  const groups = useMemo(
    () =>
      timelineGroups(cards, releases, {
        today,
        showCompleted,
        showApproved,
        onlyBehind,
        showHidden,
        showEmpty: !filtered && !searching,
        requestReleaseIds: new Set(shownRequests.keys()),
      }),
    [cards, releases, today, showCompleted, showApproved, onlyBehind, showHidden, filtered, searching, shownRequests],
  );
  const versions = useMemo(() => versionRows(groups), [groups]);
  // The calendar spans the releases shown, so hiding finished ones brings it closer to today.
  const shownReleases = useMemo(() => groups.flatMap((g) => (g.release ? [g.release] : [])), [groups]);
  const range = useMemo(() => timelineRange(shownReleases, today, scale), [shownReleases, today, scale]);
  const columns = useMemo(() => timelineColumns(range, scale), [range, scale]);
  const quarters = useMemo(() => quarterBands(range, scale), [range, scale]);
  const width = columns.reduce((w, c) => w + c.width, 0);
  const nowX = todayX(today, range, scale);

  // Versions that finished more than a week ago start folded, so the open work is what you see.
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    const ended = new Set<string>();
    for (const v of versionRows(timelineGroups(cards, releases))) {
      const span = versionSpan(v.parts.map((p) => p.release!));
      if (v.version && span.endDate && dayOf(span.endDate) < today - 7) ended.add(v.key);
    }
    return ended;
  });
  const toggle = (key: string) =>
    setCollapsed((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const allFolded = versions.length > 0 && versions.every((v) => collapsed.has(v.key));
  // Searching opens every release: a folded release hid "Big Wedge Handicap Calculation" from a
  // search for "handicap" (Dan, Nov 2026). Folding by hand still works while searching.
  useEffect(() => {
    if (searching) setCollapsed(new Set());
  }, [searching]);

  const scroller = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const scrollToToday = () => {
    const el = scroller.current;
    if (!el || nowX === null) return;
    el.scrollLeft = initialScrollLeft(nowX, el.clientWidth - (rail.current?.offsetWidth ?? 0));
  };
  // Open on today: on first show, and whenever the scale or the span of the calendar changes.
  useLayoutEffect(scrollToToday, [scale, range.start]); // eslint-disable-line react-hooks/exhaustive-deps
  const hasRows = versions.length > 0;
  useEffect(() => {
    // A view that mounts before it has a width (a hidden tab, the board still loading) can't be
    // scrolled yet. Scroll the first time it has one, then stop watching.
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    if (el.clientWidth > 0) scrollToToday();
    const ro = new ResizeObserver(() => {
      if (el.clientWidth > 0) {
        scrollToToday();
        ro.disconnect();
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasRows]); // eslint-disable-line react-hooks/exhaustive-deps

  // Rows, flattened, so the rail and the calendar render the same list in the same order.
  const rows: Row[] = [];
  for (const v of versions) {
    const open = !collapsed.has(v.key);
    if (!v.version) {
      rows.push({ kind: "version", key: v.key, title: "No release", version: null, name: null, single: null, parts: 0, bar: null, state: "open", waiting: 0, hidden: false, count: v.loose.length, dropId: dropKey(null) });
      if (open) for (const c of v.loose) rows.push({ kind: "card", card: c, release: null, nested: false });
      continue;
    }
    const parts = v.parts.map((p) => p.release!);
    const single = parts.length === 1 ? parts[0] : null;
    const states = parts.filter((p) => !p.hidden || parts.every((q) => q.hidden)).map(stateOf);
    const span = versionSpan(parts);
    const reqs = (r: WikiBoardRelease) => shownRequests.get(r.id) ?? [];
    const count = v.parts.reduce((n, p) => n + p.cards.length + reqs(p.release!).length, 0);
    rows.push({
      kind: "version",
      key: v.key,
      title: single ? single.label : `${v.version} · ${parts.length} parts`,
      version: v.version,
      name: single ? (single.name ?? nameFromLabel(single)) : null,
      single,
      parts: parts.length,
      bar: span.startDate || span.endDate ? span : null,
      state: combinedState(states),
      waiting: parts.reduce((n, p) => n + waitingCount(p, approvedOpen.get(p.id) ?? 0), 0),
      hidden: span.hidden,
      count,
      dropId: single ? dropKey(single.id) : null,
    });
    if (!open) continue;
    for (const p of v.parts) {
      const r = p.release!;
      if (!single) rows.push({ kind: "part", key: `p:${r.id}`, release: r, state: stateOf(r), waiting: waitingCount(r, approvedOpen.get(r.id) ?? 0), count: p.cards.length + reqs(r).length });
      for (const c of p.cards) rows.push({ kind: "card", card: c, release: r, nested: !single });
      for (const q of reqs(r)) rows.push({ kind: "request", request: q, release: r, nested: !single });
    }
  }

  // Drag a card onto a release (or "No release") to move it there.
  const dndId = useId();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));
  const canMove = (c: WikiBoardCard) => Boolean(editing.onMoveCard && editing.canMoveCard?.(c));
  function onDragEnd(e: DragEndEvent) {
    const card = cards.find((c) => c.id === e.active.id);
    const over = typeof e.over?.id === "string" ? e.over.id : null;
    if (!card || !over?.startsWith("rel:") || !editing.onMoveCard) return;
    const to = over.slice(4) === "none" ? null : over.slice(4);
    if ((card.release?.id ?? null) === to) return;
    void editing.onMoveCard(card, to);
  }

  const toggleClass =
    "inline-flex h-8 cursor-pointer items-center gap-2 rounded-[6px] border border-[var(--border-2)] px-2.5 text-[12px] text-[var(--text-2)] hover:bg-[var(--surface-1)]";
  const filters = (
    <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
      {counts.behind ? (
        <button
          type="button"
          aria-pressed={onlyBehind}
          onClick={() => setOnlyBehind((v) => !v)}
          className={cn(
            "app-button app-button-sm h-8 border",
            onlyBehind ? "border-red-600 bg-red-600 text-white" : "border-red-200 bg-red-50 text-red-700 hover:bg-red-100",
          )}
          title={onlyBehind ? "Show everything again" : "Show only what's behind schedule"}
          data-timeline-behind-filter
        >
          <ExclamationTriangleIcon className="h-4 w-4" />
          {counts.behind} behind schedule
        </button>
      ) : null}
      <label className={toggleClass} title="Cards the client approved that are also done. Approved cards still to do always show.">
        <input type="checkbox" checked={showApproved} onChange={(e) => setShowApproved(e.target.checked)} data-timeline-show-approved />
        Show approved{counts.approved ? ` (${counts.approved})` : ""}
      </label>
      <label className={toggleClass}>
        <input type="checkbox" checked={showCompleted} onChange={(e) => setShowCompleted(e.target.checked)} data-timeline-show-completed />
        Show completed{counts.completed ? ` (${counts.completed})` : ""}
      </label>
    </div>
  );
  if (!versions.length) {
    return (
      <div className="space-y-3" data-board-timeline>
        <div className="flex flex-wrap items-center gap-2">
          {filters}
        </div>
        <p className="py-8 text-center text-[13px] text-[var(--text-4)]">
          {onlyBehind
            ? "Nothing is behind schedule."
            : counts.completed && !showCompleted
              ? "Everything here is complete. Tick Show completed to see it."
              : counts.hidden && !showHidden
                ? "Every release here is hidden. Tick Show hidden to see them."
                : "Nothing to show on the timeline."}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3" data-board-timeline>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          label="Scale"
          className="h-8"
          value={scale}
          onChange={setScale}
          options={[
            { value: "weeks", label: "Weeks" },
            { value: "months", label: "Months" },
          ]}
        />
        <button type="button" className="app-button app-button-secondary app-button-sm h-8" onClick={scrollToToday} disabled={nowX === null}>
          Today
        </button>
        <button
          type="button"
          className="app-button app-button-secondary app-button-sm h-8"
          onClick={() => setCollapsed(allFolded ? new Set() : new Set(versions.map((v) => v.key)))}
        >
          {allFolded ? "Expand all" : "Collapse all"}
        </button>
        {filters}
      </div>

      <DndContext id={dndId} sensors={sensors} onDragEnd={onDragEnd}>
        <div ref={scroller} className="overflow-x-auto rounded-[8px] border border-[var(--border-2)]" data-board-timeline-scroller>
          <div className="flex min-w-max">
            {/* Name rail: sticks to the left while the calendar scrolls under it. */}
            <div ref={rail} className="sticky left-0 z-20 w-[152px] shrink-0 border-r border-[var(--border-2)] bg-[var(--surface-0)] shadow-[-8px_0_0_0_var(--surface-0)] sm:w-[320px]">
              <div className="flex items-end border-b border-[var(--border-2)] bg-[var(--surface-1)] px-3 pb-2" style={{ height: HEADER_H }}>
                <span className="text-[10px] uppercase tracking-[0.08em] text-[var(--text-4)]" style={MONO}>
                  Release
                </span>
              </div>
              {rows.map((row) =>
                row.kind === "version" ? (
                  <DropRow key={`v-${row.key}`} id={row.dropId} rowKey={row.key} className="bg-[var(--surface-1)] hover:bg-[var(--surface-2)]">
                    <button
                      type="button"
                      onClick={() => toggle(row.key)}
                      aria-expanded={!collapsed.has(row.key)}
                      className="flex h-full min-w-0 flex-1 items-center gap-1.5 px-2 text-left"
                      title={row.title}
                      data-timeline-version={row.version ?? "none"}
                    >
                      <ChevronRightIcon
                        className={cn("h-3.5 w-3.5 shrink-0 text-[var(--text-3)] transition-transform motion-reduce:transition-none", !collapsed.has(row.key) && "rotate-90")}
                      />
                      {row.version ? <StateChip state={row.state} /> : null}
                      {row.hidden ? <EyeSlashIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-4)]" aria-label="Hidden from the timeline" data-timeline-release-hidden /> : null}
                      <span className={cn("shrink-0 text-[12px] font-semibold", row.hidden ? "text-[var(--text-3)]" : "text-[var(--text-1)]")} style={row.version ? MONO : undefined}>
                        {row.version ?? "No release"}
                      </span>
                      {row.name ? <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--text-2)]">{row.name}</span> : <span className="flex-1" />}
                      {row.parts > 1 ? (
                        <span className="hidden shrink-0 text-[10px] text-[var(--text-4)] sm:inline" style={MONO} title={`${row.parts} parts, each with its own dates`}>
                          {row.parts} parts
                        </span>
                      ) : null}
                      <span className="shrink-0 text-[10px] text-[var(--text-4)]" style={MONO}>
                        {row.count}
                      </span>
                    </button>
                    {row.single && editing.onSaveRelease ? <EditRelease release={row.single} onSave={editing.onSaveRelease} onSetHidden={editing.onSetHidden} /> : null}
                  </DropRow>
                ) : row.kind === "part" ? (
                  <DropRow key={row.key} id={dropKey(row.release.id)} rowKey={row.key} className="hover:bg-[var(--surface-1)]">
                    <div className="flex h-full min-w-0 flex-1 items-center gap-1.5 pl-7 pr-1" title={row.release.label}>
                      {row.state !== "open" ? <StateChip state={row.state} /> : null}
                      {row.release.hidden ? <EyeSlashIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-4)]" aria-label="Hidden from the timeline" /> : null}
                      <span className={cn("min-w-0 flex-1 truncate text-[12px] font-medium", row.release.hidden ? "text-[var(--text-3)]" : "text-[var(--text-1)]")} data-timeline-part>
                        {row.release.name ?? nameFromLabel(row.release) ?? row.release.label}
                      </span>
                      <span className="shrink-0 text-[10px] text-[var(--text-4)]" style={MONO}>
                        {row.count}
                      </span>
                    </div>
                    {editing.onSaveRelease ? <EditRelease release={row.release} onSave={editing.onSaveRelease} onSetHidden={editing.onSetHidden} /> : null}
                  </DropRow>
                ) : row.kind === "request" ? (
                  <RailRequest key={`r-${row.request.id}`} request={row.request} nested={row.nested} onOpen={onOpenRequest} />
                ) : (
                  <RailCard
                    key={row.card.id}
                    card={row.card}
                    nested={row.nested}
                    behind={cardBehind(row.card, row.release, today)}
                    release={row.release}
                    onPeek={onPeek}
                    draggable={canMove(row.card)}
                    onHide={editing.onHideCard && editing.canHideCard?.(row.card) ? editing.onHideCard : undefined}
                  />
                ),
              )}
            </div>

            {/* Calendar. */}
            <div className="relative" style={{ width }}>
              <div className="relative z-10 border-b border-[var(--border-2)] bg-[var(--surface-1)]" style={{ height: HEADER_H }}>
                {quarters.map((q) => (
                  <div
                    key={`q-${q.day}`}
                    className="absolute top-0 flex h-6 items-center justify-center overflow-hidden border-l border-[var(--border-2)] text-[11px] font-semibold text-[var(--text-2)]"
                    style={{ left: q.x, width: q.width }}
                  >
                    <span className="truncate px-1">{q.label}</span>
                  </div>
                ))}
                {columns.map((c) => (
                  <div
                    key={`c-${c.day}`}
                    className="absolute bottom-0 flex h-8 items-center overflow-hidden border-l border-t border-[var(--border-2)] px-1.5 text-[10px] text-[var(--text-3)]"
                    style={{ left: c.x, width: c.width, ...MONO }}
                  >
                    <span className="truncate">{c.label}</span>
                  </div>
                ))}
              </div>

              {/* Column lines and today, under the rows. */}
              <div className="pointer-events-none absolute inset-x-0 bottom-0" style={{ top: HEADER_H }} aria-hidden>
                {columns.map((c) => (
                  <div key={`l-${c.day}`} className="absolute inset-y-0 border-l border-[var(--border-2)] opacity-60" style={{ left: c.x }} />
                ))}
              </div>
              {nowX !== null ? (
                <div className="pointer-events-none absolute bottom-0 z-[5]" style={{ left: nowX, top: HEADER_H - 6 }} data-timeline-today aria-hidden>
                  <div className="absolute -left-[5px] top-0 h-3 w-3 rounded-full border-2 border-[var(--brand-600)] bg-[var(--surface-0)]" />
                  <div className="absolute left-0 top-3 bottom-0 w-[2px] -translate-x-1/2 bg-[var(--brand-600)]" />
                </div>
              ) : null}

              {rows.map((row) =>
                row.kind === "version" ? (
                  <BarRow key={`vb-${row.key}`} label={row.title} bar={row.bar} isRelease={Boolean(row.version)} state={row.state} waiting={row.waiting} range={range} scale={scale} tone="version" />
                ) : row.kind === "part" ? (
                  <BarRow key={`pb-${row.key}`} label={row.release.label} bar={row.release} isRelease state={row.state} waiting={row.waiting} range={range} scale={scale} tone="part" />
                ) : row.kind === "request" ? (
                  <RequestBar key={`rb-${row.request.id}`} request={row.request} release={row.release} range={range} scale={scale} onOpen={onOpenRequest} />
                ) : (
                  <CardRow
                    key={`cb-${row.card.id}`}
                    card={row.card}
                    release={row.release}
                    behind={cardBehind(row.card, row.release, today)}
                    range={range}
                    scale={scale}
                    onPeek={onPeek}
                  />
                ),
              )}
            </div>
          </div>
        </div>
      </DndContext>
      {peek ? <TimelineCardPeek peek={peek} onClose={closePeek} onOpen={readOnly(peek.card) ? undefined : onOpen} /> : null}
      <p className="text-[12px] text-[var(--text-4)]">
        Each card runs for its release&rsquo;s dates. A red release has passed its end date with cards still waiting (approved cards don&rsquo;t count).
        {editing.onSaveRelease ? " Change a release with the calendar beside its name." : ""}
        {editing.onMoveCard ? " Drag a card onto another release to move it." : ""} A card is flagged only when its own due date has passed.
      </p>
    </div>
  );
}

/** The version a release is shown as ("v2.0.4"), from its label for fixtures without one. */
function versionOf(r: Pick<WikiBoardRelease, "label" | "version">): string {
  return r.version ?? r.label.split(" · ")[0];
}

/** "Q4: Refinement Session" from a label "v2.0.4 · Q4: Refinement Session", for fixtures without a name. */
function nameFromLabel(r: Pick<WikiBoardRelease, "label">): string | null {
  const i = r.label.indexOf(" · ");
  return i >= 0 ? r.label.slice(i + 3) : null;
}

/** A row a card can be dropped on, to move it into that release. `id` null: not a drop target. */
function DropRow({ id, rowKey, className, children }: { id: string | null; rowKey: string; className?: string; children: ReactNode }) {
  // Every droppable needs its own id, a row that takes no drop included.
  const { setNodeRef, isOver, active } = useDroppable({ id: id ?? `off:${rowKey}`, disabled: !id });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        "group/rel flex w-full items-center border-b border-[var(--border-2)] pr-1",
        className,
        id && isOver && active && "bg-[var(--brand-50)] outline outline-1 -outline-offset-1 outline-[var(--brand-600)]",
      )}
      style={{ height: ROW_H }}
    >
      {children}
    </div>
  );
}

function RailCard({
  card,
  nested,
  behind,
  release,
  onPeek,
  draggable,
  onHide,
}: {
  card: WikiBoardCard;
  nested: boolean;
  behind: boolean;
  release: WikiBoardRelease | null;
  /** Clicking the name opens its card (§433); "Open card" there opens the full detail. */
  onPeek: PeekFn;
  draggable: boolean;
  onHide?: (card: WikiBoardCard, hidden: boolean) => Promise<void>;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: card.id, disabled: !draggable });
  const t = typeKey(card);
  const label = card.isCard && isItemType(card.itemType) ? ITEM_TYPE_LABELS[card.itemType] : "Dev task";
  const [busy, setBusy] = useState(false);
  const inner = (
    <>
      {behind ? <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-600" title="Behind schedule" aria-label="Behind schedule" /> : null}
      {card.hidden ? <EyeSlashIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-4)]" aria-label="Hidden from the plan" /> : null}
      {t === "bug" ? <BugAntIcon className="h-3.5 w-3.5 shrink-0 text-red-600" aria-label="Bug" data-timeline-bug /> : null}
      <span className={cn("min-w-0 flex-1 truncate text-[13px]", RAIL_TONE[t] ?? "text-[var(--text-3)]", (card.status === "DONE" || card.hidden) && "opacity-60")}>{card.title}</span>
      {card.signOff ? (
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-0.5 rounded-[4px] border px-1 text-[9px] uppercase tracking-[0.06em]",
            card.signOff === "approved"
              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
              : card.signOff === "go_ahead"
                ? "border-sky-200 bg-sky-50 text-sky-700"
                : "border-amber-200 bg-amber-50 text-amber-700",
          )}
          style={MONO}
          data-timeline-sign-off={card.signOff}
        >
          {card.signOff === "approved" ? <CheckIcon className="h-2.5 w-2.5" /> : null}
          {SIGN_OFF_SHORT[card.signOff]}
        </span>
      ) : (
        <span className="hidden shrink-0 text-[9px] uppercase tracking-[0.06em] text-[var(--text-4)] sm:inline" style={MONO}>
          {label}
        </span>
      )}
    </>
  );
  const cls = cn("flex h-full min-w-0 flex-1 items-center gap-2 pr-1 text-left", nested ? "pl-10" : "pl-7");
  const tip = [card.title, behind ? "Behind schedule" : null, card.signOff ? SIGN_OFF_LABELS[card.signOff] : null, draggable ? "Drag onto a release to move it" : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <div
      ref={setNodeRef}
      className={cn("group/card flex w-full items-center border-b border-[var(--border-2)] bg-[var(--surface-0)] pr-1", isDragging && "relative z-30 opacity-80 shadow-lg")}
      style={{ height: ROW_H }}
      data-timeline-card={card.id}
    >
      {/* Every task opens its card, the team's dev tasks too: the card says what the client
          may know, and only cards the viewer may open offer "Open card" (§433). */}
      <button
        type="button"
        className={cn(cls, "hover:bg-[var(--surface-1)]", draggable && "cursor-grab active:cursor-grabbing")}
        aria-label={tip}
        aria-haspopup="dialog"
        data-timeline-card-open
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          onPeek(card, release, behind, { x: r.left + Math.min(r.width, 340) / 2, top: r.top, bottom: r.bottom }, true);
        }}
        {...(draggable ? { ...attributes, ...listeners } : {})}
      >
        {inner}
      </button>
      {onHide ? (
        <button
          type="button"
          className="app-button app-button-tertiary app-button-icon-sm shrink-0 text-[var(--text-3)] opacity-60 group-hover/card:opacity-100 focus-visible:opacity-100"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onHide(card, !card.hidden);
            } finally {
              setBusy(false);
            }
          }}
          title={card.hidden ? "Put it back on the plan" : "Hide it from the plan. Nothing is deleted, and Show hidden brings it back."}
          aria-label={card.hidden ? `Show ${card.title} on the plan` : `Hide ${card.title} from the plan`}
          data-timeline-hide-card
        >
          {card.hidden ? <EyeIcon className="h-4 w-4" /> : <EyeSlashIcon className="h-4 w-4" />}
        </button>
      ) : null}
    </div>
  );
}

function BarRow({
  label,
  bar,
  isRelease,
  state,
  waiting,
  range,
  scale,
  tone,
}: {
  label: string;
  bar: BarSource | null;
  /** False for the "No release" row, which has no bar and no "No dates yet". */
  isRelease: boolean;
  state: ReleaseState;
  /** Cards still waiting: not done and not approved. */
  waiting: number;
  range: { start: number; end: number };
  scale: TimelineScale;
  /** A version's bar is solid; a part of one is a lighter bar inside it. */
  tone: "version" | "part";
}) {
  const span = bar ? spanX(bar.startDate, bar.endDate, range, scale) : null;
  const pct = bar ? releasePercent(bar) : null;
  const dates = bar ? [shortDate(bar.startDate), shortDate(bar.endDate)].filter(Boolean).join(" – ") : "";
  const status = state === "behind" ? `Behind · ${waiting} waiting` : state === "complete" ? "Complete" : null;
  const solid = state === "behind" ? "bg-red-600 text-white" : state === "complete" ? "bg-emerald-600 text-white" : "bg-[var(--brand-600)] text-white";
  const light =
    state === "behind"
      ? "border border-red-200 bg-red-50 text-red-700"
      : state === "complete"
        ? "border border-emerald-200 bg-emerald-50 text-emerald-700"
        : "border border-blue-200 bg-blue-50 text-blue-700";
  return (
    <div className={cn("relative border-b border-[var(--border-2)]", tone === "version" && "bg-[var(--surface-1)]/60")} style={{ height: ROW_H }}>
      {span ? (
        <div
          className={cn(
            "absolute top-1/2 flex -translate-y-1/2 items-center gap-3 overflow-hidden rounded-[6px] px-2 text-[11px] font-semibold",
            tone === "version" ? cn("h-7", solid) : cn("h-6", light),
          )}
          style={{ left: span.x, width: span.width }}
          title={`${label}${dates ? ` · ${dates}` : ""}${pct !== null ? ` · ${pct}% done` : ""}${status ? ` · ${status}` : ""}`}
          data-timeline-release-state={state}
        >
          {state === "behind" ? <ExclamationTriangleIcon className="h-3.5 w-3.5 shrink-0" /> : state === "complete" ? <CheckIcon className="h-3.5 w-3.5 shrink-0" /> : null}
          <span className="truncate">{status ? `${status} · ${dates}` : dates}</span>
          {pct !== null ? <span className="ml-auto shrink-0">{pct}%</span> : null}
        </div>
      ) : isRelease ? (
        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[11px] text-[var(--text-4)]">No dates yet</span>
      ) : null}
    </div>
  );
}

function CardRow({
  card,
  release,
  behind,
  range,
  scale,
  onPeek,
}: {
  card: WikiBoardCard;
  release: WikiBoardRelease | null;
  behind: boolean;
  range: { start: number; end: number };
  scale: TimelineScale;
  /** Pointing at the bar shows its card; clicking keeps it open (§433). */
  onPeek: PeekFn;
}) {
  const span = release ? spanX(release.startDate, release.endDate, range, scale) : null;
  const t = typeKey(card);
  const done = card.status === "DONE";
  const approved = card.signOff === "approved";
  const cls = cn(
    "absolute top-1/2 flex h-6 -translate-y-1/2 items-center gap-1 overflow-hidden rounded-[6px] border px-2 text-[11px]",
    t === "dev" ? DEV_TONE : BAR_TONE[t],
    (done || card.hidden) && "opacity-55",
  );
  const mark = approved ? (
    <CheckIcon className="h-3 w-3 shrink-0 text-emerald-600" aria-label="Approved" />
  ) : done ? (
    <span aria-hidden>✓</span>
  ) : behind ? (
    <ExclamationTriangleIcon className="h-3 w-3 shrink-0 text-red-600" aria-label="Behind schedule" />
  ) : t === "bug" ? (
    <BugAntIcon className="h-3 w-3 shrink-0" aria-label="Bug" />
  ) : null;
  const tip = [card.title, behind ? "Behind schedule" : null, card.signOff ? SIGN_OFF_LABELS[card.signOff] : null].filter(Boolean).join(" · ");
  return (
    <div className="relative border-b border-[var(--border-2)]" style={{ height: ROW_H }}>
      {span ? (
        // No `title`: the card replaces the browser's one-line tooltip, which drew on top of it.
        <button
          type="button"
          className={cn(cls, "text-left hover:brightness-95")}
          style={{ left: span.x, width: span.width }}
          aria-label={tip}
          aria-haspopup="dialog"
          data-full-text={card.title}
          data-timeline-card-bar={card.id}
          onMouseEnter={(e) => onPeek(card, release, behind, pointer(e), false)}
          onMouseLeave={() => onPeek(card, release, behind, null, false)}
          onClick={(e) => onPeek(card, release, behind, pointer(e), true)}
          data-timeline-card-behind={behind || undefined}
        >
          {mark}
          <span className="truncate">{span.width >= 60 ? card.title : ""}</span>
        </button>
      ) : (
        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[11px] text-[var(--text-4)]">No dates yet</span>
      )}
    </div>
  );
}

/** Where a card opens from a bar: across from the pointer, above or below the bar. */
function pointer(e: ReactMouseEvent<HTMLElement>): PeekAnchor {
  const r = e.currentTarget.getBoundingClientRect();
  return { x: e.clientX || r.left + r.width / 2, top: r.top, bottom: r.bottom };
}

/** Behind (red) or Done (green) beside a release's name. An open release needs no tag. */
function StateChip({ state }: { state: ReleaseState }) {
  if (state === "open") return null;
  const tone = state === "behind" ? "border-red-200 bg-red-50 text-red-700" : "border-emerald-200 bg-emerald-50 text-emerald-700";
  return (
    <span className={cn("shrink-0 rounded-[4px] border px-1 text-[9px] uppercase tracking-[0.06em]", tone)} style={MONO} data-timeline-release-chip={state}>
      {state === "behind" ? "Behind" : "Done"}
    </span>
  );
}

/** YYYY-MM-DD for a date input, from a stored midnight-UTC date. */
function inputDate(iso: string | null): string {
  return iso ? iso.slice(0, 10) : "";
}

/** Change a release from the timeline: the team, and the client on their link (§178, §214). */
function EditRelease({
  release,
  onSave,
  onSetHidden,
}: {
  release: WikiBoardRelease;
  onSave: NonNullable<TimelineEditing["onSaveRelease"]>;
  onSetHidden?: TimelineEditing["onSetHidden"];
}) {
  return (
    <Popover className="shrink-0">
      <PopoverButton
        className="app-button app-button-tertiary app-button-icon-sm text-[var(--text-3)] opacity-60 group-hover/rel:opacity-100 data-[open]:opacity-100"
        title="Change this release: its version, name and dates, or hide it"
        aria-label={`Change ${release.label}`}
        data-timeline-edit-dates
      >
        <CalendarDaysIcon className="h-4 w-4" />
      </PopoverButton>
      <PopoverPanel anchor={{ to: "bottom start", gap: 6 }} className={cn(menuPanel, "w-[280px] p-3")}>
        {({ close }) => (
          <ReleaseForm
            release={release}
            close={close}
            onSubmit={async (form) => {
              // Only what changed, so saving the dates doesn't rewrite the version too.
              const patch: Partial<BoardReleaseForm> = {};
              if (form.version !== versionOf(release)) patch.version = form.version;
              if (form.name !== (release.name ?? null)) patch.name = form.name;
              if (form.startDate !== (inputDate(release.startDate) || null)) patch.startDate = form.startDate;
              if (form.endDate !== (inputDate(release.endDate) || null)) patch.endDate = form.endDate;
              if (Object.keys(patch).length) await onSave(release, patch);
            }}
            onToggleHidden={onSetHidden ? () => onSetHidden(release, !release.hidden) : undefined}
          />
        )}
      </PopoverPanel>
    </Popover>
  );
}

/** A release's version, name and dates: changing one here, adding one from the Plan's Add new (§214, §217). */
export function ReleaseForm({
  release,
  close,
  onSubmit,
  onToggleHidden,
}: {
  /** Null: a new release. */
  release: WikiBoardRelease | null;
  close: () => void;
  onSubmit: (form: BoardReleaseForm) => Promise<void>;
  onToggleHidden?: () => Promise<void>;
}) {
  const [version, setVersion] = useState(release ? versionOf(release) : "");
  const [name, setName] = useState(release ? (release.name ?? "") : "");
  const [start, setStart] = useState(inputDate(release?.startDate ?? null));
  const [end, setEnd] = useState(inputDate(release?.endDate ?? null));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  async function run(fn: () => Promise<void>) {
    setError(null);
    setSaving(true);
    try {
      await fn();
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save that.");
    } finally {
      setSaving(false);
    }
  }
  function save() {
    if (!version.trim()) return setError("Give the release a version.");
    if (start && end && end < start) return setError("The end date is before the start.");
    void run(() => onSubmit({ version: version.trim(), name: name.trim() || null, startDate: start || null, endDate: end || null }));
  }
  const field = "app-input mt-1 h-9 w-full px-2 text-[16px] sm:text-sm";
  return (
    <form
      className="space-y-2.5"
      data-timeline-dates-form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <p className="truncate text-[12px] font-semibold text-[var(--text-1)]" title={release?.label}>
        {release ? release.label : "New release"}
      </p>
      <div className="grid grid-cols-[96px_minmax(0,1fr)] gap-2">
        <label className="block">
          <span className="widget-data-label text-[var(--text-4)]">Version</span>
          <input className={field} value={version} maxLength={40} placeholder="2.0.5" onChange={(e) => setVersion(e.target.value)} data-release-version />
        </label>
        <label className="block">
          <span className="widget-data-label text-[var(--text-4)]">Name</span>
          <input className={field} value={name} maxLength={120} placeholder="Optional" onChange={(e) => setName(e.target.value)} data-release-name />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="widget-data-label text-[var(--text-4)]">Starts</span>
          <input type="date" className={field} value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className="block">
          <span className="widget-data-label text-[var(--text-4)]">Ends</span>
          <input type="date" className={field} value={end} onChange={(e) => setEnd(e.target.value)} />
        </label>
      </div>
      {!release ? (
        <p className="text-[11px] text-[var(--text-4)]">Use a version that&rsquo;s already on the plan to add another part to it.</p>
      ) : null}
      {error ? <p className="text-[12px] text-red-700">{error}</p> : null}
      {/* No Cancel: clicking outside the popover, or Esc, closes it. */}
      <div className="flex items-center gap-2 pt-1">
        {onToggleHidden ? (
          <button
            type="button"
            className="app-button app-button-secondary app-button-sm inline-flex h-8 items-center gap-1.5"
            disabled={saving}
            onClick={() => void run(onToggleHidden)}
            title={release?.hidden ? "Show this release on the timeline again" : "Take it off the timeline. Its cards stay on the Board, and Show hidden brings it back."}
            data-timeline-toggle-hidden
          >
            <EyeSlashIcon className="h-4 w-4" aria-hidden />
            {release?.hidden ? "Show on timeline" : "Hide"}
          </button>
        ) : null}
        <button type="submit" className="app-button app-button-primary app-button-sm ml-auto h-8" disabled={saving}>
          {saving ? "Saving…" : release ? "Save" : "Add release"}
        </button>
      </div>
    </form>
  );
}

/** A request's row on the rail (§239): it isn't on the board yet, so it's marked as a request. */
function RailRequest({ request, nested, onOpen }: { request: WikiBoardRequest; nested: boolean; onOpen?: (id: string) => void }) {
  const bug = request.type === "BUG";
  const tip = `${request.title} · A request, not on the board yet · ${STAGE_LABEL[request.stage]}`;
  const cls = cn("flex h-full min-w-0 flex-1 items-center gap-2 pr-1 text-left", nested ? "pl-10" : "pl-7");
  const inner = (
    <>
      {bug ? <BugAntIcon className="h-3.5 w-3.5 shrink-0 text-red-600" aria-label="Bug" data-timeline-bug /> : null}
      <span className={cn("min-w-0 flex-1 truncate text-[13px]", REQUEST_RAIL_TONE[request.type])}>{request.title}</span>
      <span
        className="shrink-0 rounded-[4px] border border-dashed border-[var(--border-2)] px-1 text-[9px] uppercase tracking-[0.06em] text-[var(--text-3)]"
        style={MONO}
      >
        Request
      </span>
    </>
  );
  return (
    <div className="flex w-full items-center border-b border-[var(--border-2)] bg-[var(--surface-0)] pr-1" style={{ height: ROW_H }} data-timeline-request={request.id}>
      {onOpen ? (
        <button type="button" className={cn(cls, "hover:bg-[var(--surface-1)]")} title={tip} onClick={() => onOpen(request.id)}>
          {inner}
        </button>
      ) : (
        <div className={cls} title={tip}>
          {inner}
        </div>
      )}
    </div>
  );
}

/** A request's bar: its release's dates, dashed, because it isn't on the board yet (§239). */
function RequestBar({
  request,
  release,
  range,
  scale,
  onOpen,
}: {
  request: WikiBoardRequest;
  release: WikiBoardRelease;
  range: { start: number; end: number };
  scale: TimelineScale;
  onOpen?: (id: string) => void;
}) {
  const span = spanX(release.startDate, release.endDate, range, scale);
  const cls = cn(
    "absolute top-1/2 flex h-6 -translate-y-1/2 items-center gap-1 overflow-hidden rounded-[6px] border border-dashed px-2 text-[11px]",
    REQUEST_BAR_TONE[request.type],
  );
  const tip = `${request.title} · Request · ${STAGE_LABEL[request.stage]}`;
  const body = (
    <>
      {request.type === "BUG" ? <BugAntIcon className="h-3 w-3 shrink-0" aria-label="Bug" /> : null}
      <span className="truncate">{span && span.width >= 60 ? request.title : ""}</span>
    </>
  );
  return (
    <div className="relative border-b border-[var(--border-2)]" style={{ height: ROW_H }}>
      {span ? (
        onOpen ? (
          <button type="button" className={cn(cls, "text-left hover:brightness-95")} style={{ left: span.x, width: span.width }} title={tip} onClick={() => onOpen(request.id)}>
            {body}
          </button>
        ) : (
          <div className={cls} style={{ left: span.x, width: span.width }} title={tip}>
            {body}
          </div>
        )
      ) : (
        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[11px] text-[var(--text-4)]">No dates yet</span>
      )}
    </div>
  );
}
