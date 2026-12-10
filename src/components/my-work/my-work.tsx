"use client";

/**
 * My work (§282): your own to-dos, with room to breathe. A rail of places on the left (Inbox,
 * Today, Upcoming, your lists), one list on the right, and a quick add that reads plain text
 * ("Call Harry fri 3pm #Hiring"). The client tasks assigned to you sit alongside in Today and
 * Upcoming with the client's name on them, and open their real card. Nobody else sees your
 * items (src/server/my-work.ts).
 */

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { ArrowUpRightIcon, CalendarDaysIcon, InboxIcon, PlusIcon, SunIcon, TrashIcon, Bars3BottomLeftIcon } from "@heroicons/react/24/outline";
import { useSession } from "next-auth/react";
import { cn } from "@/lib/format";
import { useAccount } from "@/hooks/use-account";
import { useTasks } from "@/hooks/use-tasks";
import {
  useCreateMyWorkItem,
  useCreateMyWorkList,
  useDeleteMyWorkItem,
  useDeleteMyWorkList,
  useMyWork,
  useRenameMyWorkList,
  useUpdateMyWorkItem,
} from "@/hooks/use-my-work";
import { addDays, parseQuickAdd } from "@/lib/my-work/quick-add";
import { groupByDay, localToday, rowsForView, viewCount, type MyWorkRow, type MyWorkView } from "@/lib/my-work/views";
import { HqHeader, greetingPart, hqPlaces } from "@/components/dashboard/hq-header";
import { Modal } from "@/components/ui/modal";
import { REPEATS, REPEAT_LABEL, type Repeat } from "@/lib/my-work/repeat";
import { MyWorkBoard } from "./my-work-board";
import { MyWorkCalendar } from "./my-work-calendar";
import { MakeTaskModal } from "./make-task-modal";
import { DatePicker } from "@/components/ui/date-picker";
import { Skeleton } from "@/components/ui/motion/skeleton";
import { segmentedTabClass, segmentedTabsClass } from "@/components/ui/segmented-tabs";
import type { MyWorkItemDTO, MyWorkListDTO } from "@/types/my-work";

const MONO = "var(--font-mono), 'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace";
const TASKS_KEY = "foundry.myWork.withClientTasks";

function viewFromParam(v: string | null): MyWorkView {
  if (v === "inbox" || v === "upcoming") return { kind: v };
  if (v && v.startsWith("list:")) return { kind: "list", listId: v.slice(5) };
  return { kind: "today" };
}

function viewParam(v: MyWorkView): string {
  return v.kind === "list" ? `list:${v.listId}` : v.kind;
}

type Mode = "list" | "board" | "calendar";

function modeFromParam(v: string | null): Mode {
  return v === "board" || v === "calendar" ? v : "list";
}

function sameView(a: MyWorkView, b: MyWorkView): boolean {
  return viewParam(a) === viewParam(b);
}

