"use client";

import { useState, useRef, useEffect } from "react";
import { cn, formatDate, taskRef } from "@/lib/format";
import { isPastDue } from "@/lib/tasks/due";
import type { TaskDTO, TaskStatus, TaskPriority } from "@/types/tasks";
import { TASK_STATUSES, TASK_STATUS_LABELS } from "@/types/tasks";
import { AssigneeStack } from "@/components/tasks/task-avatar";
import { SortButton } from "@/components/ui/sort-header";
import { useStoredSort } from "@/hooks/use-stored-sort";
import { dateValue, sortRows, type SortValue } from "@/lib/table-sort";
import { ChevronDownIcon, ChevronRightIcon, CheckIcon, FlagIcon } from "@heroicons/react/16/solid";

function isOverdue(task: TaskDTO): boolean {
  if (!task.dueDate || task.status === "DONE") return false;
  return isPastDue(task.dueDate);
}

// Restrained, on-brand: one quiet labelled status dot per group (no rainbow fills).
const STATUS_DOT: Record<TaskStatus, string> = {
  BACKLOG: "bg-[var(--text-4)]",
  TODO: "bg-sky-500",
  DOING: "bg-amber-500",
  IN_REVIEW: "bg-blue-500",
  UI_DONE: "bg-teal-500",
  DONE: "bg-emerald-500",
};

const PRIORITY_FLAG: Record<TaskPriority, { color: string; label: string }> = {
  HIGH: { color: "text-red-500", label: "High" },
  MEDIUM: { color: "text-amber-400", label: "Medium" },
  LOW: { color: "text-[var(--text-4)]", label: "Low" },
};

/** The columns that sort, and how each reads a task. Priority sorts by rank, not by name. */
const SORT_KEYS = ["name", "category", "who", "priority", "due"] as const;
type TaskSortKey = (typeof SORT_KEYS)[number];
const PRIORITY_RANK: Record<TaskPriority, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 };
const SORT_VALUE: Record<TaskSortKey, (t: TaskDTO) => SortValue> = {
  name: (t) => t.title,
  category: (t) => t.featureBlock?.name ?? null,
  who: (t) => t.assignees[0]?.name ?? null,
  priority: (t) => PRIORITY_RANK[t.priority],
  due: (t) => dateValue(t.dueDate),
};

const VISIBLE_CAP = 8;
const GRID = "1.5rem minmax(0,1fr) 8rem 3rem 5.5rem 5rem";
const GRID_SEL = "1.5rem 1.5rem minmax(0,1fr) 8rem 3rem 5.5rem 5rem";
const MONO = { fontFamily: "var(--font-mono)" } as const;
const HEAD = "text-[10px] font-medium uppercase tracking-[0.8px] text-[var(--text-4)]";

/** Quick "complete" circle — click to toggle the task to/from DONE. */
function CompleteToggle({ done, onToggle }: { done: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onToggle(); }}
      aria-label={done ? "Mark not done" : "Mark done"}
      className={cn(
        "flex h-[18px] w-[18px] items-center justify-center rounded-full border transition",
        done
          ? "border-emerald-500 bg-emerald-500 text-white"
          : "border-[rgba(0,0,0,0.25)] text-transparent hover:border-emerald-500 hover:text-emerald-500",
      )}
    >
      <CheckIcon className="h-3 w-3" />
    </button>
  );
}

function SelectAllBox({ checked, indeterminate, onChange }: { checked: boolean; indeterminate: boolean; onChange: (v: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = indeterminate; }, [indeterminate]);
  return (
    <input ref={ref} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)}
      onClick={(e) => e.stopPropagation()} aria-label="Select all"
      className="h-3.5 w-3.5 cursor-pointer accent-[var(--brand-700)]" />
  );
}

