"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "@/lib/format";
import { Spinner } from "@/components/ui/motion/spinner";
import { useMoveTask } from "@/hooks/use-tasks";
import { TASK_STATUS_LABELS, type TaskDTO, type TaskStatus } from "@/types/tasks";
import { boardLanes, laneKeyFor, type BoardColumnDef, type BoardLane } from "@/lib/tasks/board-columns";
import { TaskCard } from "@/components/tasks/task-card";

type Override = { status: TaskStatus; orderKey: number; boardColumnId: string | null };

const NO_COLUMNS: BoardColumnDef[] = [];

export function TaskBoard({
  tasks,
  columns = NO_COLUMNS,
  showClient = true,
  onCardClick,
  onScribeSourceClick,
}: {
  tasks: TaskDTO[];
  /** The client's own columns, each a lane inside one status. */
  columns?: BoardColumnDef[];
  showClient?: boolean;
  onCardClick: (taskId: string) => void;
  onScribeSourceClick?: (task: TaskDTO) => void;
}) {
  const move = useMoveTask();
  const lanes = useMemo(() => boardLanes(columns), [columns]);
  const laneByKey = useMemo(() => new Map(lanes.map((l) => [l.key, l])), [lanes]);

  // Both columns AND cards are droppable. When the pointer is within a card, prefer
  // it over its column container so the drop lands at that card's position rather
  // than always at the column's end.
  const collision = useCallback<CollisionDetection>(
    (args) => {
      const hits = pointerWithin(args);
      const card = hits.find((h) => !laneByKey.has(String(h.id)));
      return card ? [card] : hits;
    },
    [laneByKey],
  );

  // Edge fade: mask out partial columns at whichever side still has scroll room,
  // so they fade rather than getting bluntly clipped by the container edge.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  const syncEdges = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setEdges({ start: el.scrollLeft > 1, end: el.scrollLeft < max - 1 });
  }, []);
  useEffect(() => {
    syncEdges();
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(syncEdges);
    ro.observe(el);
    window.addEventListener("resize", syncEdges);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", syncEdges);
    };
  }, [syncEdges]);

  const FADE = "24px";
  const left = edges.start ? `transparent 0, black ${FADE}` : "black 0";
  const right = edges.end ? `black calc(100% - ${FADE}), transparent 100%` : "black 100%";
  const maskImage = `linear-gradient(to right, ${left}, ${right})`;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor),
  );

  const [overrides, setOverrides] = useState<Record<string, Override>>({});
  // Cards whose move is still saving: they show a small spinner so a drag never looks lost.
  const [savingIds, setSavingIds] = useState<ReadonlySet<string>>(new Set());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);

  // Drop an optimistic override once the refetched task matches it — keeps the
  // card from flickering back to its old column between the move and the refetch.
  useEffect(() => {
    setOverrides((prev) => {
      const ids = Object.keys(prev);
      if (ids.length === 0) return prev;
      let changed = false;
      const next = { ...prev };
      for (const t of tasks) {
        const o = next[t.id];
        if (o && o.status === t.status && o.orderKey === t.orderKey && o.boardColumnId === (t.boardColumnId ?? null)) {
          delete next[t.id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [tasks]);

  // Merge optimistic overrides over the fetched tasks.
  const merged = useMemo(
    () =>
      tasks.map((t) => (overrides[t.id] ? { ...t, ...overrides[t.id] } : t)),
    [tasks, overrides],
  );

  const byLane = useMemo(() => {
    const map = new Map<string, TaskDTO[]>();
    for (const l of lanes) map.set(l.key, []);
    for (const t of merged) map.get(laneKeyFor(t, columns))?.push(t);
    for (const list of map.values()) {
      list.sort((a, b) => a.orderKey - b.orderKey || a.createdAt.localeCompare(b.createdAt));
    }
    return map;
  }, [merged, lanes, columns]);

  const laneByTaskId = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of merged) m.set(t.id, laneKeyFor(t, columns));
    return m;
  }, [merged, columns]);

  // Adding/removing cards changes content width without resizing the container.
  useEffect(() => {
    syncEdges();
  }, [merged, syncEdges]);

  const activeTask = activeId ? merged.find((t) => t.id === activeId) ?? null : null;

  function handleDragStart(event: DragStartEvent) {
    setActiveId(String(event.active.id));
  }

  function handleDragOver(event: DragOverEvent) {
    setOverId(event.over ? String(event.over.id) : null);
  }

  async function handleDragEnd(event: DragEndEvent) {
    const id = String(event.active.id);
    setActiveId(null);
    setOverId(null);
    if (!event.over) return;

    const overRaw = String(event.over.id);
    if (overRaw === id) return; // dropped on itself — no-op

    const overIsLane = laneByKey.has(overRaw);
    const target = laneByKey.get(overIsLane ? overRaw : (laneByTaskId.get(overRaw) ?? ""));
    if (!target) return;

    // Target column, sorted, minus the card being dragged.
    const col = (byLane.get(target.key) ?? []).filter((t) => t.id !== id);

    // Land just before the card we dropped onto; if dropped on the column itself,
    // append to the end.
    let index = col.length;
    if (!overIsLane) {
      const i = col.findIndex((t) => t.id === overRaw);
      if (i !== -1) index = i;
    }

    // Fractional key = midpoint between the neighbours at the drop position.
    const before = index > 0 ? col[index - 1].orderKey : null;
    const after = index < col.length ? col[index].orderKey : null;
    let orderKey: number;
    if (before !== null && after !== null) orderKey = (before + after) / 2;
    else if (before !== null) orderKey = before + 1;
    else if (after !== null) orderKey = after - 1;
    else orderKey = 1;

    const currentKey = merged.find((t) => t.id === id)?.orderKey;
    // No change, unless a neighbour shares the key: then the server re-spaces the lane (§430).
    if (laneByTaskId.get(id) === target.key && currentKey === orderKey && before !== orderKey && after !== orderKey) return;

    const next: Override = { status: target.stage, orderKey, boardColumnId: target.columnId };
    setOverrides((prev) => ({ ...prev, [id]: next }));
    setSavingIds((prev) => new Set(prev).add(id));
    try {
      const saved = await move.mutateAsync({ id, ...next, beforeId: index < col.length ? col[index].id : null });
      // The server re-spaces the lane when two cards share a key (§430), so the saved key can
      // differ from ours; follow it, or the override would never match the refetch and stick.
      if (saved && saved.orderKey !== orderKey) {
        setOverrides((prev) => ({ ...prev, [id]: { ...next, orderKey: saved.orderKey } }));
      }
      // The override is pruned by the effect above once the refetch reflects it.
    } catch {
      // Roll back on failure.
      setOverrides((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    } finally {
      setSavingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={() => {
        setActiveId(null);
        setOverId(null);
      }}
    >
      <div
        ref={scrollRef}
        onScroll={syncEdges}
        style={{ maskImage, WebkitMaskImage: maskImage }}
        className="grid auto-cols-[82vw] grid-flow-col gap-3 overflow-x-auto overscroll-x-contain pb-3 sm:auto-cols-[300px]"
      >
        {lanes.map((lane, i) => (
          <BoardColumn
            key={lane.key}
            lane={lane}
            index={i + 1}
            tasks={byLane.get(lane.key) ?? []}
            showClient={showClient}
            onCardClick={onCardClick}
            onScribeSourceClick={onScribeSourceClick}
            overId={overId}
            activeId={activeId}
            savingIds={savingIds}
          />
        ))}
      </div>

      <DragOverlay dropAnimation={null}>
        {activeTask ? <TaskCard task={activeTask} showClient={showClient} dragging /> : null}
      </DragOverlay>
    </DndContext>
  );
}

// Memoized: with hundreds of tasks on a large client's board, an unmemoized
// column re-renders (and re-runs every card's dnd-kit hooks) on any unrelated
// state change in an ancestor — e.g. opening the task detail drawer — which is
// expensive enough to noticeably block the main thread. `tasks` stays a stable
// array reference across unrelated re-renders (see `byStatus`'s useMemo in
// TaskBoard), so this bails out cleanly when nothing about this column changed.
const BoardColumn = memo(function BoardColumn({
  lane,
  index,
  tasks,
  showClient,
  onCardClick,
  onScribeSourceClick,
  overId,
  activeId,
  savingIds,
}: {
  lane: BoardLane;
  index: number;
  tasks: TaskDTO[];
  showClient: boolean;
  onCardClick: (taskId: string) => void;
  onScribeSourceClick?: (task: TaskDTO) => void;
  overId: string | null;
  activeId: string | null;
  savingIds: ReadonlySet<string>;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: lane.key });
  const status = lane.stage;

  // Cap how many cards a column renders at once. A long-lived board's DONE column
  // grows without bound (hundreds of cards), and every rendered card mounts two
  // dnd-kit hooks + its own DOM subtree — enough to jank the whole page. Render a
  // window and let the user reveal more on demand. DONE shows the most recently
  // completed first (the useful end); active columns keep their orderKey order.
  const PAGE = 40;
  const [visible, setVisible] = useState(PAGE);

  const ordered = useMemo(() => {
    if (status !== "DONE") return tasks;
    return [...tasks].sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));
  }, [tasks, status]);

  const shown = visible >= ordered.length ? ordered : ordered.slice(0, visible);
  const hidden = ordered.length - shown.length;

  return (
    <section
      ref={setNodeRef}
      className={cn(
        "flex max-h-full flex-col rounded-[10px] border bg-[var(--surface-1)] transition-colors",
        isOver ? "border-[var(--brand-400)] bg-[var(--surface-brand)]" : "border-[rgba(0,0,0,0.08)]",
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-[rgba(0,0,0,0.08)] px-3 py-2.5">
        <span
          className="min-w-0 truncate text-[10px] font-medium uppercase tracking-[1.2px] text-[var(--text-4)]"
          style={{ fontFamily: "var(--font-mono)" }}
          title={lane.columnId ? `${lane.label} · counts as ${TASK_STATUS_LABELS[status]}` : lane.label}
        >
          {`${String(index).padStart(2, "0")} // ${lane.label}`}
          {/* A custom column says which status it counts as, so nobody has to guess. */}
          {lane.columnId ? <span className="text-[var(--text-4)] opacity-70">{` · ${TASK_STATUS_LABELS[status]}`}</span> : null}
        </span>
        <span className="rounded-full bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-3)]">
          {tasks.length}
        </span>
      </div>
      <div className="flex min-h-[120px] min-w-0 flex-1 flex-col gap-2 overflow-y-auto overflow-x-hidden p-2">
        {shown.map((task) => (
          <BoardCard
            key={task.id}
            task={task}
            showClient={showClient}
            onCardClick={onCardClick}
            onScribeSourceClick={onScribeSourceClick}
            showIndicator={overId === task.id && activeId != null && activeId !== task.id}
            saving={savingIds.has(task.id)}
          />
        ))}
        {hidden > 0 ? (
          <button
            type="button"
            onClick={() => setVisible((v) => v + PAGE)}
            className="mt-1 rounded-[6px] border border-dashed border-[rgba(0,0,0,0.12)] px-2 py-2 text-center text-[11px] font-medium text-[var(--text-3)] transition-colors hover:border-[var(--brand-400)] hover:text-[var(--brand-700)]"
          >
            Show {Math.min(PAGE, hidden)} more · {hidden} hidden
          </button>
        ) : null}
        {/* Drop line when hovering the column's empty space → card appends to the end. */}
        {activeId != null && overId === lane.key ? (
          <div className="h-0.5 rounded-full bg-[var(--brand-700)]" />
        ) : null}
        {tasks.length === 0 ? (
          <p className="px-2 py-6 text-center text-[11px] text-[var(--text-4)]">Drop tasks here</p>
        ) : null}
      </div>
    </section>
  );
});

// Memoized, with a stable per-card click handler (built here via useCallback
// instead of an inline arrow function in BoardColumn's .map()) — otherwise the
// memo would never bail out, since `onClick` would be a new function every render.
const BoardCard = memo(function BoardCard({
  task,
  showClient,
  onCardClick,
  onScribeSourceClick,
  showIndicator = false,
  saving = false,
}: {
  task: TaskDTO;
  showClient: boolean;
  onCardClick: (taskId: string) => void;
  onScribeSourceClick?: (task: TaskDTO) => void;
  showIndicator?: boolean;
  saving?: boolean;
}) {
  const { attributes, listeners, setNodeRef: setDragRef, transform, isDragging } = useDraggable({ id: task.id });
  // Also a drop target, so a card dropped onto it lands at this card's position.
  const { setNodeRef: setDropRef } = useDroppable({ id: task.id });
  const setRef = (node: HTMLElement | null) => {
    setDragRef(node);
    setDropRef(node);
  };
  const taskId = task.id;
  const handleClick = useCallback(() => onCardClick(taskId), [onCardClick, taskId]);
  return (
    <div
      ref={setRef}
      className="relative"
      style={{ transform: CSS.Translate.toString(transform), opacity: isDragging ? 0.4 : 1 }}
      {...listeners}
      {...attributes}
    >
      {/* Drop indicator — a stroke in the gap above this card (we insert before it). */}
      {showIndicator ? (
        <div className="pointer-events-none absolute -top-1 left-0 right-0 h-0.5 rounded-full bg-[var(--brand-700)]" />
      ) : null}
      <TaskCard
        task={task}
        showClient={showClient}
        onClick={handleClick}
        onScribeSourceClick={onScribeSourceClick}
      />
      {saving ? (
        <span className="pointer-events-none absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full border border-[var(--border-2)] bg-[var(--surface-0)] shadow-sm">
          <Spinner size="xs" tone="brand" label="Saving move" />
        </span>
      ) : null}
    </div>
  );
});