/** "Fri 11 Dec" — and "Today" / "Tomorrow" when it is. */
function dayLabel(ymd: string, today: string): string {
  if (ymd === today) return "Today";
  if (ymd === addDays(today, 1)) return "Tomorrow";
  const [y, m, d] = ymd.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

export function MyWork() {
  const account = useAccount();
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const router = useRouter();
  const params = useSearchParams();
  const view = viewFromParam(params.get("view"));
  const mode = modeFromParam(params.get("mode"));
  const today = localToday();

  const work = useMyWork();
  const tasksQuery = useTasks({ assigneeId: userId ?? "", limit: 100 }, { refetchOnFocus: false });

  // "Mine + client tasks" or "Only mine", remembered per browser.
  const [withTasks, setWithTasksState] = useState(true);
  useEffect(() => {
    try {
      if (window.localStorage.getItem(TASKS_KEY) === "0") setWithTasksState(false);
    } catch {
      /* blocked storage: the default */
    }
  }, []);
  const setWithTasks = (on: boolean) => {
    setWithTasksState(on);
    try {
      window.localStorage.setItem(TASKS_KEY, on ? "1" : "0");
    } catch {
      /* this visit only */
    }
  };

  const url = (v: MyWorkView, m: Mode) =>
    `/app/my-work?view=${encodeURIComponent(viewParam(v))}${m === "list" ? "" : `&mode=${m}`}`;
  // The Calendar isn't one place, so picking a place in the rail goes back to the list of it.
  const go = (v: MyWorkView) => router.replace(url(v, mode === "calendar" ? "list" : mode), { scroll: false });
  const setMode = (m: Mode) => router.replace(url(view, m), { scroll: false });

  const items = work.data?.items ?? [];
  const lists = work.data?.lists ?? [];
  const tasks = userId ? tasksQuery.data ?? [] : [];
  const activeList = view.kind === "list" ? lists.find((l) => l.id === view.listId) ?? null : null;
  // A list that was deleted (or a stale link) falls back to Today rather than an empty page.
  const effectiveView: MyWorkView = view.kind === "list" && work.data && !activeList ? { kind: "today" } : view;

  const firstName = (account.data?.name ?? "").trim().split(/\s+/)[0];
  const places = hqPlaces({
    role: account.data?.role ?? "",
    permissions: account.data?.permissions ?? [],
    workspaceModules: account.data?.workspaceModules,
  });

  return (
    <div className="space-y-5">
      <HqHeader active="my-work" places={places} title={firstName ? `${greetingPart()}, ${firstName}` : greetingPart()} />

      {work.isError ? (
        <div className="widget-card">
          <div className="widget-body">
            <p className="py-6 text-center text-sm text-[var(--text-3)]">
              {(work.error as Error)?.message || "My work couldn't be loaded."}
            </p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[220px_minmax(0,1fr)]">
          <Rail
            view={mode === "calendar" ? null : effectiveView}
            onGo={go}
            items={items}
            lists={lists}
            tasks={tasks}
            today={today}
            withTasks={withTasks}
            loading={work.isPending}
          />
          <Pane
            view={effectiveView}
            list={activeList}
            items={items}
            lists={lists}
            tasks={tasks}
            today={today}
            withTasks={withTasks}
            setWithTasks={setWithTasks}
            loading={work.isPending}
            onListGone={() => go({ kind: "today" })}
            mode={mode}
            setMode={setMode}
          />
        </div>
      )}
    </div>
  );
}

// ─── The rail ────────────────────────────────────────────────────────────────

function Rail({
  view,
  onGo,
  items,
  lists,
  tasks,
  today,
  withTasks,
  loading,
}: {
  /** Null in the Calendar, which isn't one place. */
  view: MyWorkView | null;
  onGo: (v: MyWorkView) => void;
  items: MyWorkItemDTO[];
  lists: MyWorkListDTO[];
  tasks: Parameters<typeof rowsForView>[2];
  today: string;
  withTasks: boolean;
  loading: boolean;
}) {
  const createList = useCreateMyWorkList();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");

  const fixed: { v: MyWorkView; label: string; icon: typeof InboxIcon }[] = [
    { v: { kind: "inbox" }, label: "Inbox", icon: InboxIcon },
    { v: { kind: "today" }, label: "Today", icon: SunIcon },
    { v: { kind: "upcoming" }, label: "Upcoming", icon: CalendarDaysIcon },
  ];

  const submitList = async (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    const { list } = await createList.mutateAsync(n);
    setName("");
    setAdding(false);
    onGo({ kind: "list", listId: list.id });
  };

  const entry = (v: MyWorkView, label: string, Icon: typeof InboxIcon | null, key: string) => {
    const on = view !== null && sameView(v, view);
    const count = loading ? 0 : viewCount(v, items, tasks, today, withTasks);
    return (
      <button
        key={key}
        type="button"
        onClick={() => onGo(v)}
        aria-current={on ? "page" : undefined}
        className={cn(
          "flex shrink-0 items-center gap-2.5 rounded-[6px] px-2.5 py-2 text-left text-sm transition lg:w-full",
          on ? "bg-[var(--surface-2)] font-medium text-[var(--text-1)]" : "text-[var(--text-2)] hover:bg-[var(--surface-1)]",
        )}
      >
        {Icon ? (
          <Icon className="size-4 shrink-0 text-[var(--text-4)]" aria-hidden />
        ) : (
          <span className="flex size-4 shrink-0 items-center justify-center text-[var(--text-4)]" aria-hidden>
            #
          </span>
        )}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {count > 0 ? (
          <span className="text-xs tabular-nums text-[var(--text-4)]" style={{ fontFamily: MONO }}>
            {count}
          </span>
        ) : null}
      </button>
    );
  };

  return (
    // Below lg the rail is one row that scrolls sideways, so the list itself starts near the top.
    <nav aria-label="My work" className="min-w-0">
      <div className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
        {fixed.map((f) => entry(f.v, f.label, f.icon, f.label))}
        <p
          className="hidden px-2.5 pb-1 pt-5 text-[11px] uppercase tracking-[0.1em] text-[var(--text-4)] lg:block"
          style={{ fontFamily: MONO }}
        >
          My lists
        </p>
        {lists.map((l) => entry({ kind: "list", listId: l.id }, l.name, null, l.id))}
        {adding ? (
          <form onSubmit={submitList} className="flex shrink-0 items-center gap-1.5 lg:w-full">
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => {
                if (!name.trim()) setAdding(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setName("");
                  setAdding(false);
                }
              }}
              maxLength={60}
              placeholder="List name"
              aria-label="New list name"
              className="app-input app-input-compact min-w-0 flex-1"
            />
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="flex shrink-0 items-center gap-2.5 rounded-[6px] px-2.5 py-2 text-sm text-[var(--text-4)] transition hover:bg-[var(--surface-1)] hover:text-[var(--text-2)] lg:w-full"
          >
            <PlusIcon className="size-4" aria-hidden />
            New list
          </button>
        )}
      </div>
    </nav>
  );
}