export function TaskList({
  tasks,
  showClient = true,
  onRowClick,
  selectable = false,
  selectedIds,
  onToggleSelect,
  onToggleAll,
  onToggleDone,
}: {
  tasks: TaskDTO[];
  showClient?: boolean;
  onRowClick: (taskId: string) => void;
  selectable?: boolean;
  selectedIds?: Set<string>;
  onToggleSelect?: (id: string) => void;
  onToggleAll?: (checked: boolean) => void;
  onToggleDone?: (task: TaskDTO) => void;
}) {
  // DONE starts collapsed to keep the page compact.
  const [collapsed, setCollapsed] = useState<Set<TaskStatus>>(new Set(["DONE"]));
  const toggleCollapse = (s: TaskStatus) =>
    setCollapsed((prev) => { const next = new Set(prev); if (next.has(s)) next.delete(s); else next.add(s); return next; });
  // Each group caps at VISIBLE_CAP rows until "show all" is toggled for it.
  const [showAll, setShowAll] = useState<Set<TaskStatus>>(new Set());
  const toggleShowAll = (s: TaskStatus) =>
    setShowAll((prev) => { const next = new Set(prev); if (next.has(s)) next.delete(s); else next.add(s); return next; });

  // A column header sorts the tasks inside each status group; remembered in this browser.
  const { sort, sortBy } = useStoredSort<TaskSortKey>("foundry.task-list.sort.v1", SORT_KEYS, { priority: "desc", due: "asc" });
  const grouped = TASK_STATUSES.reduce<Record<TaskStatus, TaskDTO[]>>(
    (acc, s) => {
      const inGroup = tasks.filter((t) => t.status === s);
      acc[s] = sort ? sortRows(inGroup, SORT_VALUE[sort.key], sort.dir) : inGroup;
      return acc;
    },
    {} as Record<TaskStatus, TaskDTO[]>,
  );

  const sel = selectedIds ?? new Set<string>();
  const allChecked = selectable && tasks.length > 0 && tasks.every((t) => sel.has(t.id));
  const someChecked = selectable && tasks.some((t) => sel.has(t.id));
  const selectionActive = sel.size > 0;
  const gridCols = selectable ? GRID_SEL : GRID;

  if (tasks.length === 0) {
    return (
      <div className="rounded-[10px] border border-[rgba(0,0,0,0.08)] bg-white py-16 text-center">
        <p className="widget-data-label">No tasks</p>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {/* Shared column headings (sit above the separate section cards). */}
      <div className="grid items-center px-4" style={{ gridTemplateColumns: gridCols }}>
        {selectable ? (
          <div className="flex items-center">
            <SelectAllBox checked={allChecked} indeterminate={someChecked && !allChecked} onChange={(c) => onToggleAll?.(c)} />
          </div>
        ) : null}
        <div />
        <span className={HEAD} style={MONO}><SortButton label="Name" k="name" sort={sort} onSort={sortBy} /></span>
        <span className={HEAD} style={MONO}><SortButton label="Category" k="category" sort={sort} onSort={sortBy} /></span>
        <span className={cn(HEAD, "text-center")} style={MONO}><SortButton label="Who" k="who" sort={sort} onSort={sortBy} /></span>
        <span className={HEAD} style={MONO}><SortButton label="Priority" k="priority" sort={sort} onSort={sortBy} /></span>
        <span className={cn(HEAD, "text-right")} style={MONO}><SortButton label="Due" k="due" sort={sort} onSort={sortBy} align="right" /></span>
      </div>

      {/* Each status group is its own separated card. */}
      {TASK_STATUSES.map((status) => {
        const group = grouped[status];
        const isOpen = !collapsed.has(status);
        const visible = showAll.has(status) ? group : group.slice(0, VISIBLE_CAP);

        return (
          <section key={status} className="overflow-hidden rounded-[10px] border border-[rgba(0,0,0,0.08)] bg-white">
            <button
              type="button"
              onClick={() => toggleCollapse(status)}
              className="flex w-full items-center gap-2 bg-[var(--surface-1)] px-3 py-2 text-left transition hover:brightness-[0.97]"
            >
              {isOpen ? (
                <ChevronDownIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-4)]" />
              ) : (
                <ChevronRightIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-4)]" />
              )}
              <span className={cn("h-2 w-2 shrink-0 rounded-full", STATUS_DOT[status])} />
              <span className="text-[11px] font-bold uppercase tracking-[0.6px] text-[var(--text-2)]" style={MONO}>
                {TASK_STATUS_LABELS[status]}
              </span>
              <span className="text-[10px] font-medium text-[var(--text-4)]" style={MONO}>{group.length}</span>
            </button>

            {isOpen && group.length > 0 && (
              <div className="border-t border-[rgba(0,0,0,0.06)]">
                {visible.map((task) => {
                  const checked = sel.has(task.id);
                  const overdue = isOverdue(task);
                  const f = PRIORITY_FLAG[task.priority];
                  return (
                    <div
                      key={task.id}
                      onClick={() => onRowClick(task.id)}
                      className={cn(
                        "group grid cursor-pointer items-center border-b border-[rgba(0,0,0,0.04)] px-3 py-2 transition last:border-b-0 hover:bg-[var(--surface-1)]",
                        checked && "bg-[var(--surface-brand)]",
                      )}
                      style={{ gridTemplateColumns: gridCols }}
                    >
                      {selectable && (
                        <div className="flex items-center" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => onToggleSelect?.(task.id)}
                            aria-label={`Select ${task.title}`}
                            className={cn(
                              "h-3.5 w-3.5 cursor-pointer accent-[var(--brand-700)] transition",
                              checked || selectionActive ? "opacity-100" : "opacity-0 group-hover:opacity-100",
                            )}
                          />
                        </div>
                      )}

                      {/* complete */}
                      <div className="flex items-center">
                        <CompleteToggle done={task.status === "DONE"} onToggle={() => onToggleDone?.(task)} />
                      </div>

                      {/* name */}
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="shrink-0 text-[10px] text-[var(--text-4)]" style={MONO}>{taskRef(task.id)}</span>
                        <span
                          className={cn(
                            "min-w-0 truncate text-sm font-medium text-[var(--text-1)]",
                            task.status === "DONE" && "text-[var(--text-4)] line-through",
                          )}
                        >
                          {task.title}
                        </span>
                        {task.blockedReason ? (
                          <span
                            className={cn(
                              "shrink-0 rounded-[4px] border px-1.5 py-0.5 text-[10px] font-semibold",
                              task.blockedResponseAt
                                ? "border-teal-300 bg-teal-50 text-teal-700"
                                : "border-red-300 bg-red-50 text-red-700",
                            )}
                            title={task.blockedReason}
                          >
                            {task.blockedResponseAt ? "CLIENT REPLIED" : "BLOCKED"}
                          </span>
                        ) : null}
                        {showClient ? (
                          <span className="shrink-0 truncate text-[11px] text-[var(--text-4)]">· {task.client.name}</span>
                        ) : null}
                        {(task.subtaskCount ?? 0) > 0 ? (
                          <span className="shrink-0 text-[10px] text-[var(--text-4)]">↳ {task.subtaskCount}</span>
                        ) : null}
                      </div>

                      {/* category */}
                      <div className="flex items-center">
                        {task.featureBlock ? (
                          <span className="inline-block max-w-[7.5rem] truncate rounded-[4px] border border-[rgba(0,0,0,0.08)] bg-[var(--surface-1)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-3)]">
                            {task.featureBlock.name}
                          </span>
                        ) : (
                          <span className="text-[11px] text-[var(--text-4)]">—</span>
                        )}
                      </div>

                      {/* who */}
                      <div className="flex items-center justify-center">
                        {task.assignees.length > 0 ? (
                          <AssigneeStack users={task.assignees} size={22} />
                        ) : (
                          <span className="text-[11px] text-[var(--text-4)]">—</span>
                        )}
                      </div>

                      {/* priority */}
                      <div className="flex items-center gap-1 text-[11px] text-[var(--text-4)]">
                        <FlagIcon className={cn("h-3 w-3 shrink-0", f.color)} />
                        {f.label}
                      </div>

                      {/* due */}
                      <div className="flex items-center justify-end">
                        {task.dueDate ? (
                          <span className={cn("text-[11px] tabular-nums", overdue ? "font-semibold text-red-600" : "text-[var(--text-4)]")}>
                            {formatDate(task.dueDate)}
                          </span>
                        ) : (
                          <span className="text-[11px] text-[var(--text-4)]">—</span>
                        )}
                      </div>
                    </div>
                  );
                })}
                {group.length > VISIBLE_CAP && (
                  <button
                    type="button"
                    onClick={() => toggleShowAll(status)}
                    className="w-full px-3 py-2 text-left text-[11px] font-medium text-[var(--brand-700)] hover:bg-[var(--surface-1)]"
                  >
                    {showAll.has(status) ? "Show less" : `Show all ${group.length}`}
                  </button>
                )}
              </div>
            )}

            {isOpen && group.length === 0 && (
              <p className="border-t border-[rgba(0,0,0,0.06)] px-3 py-2.5 text-[12px] text-[var(--text-4)]">No tasks</p>
            )}
          </section>
        );
      })}
    </div>
  );
}
