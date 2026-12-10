"use client";

/**
 * My work's Board view (§282): the place you're in (Today, a list…) as To do · Doing · Done.
 * Drag a card to another column, or use its arrow buttons (keyboard and phone). The client tasks
 * the list shows are here too (§290), so Today's board isn't empty when Today isn't, but only
 * to read: they open their real card, and are moved on their own board.
 */

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import Link from "next/link";
import { ArrowUpRightIcon, ChevronLeftIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import { cn } from "@/lib/format";
import { useUpdateMyWorkItem } from "@/hooks/use-my-work";
import { MY_WORK_STATUSES, type MyWorkItemDTO, type MyWorkListDTO, type MyWorkStatus } from "@/types/my-work";
import type { MyWorkRow } from "@/lib/my-work/views";
import { dayLabel, timeLabel } from "@/lib/my-work/labels";

type TaskRow = Extract<MyWorkRow, { kind: "task" }>;

/** A client task's column: anything started on its own board is Doing here. */
function taskColumn(r: TaskRow): MyWorkStatus {
  return r.task.status === "TODO" ? "TODO" : "DOING";
}

const MONO = "var(--font-mono), 'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace";
const LABEL: Record<MyWorkStatus, string> = { TODO: "To do", DOING: "Doing", DONE: "Done" };

export function MyWorkBoard({
  items,
  taskRows = [],
  lists,
  today,
  onOpen,
}: {
  items: MyWorkItemDTO[];
  taskRows?: TaskRow[];
  lists: MyWorkListDTO[];
  today: string;
  onOpen: (item: MyWorkItemDTO) => void;
}) {
  const update = useUpdateMyWorkItem();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));
  const move = (item: MyWorkItemDTO, status: MyWorkStatus) => {
    if (item.status !== status) update.mutate({ id: item.id, patch: { status, today } });
  };
  const onDragEnd = (e: DragEndEvent) => {
    const item = items.find((i) => i.id === e.active.id);
    const to = e.over?.id as MyWorkStatus | undefined;
    if (item && to && (MY_WORK_STATUSES as readonly string[]).includes(to)) move(item, to);
  };

  return (
    <DndContext sensors={sensors} onDragEnd={onDragEnd}>
      {/* Three columns from sm; stacked on a phone, where the arrows move a card. */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {MY_WORK_STATUSES.map((s) => (
          <Column
            key={s}
            status={s}
            items={items.filter((i) => i.status === s)}
            taskRows={taskRows.filter((r) => taskColumn(r) === s)}
            lists={lists}
            today={today}
            onMove={move}
            onOpen={onOpen}
          />
        ))}
      </div>
    </DndContext>
  );
}

function Column({
  status,
  items,
  taskRows,
  lists,
  today,
  onMove,
  onOpen,
}: {
  status: MyWorkStatus;
  items: MyWorkItemDTO[];
  taskRows: TaskRow[];
  lists: MyWorkListDTO[];
  today: string;
  onMove: (item: MyWorkItemDTO, status: MyWorkStatus) => void;
  onOpen: (item: MyWorkItemDTO) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  const count = items.length + taskRows.length;
  return (
    <section
      ref={setNodeRef}
      aria-label={LABEL[status]}
      className={cn(
        "min-w-0 rounded-[12px] border bg-[var(--surface-1)] p-2 transition-colors",
        isOver ? "border-[var(--brand-500)]" : "border-transparent",
      )}
    >
      <p className="flex items-center justify-between px-1 pb-2 text-[11px] uppercase tracking-[0.1em] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
        <span>{LABEL[status]}</span>
        {count > 0 ? <span className="tabular-nums">{count}</span> : null}
      </p>
      <ul className="min-h-[96px] space-y-2">
        {items.map((i) => (
          <Card key={i.id} item={i} lists={lists} today={today} onMove={onMove} onOpen={onOpen} />
        ))}
        {taskRows.map((r) => (
          <li key={r.key}>
            <Link
              href={r.href}
              className="group block rounded-[8px] border border-dashed border-[var(--border-1)] bg-[var(--surface-0)] p-2.5 transition-colors hover:border-[var(--brand-500)]"
            >
              <span className="flex items-start gap-2">
                <span className="min-w-0 flex-1 break-words text-sm text-[var(--text-1)]">{r.task.title}</span>
                <ArrowUpRightIcon className="mt-0.5 size-3.5 shrink-0 text-[var(--text-4)] opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
              </span>
              <span className="mt-1 block truncate text-[11px] text-[var(--text-4)]">{r.task.client.name}</span>
            </Link>
          </li>
        ))}
        {count === 0 ? <li className="px-1 py-6 text-center text-xs text-[var(--text-4)]">Nothing here</li> : null}
      </ul>
    </section>
  );
}

function Card({
  item,
  lists,
  today,
  onMove,
  onOpen,
}: {
  item: MyWorkItemDTO;
  lists: MyWorkListDTO[];
  today: string;
  onMove: (item: MyWorkItemDTO, status: MyWorkStatus) => void;
  onOpen: (item: MyWorkItemDTO) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: item.id });
  const idx = MY_WORK_STATUSES.indexOf(item.status);
  const prev = idx > 0 ? MY_WORK_STATUSES[idx - 1] : null;
  const next = idx < MY_WORK_STATUSES.length - 1 ? MY_WORK_STATUSES[idx + 1] : null;
  const list = item.listId ? lists.find((l) => l.id === item.listId) : null;
  const late = item.status !== "DONE" && item.dueDate !== null && item.dueDate < today;

  return (
    <li
      ref={setNodeRef}
      style={transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined}
      className={cn(
        "group rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)] p-2.5 shadow-[var(--shadow-xs)]",
        isDragging && "relative z-10 shadow-[var(--shadow-md)]",
      )}
    >
      <div className="flex items-start gap-2">
        <button
          type="button"
          {...listeners}
          {...attributes}
          aria-label={`Move “${item.title}”`}
          className="min-w-0 flex-1 cursor-grab text-left active:cursor-grabbing"
          onClick={() => onOpen(item)}
        >
          <span className={cn("block break-words text-sm", item.status === "DONE" ? "text-[var(--text-4)] line-through" : "text-[var(--text-1)]")}>
            {item.title}
          </span>
          <span className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-[var(--text-4)]">
            {item.dueDate ? <span className={late ? "text-[var(--danger-700)]" : undefined}>{dayLabel(item.dueDate, today)}</span> : null}
            {item.dueTime ? <span>{timeLabel(item.dueTime)}</span> : null}
            {list ? <span># {list.name}</span> : null}
          </span>
        </button>
      </div>
      {/* Arrows: always there on a phone; on hover or keyboard focus with a mouse. */}
      <div className="mt-2 flex justify-between sm:mt-1.5 sm:hidden sm:group-focus-within:flex sm:group-hover:flex">
        {prev ? (
          <button type="button" onClick={() => onMove(item, prev)} aria-label={`Move to ${LABEL[prev]}`} className="rounded-[4px] p-0.5 text-[var(--text-4)] hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]">
            <ChevronLeftIcon className="size-4" aria-hidden />
          </button>
        ) : (
          <span />
        )}
        {next ? (
          <button type="button" onClick={() => onMove(item, next)} aria-label={`Move to ${LABEL[next]}`} className="rounded-[4px] p-0.5 text-[var(--text-4)] hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]">
            <ChevronRightIcon className="size-4" aria-hidden />
          </button>
        ) : null}
      </div>
    </li>
  );
}
