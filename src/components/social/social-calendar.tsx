"use client";

/**
 * The month at a glance (§451): what goes out when, and which posting days have nothing on them.
 * Drag a post to move it. On a phone it is a list of the days that matter, because seven columns
 * don't fit; there the day is changed inside the post.
 */

import { useMemo, useState } from "react";
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import { CheckCircleIcon, ChevronLeftIcon, ChevronRightIcon, PlusIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { menuItem, menuPanel } from "@/components/ui/menu-styles";
import { cn } from "@/lib/format";
import { monthGrid } from "@/lib/my-work/views";
import type { SocialArt } from "@/types/social";
import { ArtImage } from "./art-image";

export interface CalendarPost {
  id: string;
  date: string | null;
  title: string;
  art: SocialArt;
  pages: number;
  state: "draft" | "planned" | "posted";
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const words = (d: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", o).format(new Date(`${d}T12:00:00`));
const weekday = (d: string) => new Date(`${d}T12:00:00`).getDay();

export function SocialCalendar({
  posts,
  days,
  today,
  forId,
  canWrite,
  onOpen,
  onMove,
  onWrite,
  onBlank,
}: {
  posts: CalendarPost[];
  /** Weekdays they post on, 0 = Sunday. Empty = every weekday. */
  days: number[];
  today: string;
  forId: string;
  canWrite: boolean;
  onOpen: (id: string) => void;
  onMove: (id: string, date: string) => void;
  onWrite: (date: string) => void;
  onBlank: (date: string) => void;
}) {
  // Opens on the month with the next thing in it, so a planner that starts in January isn't blank in December.
  const [month, setMonth] = useState(() => {
    const ahead = posts.flatMap((p) => (p.date && p.date >= today && p.state !== "posted" ? [p.date] : [])).sort()[0];
    return `${(ahead ?? today).slice(0, 7)}-01`;
  });
  const [dragging, setDragging] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const grid = useMemo(() => monthGrid(month).flat(), [month]);
  const byDay = useMemo(() => {
    const m = new Map<string, CalendarPost[]>();
    for (const p of posts) if (p.date) m.set(p.date, [...(m.get(p.date) ?? []), p]);
    return m;
  }, [posts]);
  const undated = posts.filter((p) => !p.date && p.state !== "posted");
  const postDays = days.length ? days : [1, 2, 3, 4, 5];
  const open = (d: string) => d >= today && postDays.includes(weekday(d)) && !byDay.has(d);
  const inMonth = (d: string) => d.slice(0, 7) === month.slice(0, 7);

  const step = (by: number) => {
    const [y, m] = month.split("-").map(Number);
    setMonth(new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 10));
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    const p = posts.find((x) => x.id === active.id);
    if (over && p && p.date !== over.id) onMove(p.id, String(over.id));
  };
  const add = (d: string) => <AddOn date={d} canWrite={canWrite} onWrite={onWrite} onBlank={onBlank} />;

  const listed = grid.filter((d) => inMonth(d) && (byDay.has(d) || open(d)));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button variant="tertiary" size="icon-sm" aria-label="Previous month" onClick={() => step(-1)}>
            <ChevronLeftIcon className="size-4" />
          </Button>
          <Button variant="tertiary" size="icon-sm" aria-label="Next month" onClick={() => step(1)}>
            <ChevronRightIcon className="size-4" />
          </Button>
          <p className="ml-1 text-sm font-semibold text-[var(--text-1)]" aria-live="polite">
            {words(month, { month: "long", year: "numeric" })}
          </p>
        </div>
        <p className="hidden text-xs text-[var(--text-3)] md:block">Drag a post to another day.</p>
      </div>

      <DndContext id="social-calendar" sensors={sensors} onDragStart={(e) => setDragging(String(e.active.id))} onDragCancel={() => setDragging(null)} onDragEnd={onDragEnd}>
        {undated.length ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs text-[var(--text-3)]">No day yet</p>
            {undated.map((p) => (
              <div key={p.id} className="w-44">
                <Chip post={p} today={today} forId={forId} onOpen={onOpen} />
              </div>
            ))}
          </div>
        ) : null}

        <div className="hidden grid-cols-7 gap-px overflow-hidden rounded-[10px] border border-[var(--border-1)] bg-[var(--border-2)] md:grid">
          {DAYS.map((d) => (
            <p key={d} className="bg-[var(--surface-1)] px-2 py-1.5 font-mono text-[11px] uppercase tracking-[0.1em] text-[var(--text-4)]">
              {d}
            </p>
          ))}
          {grid.map((d) => (
            <Day key={d} date={d} today={today} faded={!inMonth(d)} dragging={dragging !== null}>
              {(byDay.get(d) ?? []).map((p) => (
                <Chip key={p.id} post={p} today={today} forId={forId} onOpen={onOpen} />
              ))}
              {open(d) ? add(d) : null}
            </Day>
          ))}
        </div>
      </DndContext>

      <ul className="divide-y divide-[var(--border-1)] overflow-hidden rounded-[10px] border border-[var(--border-1)] bg-[var(--surface-0)] md:hidden">
        {listed.length === 0 ? <li className="p-4 text-sm text-[var(--text-3)]">Nothing this month.</li> : null}
        {listed.map((d) => (
          <li key={d} className="flex items-start gap-3 p-3">
            <p className={cn("w-14 shrink-0 pt-1 text-xs", d === today ? "font-semibold text-[var(--brand-700)]" : "text-[var(--text-3)]")}>{words(d, { weekday: "short", day: "numeric" })}</p>
            <div className="min-w-0 flex-1 space-y-2">{byDay.has(d) ? byDay.get(d)!.map((p) => <Tile key={p.id} post={p} today={today} forId={forId} onOpen={onOpen} />) : add(d)}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Day({ date, today, faded, dragging, children }: { date: string; today: string; faded: boolean; dragging: boolean; children: React.ReactNode }) {
  const past = date < today;
  const { setNodeRef, isOver } = useDroppable({ id: date, disabled: past });
  return (
    <div
      ref={setNodeRef}
      className={cn("min-h-[104px] min-w-0 space-y-1 p-1.5", faded || past ? "bg-[var(--surface-1)]" : "bg-[var(--surface-0)]", dragging && isOver && "outline-2 -outline-offset-2 outline-[var(--brand-600)]")}
    >
      <p className={cn("px-0.5 text-xs tabular-nums", date === today ? "font-semibold text-[var(--brand-700)]" : faded ? "text-[var(--text-4)]" : "text-[var(--text-3)]")}>{Number(date.slice(8))}</p>
      {children}
    </div>
  );
}

function Chip({ post, today, forId, onOpen }: { post: CalendarPost; today: string; forId: string; onOpen: (id: string) => void }) {
  const { listeners, setNodeRef, transform, isDragging } = useDraggable({ id: post.id, disabled: post.state === "posted" });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      style={transform ? { transform: `translate(${transform.x}px, ${transform.y}px)` } : undefined}
      className={cn("relative", post.state !== "posted" && "cursor-grab", isDragging && "z-20 cursor-grabbing opacity-90")}
    >
      <Tile post={post} today={today} forId={forId} onOpen={onOpen} />
    </div>
  );
}

function Tile({ post, today, forId, onOpen }: { post: CalendarPost; today: string; forId: string; onOpen: (id: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(post.id)}
      title={post.title}
      className={cn(
        "flex w-full min-w-0 items-center gap-2 rounded-[6px] border bg-[var(--surface-0)] p-1 text-left transition hover:border-[var(--brand-500)]",
        post.state === "draft" ? "border-dashed border-[var(--border-1)]" : "border-[var(--border-1)]",
      )}
    >
      <span className="w-9 shrink-0 overflow-hidden rounded-[4px]">
        <ArtImage art={post.art} pages={post.pages} forId={forId} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-[11px] leading-[1.3] text-[var(--text-1)] [overflow-wrap:anywhere]">{post.title}</span>
        {post.state === "planned" && post.date && post.date < today ? <span className="text-[10px] text-[var(--warning-text)]">Missed</span> : null}
        {post.state === "draft" ? <span className="text-[10px] text-[var(--text-4)]">Draft</span> : null}
        {post.state === "posted" ? (
          <span className="flex items-center gap-0.5 text-[10px] text-[var(--success-text)]">
            <CheckCircleIcon className="size-3" aria-hidden /> Posted
          </span>
        ) : null}
      </span>
    </button>
  );
}

/** A posting day with nothing on it. */
function AddOn({ date, canWrite, onWrite, onBlank }: { date: string; canWrite: boolean; onWrite: (d: string) => void; onBlank: (d: string) => void }) {
  const day = words(date, { weekday: "long", day: "numeric", month: "long" });
  const look = "flex w-full items-center justify-center gap-1 rounded-[6px] border border-dashed border-[var(--border-1)] px-2 py-2 text-[11px] text-[var(--text-3)] transition hover:border-[var(--brand-500)] hover:text-[var(--brand-700)]";
  const face = (
    <>
      <PlusIcon className="size-3.5" aria-hidden /> Add
    </>
  );
  if (!canWrite)
    return (
      <button type="button" className={look} aria-label={`Add a post on ${day}`} onClick={() => onBlank(date)}>
        {face}
      </button>
    );
  return (
    <Menu>
      <MenuButton className={look} aria-label={`Add a post on ${day}`}>
        {face}
      </MenuButton>
      <MenuItems anchor="bottom start" className={cn(menuPanel, "w-48")}>
        <MenuItem>
          <button type="button" className={menuItem} onClick={() => onWrite(date)}>
            Write one for me
          </button>
        </MenuItem>
        <MenuItem>
          <button type="button" className={menuItem} onClick={() => onBlank(date)}>
            Write my own
          </button>
        </MenuItem>
      </MenuItems>
    </Menu>
  );
}