// ─── The list ────────────────────────────────────────────────────────────────

function viewTitle(view: MyWorkView, list: MyWorkListDTO | null): string {
  if (view.kind === "list") return list?.name ?? "List";
  return view.kind === "inbox" ? "Inbox" : view.kind === "today" ? "Today" : "Upcoming";
}

function viewBlurb(view: MyWorkView): string {
  if (view.kind === "inbox") return "Things with no day and no list yet.";
  if (view.kind === "today") return "Due today, anything still open from before, and client work you're doing now.";
  if (view.kind === "upcoming") return "Everything with a day after today.";
  return "Everything in this list, whatever its day.";
}

function Pane({
  view,
  list,
  items,
  lists,
  tasks,
  today,
  withTasks,
  setWithTasks,
  loading,
  onListGone,
  mode,
  setMode,
}: {
  view: MyWorkView;
  list: MyWorkListDTO | null;
  items: MyWorkItemDTO[];
  lists: MyWorkListDTO[];
  tasks: Parameters<typeof rowsForView>[2];
  today: string;
  withTasks: boolean;
  setWithTasks: (on: boolean) => void;
  loading: boolean;
  onListGone: () => void;
  mode: Mode;
  setMode: (m: Mode) => void;
}) {
  const { open, done } = useMemo(
    () => rowsForView(view, items, tasks, today, { includeTasks: withTasks }),
    [view, items, tasks, today, withTasks],
  );
  const [openId, setOpenId] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const showsTasks = mode === "calendar" || (mode === "list" && (view.kind === "today" || view.kind === "upcoming"));
  // Board and Calendar edit an item in a dialog; the list opens it in place.
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = editingId ? items.find((i) => i.id === editingId) ?? null : null;
  const [makingTask, setMakingTask] = useState<MyWorkItemDTO | null>(null);
  const boardItems = useMemo(
    () => [...open, ...done].flatMap((r) => (r.kind === "item" ? [r.item] : [])),
    [open, done],
  );

  return (
    <section className="min-w-0">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 pb-4">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold tracking-[-0.01em] text-[var(--text-1)]">
            {mode === "calendar" ? "Calendar" : viewTitle(view, list)}
          </h2>
          <p className="mt-0.5 text-sm text-[var(--text-3)]">
            {mode === "calendar"
              ? "Everything with a day, from every list."
              : mode === "board"
                ? "Your own to-dos here, by where they're up to. Drag a card to move it."
                : viewBlurb(view)}
          </p>
        </div>
        <div className={segmentedTabsClass} role="group" aria-label="View">
          {(["list", "board", "calendar"] as const).map((m) => (
            <button key={m} type="button" className={segmentedTabClass(mode === m)} aria-pressed={mode === m} onClick={() => setMode(m)}>
              {m === "list" ? "List" : m === "board" ? "Board" : "Calendar"}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 pb-4 empty:hidden">
        {showsTasks ? (
          <div className={segmentedTabsClass} role="group" aria-label="What to show">
            <button type="button" className={segmentedTabClass(withTasks)} aria-pressed={withTasks} onClick={() => setWithTasks(true)}>
              Mine + client tasks
            </button>
            <button type="button" className={segmentedTabClass(!withTasks)} aria-pressed={!withTasks} onClick={() => setWithTasks(false)}>
              Only mine
            </button>
          </div>
        ) : null}
        {view.kind === "list" && list && mode !== "calendar" ? <ListActions list={list} onGone={onListGone} /> : null}
      </div>

      <QuickAdd view={mode === "calendar" ? { kind: "today" } : view} lists={lists} today={today} />

      {editing ? (
        <Modal open onClose={() => setEditingId(null)} title={editing.title} panelClassName="w-full max-w-xl">
          <ItemEditor
            item={editing}
            lists={lists}
            onClose={() => setEditingId(null)}
            onMakeTask={(it) => {
              setEditingId(null);
              setMakingTask(it);
            }}
          />
        </Modal>
      ) : null}
      {makingTask ? <MakeTaskModal item={makingTask} onClose={() => setMakingTask(null)} onDone={() => setMakingTask(null)} /> : null}

      {loading ? (
        <div className="mt-4 space-y-2">
          <Skeleton className="h-12 rounded-[10px]" />
          <Skeleton className="h-12 rounded-[10px]" />
        </div>
      ) : mode === "calendar" ? (
        <div className="mt-4">
          <MyWorkCalendar items={items} lists={lists} tasks={tasks} today={today} includeTasks={withTasks} onOpen={(i) => setEditingId(i.id)} />
        </div>
      ) : mode === "board" ? (
        <div className="mt-4">
          <MyWorkBoard items={boardItems} lists={lists} today={today} onOpen={(i) => setEditingId(i.id)} />
        </div>
      ) : open.length === 0 && done.length === 0 ? (
        <p className="mt-10 text-center text-sm text-[var(--text-4)]">
          {view.kind === "today" ? "Nothing for today. Add something above." : "Nothing here yet."}
        </p>
      ) : (
        <div className="mt-4">
          {view.kind === "upcoming" ? (
            groupByDay(open).map((g) => (
              <div key={g.date} className="mb-5">
                <p className="mb-1.5 px-1 text-[11px] uppercase tracking-[0.1em] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
                  {dayLabel(g.date, today)}
                </p>
                <Rows rows={g.rows} lists={lists} today={today} view={view} openId={openId} setOpenId={setOpenId} onMakeTask={setMakingTask} />
              </div>
            ))
          ) : (
            <Rows rows={open} lists={lists} today={today} view={view} openId={openId} setOpenId={setOpenId} onMakeTask={setMakingTask} />
          )}

          {done.length > 0 ? (
            <div className="mt-6">
              <button
                type="button"
                onClick={() => setShowDone((s) => !s)}
                aria-expanded={showDone}
                className="px-1 text-[11px] uppercase tracking-[0.1em] text-[var(--text-4)] hover:text-[var(--text-2)]"
                style={{ fontFamily: MONO }}
              >
                {showDone ? "Hide" : "Show"} completed · {done.length}
              </button>
              {showDone ? (
                <div className="mt-2">
                  <Rows rows={done} lists={lists} today={today} view={view} openId={openId} setOpenId={setOpenId} onMakeTask={setMakingTask} />
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

function ListActions({ list, onGone }: { list: MyWorkListDTO; onGone: () => void }) {
  const rename = useRenameMyWorkList();
  const remove = useDeleteMyWorkList();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(list.name);
  useEffect(() => setName(list.name), [list.name]);

  if (editing) {
    return (
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) rename.mutate({ id: list.id, name: name.trim() });
          setEditing(false);
        }}
      >
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={60} aria-label="List name" className="app-input app-input-compact w-48" />
        <button type="submit" className="app-button app-button-primary app-button-sm">
          Save
        </button>
      </form>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => setEditing(true)}>
        Rename
      </button>
      <button
        type="button"
        className="app-button app-button-secondary app-button-sm"
        onClick={() => {
          if (!window.confirm(`Delete “${list.name}”? Its to-dos stay, in your Inbox.`)) return;
          remove.mutate(list.id, { onSuccess: onGone });
        }}
      >
        Delete list
      </button>
    </div>
  );
}

// ─── Quick add ───────────────────────────────────────────────────────────────

export function QuickAdd({
  view,
  lists,
  today,
  compact = false,
  autoFocus = false,
}: {
  view: MyWorkView;
  lists: MyWorkListDTO[];
  today: string;
  compact?: boolean;
  autoFocus?: boolean;
}) {
  const create = useCreateMyWorkItem();
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const parsed = text.trim() ? parseQuickAdd(text, { today, lists }) : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!parsed || create.isPending) return;
    // Where you are fills in what you didn't say: Today gives today, a list gives that list,
    // Upcoming gives tomorrow.
    const dueDate = parsed.dueDate ?? (view.kind === "today" ? today : view.kind === "upcoming" ? addDays(today, 1) : null);
    const listId = parsed.listId ?? (view.kind === "list" ? view.listId : null);
    create.mutate(
      { title: parsed.title, dueDate, dueTime: parsed.dueTime, listId },
      {
        onSuccess: () => {
          setText("");
          inputRef.current?.focus();
        },
      },
    );
  };

  const listName = parsed?.listId ? lists.find((l) => l.id === parsed.listId)?.name : null;

  return (
    <form onSubmit={submit}>
      <div
        className={cn(
          "flex items-center gap-2.5 rounded-[10px] border border-[var(--border-1)] bg-[var(--surface-0)] px-3 focus-within:border-[var(--brand-500)]",
          compact ? "py-1.5" : "py-2.5",
        )}
      >
        <PlusIcon className="size-4 shrink-0 text-[var(--text-4)]" aria-hidden />
        <input
          ref={inputRef}
          autoFocus={autoFocus}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={500}
          placeholder={compact ? "Add to my work" : "Add a to-do, e.g. Call Harry fri 3pm #Hiring"}
          aria-label="Add to my work"
          className="min-w-0 flex-1 bg-transparent text-sm text-[var(--text-1)] outline-none placeholder:text-[var(--text-4)]"
        />
        {text.trim() ? (
          <button type="submit" className="app-button app-button-primary app-button-xs" disabled={create.isPending}>
            Add
          </button>
        ) : null}
      </div>
      {parsed && (parsed.dueDate || parsed.dueTime || listName) ? (
        <p className="mt-1.5 flex flex-wrap gap-1.5 px-1 text-xs text-[var(--text-3)]">
          {parsed.dueDate ? <Chip>{dayLabel(parsed.dueDate, today)}</Chip> : null}
          {parsed.dueTime ? <Chip>{parsed.dueTime}</Chip> : null}
          {listName ? <Chip># {listName}</Chip> : null}
        </p>
      ) : null}
      {create.isError ? <p className="mt-1.5 px-1 text-xs text-[var(--danger-500)]">{(create.error as Error).message}</p> : null}
    </form>
  );
}

function Chip({ children, tone = "plain" }: { children: React.ReactNode; tone?: "plain" | "late" | "client" }) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center truncate rounded-[4px] px-1.5 py-0.5 text-[11px]",
        tone === "late"
          ? "bg-[var(--danger-50)] text-[var(--danger-700)]"
          : tone === "client"
            ? "bg-[var(--brand-50)] text-[var(--brand-700)]"
            : "bg-[var(--surface-2)] text-[var(--text-3)]",
      )}
    >
      {children}
    </span>
  );
}

// ─── Rows ────────────────────────────────────────────────────────────────────

function Rows({
  rows,
  lists,
  today,
  view,
  openId,
  setOpenId,
  onMakeTask,
}: {
  rows: MyWorkRow[];
  lists: MyWorkListDTO[];
  today: string;
  view: MyWorkView;
  openId: string | null;
  setOpenId: (id: string | null) => void;
  onMakeTask: (item: MyWorkItemDTO) => void;
}) {
  return (
    <ul className="divide-y divide-[var(--border-2)] overflow-hidden rounded-[10px] border border-[var(--border-1)] bg-[var(--surface-0)]">
      {rows.map((r) =>
        r.kind === "item" ? (
          <ItemRow
            key={r.key}
            item={r.item}
            lists={lists}
            today={today}
            view={view}
            open={openId === r.item.id}
            onToggleOpen={() => setOpenId(openId === r.item.id ? null : r.item.id)}
            onMakeTask={onMakeTask}
          />
        ) : (
          <TaskRow key={r.key} row={r} today={today} view={view} />
        ),
      )}
    </ul>
  );
}

function Tick({ done, onClick, label }: { done: boolean; onClick?: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={done}
      aria-label={label}
      className={cn(
        // Square, not round: status dots are the only full radius (DESIGN.md).
        "mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-[5px] border transition",
        done
          ? "border-[var(--brand-600)] bg-[var(--brand-600)] text-white"
          : "border-[var(--border-1)] hover:border-[var(--brand-500)]",
      )}
    >
      {done ? (
        <svg viewBox="0 0 12 12" className="size-3" aria-hidden>
          <path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : null}
    </button>
  );
}

function ItemRow({
  item,
  lists,
  today,
  view,
  open,
  onToggleOpen,
  onMakeTask,
}: {
  item: MyWorkItemDTO;
  lists: MyWorkListDTO[];
  today: string;
  view: MyWorkView;
  open: boolean;
  onToggleOpen: () => void;
  onMakeTask: (item: MyWorkItemDTO) => void;
}) {
  const update = useUpdateMyWorkItem();
  const done = item.status === "DONE";
  const list = item.listId ? lists.find((l) => l.id === item.listId) : null;
  const late = !done && item.dueDate !== null && item.dueDate < today;
  const showDay = item.dueDate && !(view.kind === "today" && item.dueDate === today) && view.kind !== "upcoming";

  return (
    <li>
      <div className="flex items-start gap-3 px-3.5 py-3">
        <Tick
          done={done}
          label={done ? `Mark “${item.title}” not done` : `Mark “${item.title}” done`}
          onClick={() => update.mutate({ id: item.id, patch: { status: done ? "TODO" : "DONE", today } })}
        />
        <button type="button" onClick={onToggleOpen} aria-expanded={open} className="min-w-0 flex-1 text-left">
          <span className={cn("block break-words text-sm", done ? "text-[var(--text-4)] line-through" : "text-[var(--text-1)]")}>
            {item.title}
          </span>
          {item.note && !open ? (
            <span className="mt-0.5 flex items-center gap-1 truncate text-xs text-[var(--text-4)]">
              <Bars3BottomLeftIcon className="size-3 shrink-0" aria-hidden />
              <span className="truncate">{item.note.split("\n")[0]}</span>
            </span>
          ) : null}
        </button>
        <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          {item.dueTime ? <Chip>{item.dueTime}</Chip> : null}
          {showDay ? <Chip tone={late ? "late" : "plain"}>{dayLabel(item.dueDate!, today)}</Chip> : null}
          {item.repeat ? <Chip>↻</Chip> : null}
          {list && view.kind !== "list" ? <Chip># {list.name}</Chip> : null}
        </span>
      </div>
      {open ? (
        <div className="border-t border-[var(--border-2)] bg-[var(--surface-1)] sm:pl-[32px]">
          <ItemEditor item={item} lists={lists} onClose={onToggleOpen} onMakeTask={onMakeTask} />
        </div>
      ) : null}
    </li>
  );
}

function ItemEditor({
  item,
  lists,
  onClose,
  onMakeTask,
}: {
  item: MyWorkItemDTO;
  lists: MyWorkListDTO[];
  onClose: () => void;
  onMakeTask: (item: MyWorkItemDTO) => void;
}) {
  const update = useUpdateMyWorkItem();
  const remove = useDeleteMyWorkItem();
  const [title, setTitle] = useState(item.title);
  const [note, setNote] = useState(item.note ?? "");

  const save = (patch: Parameters<typeof update.mutate>[0]["patch"]) => update.mutate({ id: item.id, patch });
  const commitText = () => {
    const t = title.trim();
    if (t && t !== item.title) save({ title: t });
    if ((note.trim() ? note : null) !== (item.note ?? null)) save({ note: note.trim() ? note : null });
  };

  return (
    <div className="space-y-3 px-3.5 py-3.5">
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={commitText}
        maxLength={500}
        aria-label="Title"
        className="app-input w-full"
      />
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onBlur={commitText}
        rows={4}
        maxLength={20000}
        placeholder="Notes"
        aria-label="Notes"
        className="app-textarea w-full"
      />
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-40">
          <DatePicker value={item.dueDate ?? ""} onChange={(v) => save({ dueDate: v || null })} aria-label="Day" placeholder="No day" />
        </div>
        <input
          type="time"
          value={item.dueTime ?? ""}
          disabled={!item.dueDate}
          onChange={(e) => save({ dueTime: e.target.value || null })}
          aria-label="Time"
          className="app-input w-28"
        />
        <select
          value={item.repeat ?? ""}
          disabled={!item.dueDate}
          onChange={(e) => save({ repeat: (e.target.value || null) as Repeat | null })}
          aria-label="Repeat"
          title={item.dueDate ? undefined : "Give it a day first"}
          className="app-select w-40"
        >
          <option value="">Doesn&apos;t repeat</option>
          {REPEATS.map((r) => (
            <option key={r} value={r}>
              {REPEAT_LABEL[r]}
            </option>
          ))}
        </select>
        <select
          value={item.listId ?? ""}
          onChange={(e) => save({ listId: e.target.value || null })}
          aria-label="List"
          className="app-select w-40"
        >
          <option value="">No list</option>
          {lists.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <span className="flex-1" />
        <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => onMakeTask(item)}>
          Make it a client task
        </button>
        <button
          type="button"
          className="app-button app-button-secondary app-button-sm"
          onClick={() => remove.mutate(item.id, { onSuccess: onClose })}
        >
          <TrashIcon className="size-4" aria-hidden />
          Delete
        </button>
        <button type="button" className="app-button app-button-secondary app-button-sm" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  );
}

function TaskRow({ row, today, view }: { row: Extract<MyWorkRow, { kind: "task" }>; today: string; view: MyWorkView }) {
  const t = row.task;
  const late = row.date !== null && row.date < today;
  const showDay = row.date && !(view.kind === "today" && row.date === today) && view.kind !== "upcoming";
  return (
    <li>
      <Link href={row.href} className="flex items-start gap-3 px-3.5 py-3 transition hover:bg-[var(--surface-1)]">
        {/* Not a tick: a client task is finished on its own board, not from here. */}
        <span className="mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-[4px] border border-dashed border-[var(--border-1)]" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm text-[var(--text-1)]">{t.title}</span>
          <span className="mt-0.5 block text-xs text-[var(--text-4)]">
            {t.status === "DOING" ? "Doing" : t.status === "IN_REVIEW" ? "In review" : t.status === "UI_DONE" ? "UI done" : "To do"}
          </span>
        </span>
        <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          {showDay ? <Chip tone={late ? "late" : "plain"}>{dayLabel(row.date!, today)}</Chip> : null}
          <Chip tone="client">{t.client.name}</Chip>
          <ArrowUpRightIcon className="size-3.5 text-[var(--text-4)]" aria-hidden />
        </span>
      </Link>
    </li>
  );
}
